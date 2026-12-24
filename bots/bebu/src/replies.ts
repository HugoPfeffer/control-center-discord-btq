/**
 * Every fixed pt-BR text bebu sends (docs/17-bebu-plan.md, Commands and Code).
 * Pure, so the tests assert the final strings. Names, totals and alt text are
 * replies only, never log fields (rule 8, contract section 3).
 */
import { relativeTimestamp } from './cooldown.js';
import type { FallbackReason } from './images.js';
import { escapeMarkdown } from './markdown.js';

/** Brand colour of the Botequeiros design (`brand` #e09a2b). */
export const BRAND_COLOR = 0xe09a2b;

/** Discord's limits: an alt text and an embed field are 1024 characters, an embed description 4096. */
export const ALT_LIMIT = 1024;
export const FIELD_LIMIT = 1024;
export const DESCRIPTION_LIMIT = 4096;

/** The two image commands, by the name members type. */
export type CommandKind = 'leaderboard' | 'profile';

export const COMMAND_NAME: Record<CommandKind, string> = {
  leaderboard: 'btq-leaderboard',
  profile: 'btq-profile',
};

/** The noun a fallback names: the leaderboard is a ranking, the profile a card. */
const NOUN: Record<CommandKind, string> = {
  leaderboard: 'o ranking',
  profile: 'o cartão',
};

export const GUILD_ONLY_TEXT = 'Use este comando dentro de um servidor.';
export const UNAVAILABLE_TEXT = 'Não consigo ler o movimento agora. Tente de novo em instantes.';
export const EMPTY_GUILD_TEXT = 'Ainda não há movimento registrado neste servidor.';

/** Plain text for a member the profile has no activity for; `name` is the display name. */
export function memberWithoutActivityText(name: string): string {
  return `**${escapeMarkdown(name)}** ainda não tem movimento registrado.`;
}

/** The cooldown reply, with a Discord relative timestamp of when the wait ends. */
export function cooldownText(kind: CommandKind, untilMs: number): string {
  return `Você pode usar /${COMMAND_NAME[kind]} de novo ${relativeTimestamp(untilMs)}.`;
}

/** The line above a text fallback: why the image is not there. */
export function fallbackText(kind: CommandKind, reason: FallbackReason): string {
  const noun = NOUN[kind];
  switch (reason) {
    case 'render-error':
    case 'queue-full':
      return `Não consegui gerar a imagem agora. Segue ${noun} em texto.`;
    case 'no-attach-files':
      return `Não tenho permissão para anexar imagens aqui. Segue ${noun} em texto.`;
    case 'too-large':
    case 'send-failed':
      return `Não consegui enviar a imagem aqui. Segue ${noun} em texto.`;
  }
}

/** Clips `text` to `limit` UTF-16 units, ending with an ellipsis when it cuts. */
export function clipTo(text: string, limit: number): string {
  if (text.length <= limit) return text;
  // One unit is kept for the ellipsis; a surrogate pair is never split.
  let end = limit - 1;
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return `${text.slice(0, end)}…`;
}

/** Alt text for an attachment (ALT_LIMIT). */
export function clipAlt(text: string): string {
  return clipTo(text, ALT_LIMIT);
}

/** The shape of an embed bebu sends. Structural, so discord.js accepts it. */
export interface EmbedData {
  title?: string;
  description: string;
  color: number;
  fields?: { name: string; value: string; inline: boolean }[];
}

export const HELP_TITLE = 'Ajuda do bebu';
export const HELP_DESCRIPTION =
  'Conto o tempo que cada membro passa em canais de voz e as mensagens que envia. ' +
  'Guardo só contagens: nunca leio nem guardo o conteúdo das mensagens, e as mensagens de bots não entram na conta.\n\n' +
  'Com o microfone ou o áudio desligado, por você ou por um moderador, o tempo vai para Tempo mutado e não conta no ranking. ' +
  'O tempo no canal de AFK não conta em lugar nenhum.';
export const HELP_FIELDS: readonly { name: string; value: string }[] = [
  { name: '/btq-leaderboard', value: 'Ranking do servidor em imagem.' },
  { name: '/btq-profile', value: 'Cartão de um membro. Use a opção membro para ver outra pessoa.' },
  { name: '/btq-help', value: 'Esta ajuda, só para você.' },
];

/** The Control Center line of /btq-help, shown only when the operator set an address. */
export function controlCenterLine(url: string): string {
  return `Control Center: ${url}`;
}
