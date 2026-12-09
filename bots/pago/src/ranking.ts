/**
 * Pure logic behind /pago: which day an instant falls on, how totals become
 * ranking positions, and the text shown to members. Kept apart from Discord
 * and Postgres so it has unit tests without either. Everything an operator can
 * change arrives as the guild's configuration.
 */
import type { BotConfig } from './config.generated.js';

/** One member's total as the store returns it, already ordered best first. */
export interface RankingRow {
  userId: string;
  total: number;
}

/** One member's check-ins in a season, as the store returns them. */
export interface CheckinTotal {
  userId: string;
  total: number;
  /** When the member last checked in. */
  lastAt: Date;
}

/** One entry of the guild's `adjustments` list: points an operator added or took away. */
export type Adjustment = BotConfig['adjustments'][number];

export interface RankedRow extends RankingRow {
  /** 1-based. Members with the same total share a position (1, 1, 3). */
  position: number;
}

export interface RankingEmbedField {
  name: string;
  value: string;
  inline: boolean;
}

/**
 * A Discord API embed, the shape `embeds` takes in a message. Structurally the
 * same as discord.js's `APIEmbed`, so the reply can pass it on unchanged.
 * Keys the guild left empty are absent, not empty strings.
 */
export interface RankingEmbed {
  title?: string;
  url?: string;
  description: string;
  color: number;
  author?: { name: string; url?: string; icon_url?: string };
  thumbnail?: { url: string };
  image?: { url: string };
  fields?: RankingEmbedField[];
  footer?: { text: string; icon_url?: string };
  /** ISO 8601, when the guild turned the timestamp on. */
  timestamp?: string;
}

export type LabelSettings = Pick<BotConfig, 'pointLabelSingular' | 'pointLabelPlural'>;

export type EmbedSettings = LabelSettings &
  Pick<BotConfig, 'embed' | 'emptyRankingText' | 'showMedals' | 'rankingSize'>;

/**
 * The manifest makes every key of `embed`, `author` and `footer` required, and a guild
 * override is validated without defaults, so a key is present in a stored value. The
 * fallbacks below still read a missing key as empty (and the colour as the default one), so
 * a document the schema did not check can never stop a reply from being sent.
 */
const DEFAULT_EMBED_COLOR = '#2ecc71';
type EmbedValue = NonNullable<BotConfig['embed']>;
/** The fields the bot reads, each optional: a stored document is not always checked against defaults. */
type LooseEmbed = Partial<Omit<EmbedValue, 'author' | 'footer'>> & {
  author?: Partial<EmbedValue['author']>;
  footer?: Partial<EmbedValue['footer']>;
};
const text = (value: string | undefined): string => value ?? '';

export type ReplySettings = LabelSettings & Pick<BotConfig, 'countedMessage' | 'repeatMessage'>;

/**
 * The most lines an embed lists, whatever `rankingSize` says. Keeps the
 * description far below Discord's 4096 characters. The manifest's maximum for
 * `rankingSize` is the same number.
 */
export const MAX_RANKING_LINES = 25;

const MEDALS = ['🥇', '🥈', '🥉'];

/**
 * The /pago day of `now` in `timeZone`, as `YYYY-MM-DD`. The day starts at
 * `dayStartHour` on the local clock, so with 4 an instant at 03:59 local still
 * belongs to the previous date.
 */
export function dayKey(now: Date, timeZone: string, dayStartHour = 0): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((candidate) => candidate.type === type)?.value);
  // Calendar arithmetic on the local date, done in UTC so it has no DST of its own.
  const local = new Date(Date.UTC(part('year'), part('month') - 1, part('day')));
  if (part('hour') < dayStartHour) local.setUTCDate(local.getUTCDate() - 1);
  return local.toISOString().slice(0, 10);
}

/**
 * The ranking of `season`: each member's check-in points plus the adjustments
 * configured for that season, best first. Ties go to whoever checked in
 * earlier; a member who only has adjustments comes after those who checked in.
 * A member with no check-in whose adjustments cancel out is not listed, so an
 * entry made for the wrong member and then corrected leaves no trace.
 */
export function buildRanking(
  totals: readonly CheckinTotal[],
  adjustments: readonly Adjustment[],
  season: number,
): RankingRow[] {
  const members = new Map<string, { total: number; lastAt: number | null }>();
  for (const { userId, total, lastAt } of totals) {
    members.set(userId, { total, lastAt: lastAt.getTime() });
  }
  for (const adjustment of adjustments) {
    if (adjustment.season !== season) continue;
    const member = members.get(adjustment.userId) ?? { total: 0, lastAt: null };
    member.total += adjustment.points;
    members.set(adjustment.userId, member);
  }
  return [...members]
    .filter(([, member]) => member.lastAt !== null || member.total !== 0)
    .sort(
      ([idA, a], [idB, b]) =>
        b.total - a.total ||
        (a.lastAt ?? Infinity) - (b.lastAt ?? Infinity) ||
        (idA < idB ? -1 : 1),
    )
    .map(([userId, member]) => ({ userId, total: member.total }));
}

/** Assigns positions to rows that are already ordered by total, descending. */
export function rank(rows: readonly RankingRow[]): RankedRow[] {
  const ranked: RankedRow[] = [];
  for (const [index, row] of rows.entries()) {
    const previous = ranked[index - 1];
    const position = previous?.total === row.total ? previous.position : index + 1;
    ranked.push({ ...row, position });
  }
  return ranked;
}

/** A total with its word: "1 treino", "12 treinos", "-1 treino". */
export function pointsLabel(total: number, labels: LabelSettings): string {
  const word = Math.abs(total) === 1 ? labels.pointLabelSingular : labels.pointLabelPlural;
  return `${String(total)} ${word}`;
}

/** Replaces `{name}` for every name in `values`. Anything else in braces is left as written. */
export function fillTemplate(template: string, values: Readonly<Record<string, string>>): string {
  // Own names only: {constructor} or {toString} must not reach Object.prototype.
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.hasOwn(values, name) ? (values[name] ?? match) : match,
  );
}

/** `#2ecc71` as the number Discord wants. The manifest's pattern guarantees the shape. */
export function embedColorValue(hex: string): number {
  return Number.parseInt(hex.slice(1), 16);
}

function positionLabel(position: number, showMedals: boolean): string {
  const medal = showMedals ? MEDALS[position - 1] : undefined;
  return medal ?? `**${String(position)}.**`;
}

/** The ranking lines `{ranking}` stands for: the top `rankingSize`, then how many more there are. */
function rankingLines(rows: readonly RankingRow[], settings: EmbedSettings): string {
  const size = Math.min(Math.max(settings.rankingSize, 1), MAX_RANKING_LINES);
  const lines = rank(rows)
    .slice(0, size)
    .map(
      (row) =>
        `${positionLabel(row.position, settings.showMedals)} <@${row.userId}> — **${pointsLabel(row.total, settings)}**`,
    );
  const hidden = rows.length - lines.length;
  if (hidden > 0) {
    lines.push(
      hidden === 1 ? '… e mais 1 participante' : `… e mais ${String(hidden)} participantes`,
    );
  }
  return lines.join('\n');
}

/**
 * The normalised URL when the value is an absolute http or https URL with a host that `new URL`
 * parses, otherwise undefined.
 * The manifest pattern only checks the scheme and the absence of spaces, which lets through strings
 * such as `https://[` that Discord would refuse. Such a link is left out and the rest of the embed sent.
 */
function httpUrl(value: string | undefined): string | undefined {
  if (value === undefined || value === '') return undefined;
  try {
    const url = new URL(value);
    const web = url.protocol === 'http:' || url.protocol === 'https:';
    // `http:///x` parses with the host taken from the path; send the normalised form.
    return web && url.hostname !== '' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The guild's embed with its placeholders filled. `{season}` is filled in every
 * text. `{ranking}` is filled only in the description, in the same single pass,
 * so ranking text is never templated again and `{ranking}` in any other text
 * stays as written. Empty keys are left out, and `footer` needs text: an icon
 * without text is dropped, since Discord requires footer text.
 */
export function buildRankingEmbed(
  rows: readonly RankingRow[],
  season: number,
  settings: EmbedSettings,
  now: Date,
): RankingEmbed {
  const embed: LooseEmbed = settings.embed;
  const values = { season: String(season) };
  const fill = (template: string): string => fillTemplate(template, values);
  const ranking = rows.length === 0 ? settings.emptyRankingText : rankingLines(rows, settings);

  const result: RankingEmbed = {
    // A missing description falls back to the bare placeholder, so the ranking is still shown.
    description: fillTemplate(embed.description ?? '{ranking}', { ...values, ranking }),
    color: embedColorValue(embed.color ?? DEFAULT_EMBED_COLOR),
  };
  const title = text(embed.title);
  if (title !== '') result.title = fill(title);
  const url = httpUrl(embed.url);
  if (url !== undefined) result.url = url;

  const authorName = text(embed.author?.name);
  if (authorName !== '') {
    const author: NonNullable<RankingEmbed['author']> = { name: fill(authorName) };
    const authorUrl = httpUrl(embed.author?.url);
    if (authorUrl !== undefined) author.url = authorUrl;
    const authorIcon = httpUrl(embed.author?.iconUrl);
    if (authorIcon !== undefined) author.icon_url = authorIcon;
    result.author = author;
  }

  const thumbnail = httpUrl(embed.thumbnailUrl);
  if (thumbnail !== undefined) result.thumbnail = { url: thumbnail };
  const image = httpUrl(embed.imageUrl);
  if (image !== undefined) result.image = { url: image };

  const fields = embed.fields ?? [];
  if (fields.length > 0) {
    result.fields = fields.map((field) => ({
      name: fill(field.name),
      value: fill(field.value),
      inline: field.inline,
    }));
  }

  const footerText = text(embed.footer?.text);
  if (footerText !== '') {
    const footer: NonNullable<RankingEmbed['footer']> = { text: fill(footerText) };
    const footerIcon = httpUrl(embed.footer?.iconUrl);
    if (footerIcon !== undefined) footer.icon_url = footerIcon;
    result.footer = footer;
  }

  if (embed.timestamp) result.timestamp = now.toISOString();
  return result;
}

export interface ReplyFacts {
  userId: string;
  /** False when the member had already checked in today. */
  counted: boolean;
  /** The member's total after this attempt. */
  total: number;
  season: number;
}

/** The message above the embed, from the guild's template for a counted or a repeated /pago. */
export function buildReplyContent(facts: ReplyFacts, settings: ReplySettings): string {
  const template = facts.counted ? settings.countedMessage : settings.repeatMessage;
  return fillTemplate(template, {
    user: `<@${facts.userId}>`,
    total: pointsLabel(facts.total, settings),
    season: String(facts.season),
  });
}
