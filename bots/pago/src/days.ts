/**
 * Day arithmetic on `YYYY-MM-DD` keys, shared by the pure models. It lives
 * apart from profile.ts so points.ts can use it without importing the image
 * model (profile.ts re-exports these names, so existing imports keep working).
 */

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
