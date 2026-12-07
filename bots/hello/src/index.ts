import { defineBot, SlashCommandBuilder } from '@platform/sdk';
import type { BotConfig } from './config.generated.js';
import { greet } from './greet.js';

const bot = defineBot<BotConfig>({
  rootDir: new URL('..', import.meta.url),
  commands: () => [new SlashCommandBuilder().setName('hello').setDescription('Say hello')],
  handlers: {
    hello: async (interaction, ctx) => {
      const { greeting } = ctx.config.forGuild(interaction.guildId);
      await interaction.reply(greet(greeting, interaction.user.displayName));
    },
  },
});

await bot.start();
