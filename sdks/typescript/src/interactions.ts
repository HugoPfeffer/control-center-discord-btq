/**
 * Routes a chat-input command to its handler. Replies ephemerally when there is
 * no handler, and when a handler throws. Kept apart from bot.ts so it can be
 * tested with fake interactions.
 */
import { MessageFlags, type Interaction } from 'discord.js';
import type { BotContext, CommandHandler } from './bot.js';
import { isChatInputCommand } from './discord.js';
import type { Logger } from './logger.js';

export interface DispatchDeps<C extends object> {
  handlers: Record<string, CommandHandler<C>> | undefined;
  ctx: BotContext<C>;
  logger: Logger;
  /** Checked per interaction; while true, nothing is dispatched. */
  stopping: () => boolean;
}

export async function dispatchCommand<C extends object>(
  interaction: Interaction,
  deps: DispatchDeps<C>,
): Promise<void> {
  if (!isChatInputCommand(interaction)) return;
  if (deps.stopping()) return;
  const handler = deps.handlers?.[interaction.commandName];
  const log = deps.logger.child({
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
    await handler(interaction, { ...deps.ctx, logger: log });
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
