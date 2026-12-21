/**
 * Which clip plays, and in what order to try them (docs/18-bebu-fechando-bar-plan.md,
 * R13 and R15). Pure: the random source is injected, and dates are YYYY-MM-DD strings
 * in the guild's timezone, so no clock is read here.
 */
import type { BotConfig } from '../config.generated.js';

export type FechandoClip = BotConfig['fechandoBarClips'][number];
export type Selection = BotConfig['fechandoBarSelection'];
export type Weekday = FechandoClip['weekdays'][number];

/** Index is `getUTCDay()`: Sunday is 0. Calendar arithmetic only, so no timezone enters. */
const WEEKDAYS: readonly Weekday[] = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];

/** The week of the month a day falls in: days 1 to 7 are week 1, 29 to 31 are week 5. */
export function weekOfMonth(dayOfMonth: number): number {
  return Math.ceil(dayOfMonth / 7);
}

/** The config key of a YYYY-MM-DD date's weekday (`seg` for Monday). */
export function weekdayKey(date: string): Weekday {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const key = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  if (key === undefined) throw new RangeError(`not a date: ${date}`);
  return key;
}

/**
 * Whether a clip's rules allow it on `date`. No rules means every day. Weekdays and weeks
 * both have to match when both are set. Duplicated rule entries change nothing.
 */
export function clipMatches(clip: FechandoClip, date: string): boolean {
  const dayOfMonth = Number(date.slice(8, 10));
  const weekdayOk = clip.weekdays.length === 0 || clip.weekdays.includes(weekdayKey(date));
  const weekOk =
    clip.weeksOfMonth.length === 0 || clip.weeksOfMonth.includes(weekOfMonth(dayOfMonth));
  return weekdayOk && weekOk;
}

/** Fisher-Yates over a copy, with the injected random source. */
export function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

/** The clip with its rule lists deduplicated (the order of first appearance is kept). */
function withUniqueRules(clip: FechandoClip): FechandoClip {
  return {
    ...clip,
    weekdays: [...new Set(clip.weekdays)],
    weeksOfMonth: [...new Set(clip.weeksOfMonth)],
  };
}

/**
 * The enabled clips in the order to try them. `random` picks every clip, shuffled, and
 * `scheduled` tries the clips whose rules match the date first (shuffled), then the rest
 * (shuffled), so a day with no matching clip still plays one.
 */
export function orderCandidates(
  clips: readonly FechandoClip[],
  selection: Selection,
  date: string,
  random: () => number,
): FechandoClip[] {
  const enabled = clips.filter((clip) => clip.enabled).map(withUniqueRules);
  if (selection === 'random') return shuffle(enabled, random);
  const matching = enabled.filter((clip) => clipMatches(clip, date));
  const rest = enabled.filter((clip) => !clipMatches(clip, date));
  return [...shuffle(matching, random), ...shuffle(rest, random)];
}
