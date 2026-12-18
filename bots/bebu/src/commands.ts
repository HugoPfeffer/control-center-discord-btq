/** The slash commands bebu registers in each guild. Apart from index.ts so a test can build them. */
import { SlashCommandBuilder, type CommandDefinition } from '@platform/sdk';

/**
 * Members' commands only. Settings (rankBy, cooldown, timezone, the Control
 * Center address) are configuration, edited in the Control Center (rule 12).
 * No default_member_permissions: every member may use them.
 */
export function buildCommands(): CommandDefinition[] {
  return [
    new SlashCommandBuilder()
      .setName('btq-leaderboard')
      .setDescription('Mostra o ranking do servidor em imagem'),
    new SlashCommandBuilder()
      .setName('btq-profile')
      .setDescription('Mostra o cartão de um membro: posição, voz e mensagens')
      .addUserOption((option) =>
        option
          .setName('membro')
          .setDescription('Membro a mostrar. Sem ele, mostra o seu cartão')
          .setRequired(false),
      ),
    new SlashCommandBuilder()
      .setName('btq-help')
      .setDescription('Explica o que o bebu conta e os comandos'),
  ];
}
