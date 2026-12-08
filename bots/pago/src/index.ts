import { defineBot, EmbedBuilder, MessageFlags, SlashCommandBuilder } from '@platform/sdk';
import type { BotConfig } from './config.generated.js';
import { runPago } from './pago.js';
import { createCheckinStore } from './store.js';

const EMBED_COLOR = 0x2ecc71;

const bot = defineBot<BotConfig>({
  rootDir: new URL('..', import.meta.url),
  commands: () => [
    new SlashCommandBuilder()
      .setName('pago')
      .setDescription('Marca o treino de hoje e mostra o ranking do servidor'),
  ],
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
      // Two queries sit between the command and its answer; deferring keeps
      // the interaction alive past Discord's three-second limit.
      await interaction.deferReply();
      const { timezone } = ctx.config.forGuild(guildId);
      const result = await runPago({
        store: createCheckinStore(ctx.sql),
        guildId,
        userId: interaction.user.id,
        // When the member sent the command, not when the defer came back: a
        // /pago at 23:59:59 belongs to the day it was sent on.
        now: interaction.createdAt,
        timeZone: timezone,
      });
      ctx.logger.info('pago handled', { counted: result.counted, day: result.day });
      await interaction.editReply({
        content: result.content,
        embeds: [
          new EmbedBuilder()
            .setColor(EMBED_COLOR)
            .setTitle(result.embed.title)
            .setDescription(result.embed.description)
            .setFooter({ text: result.embed.footer }),
        ],
        // The names are there to be read, not to notify anyone.
        allowedMentions: { parse: [] },
      });
    },
  },
});

await bot.start();
