/**
 * The embed a counted `/pago` replies with, built from the guild's `pagoEmbed`
 * configuration (docs/16 section 2.2). Pure: no Discord, no database.
 *
 * The text is copied as written. Discord renders its own markup (`<@USER_ID>`,
 * `<t:UNIX:R>` and the like); the bot substitutes nothing. Text that is only
 * whitespace counts as empty: the key is left out, as the schema would have refused it.
 */
import type { BotConfig } from './config.generated.js';
import { embedColorValue, httpUrl, type RankingEmbed, type RankingEmbedField } from './ranking.js';

/** The stored embed. A missing key reads as empty, so the optional view is what the code reads. */
type StoredEmbed = Partial<BotConfig['pagoEmbed']>;

/**
 * The embed sent to Discord. Same shape as `RankingEmbed`, except that `description` is
 * left out when the guild left it blank: Discord refuses an empty description.
 */
export type PagoApiEmbed = Omit<RankingEmbed, 'description'> & { description?: string };

/** Sent when the operator leaves nothing to show: Discord refuses an empty embed. */
export const PAGO_EMBED_FALLBACK_DESCRIPTION = 'Pagou o treino!';

/** Colour used when the stored embed has none. Matches the manifest default. */
const FALLBACK_COLOR = '#2ecc71';

/** Text is present when it holds something other than whitespace. */
const present = (value: string | undefined): value is string =>
  value !== undefined && value.trim() !== '';

export function buildPagoEmbed(embed: BotConfig['pagoEmbed'], now: Date): PagoApiEmbed {
  const stored: StoredEmbed = embed;
  const author: Partial<BotConfig['pagoEmbed']['author']> = stored.author ?? {};
  const footer: Partial<BotConfig['pagoEmbed']['footer']> = stored.footer ?? {};

  const result: PagoApiEmbed = {
    color: embedColorValue(stored.color ?? FALLBACK_COLOR),
  };
  if (present(stored.description)) result.description = stored.description;

  if (present(stored.title)) result.title = stored.title;
  const url = httpUrl(stored.url);
  if (url !== undefined) result.url = url;

  if (present(author.name)) {
    const authorUrl = httpUrl(author.url);
    const iconUrl = httpUrl(author.iconUrl);
    result.author = {
      name: author.name,
      ...(authorUrl === undefined ? {} : { url: authorUrl }),
      ...(iconUrl === undefined ? {} : { icon_url: iconUrl }),
    };
  }

  const thumbnail = httpUrl(stored.thumbnailUrl);
  if (thumbnail !== undefined) result.thumbnail = { url: thumbnail };
  const image = httpUrl(stored.imageUrl);
  if (image !== undefined) result.image = { url: image };

  const fields: RankingEmbedField[] = (stored.fields ?? [])
    .filter((field) => present(field.name) && present(field.value))
    .map((field) => ({ name: field.name, value: field.value, inline: field.inline }));
  if (fields.length > 0) result.fields = fields;

  if (present(footer.text)) {
    const iconUrl = httpUrl(footer.iconUrl);
    result.footer = {
      text: footer.text,
      ...(iconUrl === undefined ? {} : { icon_url: iconUrl }),
    };
  }

  if (stored.timestamp === true) result.timestamp = now.toISOString();

  // A link alone shows nothing in Discord, so only visible keys count as content.
  const hasVisibleContent =
    result.title !== undefined ||
    result.author !== undefined ||
    result.thumbnail !== undefined ||
    result.image !== undefined ||
    result.fields !== undefined ||
    result.footer !== undefined ||
    result.timestamp !== undefined;
  if (result.description === undefined && !hasVisibleContent) {
    result.description = PAGO_EMBED_FALLBACK_DESCRIPTION;
  }
  return result;
}
