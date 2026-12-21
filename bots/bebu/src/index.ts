import { defineBot, type BotContext, type Client, type Sql } from '@platform/sdk';
import { buildCommands } from './commands.js';
import type { BotConfig } from './config.generated.js';
import { createActivityService } from './activity.js';
import { handleLeaderboard, handleProfile, createImageDeps } from './images.js';
import { help } from './help.js';
import { warmBebuRenderer } from './render/index.js';
import { createPgStore } from './store.js';
import { createDiscordVoicePort, logVoiceStartup } from './fechando/voice.js';
import { snapshotGuild } from './fechando/snapshot.js';
import {
  createRunSet,
  runFechandoBar,
  startDueRuns,
  startTestRuns,
  type FechandoDeps,
  type RunRequest,
} from './fechando/routine.js';

// Module level: the activity service, cooldowns, render queue and Fechando Bar runs outlive each interaction.
const activity = createActivityService();
const imageDeps = createImageDeps();
const fechandoRuns = createRunSet();
/** How long onStopping waits for aborted Fechando Bar runs to leave their channel (D-59, D-60). */
const FECHANDO_STOPPING_MS = 1_500;
let discordClient: Client | undefined;

function guildIds(client: Client): string[] {
  return [...client.guilds.cache.keys()];
}

/** The routine's dependencies, for one run. The store needs the database; the voice port the gateway client. */
function fechandoDeps(ctx: BotContext<BotConfig>, client: Client, sql: Sql): FechandoDeps {
  return {
    settings: (guildId) => ctx.config.forGuild(guildId),
    snapshot: (guildId) => {
      const guild = client.guilds.cache.get(guildId);
      return guild ? snapshotGuild(guild) : undefined;
    },
    store: createPgStore(sql),
    fetchMedia: (url, signal) => ctx.media.fetch(url, { signal }),
    voice: createDiscordVoicePort(client, ctx.logger),
    now: () => new Date(),
    random: Math.random,
    logger: ctx.logger,
  };
}

/** Starts one run detached and tracked. Without a database or a client, nothing starts. */
function startRun(ctx: BotContext<BotConfig>, guildId: string, request: RunRequest): void {
  const client = discordClient;
  const sql = ctx.sql;
  if (!client || !sql) return;
  const deps = fechandoDeps(ctx, client, sql);
  fechandoRuns.start((signal) => runFechandoBar(deps, guildId, request, signal));
}

/**
 * The 30 s job: starts the scheduled runs that are due and claimed. While the gateway is down a
 * join cannot work, so nothing is claimed; a later tick inside the 5-minute window still can.
 */
async function fechandoTick(ctx: BotContext<BotConfig>): Promise<void> {
  const client = discordClient;
  const sql = ctx.sql;
  if (!client || !sql || activity.isGatewayDown()) return;
  const store = createPgStore(sql);
  await startDueRuns({
    guildIds: () => guildIds(client),
    settings: (guildId) => ctx.config.forGuild(guildId),
    claim: (guildId, date) => store.claimScheduledRun(guildId, date),
    start: (guildId, request) => {
      startRun(ctx, guildId, request);
    },
    now: () => new Date(),
    logger: ctx.logger,
  });
}

const bot = defineBot<BotConfig>({
  rootDir: new URL('..', import.meta.url),
  onReady: async (ctx) => {
    await logVoiceStartup(ctx.logger);
    return warmBebuRenderer(ctx.logger);
  },
  commands: () => buildCommands(),
  handlers: {
    'btq-leaderboard': (interaction, ctx) => handleLeaderboard(interaction, ctx, imageDeps),
    'btq-profile': (interaction, ctx) => handleProfile(interaction, ctx, imageDeps),
    'btq-help': (interaction, ctx) => help(interaction, ctx),
  },
  events: {
    clientReady: (ctx, client) => {
      discordClient = client;
      return activity.onReady(ctx, client);
    },
    voiceStateUpdate: (ctx, before, after) => activity.onVoiceState(ctx, before, after),
    messageCreate: (ctx, message) => activity.onMessage(ctx, message),
    shardReady: (ctx) => activity.reconcileLive(ctx),
    shardResume: (ctx) => activity.reconcileLive(ctx),
    shardDisconnect: () => {
      activity.onGatewayDown();
    },
    shardReconnecting: () => {
      activity.onGatewayDown();
    },
  },
  jobs: [
    { name: 'voice-checkpoint', everyMs: 60_000, run: (ctx) => activity.checkpoint(ctx) },
    { name: 'fechando-bar', everyMs: 30_000, run: (ctx) => fechandoTick(ctx) },
  ],
  // A test run is a live config push whose resolved value changed (R1). Startup never gets here.
  onConfigChange: (previous, next, ctx) => {
    const client = discordClient;
    if (!client) return;
    startTestRuns(previous, next, guildIds(client), {
      timezone: (guildId) => ctx.config.forGuild(guildId).timezone,
      now: () => new Date(),
      start: (guildId, request) => {
        startRun(ctx, guildId, request);
      },
    });
  },
  // Runs stop while the gateway is still up, so each run's leave reaches Discord (D-60).
  onStopping: async (ctx) => {
    fechandoRuns.abortAll();
    if (!(await fechandoRuns.settle(FECHANDO_STOPPING_MS))) {
      ctx.logger.warn('fechando bar runs still running at shutdown');
    }
  },
  onShutdown: (ctx) => activity.flushAll(ctx),
});

await bot.start();
