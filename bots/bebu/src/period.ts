/**
 * Day keys and the "último mês" window (D-56): the rolling 30 days ending
 * yesterday, in the guild's timezone. Days are YYYY-MM-DD strings so no
 * JavaScript Date ever stands for a calendar day.
 */
import type { PeriodWindow } from './types.js';

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** The calendar day `at` falls on in `timeZone`, as YYYY-MM-DD. */
export function dayKey(at: Date, timeZone: string): string {
  const parts = formatterFor(timeZone).formatToParts(at);
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Adds whole days to a YYYY-MM-DD key (calendar arithmetic, no timezone). */
export function addDays(day: string, days: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return t.toISOString().slice(0, 10);
}

export const MONTH_DAYS = 30;

/** Today, and the 30 days ending yesterday, in `timeZone`. */
export function periodWindow(now: Date, timeZone: string): PeriodWindow {
  const today = dayKey(now, timeZone);
  return { today, monthFrom: addDays(today, -MONTH_DAYS), monthTo: addDays(today, -1) };
}

/**
 * The instant the next calendar day starts in `timeZone` after `at`. Used to
 * split a voice interval at midnight. Found by stepping, so DST shifts are
 * handled without a timezone library.
 */
export function nextDayStart(at: Date, timeZone: string): Date {
  const day = dayKey(at, timeZone);
  // Coarse step to a moment on a later day, then binary search the boundary.
  let lo = at.getTime();
  let hi = lo + 26 * 3600_000;
  while (dayKey(new Date(hi), timeZone) === day) hi += 3600_000;
  // Halve in whole seconds, so the bracket stays one second wide and holds exactly one boundary.
  while (hi - lo > 1000) {
    const mid = lo + Math.floor((hi - lo) / 2000) * 1000;
    if (dayKey(new Date(mid), timeZone) === day) lo = mid;
    else hi = mid;
  }
  // The boundary is the whole second in (lo, hi]; day boundaries fall on whole seconds in every supported zone.
  return new Date(Math.floor(hi / 1000) * 1000);
}

/**
 * Splits [from, to) into whole seconds per calendar day in `timeZone`.
 * Returns days in order; an empty or reversed interval returns [].
 */
export function splitByDay(
  from: Date,
  to: Date,
  timeZone: string,
): { day: string; seconds: number }[] {
  const out: { day: string; seconds: number }[] = [];
  let start = from.getTime();
  const end = to.getTime();
  while (start < end) {
    const boundary = nextDayStart(new Date(start), timeZone).getTime();
    const stop = Math.min(boundary, end);
    const seconds = Math.floor(stop / 1000) - Math.floor(start / 1000);
    if (seconds > 0) out.push({ day: dayKey(new Date(start), timeZone), seconds });
    start = stop;
  }
  return out;
}
