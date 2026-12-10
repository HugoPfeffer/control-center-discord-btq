import { defineBot, MessageFlags } from '@platform/sdk';
import { buildCommands } from './commands.js';
import type { BotConfig } from './config.generated.js';
import { handleRanking, handleStats, createImageDeps } from './images.js';
import { runPago } from './pago.js';
import { createCheckinStore } from './store.js';
import { warmRenderer } from './render/warm.js';

// Module level: the cooldowns, avatar cache and render queue outlive each interaction.
const imageDeps = createImageDeps();

const bot = defineBot<BotConfig>({
  rootDir: new URL('..', import.meta.url),
  onReady: (ctx) => warmRenderer(ctx.logger),
  commands: () => buildCommands(),
  handlers: {
    pago: async (interaction, ctx) => {
      const { guildId } = interaction;
      if (guildId === null) {
        await interaction.reply({
          content: 'Use este comando dentro de um servidor.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      if (ctx.sql === null) {
        ctx.logger.error('pago has no database, check-in not recorded');
        await interaction.reply({
          content: 'O ranking está indisponível no momento.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      if (ctx.config.version === null) {
        // Running on schema defaults: the season the operator set is unknown,
        // and a check-in filed under season 1 could not be moved afterwards.
        ctx.logger.warn('pago has no configuration yet, check-in not recorded');
        await interaction.reply({
          content: 'O ranking está indisponível no momento.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      // Two queries sit between the command and its answer; deferring keeps
      // the interaction alive past Discord's three-second limit.
      await interaction.deferReply();
      const settings = ctx.config.forGuild(guildId);
      const result = await runPago({
        store: createCheckinStore(ctx.sql),
        guildId,
        userId: interaction.user.id,
        // When the member sent the command, not when the defer came back: a
        // /pago one second before the day turns belongs to the day it was sent on.
        now: interaction.createdAt,
        settings,
      });
      ctx.logger.info('pago handled', {
        counted: result.counted,
        day: result.day,
        season: result.season,
      });
      await interaction.editReply({
        content: result.content,
        // The API embed as built by ranking.ts; discord.js takes it as it is.
        embeds: [result.embed],
        // The names are there to be read, not to notify anyone.
        allowedMentions: { parse: [] },
      });
    },
    stats: (interaction, ctx) => handleStats(interaction, ctx, imageDeps),
    ranking: (interaction, ctx) => handleRanking(interaction, ctx, imageDeps),
  },
});

await bot.start();
