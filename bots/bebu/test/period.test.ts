import { describe, expect, it } from 'vitest';
import { addDays, dayKey, nextDayStart, periodWindow, splitByDay } from '../src/period.js';

const SP = 'America/Sao_Paulo'; // UTC-3, no DST
const LISBON = 'Europe/Lisbon'; // DST: last Sunday of March and October

describe('dayKey', () => {
  it('gives the calendar day in the guild timezone across midnight', () => {
    // 02:59Z is 23:59 on 1 Dec in São Paulo; 03:00Z is midnight on 2 Dec.
    expect(dayKey(new Date('2026-12-02T02:59:59Z'), SP)).toBe('2026-12-01');
    expect(dayKey(new Date('2026-12-02T03:00:00Z'), SP)).toBe('2026-12-02');
  });

  it('gives the UTC day when the timezone is UTC', () => {
    expect(dayKey(new Date('2026-12-01T23:59:59Z'), 'UTC')).toBe('2026-12-01');
    expect(dayKey(new Date('2026-12-02T00:00:00Z'), 'UTC')).toBe('2026-12-02');
  });

  it('pads month and day', () => {
    expect(dayKey(new Date('2027-01-05T12:00:00Z'), 'UTC')).toBe('2027-01-05');
  });
});

describe('addDays', () => {
  it('does calendar arithmetic across month and year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
});

describe('periodWindow', () => {
  it('is the 30 days ending yesterday, in the guild timezone', () => {
    // 02:00Z on 2 Dec is 23:00 on 1 Dec in São Paulo: today is 1 Dec.
    expect(periodWindow(new Date('2026-12-02T02:00:00Z'), SP)).toEqual({
      today: '2026-12-01',
      monthFrom: '2026-11-01',
      monthTo: '2026-11-30',
    });
  });

  it('spans exactly 30 inclusive days', () => {
    const w = periodWindow(new Date('2026-12-18T12:00:00Z'), SP);
    expect(w.today).toBe('2026-12-18');
    expect(w.monthTo).toBe('2026-12-17');
    expect(w.monthFrom).toBe('2026-11-18');
    // 18 Nov to 17 Dec inclusive is 30 days.
    const days =
      (Date.parse(`${w.monthTo}T00:00:00Z`) - Date.parse(`${w.monthFrom}T00:00:00Z`)) / 86_400_000 +
      1;
    expect(days).toBe(30);
  });
});

describe('nextDayStart', () => {
  it('finds the next midnight in the timezone', () => {
    expect(nextDayStart(new Date('2026-12-02T02:30:00Z'), SP).toISOString()).toBe(
      '2026-12-02T03:00:00.000Z',
    );
  });
});

describe('splitByDay', () => {
  it('splits an interval across midnight in São Paulo', () => {
    // 02:30Z to 03:30Z: 30 minutes on 1 Dec, 30 minutes on 2 Dec.
    expect(
      splitByDay(new Date('2026-12-02T02:30:00Z'), new Date('2026-12-02T03:30:00Z'), SP),
    ).toEqual([
      { day: '2026-12-01', seconds: 1800 },
      { day: '2026-12-02', seconds: 1800 },
    ]);
  });

  it('keeps a whole day in one entry when nothing crosses midnight', () => {
    expect(
      splitByDay(new Date('2026-12-02T15:00:00Z'), new Date('2026-12-02T16:00:00Z'), SP),
    ).toEqual([{ day: '2026-12-02', seconds: 3600 }]);
  });

  it('splits across several midnights', () => {
    const out = splitByDay(
      new Date('2026-12-01T12:00:00Z'),
      new Date('2026-12-03T12:00:00Z'),
      'UTC',
    );
    expect(out).toEqual([
      { day: '2026-12-01', seconds: 43200 },
      { day: '2026-12-02', seconds: 86400 },
      { day: '2026-12-03', seconds: 43200 },
    ]);
  });

  it('returns nothing for an empty or reversed interval', () => {
    const t = new Date('2026-12-02T15:00:00Z');
    expect(splitByDay(t, t, SP)).toEqual([]);
    expect(splitByDay(t, new Date('2026-12-02T14:00:00Z'), SP)).toEqual([]);
  });

  it('handles the autumn DST change in Europe/Lisbon: a 25-hour day', () => {
    // DST ends on 25 Oct 2026 at 01:00 UTC. Midnight 25 Oct is 23:00Z on 24 Oct (WEST);
    // midnight 26 Oct is 00:00Z (WET). The local day 25 Oct lasts 25 hours.
    const from = new Date('2026-10-24T23:00:00Z');
    const to = new Date('2026-10-26T00:00:00Z');
    expect(splitByDay(from, to, LISBON)).toEqual([{ day: '2026-10-25', seconds: 25 * 3600 }]);
  });

  it('handles the spring DST change in Europe/Lisbon: a 23-hour day', () => {
    // DST starts on 29 Mar 2026 at 01:00 UTC. Midnight 29 Mar is 00:00Z (WET);
    // midnight 30 Mar is 23:00Z on 29 Mar (WEST). The local day 29 Mar lasts 23 hours.
    const from = new Date('2026-03-29T00:00:00Z');
    const to = new Date('2026-03-29T23:00:00Z');
    expect(splitByDay(from, to, LISBON)).toEqual([{ day: '2026-03-29', seconds: 23 * 3600 }]);
  });

  it('splits at local midnight across the spring change', () => {
    // 22:30Z is 23:30 on 29 Mar (WEST, after the change). Midnight 30 Mar is 23:00Z.
    const from = new Date('2026-03-29T22:30:00Z');
    const to = new Date('2026-03-30T00:30:00Z');
    expect(splitByDay(from, to, LISBON)).toEqual([
      { day: '2026-03-29', seconds: 1800 },
      { day: '2026-03-30', seconds: 5400 },
    ]);
  });
});
