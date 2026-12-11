/**
 * Pure scoring for pago (docs/15-pago-points-plan.md, sections 1 and 4 to 8):
 * the streak multiplier, the penalty a break can take, the folga days, and the
 * fold that turns a member's stored check-ins into a total. No Discord and no
 * Postgres types, so it is tested without either.
 *
 * The fold reads only stored values. Rules (steps, penalty, rest days, points
 * per check-in) apply when a check-in is priced and are then frozen in its row,
 * so changing them later never moves a total.
 */
import { addDays, dayNumber, weekdayMon0 } from './days.js';
import type { BotConfig } from './config.generated.js';

/** The seven manifest values for `restWeekdays`, indexed by weekdayMon0. */
const WEEKDAYS: readonly string[] = [
  'segunda',
  'terça',
  'quarta',
  'quinta',
  'sexta',
  'sábado',
  'domingo',
];

export type WeekdayName = (typeof WEEKDAYS)[number];

/**
 * Bit `i` is set for the weekday with `weekdayMon0` `i`. Unknown names are
 * ignored and duplicates set the same bit twice, so the mask is the same
 * whatever the operator typed.
 */
export function weekdayMask(names: readonly string[]): number {
  let mask = 0;
  for (const name of names) {
    const index = WEEKDAYS.indexOf(name);
    if (index >= 0) mask |= 1 << index;
  }
  return mask;
}

/** From `fromStreak` check-ins in a row, the check-in is worth `multiplier`. */
export interface Step {
  fromStreak: number;
  multiplier: number;
}

/** The default ladder: x2 from the 3rd check-in in a row, x3 from the 5th. */
export const DEFAULT_STEPS: readonly Step[] = [
  { fromStreak: 3, multiplier: 2 },
  { fromStreak: 5, multiplier: 3 },
];

/**
 * The multiplier for the `streak`-th check-in in a row. It takes the largest
 * multiplier among the steps that apply, so the value never falls as the
 * streak grows, whatever order or values the operator entered. Never below 1.
 */
export function multiplierFor(streak: number, steps: readonly Step[]): number {
  let multiplier = 1;
  for (const step of steps) {
    if (step.fromStreak <= streak && step.multiplier > multiplier) {
      multiplier = step.multiplier;
    }
  }
  return multiplier;
}

/**
 * `bonus`: the points above one (the x1 part of the check-in is safe).
 * `lastCheckin`: the whole check-in, but only once the run has reached x2.
 * `none`: nothing is at risk.
 */
export type PenaltyMode = 'none' | 'bonus' | 'lastCheckin';

/**
 * Points a break can take back from the member's balance. Always between 0 and
 * `points`, so a penalty never takes a member below the balance they had before
 * their last check-in (the database checks the same bound).
 */
export function atRiskFor(
  points: number,
  multiplier: number,
  base: number,
  mode: PenaltyMode,
): number {
  let risk: number;
  switch (mode) {
    case 'none':
      risk = 0;
      break;
    case 'bonus':
      risk = base * (multiplier - 1);
      break;
    case 'lastCheckin':
      risk = multiplier > 1 ? points : 0;
      break;
  }
  return Math.min(points, Math.max(0, risk));
}

/** The scoring rules in force when a check-in is priced. */
export interface ScoringRules {
  base: number;
  steps: readonly Step[];
  penalty: PenaltyMode;
  restMask: number;
}

/**
 * The settings subset the rules are built from, taken from the generated config
 * type so a renamed or retyped manifest field fails to compile here. The three
 * streak fields are optional so a caller can pass only what it changes; an
 * absent field takes the section 3 default (`[]` for steps is a real value and
 * means flat scoring).
 */
export type RulesSource = Pick<BotConfig, 'pointsPerCheckin'> &
  Partial<Pick<BotConfig, 'streakSteps' | 'streakPenalty' | 'restWeekdays'>>;

/** Weekend folga, as the manifest default. */
const DEFAULT_REST_WEEKDAYS: readonly string[] = ['sábado', 'domingo'];

export function rulesFrom(settings: RulesSource): ScoringRules {
  return {
    base: settings.pointsPerCheckin,
    steps: settings.streakSteps ?? DEFAULT_STEPS,
    penalty: settings.streakPenalty ?? 'bonus',
    restMask: weekdayMask(settings.restWeekdays ?? DEFAULT_REST_WEEKDAYS),
  };
}

/** One stored check-in, as the fold and the pricing read it. */
export interface PointRow {
  day: string;
  points: number;
  multiplier: number;
  atRisk: number;
  restMask: number;
  createdAt: Date;
}

/**
 * One adjustment for the fold. `day` absent or '' is undated: it applies after
 * the fold, with debt semantics. A dated one applies on its day, floored at 0.
 */
export interface FoldAdjustment {
  points: number;
  day?: string;
}

/** A break: a weekday with no check-in that ended a run of `streakLost`. */
export interface StreakBreak {
  day: string;
  streakLost: number;
  lost: number;
}

export interface FoldInput {
  rows: readonly PointRow[];
  adjustments: readonly FoldAdjustment[];
  today: string;
  pausedDays: ReadonlySet<string>;
}

export interface FoldResult {
  total: number;
  balance: number;
  /** The open run: check-ins in a row, ending at the latest row. */
  streak: number;
  best: number;
  checkins: number;
  lastAt: Date | null;
  breaks: StreakBreak[];
  /** Folga days since the last row (not reset by a break; pricing handles that). */
  folgasSinceLastCheckin: number;
  lastRow: PointRow | null;
}

/** Deterministic order for two rows on the same day: the earlier one wins. */
function earlier(a: PointRow, b: PointRow): boolean {
  if (a.createdAt.getTime() !== b.createdAt.getTime()) {
    return a.createdAt.getTime() < b.createdAt.getTime();
  }
  if (a.points !== b.points) return a.points < b.points;
  if (a.multiplier !== b.multiplier) return a.multiplier < b.multiplier;
  if (a.atRisk !== b.atRisk) return a.atRisk < b.atRisk;
  return a.restMask < b.restMask;
}

/** True when `day` is a real calendar date in the `YYYY-MM-DD` form. */
function isCalendarDay(day: string): boolean {
  try {
    dayNumber(day);
    return true;
  } catch {
    return false;
  }
}

/**
 * Folds one season's rows and adjustments into a total (section 1.3). Input
 * order does not matter: rows and adjustments are sorted here. `pausedDays` is
 * compared as strings only and never passed to `dayNumber`.
 */
export function foldSeason(input: FoldInput): FoldResult {
  const { today, pausedDays } = input;
  const yesterday = addDays(today, -1);

  // Duplicate days collapse; the primary key means this only happens in tests.
  const rowByDay = new Map<string, PointRow>();
  for (const row of input.rows) {
    const kept = rowByDay.get(row.day);
    if (kept === undefined || earlier(row, kept)) rowByDay.set(row.day, row);
  }

  // Undated entries, and dated ones whose day is not a real date, apply after
  // the fold. Dated entries on or after today are also added after the fold.
  // Dated entries before today apply on their day (rule 7).
  let undatedSum = 0;
  let laterDatedSum = 0;
  const adjustmentsByDay = new Map<string, number[]>();
  for (const adjustment of input.adjustments) {
    const day = adjustment.day ?? '';
    if (day === '' || !isCalendarDay(day)) {
      undatedSum += adjustment.points;
    } else if (day >= today) {
      laterDatedSum += adjustment.points;
    } else {
      const list = adjustmentsByDay.get(day) ?? [];
      list.push(adjustment.points);
      adjustmentsByDay.set(day, list);
    }
  }
  // Within one day the order of several entries would change the floor, so
  // sort them: penalties first, which keeps the result independent of input order.
  for (const list of adjustmentsByDay.values()) list.sort((a, b) => a - b);

  const rowDays = [...rowByDay.keys()].sort();
  // Every day that can change state: a check-in or a dated adjustment. With no
  // run open, the days between two of them change nothing, so the walk skips them.
  const startDays = [...new Set([...rowDays, ...adjustmentsByDay.keys()])].sort();
  let nextStart = 0;
  const nextStartAfter = (day: string): string | undefined => {
    let candidate = startDays[nextStart];
    while (candidate !== undefined && candidate <= day) {
      nextStart += 1;
      candidate = startDays[nextStart];
    }
    return candidate;
  };
  const lastRowDay = rowDays.at(-1);
  const end = lastRowDay !== undefined && lastRowDay > yesterday ? lastRowDay : yesterday;

  let balance = 0;
  let streak = 0;
  let best = 0;
  let checkins = 0;
  let openAtRisk = 0;
  let openRestMask = 0;
  let folgas = 0;
  let lastRow: PointRow | null = null;
  const breaks: StreakBreak[] = [];

  const firstDay = startDays[0];
  if (firstDay !== undefined) {
    let day = firstDay;
    while (day <= end) {
      const row = rowByDay.get(day);
      if (row !== undefined) {
        // Rule 1: a check-in. The stored points are used as they are.
        streak += 1;
        balance += row.points;
        openAtRisk = row.atRisk;
        openRestMask = row.restMask;
        checkins += 1;
        best = Math.max(best, streak);
        lastRow = row;
        folgas = 0;
      } else if (day >= today) {
        // Rule 2: today without a check-in is pending, never missed.
      } else if (streak === 0) {
        // Rule 3: idle, nothing open.
      } else if (pausedDays.has(day)) {
        // Rule 4: a paused day keeps the run and costs nothing.
      } else if ((openRestMask >> weekdayMon0(day)) & 1) {
        // Rule 5: a folga day keeps the run and does not raise it.
        folgas += 1;
      } else {
        // Rule 6: a break. The gap costs one penalty, however long it is.
        const lost = Math.min(openAtRisk, balance);
        balance -= lost;
        breaks.push({ day, streakLost: streak, lost });
        streak = 0;
      }

      // Rule 7: dated adjustments apply after the day's own rule, floored at 0.
      for (const points of adjustmentsByDay.get(day) ?? []) {
        balance = Math.max(0, balance + points);
      }

      if (streak === 0) {
        // Nothing open: jump to the next day that has a row or a dated adjustment.
        const jump = nextStartAfter(day);
        if (jump === undefined) break;
        day = jump;
      } else {
        day = addDays(day, 1);
      }
    }
  }

  const total = Math.max(0, balance + undatedSum + laterDatedSum);
  return {
    total,
    balance,
    streak,
    best,
    checkins,
    lastAt: lastRow?.createdAt ?? null,
    breaks,
    folgasSinceLastCheckin: folgas,
    lastRow,
  };
}

/** What a `/pago` check-in is worth, and what happened since the last one. */
export interface Pricing {
  points: number;
  multiplier: number;
  atRisk: number;
  restMask: number;
  /** The run after this check-in (the streak `s'`). */
  streak: number;
  /** Points lost to a break in the gap before today; 0 when there was none. */
  lost: number;
  streakLost: number;
  /** Folga days in the gap, counted only when no break happened in it. */
  folgasSinceLastCheckin: number;
  /** The next step up, or null at the cap. */
  next: { multiplier: number; atStreak: number } | null;
  /** Distinct check-in days in [today - 6, today], counting today. */
  week: number;
}

/**
 * Prices the check-in made on `today` against the member's earlier rows of the
 * season (section 1.4). Rows on or after today are ignored. The insert alone
 * decides whether the check-in counts, so two racing calls may price alike.
 * `adjustments` of the member and season bound `lost` (a dated one that took
 * the balance down before the break), but never change the streak.
 */
export function priceCheckin(
  priorRows: readonly PointRow[],
  today: string,
  rules: ScoringRules,
  pausedDays: ReadonlySet<string>,
  adjustments: readonly FoldAdjustment[] = [],
): Pricing {
  const before = priorRows.filter((row) => row.day < today);
  const fold = foldSeason({ rows: before, adjustments, today, pausedDays });

  const streak = fold.streak + 1;
  const multiplier = multiplierFor(streak, rules.steps);
  const points = rules.base * multiplier;
  const atRisk = atRiskFor(points, multiplier, rules.base, rules.penalty);

  // A break counts for this check-in only if it lies after the last row before
  // today. The fold leaves at most one such break open.
  const lastDay = fold.lastRow?.day;
  const gapBreak =
    lastDay === undefined ? undefined : fold.breaks.find((item) => item.day > lastDay);

  const ahead = rules.steps.filter(
    (step) => step.fromStreak > streak && step.multiplier > multiplier,
  );
  let next: Pricing['next'] = null;
  if (ahead.length > 0) {
    const atStreak = Math.min(...ahead.map((step) => step.fromStreak));
    const multi = Math.max(
      ...ahead.filter((step) => step.fromStreak === atStreak).map((step) => step.multiplier),
    );
    next = { multiplier: multi, atStreak };
  }

  const lo = addDays(today, -6);
  const days = new Set<string>([today]);
  for (const row of before) {
    if (row.day >= lo) days.add(row.day);
  }

  return {
    points,
    multiplier,
    atRisk,
    restMask: rules.restMask,
    streak,
    lost: gapBreak?.lost ?? 0,
    streakLost: gapBreak?.streakLost ?? 0,
    folgasSinceLastCheckin: gapBreak === undefined ? fold.folgasSinceLastCheckin : 0,
    next,
    week: days.size,
  };
}

/** A stored check-in with its member, as the season read returns them. */
export interface MemberRow extends PointRow {
  userId: string;
}

/** An `adjustments` entry from configuration. */
export interface ConfigAdjustment {
  userId: string;
  points: number;
  season: number;
  day?: string;
}

export interface MemberTotal {
  userId: string;
  total: number;
  checkins: number;
  lastAt: Date | null;
}

export interface MemberTotalsInput {
  /** The season's rows of every member. The caller reads one season only. */
  rows: readonly MemberRow[];
  adjustments: readonly ConfigAdjustment[];
  season: number;
  today: string;
  pausedDays: ReadonlySet<string>;
}

/**
 * One fold per member who has rows or adjustments in `season`, sorted by
 * `userId`. Only adjustments of that season count.
 */
export function memberTotals(input: MemberTotalsInput): MemberTotal[] {
  const members = new Map<string, { rows: PointRow[]; adjustments: FoldAdjustment[] }>();
  const memberOf = (userId: string) => {
    let member = members.get(userId);
    if (member === undefined) {
      member = { rows: [], adjustments: [] };
      members.set(userId, member);
    }
    return member;
  };

  for (const row of input.rows) {
    const { userId, ...point } = row;
    memberOf(userId).rows.push(point);
  }
  for (const adjustment of input.adjustments) {
    if (adjustment.season !== input.season) continue;
    memberOf(adjustment.userId).adjustments.push({
      points: adjustment.points,
      ...(adjustment.day === undefined ? {} : { day: adjustment.day }),
    });
  }

  return [...members.entries()]
    .map(([userId, member]) => {
      const fold = foldSeason({
        rows: member.rows,
        adjustments: member.adjustments,
        today: input.today,
        pausedDays: input.pausedDays,
      });
      return { userId, total: fold.total, checkins: fold.checkins, lastAt: fold.lastAt };
    })
    .sort((a, b) => (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0));
}

/** One distinct check-in day of a member, across every season (`loadCareerDays` reads them). */
export interface CareerDay {
  day: string;
  restMask: number;
}

export interface CareerStats {
  /** Distinct check-in days across every season. A day kept in two seasons counts once. */
  treinos: number;
  /** The best run ever, under the fold's folga and pause rules (D-52). */
  bestRun: number;
}

/**
 * The career badges' numbers (D-52). The days go through `foldSeason` as rows
 * with one point each, so the run rules (each run's stored `rest_mask`, paused
 * days, today pending) are the ones the points use and cannot drift. Points and
 * penalties are not read here: a run never charges anything in this fold.
 */
export function careerStats(
  days: readonly CareerDay[],
  today: string,
  pausedDays: ReadonlySet<string>,
): CareerStats {
  // The strongest mask wins for a day listed twice. The store already dedupes;
  // the fold would otherwise keep the weaker mask of the two.
  const maskByDay = new Map<string, number>();
  for (const { day, restMask } of days) {
    maskByDay.set(day, Math.max(maskByDay.get(day) ?? 0, restMask));
  }
  const rows: PointRow[] = [...maskByDay].map(([day, restMask]) => ({
    day,
    points: 1,
    multiplier: 1,
    atRisk: 0,
    restMask,
    // The fold only needs a stable order for two rows of one day; none is shared here.
    createdAt: new Date(0),
  }));
  const fold = foldSeason({ rows, adjustments: [], today, pausedDays });
  return { treinos: fold.checkins, bestRun: fold.best };
}
