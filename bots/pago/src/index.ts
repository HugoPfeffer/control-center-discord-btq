import { defineBot, MessageFlags } from '@platform/sdk';
import { buildCommands } from './commands.js';
import type { BotConfig } from './config.generated.js';
import { handleRanking, handleStats, createImageDeps } from './images.js';
import { runPago } from './pago.js';
import { createCheckinStore } from './store.js';
import { warmRenderer } from './render/warm.js';
import { TurnQueue } from './turns.js';

// Module level: the cooldowns, avatar cache and render queue outlive each interaction.
const imageDeps = createImageDeps();
// Module level: the /pago calls of one member run one at a time, because pricing reads earlier rows.
const pagoTurns = new TurnQueue();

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
      // Taken synchronously, before any await, so the calls of this member are
      // delivered in the order they arrived. Released in the finally below.
      const turn = pagoTurns.take(`${guildId}:${interaction.user.id}`);
      try {
        // Two queries sit between the command and its answer; deferring keeps
        // the interaction alive past Discord's three-second limit.
        await interaction.deferReply();
        // The member's earlier call must have inserted its row before this one prices.
        await turn.previous;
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
        if (!result.counted) {
          // A repeat is private: the public placeholder goes, then the fixed text
          // follows as an ephemeral message. A failure is logged, never rethrown.
          try {
            await interaction.deleteReply();
          } catch (err) {
            ctx.logger.error('pago could not delete its placeholder', { err });
          }
          try {
            await interaction.followUp({
              content: result.content,
              flags: MessageFlags.Ephemeral,
              allowedMentions: { parse: [] },
            });
          } catch (err) {
            ctx.logger.error('pago repeat reply failed', { err });
          }
          return;
        }
        await interaction.editReply({
          // The fixed points lines (ranking.ts) above the guild's embed (pago-embed.ts).
          content: result.content,
          embeds: [result.embed],
          // The names are there to be read, not to notify anyone.
          allowedMentions: { parse: [] },
        });
        if (result.privateContent !== '') {
          // Only the member sees the follow-up. A failure here must not undo the
          // public reply, so it is logged and dropped.
          try {
            await interaction.followUp({
              content: result.privateContent,
              flags: MessageFlags.Ephemeral,
              allowedMentions: { parse: [] },
            });
          } catch (err) {
            ctx.logger.warn('pago follow-up not sent', { err });
          }
        }
      } finally {
        turn.release();
      }
    },
    stats: (interaction, ctx) => handleStats(interaction, ctx, imageDeps),
    ranking: (interaction, ctx) => handleRanking(interaction, ctx, imageDeps),
  },
});

await bot.start();
