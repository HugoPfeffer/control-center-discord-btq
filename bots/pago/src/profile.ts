/**
 * Pure model behind /stats and /ranking (docs/14-pago-images-plan.md, sections
 * 2.5, 2.6 and 4.4): day arithmetic on `YYYY-MM-DD` keys, streaks, the seven
 * day week, achievements, standings and the view models the images draw. No
 * Discord and no Postgres types, so it has unit tests without either.
 */
import type { BotConfig } from './config.generated.js';
import { addDays, dayNumber, weekdayMon0 } from './days.js';
import {
  foldSeason,
  memberTotals,
  type CareerStats,
  type ConfigAdjustment,
  type MemberRow,
  type PointRow,
} from './points.js';
import { buildRanking, MAX_RANKING_LINES, rank } from './ranking.js';
import type { RankedRow } from './ranking.js';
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

export { addDays, dayNumber, weekdayMon0 };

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
 * The thresholds of the two career badges the banner draws, lowest first (D-52).
 * The target counts distinct treino days across all seasons; the diamond is the
 * best run ever. Both count days, never points, so `pointsPerCheckin` does not
 * change who earns what. Taken from the Pago Profile design system's tier table.
 */
export const ACHIEVEMENT_THRESHOLDS: Readonly<
  Record<'checkins' | 'streak', readonly { tier: Tier; at: number }[]>
> = {
  checkins: [
    { tier: 'bronze', at: 10 },
    { tier: 'silver', at: 50 },
    { tier: 'gold', at: 150 },
    { tier: 'pago', at: 365 },
  ],
  streak: [
    { tier: 'bronze', at: 7 },
    { tier: 'silver', at: 30 },
    { tier: 'gold', at: 100 },
    { tier: 'pago', at: 250 },
  ],
};

/** The highest tier of `kind` that `value` reaches, if any. */
function reached(kind: 'checkins' | 'streak', value: number): Achievement | undefined {
  const earned = ACHIEVEMENT_THRESHOLDS[kind].filter((step) => value >= step.at).at(-1);
  return earned === undefined ? undefined : { kind, tier: earned.tier, value: earned.at };
}

/**
 * The career badges earned, at most one per kind: the target (`careerTreinos`)
 * first, then the diamond (`careerBestRun`). Never revoked (D-52).
 */
export function achievements(careerTreinos: number, careerBestRun: number): Achievement[] {
  const earned = [reached('checkins', careerTreinos), reached('streak', careerBestRun)];
  return earned.filter((achievement): achievement is Achievement => achievement !== undefined);
}

/**
 * Every tier a check-in newly reached: each threshold above `before` and at or
 * below `after`, lowest first. Both values are career figures, so a tier already
 * held before the check-in (including one earned before 0.6.0) is never listed.
 */
export function newAchievements(before: CareerStats, after: CareerStats): Achievement[] {
  const kinds = [
    ['checkins', before.treinos, after.treinos],
    ['streak', before.bestRun, after.bestRun],
  ] as const;
  return kinds.flatMap(([kind, from, to]) =>
    ACHIEVEMENT_THRESHOLDS[kind]
      .filter((step) => step.at > from && step.at <= to)
      .map((step) => ({ kind, tier: step.tier, value: step.at })),
  );
}

/** A ranking row with the member's check-ins in the season. Feeds the embed unchanged. */
export interface Standing extends RankedRow {
  checkins: number;
}

export interface StandingsInput {
  /** Every stored check-in of the season (`loadSeasonRows`). */
  rows: readonly MemberRow[];
  /** The guild's adjustments; only those of `season` count. */
  adjustments: readonly ConfigAdjustment[];
  season: number;
  /** The day of the interaction (pago invariant 35). */
  today: string;
  pausedDays: ReadonlySet<string>;
}

/**
 * The season's standings: the totals of `memberTotals` (one fold per member)
 * through `rank(buildRanking(...))`, so the order and the positions are the
 * ones the text ranking shows. Members who only have adjustments have no
 * check-ins and get 0.
 */
export function standings(input: StandingsInput): Standing[] {
  const members = memberTotals(input);
  const checkinsOf = new Map(members.map((member) => [member.userId, member.checkins]));
  return rank(buildRanking(members)).map((row) => ({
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
  /** The caller's stored check-ins in the season, in any order. Streaks are folded from these. */
  callerRows: readonly PointRow[];
  /** The caller's career numbers across every season (`careerStats`); they feed the badges. */
  career: CareerStats;
  today: string;
  pausedDays: ReadonlySet<string>;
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
  /** The career numbers the badges are earned from: distinct treino days and the best run ever. */
  career: CareerStats;
  /** The run's length: the fold's streak for the season (folga keeps it, pago invariants 32 and 33). */
  streak: number;
  /** The points of the caller's latest check-in, which is the run's current value; 0 when no run is open. */
  streakPoints: number;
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
  const { callerRows, today, pausedDays, userId, identity, settings, figures } = input;
  const caller = input.standings.find((standing) => standing.userId === userId);
  const total = caller?.total ?? 0;
  const checkins = caller?.checkins ?? 0;
  // The streak is the fold's, so /stats, /ranking and /pago agree (pago invariant 32).
  const fold = foldSeason({ rows: callerRows, adjustments: [], today, pausedDays });
  const week = rollingWeek(
    callerRows.map((row) => row.day),
    today,
  );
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
    streak: fold.streak,
    streakPoints: fold.streak > 0 && fold.lastRow !== null ? fold.lastRow.points : 0,
    bestStreak: fold.best,
    week: week.days,
    weekStart: week.start,
    career: input.career,
    achievements: achievements(input.career.treinos, input.career.bestRun),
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
