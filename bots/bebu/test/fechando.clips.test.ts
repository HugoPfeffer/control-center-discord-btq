import { describe, expect, it } from 'vitest';
import {
  clipMatches,
  orderCandidates,
  shuffle,
  weekOfMonth,
  weekdayKey,
  type FechandoClip,
} from '../src/fechando/clips.js';

const AUDIO = `https://bebu.example/media/${'a'.repeat(64)}.ogg`;

const clip = (name: string, over: Partial<FechandoClip> = {}): FechandoClip => ({
  name,
  enabled: true,
  audio: AUDIO,
  weekdays: [],
  weeksOfMonth: [],
  ...over,
});

/** A random source that always returns the same value: shuffles become predictable. */
const constant = (value: number) => (): number => value;

describe('weekOfMonth', () => {
  it('maps days 1 to 7 to week 1 and 29 to 31 to week 5', () => {
    expect(weekOfMonth(1)).toBe(1);
    expect(weekOfMonth(7)).toBe(1);
    expect(weekOfMonth(8)).toBe(2);
    expect(weekOfMonth(14)).toBe(2);
    expect(weekOfMonth(29)).toBe(5);
    expect(weekOfMonth(31)).toBe(5);
  });
});

describe('weekdayKey', () => {
  it('gives the Portuguese key of a calendar date, with no timezone involved', () => {
    expect(weekdayKey('2026-12-21')).toBe('seg'); // a Monday
    expect(weekdayKey('2026-12-20')).toBe('dom');
    expect(weekdayKey('2026-12-26')).toBe('sab');
    expect(weekdayKey('2026-12-25')).toBe('sex');
  });
});

describe('clipMatches', () => {
  it('matches every day when the clip has no rules', () => {
    expect(clipMatches(clip('a'), '2026-12-21')).toBe(true);
    expect(clipMatches(clip('a'), '2026-12-26')).toBe(true);
  });

  it('matches only its weekdays when it has weekday rules', () => {
    const c = clip('a', { weekdays: ['seg', 'sex'] });
    expect(clipMatches(c, '2026-12-21')).toBe(true); // Monday
    expect(clipMatches(c, '2026-12-25')).toBe(true); // Friday
    expect(clipMatches(c, '2026-12-22')).toBe(false); // Tuesday
  });

  it('matches only its weeks when it has week rules, week 5 included', () => {
    const c = clip('a', { weeksOfMonth: [5] });
    expect(clipMatches(c, '2026-12-28')).toBe(false); // day 28: week 4
    expect(clipMatches(c, '2026-12-29')).toBe(true); // day 29: week 5
    expect(clipMatches(c, '2026-12-31')).toBe(true);
  });

  it('needs both rules to match when it has both', () => {
    const c = clip('a', { weekdays: ['seg'], weeksOfMonth: [3] });
    expect(clipMatches(c, '2026-12-21')).toBe(true); // a Monday on day 21, which is week 3
    expect(clipMatches(c, '2026-12-14')).toBe(false); // a Monday, but week 2
    expect(clipMatches(c, '2026-12-15')).toBe(false); // week 3, but a Tuesday
  });

  it('gives the same answer with duplicated rule entries', () => {
    const c = clip('a', { weekdays: ['seg', 'seg'], weeksOfMonth: [3, 3] });
    expect(clipMatches(c, '2026-12-21')).toBe(true);
    expect(clipMatches(c, '2026-12-14')).toBe(false);
  });
});

describe('shuffle', () => {
  it('keeps every item and leaves the input alone', () => {
    const input = [1, 2, 3, 4, 5];
    const out = shuffle(input, () => 0.5);
    expect([...out].sort()).toEqual([1, 2, 3, 4, 5]);
    expect(input).toEqual([1, 2, 3, 4, 5]);
  });
});

describe('orderCandidates', () => {
  it('drops disabled clips and clips that were removed from the list', () => {
    const clips = [clip('on'), clip('off', { enabled: false })];
    expect(orderCandidates(clips, 'random', '2026-12-21', constant(0)).map((c) => c.name)).toEqual([
      'on',
    ]);
    expect(orderCandidates([], 'random', '2026-12-21', constant(0))).toEqual([]);
  });

  it('in scheduled mode tries the clips matching the day first, then any enabled clip', () => {
    const clips = [
      clip('weekend', { weekdays: ['sab', 'dom'] }),
      clip('monday', { weekdays: ['seg'] }),
      clip('any'),
    ];
    const names = orderCandidates(clips, 'scheduled', '2026-12-21', constant(0.99)).map(
      (c) => c.name,
    );
    expect(names[0]).toBe('monday');
    expect(names.slice(1).sort()).toEqual(['any', 'weekend']);
  });

  it('in scheduled mode still falls back to a random clip when nothing matches', () => {
    const clips = [clip('weekend', { weekdays: ['sab', 'dom'] })];
    expect(
      orderCandidates(clips, 'scheduled', '2026-12-21', constant(0)).map((c) => c.name),
    ).toEqual(['weekend']);
  });

  it('in random mode ignores the rules and shuffles every enabled clip', () => {
    const clips = [clip('monday', { weekdays: ['seg'] }), clip('tuesday', { weekdays: ['ter'] })];
    const names = orderCandidates(clips, 'random', '2026-12-21', constant(0)).map((c) => c.name);
    expect(names.sort()).toEqual(['monday', 'tuesday']);
  });

  it('plays a clip whose rules are only a week on the week it is for', () => {
    const clips = [clip('week5', { weeksOfMonth: [5] }), clip('week1', { weeksOfMonth: [1] })];
    const names = orderCandidates(clips, 'scheduled', '2026-12-30', constant(0)).map((c) => c.name);
    expect(names[0]).toBe('week5');
  });

  it('deduplicates rule entries in the candidates it returns', () => {
    const [first] = orderCandidates(
      [clip('a', { weekdays: ['seg', 'seg', 'ter'], weeksOfMonth: [3, 3] })],
      'scheduled',
      '2026-12-21',
      constant(0),
    );
    expect(first).toMatchObject({ weekdays: ['seg', 'ter'], weeksOfMonth: [3] });
  });

  it('treats no rules as every day when scheduled, so the clip is always first', () => {
    const clips = [clip('daily'), clip('monday', { weekdays: ['seg'] })];
    const names = orderCandidates(clips, 'scheduled', '2026-12-22', constant(0)).map((c) => c.name);
    expect(names).toEqual(['daily', 'monday']);
  });
});
