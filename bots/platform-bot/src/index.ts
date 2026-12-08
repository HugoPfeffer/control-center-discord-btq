import { defineBot, MessageFlags, SlashCommandBuilder } from '@platform/sdk';
import type { BotConfig } from './config.generated.js';
import { buildHelpMessage } from './help.js';

const bot = defineBot<BotConfig>({
  rootDir: new URL('..', import.meta.url),
  commands: () => [
    new SlashCommandBuilder()
      .setName('help')
      .setDescription("How this server's bots are managed and where the dashboard is"),
  ],
  handlers: {
    help: async (interaction, ctx) => {
      const { helpText, dashboardUrl } = ctx.config.forGuild(interaction.guildId);
      await interaction.reply({
        content: buildHelpMessage({ helpText, dashboardUrl }),
        flags: MessageFlags.Ephemeral,
      });
    },
  },
});

await bot.start();
