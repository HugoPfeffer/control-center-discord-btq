/**
 * Pure model behind /stats and /ranking (docs/14-pago-images-plan.md, sections
 * 2.5, 2.6 and 4.4): day arithmetic on `YYYY-MM-DD` keys, streaks, the seven
 * day week, achievements, standings and the view models the images draw. No
 * Discord and no Postgres types, so it has unit tests without either.
 */
import type { BotConfig } from './config.generated.js';
import { buildRanking, MAX_RANKING_LINES, rank } from './ranking.js';
import type { Adjustment, RankedRow } from './ranking.js';
import type { SeasonTotal } from './store.js';
import { canvasText, checkinWord, upper } from './render/format.js';
import { figurePick } from './render/figure-pick.js';
import type { Tier } from './render/tokens.js';

/** The guild's configuration as the commands read it. */
export type Settings = BotConfig;

/** A member as the images show them. Resolved outside this module (section 2.5). */
export interface Identity {
  name: string;
  avatar: Buffer | null;
  avatarKey: string;
  fallback?: 'left' | 'unknown-user' | 'timeout' | 'error';
}

export type DayState = 'paid' | 'missed' | 'pending';

const DAY_MS = 86_400_000;
const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Days since the epoch of a `YYYY-MM-DD` key, counted on the UTC calendar so
 * no timezone or DST applies. Throws on anything that is not a real date.
 */
export function dayNumber(day: string): number {
  const match = DAY_PATTERN.exec(day);
  if (match === null) throw new RangeError(`malformed day key: ${day}`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const date = Number(match[3]);
  // Date.UTC maps years 0 to 99 onto 1900 to 1999, so set the fields instead
  // and check that the calendar did not roll over (2026-02-30).
  const moment = new Date(0);
  moment.setUTCFullYear(year, month - 1, date);
  if (
    moment.getUTCFullYear() !== year ||
    moment.getUTCMonth() !== month - 1 ||
    moment.getUTCDate() !== date
  ) {
    throw new RangeError(`not a calendar day: ${day}`);
  }
  return moment.getTime() / DAY_MS;
}

/** The day `n` days after `day` (before it when `n` is negative), as `YYYY-MM-DD`. */
export function addDays(day: string, n: number): string {
  return new Date((dayNumber(day) + n) * DAY_MS).toISOString().slice(0, 10);
}

/** 0 for segunda through 6 for domingo. Thursday is 3. */
export function weekdayMon0(day: string): number {
  const sundayBased = new Date(dayNumber(day) * DAY_MS).getUTCDay();
  return (sundayBased + 6) % 7;
}

/**
 * Current and best streak of check-in days. The current run is the one ending
 * at the member's latest day, if that day is yesterday or later: today without
 * a check-in yet does not break it. A latest day after `today` counts as alive,
 * because history is never rewritten when the operator moves the boundary
 * (pago invariant 4). Input may be unsorted and may repeat a day.
 */
export function streaks(days: readonly string[], today: string): { current: number; best: number } {
  const numbers = [...new Set(days.map(dayNumber))].sort((a, b) => a - b);
  let best = 0;
  let run = 0;
  let previous: number | undefined;
  for (const n of numbers) {
    run = previous !== undefined && n === previous + 1 ? run + 1 : 1;
    best = Math.max(best, run);
    previous = n;
  }
  const latest = numbers.at(-1);
  if (latest === undefined || latest < dayNumber(today) - 1) return { current: 0, best };
  let current = 0;
  for (const n of [...numbers].reverse()) {
    if (n !== latest - current) break;
    current += 1;
  }
  return { current, best };
}

/**
 * The seven days `today - 6` to `today`, oldest first. A day with a check-in
 * is paid; today without one is pending, so the last cell can still change;
 * any earlier day without one is missed.
 */
export function rollingWeek(
  days: readonly string[],
  today: string,
): { start: number; days: DayState[] } {
  const paid = new Set(days);
  const cells: DayState[] = [];
  for (let offset = -6; offset <= 0; offset += 1) {
    const day = addDays(today, offset);
    if (paid.has(day)) cells.push('paid');
    else if (offset === 0) cells.push('pending');
    else cells.push('missed');
  }
  return { start: weekdayMon0(addDays(today, -6)), days: cells };
}

export interface Achievement {
  kind: 'checkins' | 'streak' | 'season';
  tier: Tier;
  /** The threshold reached, not the count: 50 for 57 check-ins. */
  value: number;
}

/**
 * The thresholds of the two achievement kinds the banner draws, lowest first.
 * Check-ins are counted, not points, so `pointsPerCheckin` does not change who
 * earns what. Taken from the Pago Profile design system's tier table.
 */
export const ACHIEVEMENT_THRESHOLDS: Readonly<
  Record<'checkins' | 'streak', readonly { tier: Tier; at: number }[]>
> = {
  checkins: [
    { tier: 'bronze', at: 10 },
    { tier: 'silver', at: 50 },
    { tier: 'gold', at: 100 },
    { tier: 'pago', at: 250 },
  ],
  streak: [
    { tier: 'bronze', at: 7 },
    { tier: 'silver', at: 14 },
    { tier: 'gold', at: 30 },
    { tier: 'pago', at: 60 },
  ],
};

/** The highest tier of `kind` that `value` reaches, if any. */
function reached(kind: 'checkins' | 'streak', value: number): Achievement | undefined {
  const earned = ACHIEVEMENT_THRESHOLDS[kind].filter((step) => value >= step.at).at(-1);
  return earned === undefined ? undefined : { kind, tier: earned.tier, value: earned.at };
}

/** At most one achievement per kind, earned only: the target first, then the diamond. */
export function achievements(checkins: number, bestStreak: number): Achievement[] {
  const earned = [reached('checkins', checkins), reached('streak', bestStreak)];
  return earned.filter((achievement): achievement is Achievement => achievement !== undefined);
}

/** A ranking row with the member's check-ins in the season. Feeds the embed unchanged. */
export interface Standing extends RankedRow {
  checkins: number;
}

/**
 * The season's standings: `rank(buildRanking(...))`, so the order and the
 * positions are the ones the text ranking shows. Members who only have
 * adjustments have no check-ins and get 0.
 */
export function standings(
  totals: readonly SeasonTotal[],
  adjustments: readonly Adjustment[],
  season: number,
): Standing[] {
  const checkinsOf = new Map(totals.map((total) => [total.userId, total.checkins]));
  return rank(buildRanking(totals, adjustments, season)).map((row) => ({
    userId: row.userId,
    total: row.total,
    position: row.position,
    checkins: checkinsOf.get(row.userId) ?? 0,
  }));
}

/** The point word of a total: exactly one takes the singular, anything else the plural. Uppercased. */
function pointWordFor(total: number, settings: Settings): string {
  return imagePointWord(
    upper(Math.abs(total) === 1 ? settings.pointLabelSingular : settings.pointLabelPlural),
  );
}

/**
 * The points word as the images print it. The check-in columns are always
 * TREINO/TREINOS, so a points word that repeats them (the defaults do) reads as
 * PONTO/PONTOS instead, the bundle's own fallback (`pointLabel || 'pontos'` when
 * counts are shown). Canvas only: the alt text and the replies keep the
 * configured words.
 */
export function imagePointWord(word: string): string {
  if (word === 'TREINO') return 'PONTO';
  if (word === 'TREINOS') return 'PONTOS';
  return word;
}

export interface StatsInput {
  /** The whole season, as `standings` returns it. */
  standings: readonly Standing[];
  /** The caller's check-in days, in any order. */
  days: readonly string[];
  today: string;
  userId: string;
  identity: Identity;
  settings: Settings;
  /** The index's figure files, in order (`loadFigureIndex`). Empty means no figure. */
  figures: readonly string[];
}

export interface StatsModel {
  name: string;
  avatar: Buffer | null;
  avatarKey: string;
  /** Absent when the caller is not ranked. */
  position?: number;
  /** 0 when the caller is not ranked. */
  total: number;
  checkins: number;
  checkinWord: string;
  pointWord: string;
  season: number;
  streak: number;
  bestStreak: number;
  week: DayState[];
  /** Weekday of `week[0]`, 0 for segunda. */
  weekStart: number;
  achievements: Achievement[];
  /** The figure file the caller gets (`figurePick`), or null when figures are off or none are installed. */
  figure: string | null;
}

/** The `/stats` banner's data for one caller. */
export function buildStatsModel(input: StatsInput): StatsModel {
  const { days, today, userId, identity, settings, figures } = input;
  const caller = input.standings.find((standing) => standing.userId === userId);
  const total = caller?.total ?? 0;
  const checkins = caller?.checkins ?? 0;
  const { current, best } = streaks(days, today);
  const week = rollingWeek(days, today);
  return {
    name: identity.name,
    avatar: identity.avatar,
    avatarKey: identity.avatarKey,
    ...(caller === undefined ? {} : { position: caller.position }),
    total,
    checkins,
    checkinWord: checkinWord(checkins),
    pointWord: pointWordFor(total, settings),
    season: settings.season,
    streak: current,
    bestStreak: best,
    week: week.days,
    weekStart: week.start,
    achievements: achievements(checkins, best),
    figure: settings.showFigure ? figurePick(userId, figures) : null,
  };
}

/** How many rows the ranking image draws at most, whatever `rankingSize` says. */
export const MAX_DRAWN_ROWS = 10;

/** The first rows the image draws: `rankingSize` clamped to 1 to 25, and at most ten. */
export function drawnRows(all: readonly Standing[], rankingSize: number): Standing[] {
  const size = Math.min(Math.max(rankingSize, 1), MAX_RANKING_LINES, MAX_DRAWN_ROWS);
  return all.slice(0, size);
}

export interface RankingInput {
  /** The whole season, as `standings` returns it. */
  all: readonly Standing[];
  /** The first rows of `all` that the image draws, from `drawnRows`. */
  drawn: readonly Standing[];
  identities: ReadonlyMap<string, Identity>;
  userId: string;
  settings: Settings;
  /** The index's figure files, in order. Empty means no figure. */
  figures: readonly string[];
}

export interface RankingModelRow {
  position: number;
  userId: string;
  total: number;
  checkins: number;
  /** Set on the caller's row only, and only when the caller is drawn. */
  you?: true;
  name: string;
  avatar: Buffer | null;
  avatarKey: string;
}

export interface RankingModel {
  rows: RankingModelRow[];
  /** Members of the season that are not drawn. */
  more: number;
  pointWord: string;
  season: number;
  emptyText: string;
  /** The caller's position when ranked but not drawn. Absent otherwise. */
  callerPosition?: number;
  /** The season leader's figure: the first drawn row's (`figurePick`), or null. */
  figure: string | null;
}

/** Shown for a member whose identity could not be resolved. */
const UNKNOWN_MEMBER: Identity = { name: 'MEMBRO', avatar: null, avatarKey: 'initial' };

/** The `/ranking` image's data. The renderer never sorts: `all` is already in order. */
export function buildRankingModel(input: RankingInput): RankingModel {
  const { all, drawn, identities, userId, settings, figures } = input;
  const rows = drawn.map((standing): RankingModelRow => {
    const identity = identities.get(standing.userId) ?? UNKNOWN_MEMBER;
    return {
      position: standing.position,
      userId: standing.userId,
      total: standing.total,
      checkins: standing.checkins,
      ...(standing.userId === userId ? { you: true as const } : {}),
      name: identity.name,
      avatar: identity.avatar,
      avatarKey: identity.avatarKey,
    };
  });
  const caller = all.find((standing) => standing.userId === userId);
  const callerDrawn = drawn.some((standing) => standing.userId === userId);
  // The season leader is the first drawn row: `drawn` is a prefix of `all`.
  const leader = drawn[0];
  return {
    rows,
    more: all.length - drawn.length,
    pointWord: imagePointWord(upper(settings.pointLabelPlural)),
    season: settings.season,
    emptyText: canvasText(settings.emptyRankingText),
    ...(caller !== undefined && !callerDrawn ? { callerPosition: caller.position } : {}),
    figure: settings.showFigure && leader !== undefined ? figurePick(leader.userId, figures) : null,
  };
}
