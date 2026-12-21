import { describe, expect, it } from 'vitest';
import {
  dueDates,
  localDate,
  parseTime,
  triggerInstant,
  wallMs,
} from '../src/fechando/schedule.js';

const SAO_PAULO = 'America/Sao_Paulo'; // UTC-3, no DST since 2019.
const LISBON = 'Europe/Lisbon'; // Last Sunday of March 2026 is the 29th; October's is the 25th.

describe('parseTime', () => {
  it('reads HH:MM as minutes after midnight', () => {
    expect(parseTime('00:00')).toBe(0);
    expect(parseTime('02:00')).toBe(120);
    expect(parseTime('23:59')).toBe(1439);
  });

  it('returns null for anything that is not HH:MM in range', () => {
    for (const bad of ['24:00', '2:00', '12:60', '12-00', '', '12:00:00']) {
      expect(parseTime(bad), bad).toBeNull();
    }
  });
});

describe('localDate', () => {
  it('gives the calendar day in the zone, not in UTC', () => {
    // 02:30Z is 23:30 on 1 Dec in São Paulo.
    expect(localDate(new Date('2026-12-02T02:30:00Z'), SAO_PAULO)).toBe('2026-12-01');
  });
});

describe('wallMs', () => {
  it('reads the wall clock of an instant in the zone', () => {
    expect(wallMs(new Date('2026-12-03T05:00:00Z'), SAO_PAULO)).toBe(
      Date.UTC(2026, 11, 3, 2, 0, 0),
    );
  });
});

describe('triggerInstant', () => {
  it('finds the instant of a fixed-offset zone (São Paulo, UTC-3)', () => {
    expect(triggerInstant('2026-12-03', '02:00', SAO_PAULO)).toEqual(
      new Date('2026-12-03T05:00:00Z'),
    );
  });

  it('fires a Lisbon spring-gap trigger (01:30) at the transition instant', () => {
    // At 01:00Z on 29 Mar 2026 the clocks go from 01:00 to 02:00: the 01:30 wall time never occurs.
    expect(triggerInstant('2026-03-29', '01:30', LISBON)).toEqual(new Date('2026-03-29T01:00:00Z'));
  });

  it('picks the first of two occurrences of an autumn-repeat trigger (01:30)', () => {
    // At 01:00Z on 25 Oct 2026 the clocks go from 02:00 back to 01:00, so 01:30 happens twice.
    expect(triggerInstant('2026-10-25', '01:30', LISBON)).toEqual(new Date('2026-10-25T00:30:00Z'));
  });

  it('returns null for a malformed time', () => {
    expect(triggerInstant('2026-12-03', '25:00', SAO_PAULO)).toBeNull();
  });
});

describe('dueDates', () => {
  it('is due at the trigger and during the 5 minutes after it', () => {
    const trigger = new Date('2026-12-03T05:00:00Z');
    expect(dueDates(trigger, '02:00', SAO_PAULO)).toEqual(['2026-12-03']);
    expect(dueDates(new Date('2026-12-03T05:00:30Z'), '02:00', SAO_PAULO)).toEqual(['2026-12-03']);
  });

  it('is not due after the 5 minutes: T+5 min is out of the window', () => {
    expect(dueDates(new Date('2026-12-03T05:04:59Z'), '02:00', SAO_PAULO)).toEqual(['2026-12-03']);
    expect(dueDates(new Date('2026-12-03T05:05:00Z'), '02:00', SAO_PAULO)).toEqual([]);
  });

  it('is not due before the trigger', () => {
    expect(dueDates(new Date('2026-12-03T04:59:59Z'), '02:00', SAO_PAULO)).toEqual([]);
  });

  it('runs yesterday at 00:01 for a 23:58 trigger', () => {
    // 23:58 on 2 Dec is 02:58Z on 3 Dec; at 00:01 on 3 Dec (03:01Z) it is 3 minutes ago.
    expect(dueDates(new Date('2026-12-03T03:01:00Z'), '23:58', SAO_PAULO)).toEqual(['2026-12-02']);
  });

  it('fires once in the Lisbon spring gap, at the transition instant', () => {
    expect(dueDates(new Date('2026-03-29T01:00:00Z'), '01:30', LISBON)).toEqual(['2026-03-29']);
    expect(dueDates(new Date('2026-03-29T01:02:00Z'), '01:30', LISBON)).toEqual(['2026-03-29']);
  });

  it('fires once on the autumn repeat: the first occurrence is due, the second is not', () => {
    expect(dueDates(new Date('2026-10-25T00:30:00Z'), '01:30', LISBON)).toEqual(['2026-10-25']);
    // The second 01:30 (01:30Z) is an hour after the trigger, so it is outside the window.
    expect(dueDates(new Date('2026-10-25T01:30:00Z'), '01:30', LISBON)).toEqual([]);
  });

  it('is still due after a restart 30 seconds after the trigger', () => {
    expect(dueDates(new Date('2026-12-03T05:00:30Z'), '02:00', SAO_PAULO)).toEqual(['2026-12-03']);
  });
});
