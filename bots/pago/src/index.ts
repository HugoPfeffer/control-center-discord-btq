import {
  defineBot,
  EmbedBuilder,
  MessageFlags,
  type ChatInputCommandInteraction,
} from '@platform/sdk';
import { isDeleteTarget, isPrivate, rejectAdmin, runAdmin, type AdminCommand } from './admin.js';
import { buildCommands } from './commands.js';
import type { BotConfig } from './config.generated.js';
import { runPago } from './pago.js';
import { embedColorValue } from './ranking.js';
import { createCheckinStore } from './store.js';

/** The subcommand and its options as the plain value `runAdmin` takes. Null for a subcommand this build does not know. */
function readAdminCommand(interaction: ChatInputCommandInteraction): AdminCommand | null {
  const { options } = interaction;
  switch (options.getSubcommand()) {
    case 'nova-temporada':
      return { kind: 'nova-temporada' };
    case 'temporadas':
      return { kind: 'temporadas' };
    case 'ajustar':
      return {
        kind: 'ajustar',
        userId: options.getUser('membro', true).id,
        points: options.getInteger('pontos', true),
        reason: options.getString('motivo') ?? '',
      };
    case 'desfazer':
      return { kind: 'desfazer', userId: options.getUser('membro', true).id };
    case 'apagar': {
      const target = options.getString('alvo', true);
      // A target this build does not know deletes nothing.
      if (!isDeleteTarget(target)) return null;
      return { kind: 'apagar', target, confirmation: options.getString('confirmar', true) };
    }
    default:
      return null;
  }
}

const bot = defineBot<BotConfig>({
  rootDir: new URL('..', import.meta.url),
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
      const embed = new EmbedBuilder()
        .setColor(embedColorValue(settings.embedColor))
        .setTitle(result.embed.title)
        .setDescription(result.embed.description);
      if (result.embed.footer !== '') embed.setFooter({ text: result.embed.footer });
      await interaction.editReply({
        content: result.content,
        embeds: [embed],
        // The names are there to be read, not to notify anyone.
        allowedMentions: { parse: [] },
      });
    },

    'pago-admin': async (interaction, ctx) => {
      const { guildId } = interaction;
      if (guildId === null) {
        await interaction.reply({
          content: 'Use este comando dentro de um servidor.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      if (ctx.sql === null) {
        ctx.logger.error('pago has no database, admin command not run');
        await interaction.reply({
          content: 'O ranking está indisponível no momento.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      const command = readAdminCommand(interaction);
      const rejection = command === null ? 'Comando desconhecido.' : rejectAdmin(command);
      if (command === null || rejection !== null) {
        await interaction.reply({
          content: rejection ?? 'Comando desconhecido.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      // Whether the answer is private has to be decided here, before the
      // database says how the command went.
      await interaction.deferReply(isPrivate(command) ? { flags: MessageFlags.Ephemeral } : {});
      const content = await runAdmin(command, {
        store: createCheckinStore(ctx.sql),
        guildId,
        actorId: interaction.user.id,
        now: interaction.createdAt,
        settings: ctx.config.forGuild(guildId),
      });
      // The reason of an adjustment is free text and stays out of the log.
      ctx.logger.info('pago-admin handled', {
        action: command.kind,
        ...('userId' in command ? { targetUserId: command.userId } : {}),
        ...(command.kind === 'ajustar' ? { points: command.points } : {}),
        ...(command.kind === 'apagar' ? { target: command.target } : {}),
      });
      await interaction.editReply({ content, allowedMentions: { parse: [] } });
    },
  },
});

await bot.start();
