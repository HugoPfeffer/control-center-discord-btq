/**
 * When a Fechando Bar run is due (docs/18-bebu-fechando-bar-plan.md, R8). Pure:
 * a clock and a timezone in, local dates out. Wall-clock times come from Intl,
 * so DST gaps and repeats follow the zone's own rules, with no timezone library.
 */
import { addDays, dayKey } from '../period.js';

/** The window after a trigger in which the run is still due: 5 minutes (R8). */
export const DUE_WINDOW_MS = 300_000;

/** Steps of the scan for the trigger instant. Offsets change on whole quarter hours in every zone we list. */
const SCAN_STEP_MS = 15 * 60_000;
/** A zone's offset is between -12 h and +14 h, so the wall clock at `E - 15 h` is always before `E`. */
const SCAN_BACK_MS = 15 * 3600_000;
const SCAN_FORWARD_MS = 13 * 3600_000;

const wallFormatters = new Map<string, Intl.DateTimeFormat>();

function wallFormatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = wallFormatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    wallFormatters.set(timeZone, f);
  }
  return f;
}

/**
 * The wall clock of `at` in `timeZone`, read as if it were UTC. Two instants with the
 * same value here are the same local time, so comparisons below never touch an offset.
 */
export function wallMs(at: Date, timeZone: string): number {
  const parts = wallFormatterFor(timeZone).formatToParts(at);
  const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? NaN);
  return Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
}

/** Minutes after local midnight for an `HH:MM` value, or null when it is not one. */
export function parseTime(hhmm: string): number | null {
  const match = /^([01][0-9]|2[0-3]):([0-5][0-9])$/.exec(hhmm);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/** The calendar day `at` falls on in `timeZone`, as YYYY-MM-DD. */
export function localDate(at: Date, timeZone: string): string {
  return dayKey(at, timeZone);
}

/**
 * The first instant whose local wall time is at or after `hhmm` on local date `day`.
 * In a spring gap, a time inside the gap resolves to the transition instant. In an
 * autumn repeat, it resolves to the first of the two occurrences. Returns null for a
 * malformed time.
 */
export function triggerInstant(day: string, hhmm: string, timeZone: string): Date | null {
  const minutes = parseTime(hhmm);
  if (minutes === null) return null;
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const target = Date.UTC(y, m - 1, d, Math.floor(minutes / 60), minutes % 60);

  // The predicate `wall(t) >= target` is false well before the trigger and true well after it,
  // so scan forward in steps from the first point where it is false until it turns true.
  let lo = target - SCAN_BACK_MS;
  const end = target + SCAN_FORWARD_MS;
  let hi: number;
  for (;;) {
    hi = lo + SCAN_STEP_MS;
    if (wallMs(new Date(hi), timeZone) >= target) break;
    if (hi > end) return null;
    lo = hi;
  }

  // Halve the bracket to the second. Within one step at most one offset change occurs.
  while (hi - lo > 1000) {
    const mid = lo + Math.floor((hi - lo) / 2000) * 1000;
    if (wallMs(new Date(mid), timeZone) >= target) hi = mid;
    else lo = mid;
  }
  return new Date(hi);
}

/**
 * The local dates (yesterday, then today) whose run is due at `now`: the instant of
 * the trigger has passed and is less than `graceMs` ago. Yesterday is checked too, so
 * a 23:58 trigger still runs at 00:01. Nothing is due after the window: no catch-up.
 */
export function dueDates(
  now: Date,
  hhmm: string,
  timeZone: string,
  graceMs: number = DUE_WINDOW_MS,
): string[] {
  const today = localDate(now, timeZone);
  const out: string[] = [];
  for (const day of [addDays(today, -1), today]) {
    const trigger = triggerInstant(day, hhmm, timeZone);
    if (trigger === null) continue;
    const elapsed = now.getTime() - trigger.getTime();
    if (elapsed >= 0 && elapsed < graceMs) out.push(day);
  }
  return out;
}
