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

export interface RankingEmbed {
  title: string;
  description: string;
  /** Empty when the guild configured no footer. */
  footer: string;
}

export type LabelSettings = Pick<BotConfig, 'pointLabelSingular' | 'pointLabelPlural'>;

export type EmbedSettings = LabelSettings &
  Pick<BotConfig, 'embedTitle' | 'embedFooter' | 'emptyRankingText' | 'showMedals' | 'rankingSize'>;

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

export function buildRankingEmbed(
  rows: readonly RankingRow[],
  season: number,
  settings: EmbedSettings,
): RankingEmbed {
  const values = { season: String(season) };
  const title = fillTemplate(settings.embedTitle, values);
  const footer = fillTemplate(settings.embedFooter, values);
  if (rows.length === 0) {
    return { title, description: settings.emptyRankingText, footer };
  }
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
  return { title, description: lines.join('\n'), footer };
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
