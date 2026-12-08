/** The slash commands pago registers in each guild. Apart from index.ts so a test can build them. */
import { PermissionFlagsBits, SlashCommandBuilder, type CommandDefinition } from '@platform/sdk';
import { DELETE_CONFIRMATION, DELETE_TARGETS, MAX_ADJUSTMENT, type DeleteTarget } from './admin.js';

const DELETE_TARGET_NAMES: Record<DeleteTarget, string> = {
  atual: 'Temporada atual',
  anteriores: 'Temporadas anteriores',
};

export function buildCommands(): CommandDefinition[] {
  return [
    new SlashCommandBuilder()
      .setName('pago')
      .setDescription('Marca o treino de hoje e mostra o ranking do servidor'),
    new SlashCommandBuilder()
      .setName('pago-admin')
      .setDescription('Administra o ranking do /pago')
      // Discord hides the command from members without the permission; a
      // server owner can widen or narrow that under Integrations.
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
      .addSubcommand((sub) =>
        sub
          .setName('nova-temporada')
          .setDescription('Começa uma nova temporada: o ranking recomeça do zero e nada é apagado'),
      )
      .addSubcommand((sub) =>
        sub.setName('temporadas').setDescription('Lista as temporadas deste servidor'),
      )
      .addSubcommand((sub) =>
        sub
          .setName('ajustar')
          .setDescription('Soma ou tira pontos de um membro na temporada atual')
          .addUserOption((option) =>
            option.setName('membro').setDescription('Quem recebe o ajuste').setRequired(true),
          )
          .addIntegerOption((option) =>
            option
              .setName('pontos')
              .setDescription('Pontos a somar; use um número negativo para tirar')
              .setRequired(true)
              .setMinValue(-MAX_ADJUSTMENT)
              .setMaxValue(MAX_ADJUSTMENT),
          )
          .addStringOption((option) =>
            option.setName('motivo').setDescription('Por que o ajuste foi feito').setMaxLength(200),
          ),
      )
      .addSubcommand((sub) =>
        sub
          .setName('desfazer')
          .setDescription('Desfaz o check-in de hoje de um membro')
          .addUserOption((option) =>
            option
              .setName('membro')
              .setDescription('De quem é o check-in a desfazer')
              .setRequired(true),
          ),
      )
      .addSubcommand((sub) =>
        sub
          .setName('apagar')
          .setDescription('Apaga de vez os check-ins e ajustes de temporadas. Não tem volta')
          .addStringOption((option) =>
            option
              .setName('alvo')
              .setDescription('O que apagar')
              .setRequired(true)
              .addChoices(
                ...DELETE_TARGETS.map((value) => ({ name: DELETE_TARGET_NAMES[value], value })),
              ),
          )
          .addStringOption((option) =>
            option
              .setName('confirmar')
              .setDescription(`Escreva ${DELETE_CONFIRMATION} para confirmar`)
              .setRequired(true),
          ),
      ),
  ];
}
