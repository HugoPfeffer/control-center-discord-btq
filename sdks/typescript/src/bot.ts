/**
 * The orchestrator. Bot authors call defineBot() with their manifest folder,
 * command builders, handlers and jobs; the SDK runs the lifecycle from
 * docs/02-bot-contract.md section 3: migrations, fetch config, connect,
 * register commands, become ok; graceful exit within 10 s on SIGTERM or
 * POST /v1/shutdown.
 */
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { ConfigStore, type ConfigAccessor, type ConfigSnapshot } from './config.js';
import { Database, type Sql } from './database.js';
import { DiscordRuntime, isChatInputCommand, type CommandDefinition } from './discord.js';
import { readEnv, type BotEnv } from './env.js';
import { HealthTracker } from './health.js';
import { createLogger, type Logger } from './logger.js';
import { loadManifest, PRIVILEGED_INTENTS } from './manifest.js';
import { fetchConfig } from './platform-client.js';
import { startProtocolServer, type RunningProtocolServer } from './protocol-server.js';
import {
  CONTRACT_TEST_TOKEN,
  type BotManifest,
  type ConfigDocument,
  type Health,
} from './protocol.js';
import { Scheduler } from './scheduler.js';

export interface BotContext<C extends object> {
  botId: string;
  logger: Logger;
  config: ConfigAccessor<C>;
  /** Null when the bot has no DATABASE_URL. */
  sql: Sql | null;
  manifest: BotManifest;
}

export type CommandHandler<C extends object> = (
  interaction: ChatInputCommandInteraction,
  ctx: BotContext<C>,
) => Promise<void>;

export interface BotJob<C extends object> {
  name: string;
  everyMs: number;
  run: (ctx: BotContext<C>) => Promise<void> | void;
}

export interface DefineBotOptions<C extends object> {
  /** Folder holding bot.manifest.json and migrations/. Usually `new URL('..', import.meta.url)`. */
  rootDir: string | URL;
  /** Slash commands to register. Receives the global config so choices can derive from it. */
  commands?: (config: Readonly<C>) => readonly CommandDefinition[];
  /** Keyed by command name. */
  handlers?: Record<string, CommandHandler<C>>;
  jobs?: readonly BotJob<C>[];
  onReady?: (ctx: BotContext<C>) => Promise<void> | void;
  onConfigChange?: (
    previous: ConfigSnapshot<C>,
    next: ConfigSnapshot<C>,
    ctx: BotContext<C>,
  ) => Promise<void> | void;
  /** Overrides for tests. */
  env?: NodeJS.ProcessEnv;
  exit?: (code: number) => void;
}

export interface Bot {
  start(): Promise<void>;
  /** Graceful shutdown. Idempotent. Does not exit the process. */
  stop(): Promise<void>;
  health(): Health;
}

const CONFIG_FETCH_WINDOW_MS = 60_000;
const CONTRACT_TEST_FETCH_WINDOW_MS = 3_000;
const SHUTDOWN_DEADLINE_MS = 8_000;
const DB_PING_INTERVAL_MS = 15_000;

function resolveDir(rootDir: string | URL): string {
  return typeof rootDir === 'string' ? rootDir : fileURLToPath(rootDir);
}

export function defineBot<C extends object = ConfigDocument>(options: DefineBotOptions<C>): Bot {
  const exit = options.exit ?? ((code: number) => process.exit(code));
  const rootDir = resolveDir(options.rootDir);

  let env: BotEnv;
  let logger: Logger;
  let manifest: BotManifest;
  let store: ConfigStore<C>;
  let discord: DiscordRuntime;
  let database: Database | null = null;
  let server: RunningProtocolServer | null = null;
  let dbTimer: NodeJS.Timeout | null = null;
  const health = new HealthTracker();
  let scheduler: Scheduler;
  let stopping: Promise<void> | null = null;
  let ctx: BotContext<C>;

  function snapshotHealth(): Health {
    return health.snapshot(store.version, {
      connected: discord.connected,
      latencyMs: discord.latencyMs,
      guildCount: discord.guilds().length,
    });
  }

  async function registerCommands(): Promise<void> {
    if (!options.commands) return;
    await discord.setCommands(options.commands(store.global));
  }

  async function handleInteraction(
    interaction: Parameters<typeof isChatInputCommand>[0],
  ): Promise<void> {
    if (!isChatInputCommand(interaction)) return;
    if (health.stopping) return;
    const handler = options.handlers?.[interaction.commandName];
    const log = logger.child({
      command: interaction.commandName,
      guildId: interaction.guildId,
      userId: interaction.user.id,
      interactionId: interaction.id,
    });
    if (!handler) {
      log.warn('no handler for command');
      await interaction.reply({ content: 'Unknown command.', flags: MessageFlags.Ephemeral });
      return;
    }
    try {
      await handler(interaction, { ...ctx, logger: log });
    } catch (err) {
      log.error('command handler failed', { err });
      const content = 'Something went wrong.';
      try {
        if (interaction.deferred || interaction.replied) {
          await interaction.followUp({ content, flags: MessageFlags.Ephemeral });
        } else {
          await interaction.reply({ content, flags: MessageFlags.Ephemeral });
        }
      } catch {
        // Interaction already expired; nothing more to do.
      }
    }
  }

  async function stop(): Promise<void> {
    if (stopping) return stopping;
    stopping = (async () => {
      health.markStopping();
      logger.info('shutting down');
      scheduler.stop();
      if (dbTimer) clearInterval(dbTimer);
      await discord.destroy().catch((err: unknown) => {
        logger.warn('gateway disconnect failed', { err });
      });
      await database?.close().catch((err: unknown) => {
        logger.warn('database close failed', { err });
      });
      await server?.close().catch((err: unknown) => {
        logger.warn('protocol server close failed', { err });
      });
      logger.info('stopped');
    })();
    return stopping;
  }

  function shutdownAndExit(reason: string): void {
    if (stopping) return;
    logger.info('shutdown requested', { reason });
    const deadline = setTimeout(() => {
      logger.warn('shutdown deadline reached, exiting anyway');
      exit(0);
    }, SHUTDOWN_DEADLINE_MS);
    deadline.unref();
    void stop().then(
      () => {
        clearTimeout(deadline);
        exit(0);
      },
      (err: unknown) => {
        logger.error('shutdown failed', { err });
        clearTimeout(deadline);
        exit(0);
      },
    );
  }

  async function start(): Promise<void> {
    env = readEnv(options.env);
    logger = createLogger({
      botId: env.botId,
      level: env.logLevel,
      redact: [env.discordToken, env.platformBotToken, env.databaseUrl ?? ''],
    });

    try {
      manifest = await loadManifest(join(rootDir, 'bot.manifest.json'));
    } catch (err) {
      logger.error('manifest invalid', { err });
      throw err;
    }
    if (manifest.id !== env.botId) {
      const err = new Error(`BOT_ID "${env.botId}" does not match manifest id "${manifest.id}"`);
      logger.error(err.message);
      throw err;
    }
    for (const intent of manifest.discord.intents) {
      if (PRIVILEGED_INTENTS.has(intent)) {
        logger.warn('privileged intent declared, enable it in the developer portal too', {
          intent,
        });
      }
    }

    store = new ConfigStore<C>(manifest.configSchema);
    scheduler = new Scheduler(logger);
    const offline = env.discordToken === CONTRACT_TEST_TOKEN;
    discord = new DiscordRuntime({
      token: env.discordToken,
      applicationId: env.discordApplicationId,
      intents: manifest.discord.intents,
      logger,
      offline,
    });

    ctx = {
      botId: env.botId,
      logger,
      config: store,
      sql: null,
      manifest,
    };

    // 1. Protocol server first, so health answers "starting" during the rest.
    server = await startProtocolServer({
      token: env.platformBotToken,
      port: env.protocolPort,
      logger,
      handlers: {
        manifest: () => manifest,
        health: snapshotHealth,
        guilds: () => ({ guilds: discord.guilds() }),
        pushConfig: async (body) => {
          const result = store.validate(body);
          if (!result.ok) {
            logger.warn('config rejected', { reasons: result.reasons });
            return { status: 422, body: { error: 'config rejected', reasons: result.reasons } };
          }
          await store.apply(result.payload);
          health.setCheck('config', 'ok');
          logger.info('config applied', { version: result.payload.version });
          return { status: 200, body: { appliedVersion: result.payload.version } };
        },
        shutdown: () => {
          shutdownAndExit('POST /v1/shutdown');
        },
      },
    });
    logger.info('protocol server listening', { port: server.port });

    // 2. Migrations. Failure here is fatal: a bot must not run on an unknown schema.
    if (env.databaseUrl) {
      database = Database.open(env.databaseUrl, logger);
      const applied = await database.migrate(join(rootDir, 'migrations'));
      logger.info('migrations checked', { applied: applied.length });
      ctx.sql = database.sql;
      health.setCheck('database', 'ok');
      const db = database;
      dbTimer = setInterval(() => {
        void db.ping().then((ok) => {
          health.setCheck('database', ok ? 'ok' : 'fail');
        });
      }, DB_PING_INTERVAL_MS);
      dbTimer.unref();
    }

    // 3. Configuration from the control plane, or schema defaults.
    const fetched = await fetchConfig({
      platformUrl: env.platformUrl,
      botId: env.botId,
      token: env.platformBotToken,
      logger,
      windowMs: offline ? CONTRACT_TEST_FETCH_WINDOW_MS : CONFIG_FETCH_WINDOW_MS,
    });
    if (fetched.ok) {
      const result = store.validate(fetched.payload);
      if (result.ok) {
        await store.apply(result.payload);
        health.setCheck('config', 'ok');
        logger.info('config fetched', { version: result.payload.version });
      } else {
        health.setCheck('config', 'fail');
        logger.error('fetched config is invalid, running on defaults', { reasons: result.reasons });
      }
    } else {
      health.setCheck('config', 'fail');
      logger.warn('running on schema defaults', { reason: fetched.reason });
    }

    // 4. React to later config changes.
    store.onChange(async (previous, next) => {
      await registerCommands();
      if (options.onConfigChange) await options.onConfigChange(previous, next, ctx);
    });

    // 5. Gateway, then commands.
    discord.onInteraction(handleInteraction);
    await discord.connect();
    await registerCommands();

    // 6. Jobs.
    for (const job of options.jobs ?? []) {
      scheduler.add({ name: job.name, everyMs: job.everyMs, run: () => job.run(ctx) });
    }
    scheduler.start();

    if (options.onReady) await options.onReady(ctx);
    health.markRunning();
    logger.info('bot started', { status: snapshotHealth().status, offline });

    process.once('SIGTERM', () => {
      shutdownAndExit('SIGTERM');
    });
    process.once('SIGINT', () => {
      shutdownAndExit('SIGINT');
    });
  }

  return {
    start: async () => {
      try {
        await start();
      } catch (err) {
        // Crash on unrecoverable errors; the platform restarts and alerts.
        if (server) await server.close().catch(() => undefined);
        await database?.close().catch(() => undefined);
        process.stderr.write(`fatal: ${err instanceof Error ? err.message : String(err)}\n`);
        exit(1);
        throw err;
      }
    },
    stop,
    health: snapshotHealth,
  };
}
