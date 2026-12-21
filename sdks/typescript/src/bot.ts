/**
 * The orchestrator. Bot authors call defineBot() with their manifest folder,
 * command builders, handlers and jobs; the SDK runs the lifecycle from
 * docs/02-bot-contract.md section 3: migrations, fetch config, connect,
 * register commands, become ok; graceful exit within 10 s on SIGTERM or
 * POST /v1/shutdown.
 */
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import type { ChatInputCommandInteraction, ClientEvents, Interaction } from 'discord.js';
import {
  ConfigStore,
  type ConfigAccessor,
  type ConfigSnapshot,
  type ValidationResult,
} from './config.js';
import { Database, type Sql } from './database.js';
import { DiscordRuntime, type CommandDefinition } from './discord.js';
import { readEnv, type BotEnv } from './env.js';
import { dispatchCommand } from './interactions.js';
import { HealthTracker } from './health.js';
import { createLogger, type Logger } from './logger.js';
import { loadManifest, PRIVILEGED_INTENTS } from './manifest.js';
import { createMediaFetcher, type MediaFetcher } from './media.js';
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
  /** Files the Control Center uploaded, such as audio clips (D-58). */
  media: MediaFetcher;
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

/**
 * Gateway event listeners, keyed by discord.js event name. Each receives the
 * bot context before the event's own arguments. Attached before connect(), so
 * clientReady and early events are not missed.
 */
export type GatewayEvents<C extends object> = {
  [E in keyof ClientEvents]?: (
    ctx: BotContext<C>,
    ...args: ClientEvents[E]
  ) => Promise<void> | void;
};

export interface DefineBotOptions<C extends object> {
  /** Folder holding bot.manifest.json and migrations/. Usually `new URL('..', import.meta.url)`. */
  rootDir: string | URL;
  /** Slash commands to register. Receives the global config so choices can derive from it. */
  commands?: (config: Readonly<C>) => readonly CommandDefinition[];
  /** Keyed by command name. */
  handlers?: Record<string, CommandHandler<C>>;
  jobs?: readonly BotJob<C>[];
  events?: GatewayEvents<C>;
  onReady?: (ctx: BotContext<C>) => Promise<void> | void;
  /**
   * Runs first in stop(), while the gateway and the scheduler still run, so the bot can end
   * work that needs the gateway (leave a voice channel). Waits at most 2 s (D-60).
   */
  onStopping?: (ctx: BotContext<C>) => Promise<void> | void;
  /**
   * Runs during stop(), after the gateway is closed (no more events) and
   * before the database closes, so the bot can flush state. Waits at most 5 s.
   */
  onShutdown?: (ctx: BotContext<C>) => Promise<void> | void;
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
const ON_SHUTDOWN_TIMEOUT_MS = 5_000;
const ON_STOPPING_TIMEOUT_MS = 2_000;

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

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
  let exitRequested = false;
  let pendingExitCode = 0;
  let ctx: BotContext<C>;

  function snapshotHealth(): Health {
    return health.snapshot(store.version, {
      connected: discord.connected,
      latencyMs: discord.latencyMs,
      guildCount: discord.guilds().length,
    });
  }

  /** Runs a stop hook, logging `<name> failed` or `<name> timed out` and giving up after timeoutMs. */
  async function runStopHook(
    name: 'onStopping' | 'onShutdown',
    hook: ((ctx: BotContext<C>) => Promise<void> | void) | undefined,
    timeoutMs: number,
  ): Promise<void> {
    if (!hook) return;
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => {
        resolve('timeout');
      }, timeoutMs);
    });
    const finished = Promise.resolve()
      .then(() => hook(ctx))
      .then(
        () => 'done' as const,
        (err: unknown) => {
          logger.error(`${name} failed`, { err });
          return 'done' as const;
        },
      );
    const outcome = await Promise.race([finished, timeout]);
    clearTimeout(timer);
    if (outcome === 'timeout') {
      logger.warn(`${name} timed out`, { timeoutMs });
    }
  }

  async function registerCommands(): Promise<void> {
    // Without a commands option the empty set is registered, which clears
    // commands an older version of the bot left in each guild.
    await discord.setCommands(options.commands ? options.commands(store.global) : []);
  }

  /** Builds the command set for a configuration without registering it. Throws if a definition is invalid. */
  function buildCommands(global: ConfigDocument): void {
    const commands = options.commands?.(global as unknown as Readonly<C>) ?? [];
    for (const command of commands) command.toJSON();
  }

  /**
   * Validates a payload and also checks that its command definitions build, so
   * a payload the bot cannot turn into commands is rejected before the swap.
   */
  function checkPayload(body: unknown): ValidationResult {
    const result = store.validate(body);
    if (!result.ok) return result;
    try {
      buildCommands(result.payload.global);
      return result;
    } catch (err) {
      return {
        ok: false,
        reasons: [{ path: '/global', message: `command definitions: ${errorMessage(err)}` }],
      };
    }
  }

  async function handleInteraction(interaction: Interaction): Promise<void> {
    await dispatchCommand(interaction, {
      handlers: options.handlers,
      ctx,
      logger,
      stopping: () => health.stopping,
    });
  }

  const onSigterm = (): void => {
    shutdownAndExit('SIGTERM');
  };
  const onSigint = (): void => {
    shutdownAndExit('SIGINT');
  };

  function installSignalHandlers(): void {
    process.on('SIGTERM', onSigterm);
    process.on('SIGINT', onSigint);
  }

  function removeSignalHandlers(): void {
    process.off('SIGTERM', onSigterm);
    process.off('SIGINT', onSigint);
  }

  async function stop(): Promise<void> {
    if (stopping) return stopping;
    stopping = (async () => {
      health.markStopping();
      // Signal handlers stay installed until the stop has finished, so a
      // SIGTERM during cleanup reaches shutdownAndExit and is ignored there
      // (exitRequested) instead of killing the process by signal.
      logger.info('shutting down');
      // Before the scheduler and the gateway stop, so the bot can still use the gateway (D-60).
      await runStopHook('onStopping', options.onStopping, ON_STOPPING_TIMEOUT_MS);
      await scheduler.stop();
      if (dbTimer) clearInterval(dbTimer);
      await discord.destroy().catch((err: unknown) => {
        logger.warn('gateway disconnect failed', { err });
      });
      await runStopHook('onShutdown', options.onShutdown, ON_SHUTDOWN_TIMEOUT_MS);
      await database?.close().catch((err: unknown) => {
        logger.warn('database close failed', { err });
      });
      await server?.close().catch((err: unknown) => {
        logger.warn('protocol server close failed', { err });
      });
      removeSignalHandlers();
      logger.info('stopped');
    })();
    return stopping;
  }

  /**
   * Stops the bot and exits with exitCode. A fatal exit (1) requested while a
   * normal shutdown is already under way still ends with code 1.
   */
  function shutdownAndExit(reason: string, exitCode = 0): void {
    if (exitRequested) {
      if (exitCode !== 0) pendingExitCode = exitCode;
      return;
    }
    exitRequested = true;
    pendingExitCode = exitCode;
    logger.info('shutdown requested', { reason });
    const deadline = setTimeout(() => {
      logger.warn('shutdown deadline reached, exiting anyway');
      exit(pendingExitCode);
    }, SHUTDOWN_DEADLINE_MS);
    deadline.unref();
    void stop().then(
      () => {
        clearTimeout(deadline);
        exit(pendingExitCode);
      },
      (err: unknown) => {
        logger.error('shutdown failed', { err });
        clearTimeout(deadline);
        exit(pendingExitCode);
      },
    );
  }

  function attachGatewayEvents(): void {
    const events = options.events ?? {};
    for (const name of Object.keys(events) as (keyof ClientEvents)[]) {
      // Object.keys loses the per-event listener type; the GatewayEvents type
      // guarantees each value matches its event's arguments.
      const listener = events[name] as
        ((ctx: BotContext<C>, ...args: unknown[]) => Promise<void> | void) | undefined;
      if (listener === undefined) continue;
      discord.on(name, (...args: unknown[]) => listener(ctx, ...args));
    }
  }

  function onFatal(error: Error): void {
    logger.error(`fatal: ${error.message}`);
    shutdownAndExit('fatal', 1);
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
      media: createMediaFetcher({ platformUrl: env.platformUrl }),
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
          const result = checkPayload(body);
          if (!result.ok) {
            logger.warn('config rejected', { reasons: result.reasons });
            return { status: 422, body: { error: 'config rejected', reasons: result.reasons } };
          }
          // Listener failures are logged inside the listener, so the swap is
          // always answered with 200: the bot already runs this version.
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

    // Signals are handled from here on, so a stop during startup (config fetch
    // retries, gateway login) still exits 0 within the contract's 10 s.
    installSignalHandlers();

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
      const result = checkPayload(fetched.payload);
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
      try {
        await registerCommands();
      } catch (err) {
        logger.error('command registration failed', { err });
      }
      if (!options.onConfigChange) return;
      try {
        await options.onConfigChange(previous, next, ctx);
      } catch (err) {
        logger.error('onConfigChange failed', { err });
      }
    });

    // 5. Gateway listeners, then the gateway, then commands. Listeners go in
    // before connect() so that clientReady and early events reach them.
    discord.onInteraction(handleInteraction);
    discord.onFatal(onFatal);
    attachGatewayEvents();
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
  }

  return {
    start: async () => {
      try {
        await start();
      } catch (err) {
        if (exitRequested) {
          // A stop during startup makes the startup steps fail (the pool or the
          // gateway was closed under them). That is the stop, not a crash: wait
          // for it, and let shutdownAndExit exit with the requested code.
          logger.info('startup interrupted by shutdown', { err: errorMessage(err) });
          await stop().catch(() => undefined);
          return;
        }
        // Crash on unrecoverable errors; the platform restarts and alerts.
        removeSignalHandlers();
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
