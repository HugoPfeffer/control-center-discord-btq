/** The slash commands pago registers in each guild. Apart from index.ts so a test can build them. */
import { SlashCommandBuilder, type CommandDefinition } from '@platform/sdk';

/**
 * Members' commands only. Everything an operator does to pago (seasons,
 * adjustments, texts, rules) is configuration, edited in the Control Center.
 */
export function buildCommands(): CommandDefinition[] {
  return [
    new SlashCommandBuilder()
      .setName('pago')
      .setDescription('Marca o treino de hoje e mostra o ranking do servidor'),
    new SlashCommandBuilder()
      .setName('stats')
      .setDescription('Mostra o seu cartão da temporada: posição, treinos, semana e conquistas'),
    new SlashCommandBuilder()
      .setName('ranking')
      .setDescription('Mostra o ranking da temporada em imagem'),
  ];
}
