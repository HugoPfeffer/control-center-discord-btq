/**
 * /btq-help: an ephemeral embed with what bebu counts, the three commands and
 * the Control Center address when the operator set one (docs/17, Commands).
 * No settings are shown here: they are configuration (rule 12).
 */
import { MessageFlags } from '@platform/sdk';
import {
  controlCenterLine,
  HELP_DESCRIPTION,
  HELP_FIELDS,
  HELP_TITLE,
  BRAND_COLOR,
  type EmbedData,
} from './replies.js';

/** The reply the help command needs. The real interaction satisfies it. */
export interface HelpInteraction {
  reply(options: {
    embeds: EmbedData[];
    flags: number;
    allowedMentions: { parse: never[] };
  }): Promise<unknown>;
}

/** The global configuration the help text reads. */
export interface HelpContext {
  readonly config: { readonly global: { readonly controlCenterUrl: string } };
}

/** The help embed for a given Control Center address; empty means no link. */
export function helpEmbed(controlCenterUrl: string): EmbedData {
  const description =
    controlCenterUrl === ''
      ? HELP_DESCRIPTION
      : `${HELP_DESCRIPTION}\n\n${controlCenterLine(controlCenterUrl)}`;
  return {
    title: HELP_TITLE,
    description,
    color: BRAND_COLOR,
    fields: HELP_FIELDS.map((field) => ({ name: field.name, value: field.value, inline: false })),
  };
}

/** `/btq-help` handler: one ephemeral embed. No database, no render. */
export async function help(interaction: HelpInteraction, ctx: HelpContext): Promise<void> {
  await interaction.reply({
    embeds: [helpEmbed(ctx.config.global.controlCenterUrl)],
    flags: MessageFlags.Ephemeral,
    allowedMentions: { parse: [] },
  });
}
