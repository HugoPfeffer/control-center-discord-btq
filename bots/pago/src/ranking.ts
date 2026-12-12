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
  /** Check-ins in the season. Members tie only when this matches too; absent on both sides counts as equal. */
  checkins?: number;
}

/**
 * One member's season as `memberTotals` reports it: the fold's total, how many
 * days they checked in, and when they last did. `lastAt` is null for a member
 * with adjustments only.
 */
export interface MemberSeason {
  userId: string;
  total: number;
  checkins: number;
  lastAt: Date | null;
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
  Pick<BotConfig, 'emptyRankingText' | 'showMedals' | 'rankingSize'>;

/**
 * The text fallback's look of `/stats` and `/ranking`, frozen in code (D-53).
 * It reads no embed configuration, so a guild's `/pago` embed never changes it.
 */
const FALLBACK_COLOR = 0x2ecc71;
const FALLBACK_TITLE = '🏆 Ranking de treinos';
const FALLBACK_FOOTER = 'Só um /pago por dia conta para o ranking.';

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
 * The ranking order of section 1.6: total, then check-ins, then whoever checked
 * in last earlier, then members with no check-ins, then `userId`. A member with
 * no check-in whose total is 0 is not listed (pago invariant 10); a member who
 * checked in stays listed at any total. Ties share a position in `rank`.
 */
export function buildRanking(members: readonly MemberSeason[]): RankingRow[] {
  return members
    .filter((member) => member.checkins > 0 || member.total !== 0)
    .sort(
      (a, b) =>
        b.total - a.total ||
        b.checkins - a.checkins ||
        (a.lastAt?.getTime() ?? Infinity) - (b.lastAt?.getTime() ?? Infinity) ||
        (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0),
    )
    .map(({ userId, total, checkins }) => ({ userId, total, checkins }));
}

/**
 * Assigns positions to rows that are already ordered by total, descending. Rows
 * tied on total and check-ins share a position.
 */
export function rank(rows: readonly RankingRow[]): RankedRow[] {
  const ranked: RankedRow[] = [];
  for (const [index, row] of rows.entries()) {
    const previous = ranked[index - 1];
    const position =
      previous?.total === row.total && previous.checkins === row.checkins
        ? previous.position
        : index + 1;
    ranked.push({ ...row, position });
  }
  return ranked;
}

/** A total with its word: "1 treino", "12 treinos", "-1 treino". */
export function pointsLabel(total: number, labels: LabelSettings): string {
  const word = Math.abs(total) === 1 ? labels.pointLabelSingular : labels.pointLabelPlural;
  return `${String(total)} ${word}`;
}

/** `#2ecc71` as the number Discord wants. The manifest's pattern guarantees the shape. */
export function embedColorValue(hex: string): number {
  return Number.parseInt(hex.slice(1), 16);
}

function positionLabel(position: number, showMedals: boolean): string {
  const medal = showMedals ? MEDALS[position - 1] : undefined;
  return medal ?? `**${String(position)}.**`;
}

/** The ranking lines of the text fallback: the top `rankingSize`, then how many more there are. */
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
export function httpUrl(value: string | undefined): string | undefined {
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
 * The text fallback embed of `/stats` and `/ranking` (D-53): the ranking lines as the
 * description, with the frozen look. Reads no embed configuration and no template.
 */
export function buildRankingEmbed(
  rows: readonly RankingRow[],
  _season: number,
  settings: EmbedSettings,
  _now: Date,
): RankingEmbed {
  return {
    description: rows.length === 0 ? settings.emptyRankingText : rankingLines(rows, settings),
    color: FALLBACK_COLOR,
    title: FALLBACK_TITLE,
    footer: { text: FALLBACK_FOOTER },
  };
}

export interface ReplyFacts {
  /** The member's total after this check-in. */
  total: number;
  /** Points this check-in earned. */
  gained: number;
  /** The run after this check-in, counting it. */
  streak: number;
  /** Multiplier of this check-in. */
  multiplier: number;
  /** The next step up, or null when there is none. */
  next: { multiplier: number; atStreak: number } | null;
  /**
   * The badge names this check-in newly reached (`50 treinos (prata)`), already
   * worded by `badgeName` in replies.ts. One line each.
   */
  achievements?: readonly string[];
}

/** `1 treino seguido`, `4 treinos seguidos`. */
function streakLabel(streak: number): string {
  return streak === 1 ? '1 treino seguido' : `${String(streak)} treinos seguidos`;
}

/**
 * The fixed text above the embed of a counted `/pago` (D-53): what the check-in
 * earned; then the next step when one exists, otherwise the cap when the
 * multiplier is above 1; then one line per badge reached. Written in code, not
 * configurable, and filled by no template.
 */
export function buildReplyContent(facts: ReplyFacts, labels: LabelSettings): string {
  const lines = [
    `✅ **+${String(facts.gained)}** · ${streakLabel(facts.streak)} · x${String(facts.multiplier)}. Você agora tem **${pointsLabel(facts.total, labels)}** no ranking.`,
  ];
  if (facts.next !== null) {
    lines.push(
      `Próximo: x${String(facts.next.multiplier)} no ${String(facts.next.atStreak)}º treino seguido.`,
    );
  } else if (facts.multiplier > 1) {
    lines.push(`Multiplicador máximo (x${String(facts.multiplier)}).`);
  }
  for (const achievement of facts.achievements ?? []) {
    lines.push(`🏅 Nova conquista: ${achievement}!`);
  }
  return clipToDiscordContent(lines.join('\n'));
}

/** Discord's limit on a message's `content`, in UTF-16 code units. */
export const MAX_CONTENT_LENGTH = 2000;

/**
 * Cuts `text` to at most `MAX_CONTENT_LENGTH` code units, ending in '…' when it
 * had to cut. A surrogate pair is never split: if the last kept unit is a high
 * surrogate, it is dropped with the rest.
 */
function clipToDiscordContent(text: string): string {
  if (text.length <= MAX_CONTENT_LENGTH) return text;
  let cut = MAX_CONTENT_LENGTH - 1;
  const lastKept = text.charCodeAt(cut - 1);
  if (lastKept >= 0xd800 && lastKept <= 0xdbff) cut -= 1;
  return `${text.slice(0, cut)}…`;
}

export interface PrivateFacts {
  /** Points lost to a break in the gap before this check-in; 0 when there was none. */
  lost: number;
  /** The run that the break ended. */
  streakLost: number;
}

/**
 * The private follow-up of a counted `/pago` (D-53): the fixed penalty line when the
 * gap before it had a break that cost points, else '' (nothing is sent).
 */
export function buildPrivateContent(facts: PrivateFacts): string {
  if (facts.lost <= 0) return '';
  return `🔁 Nova sequência começando. A de ${streakLabel(facts.streakLost)} terminou (-${String(facts.lost)}).`;
}
