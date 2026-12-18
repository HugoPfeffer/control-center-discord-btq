import { defineBot } from '@platform/sdk';
import { buildCommands } from './commands.js';
import type { BotConfig } from './config.generated.js';
import { createActivityService } from './activity.js';
import { handleLeaderboard, handleProfile, createImageDeps } from './images.js';
import { help } from './help.js';
import { warmBebuRenderer } from './render/index.js';

// Module level: the activity service, cooldowns and render queue outlive each interaction.
const activity = createActivityService();
const imageDeps = createImageDeps();

const bot = defineBot<BotConfig>({
  rootDir: new URL('..', import.meta.url),
  onReady: (ctx) => warmBebuRenderer(ctx.logger),
  commands: () => buildCommands(),
  handlers: {
    'btq-leaderboard': (interaction, ctx) => handleLeaderboard(interaction, ctx, imageDeps),
    'btq-profile': (interaction, ctx) => handleProfile(interaction, ctx, imageDeps),
    'btq-help': (interaction, ctx) => help(interaction, ctx),
  },
  events: {
    clientReady: (ctx, client) => activity.onReady(ctx, client),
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
  jobs: [{ name: 'voice-checkpoint', everyMs: 60_000, run: (ctx) => activity.checkpoint(ctx) }],
  onShutdown: (ctx) => activity.flushAll(ctx),
});

await bot.start();
