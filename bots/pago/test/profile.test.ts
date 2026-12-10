import { describe, expect, it } from 'vitest';
import { dayKey } from '../src/ranking.js';
import { buildRanking, rank } from '../src/ranking.js';
import {
  achievements,
  addDays,
  buildRankingModel,
  buildStatsModel,
  dayNumber,
  drawnRows,
  rollingWeek,
  standings,
  streaks,
  weekdayMon0,
  type Identity,
  type Standing,
} from '../src/profile.js';
import type { SeasonTotal } from '../src/store.js';
import { figurePick } from '../src/render/figure-pick.js';
import { manifestConfig } from './helpers.js';

const config = await manifestConfig();
const BASE = config.defaults();

const at = (iso: string): Date => new Date(iso);

const totalOf = (
  userId: string,
  total: number,
  checkins: number,
  lastAt = '2026-12-01T00:00:00Z',
): SeasonTotal => ({ userId, total, checkins, lastAt: at(lastAt) });

const ANA: Identity = { name: 'Ana', avatar: null, avatarKey: 'ana' };

describe('dayNumber and addDays', () => {
  it('counts whole days on the UTC calendar', () => {
    expect(dayNumber('1970-01-01')).toBe(0);
    expect(dayNumber('1970-01-02') - dayNumber('1970-01-01')).toBe(1);
  });

  it('throws on a malformed or impossible key', () => {
    expect(() => dayNumber('2026-12-1')).toThrow(RangeError);
    expect(() => dayNumber('nope')).toThrow(RangeError);
    expect(() => dayNumber('2026-02-30')).toThrow(RangeError);
    expect(() => dayNumber('2026-13-01')).toThrow(RangeError);
  });

  it('crosses months, years and leap days', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2028-02-29', 1)).toBe('2028-03-01');
    expect(addDays('2026-12-10', -6)).toBe('2026-12-04');
  });
});

describe('weekdayMon0', () => {
  it('is 0 for segunda and 6 for domingo', () => {
    expect(weekdayMon0('2026-12-07')).toBe(0);
    expect(weekdayMon0('2026-12-06')).toBe(6);
    expect(weekdayMon0('2026-12-10')).toBe(3);
  });
});

describe('streaks', () => {
  const today = '2026-12-10';

  it('is zero for no days', () => {
    expect(streaks([], today)).toEqual({ current: 0, best: 0 });
  });

  it('counts three in a row ending today', () => {
    expect(streaks(['2026-12-08', '2026-12-09', '2026-12-10'], today)).toEqual({
      current: 3,
      best: 3,
    });
  });

  it('keeps a run alive while today is still pending', () => {
    expect(streaks(['2026-12-08', '2026-12-09'], today)).toEqual({ current: 2, best: 2 });
  });

  it('breaks when yesterday was missed', () => {
    expect(streaks(['2026-12-07', '2026-12-08'], today)).toEqual({ current: 0, best: 2 });
  });

  it('keeps a best run that is earlier than the current one', () => {
    const days = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-05', '2026-12-06'];
    expect(streaks(days, '2026-12-07')).toEqual({ current: 2, best: 3 });
  });

  it('runs across the year end', () => {
    expect(streaks(['2026-12-30', '2026-12-31', '2027-01-01'], '2027-01-01')).toEqual({
      current: 3,
      best: 3,
    });
  });

  it('accepts unsorted input with duplicates', () => {
    const days = ['2026-12-10', '2026-12-08', '2026-12-09', '2026-12-09', '2026-12-08'];
    expect(streaks(days, today)).toEqual({ current: 3, best: 3 });
  });

  it('treats a latest day after today as alive', () => {
    const days = ['2026-12-08', '2026-12-09', '2026-12-10'];
    expect(streaks(days, '2026-12-08')).toEqual({ current: 3, best: 3 });
  });
});

describe('dayStartHour and DST', () => {
  it('starts the day at 4 in São Paulo', () => {
    expect(dayKey(at('2026-12-09T05:00:00Z'), 'America/Sao_Paulo', 4)).toBe('2026-12-08');
    expect(dayKey(at('2026-12-09T07:00:00Z'), 'America/Sao_Paulo', 4)).toBe('2026-12-09');
  });

  it('follows the Lisbon offset change in spring and autumn', () => {
    // 2026-03-29: clocks go forward at 01:00 UTC. 02:30Z is 03:30 local.
    expect(dayKey(at('2026-03-29T02:30:00Z'), 'Europe/Lisbon', 4)).toBe('2026-03-28');
    expect(dayKey(at('2026-03-29T03:00:00Z'), 'Europe/Lisbon', 4)).toBe('2026-03-29');
    // 2026-10-25: clocks go back at 01:00 UTC. 03:00Z is 03:00 local.
    expect(dayKey(at('2026-10-25T03:00:00Z'), 'Europe/Lisbon', 4)).toBe('2026-10-24');
    expect(dayKey(at('2026-10-25T04:00:00Z'), 'Europe/Lisbon', 4)).toBe('2026-10-25');
  });
});

describe('rollingWeek', () => {
  it('starts on the weekday of today minus six and ends with today', () => {
    const week = rollingWeek(
      ['2026-12-04', '2026-12-06', '2026-12-08', '2026-12-09'],
      '2026-12-10',
    );
    expect(week.start).toBe(4);
    expect(week.days).toEqual(['paid', 'missed', 'paid', 'missed', 'paid', 'paid', 'pending']);
  });

  it('marks today paid when it is checked in', () => {
    const week = rollingWeek(['2026-12-10'], '2026-12-10');
    expect(week.days.at(-1)).toBe('paid');
    expect(week.days.slice(0, 6).every((state) => state === 'missed')).toBe(true);
  });
});

describe('achievements', () => {
  it('earns nothing below the bronze thresholds', () => {
    expect(achievements(9, 6)).toEqual([]);
  });

  it('earns each tier exactly at its threshold', () => {
    expect(achievements(10, 7)).toEqual([
      { kind: 'checkins', tier: 'bronze', value: 10 },
      { kind: 'streak', tier: 'bronze', value: 7 },
    ]);
    expect(achievements(49, 13)).toEqual([
      { kind: 'checkins', tier: 'bronze', value: 10 },
      { kind: 'streak', tier: 'bronze', value: 7 },
    ]);
    expect(achievements(50, 14)).toEqual([
      { kind: 'checkins', tier: 'silver', value: 50 },
      { kind: 'streak', tier: 'silver', value: 14 },
    ]);
    expect(achievements(99, 29)).toEqual([
      { kind: 'checkins', tier: 'silver', value: 50 },
      { kind: 'streak', tier: 'silver', value: 14 },
    ]);
    expect(achievements(100, 30)).toEqual([
      { kind: 'checkins', tier: 'gold', value: 100 },
      { kind: 'streak', tier: 'gold', value: 30 },
    ]);
    expect(achievements(249, 59)).toEqual([
      { kind: 'checkins', tier: 'gold', value: 100 },
      { kind: 'streak', tier: 'gold', value: 30 },
    ]);
    expect(achievements(250, 60)).toEqual([
      { kind: 'checkins', tier: 'pago', value: 250 },
      { kind: 'streak', tier: 'pago', value: 60 },
    ]);
  });
});

describe('standings', () => {
  const totals = [
    totalOf('a', 5, 2, '2026-12-05T00:00:00Z'),
    totalOf('b', 5, 3, '2026-12-02T00:00:00Z'),
    totalOf('c', 2, 1),
  ];
  const adjustments = [
    { userId: 'd', points: 4, season: 1, reason: 'bonus' },
    { userId: 'a', points: 9, season: 2, reason: 'other season' },
  ];

  it('equals rank(buildRanking(...)) in order and positions, with adjustments-only members at 0 check-ins', () => {
    const result = standings(totals, adjustments, 1);
    const expected = rank(buildRanking(totals, adjustments, 1));
    expect(result.map(({ userId, total, position }) => ({ userId, total, position }))).toEqual(
      expected,
    );
    expect(result).toEqual([
      { userId: 'b', total: 5, position: 1, checkins: 3 },
      { userId: 'a', total: 5, position: 1, checkins: 2 },
      { userId: 'd', total: 4, position: 3, checkins: 0 },
      { userId: 'c', total: 2, position: 4, checkins: 1 },
    ]);
  });
});

describe('buildStatsModel', () => {
  const all = standings(
    [totalOf('a', 5, 2, '2026-12-05T00:00:00Z'), totalOf('b', 5, 3, '2026-12-02T00:00:00Z')],
    [{ userId: 'd', points: 4, season: 1, reason: 'bonus' }],
    1,
  );

  it('models a ranked caller', () => {
    const model = buildStatsModel({
      figures: [],
      standings: all,
      days: ['2026-12-09', '2026-12-10'],
      today: '2026-12-10',
      userId: 'a',
      identity: ANA,
      settings: BASE,
    });
    expect(model).toEqual({
      name: 'Ana',
      avatar: null,
      avatarKey: 'ana',
      position: 1,
      total: 5,
      checkins: 2,
      checkinWord: 'TREINOS',
      pointWord: 'PONTOS',
      season: 1,
      streak: 2,
      bestStreak: 2,
      week: ['missed', 'missed', 'missed', 'missed', 'missed', 'paid', 'paid'],
      weekStart: 4,
      achievements: [],
      figure: null,
    });
  });

  it('models an unranked caller with no position', () => {
    const model = buildStatsModel({
      figures: [],
      standings: all,
      days: [],
      today: '2026-12-10',
      userId: 'z',
      identity: ANA,
      settings: BASE,
    });
    expect(model).not.toHaveProperty('position');
    expect(model.total).toBe(0);
    expect(model.checkins).toBe(0);
    expect(model.streak).toBe(0);
    expect(model.week.at(-1)).toBe('pending');
    expect(model.achievements).toEqual([]);
  });

  it('models an adjustments-only caller at 0 check-ins', () => {
    const model = buildStatsModel({
      figures: [],
      standings: all,
      days: [],
      today: '2026-12-10',
      userId: 'd',
      identity: ANA,
      settings: BASE,
    });
    expect(model.position).toBe(3);
    expect(model.total).toBe(4);
    expect(model.checkins).toBe(0);
    expect(model.checkinWord).toBe('TREINOS');
  });

  it('uses the singular point word for a total of exactly one', () => {
    const single = standings([totalOf('s', 1, 1)], [], 1);
    const model = buildStatsModel({
      figures: [],
      standings: single,
      days: ['2026-12-10'],
      today: '2026-12-10',
      userId: 's',
      identity: ANA,
      settings: BASE,
    });
    // The points word repeats the check-in word under the defaults, so the image says PONTO.
    expect(model.pointWord).toBe('PONTO');
    expect(model.checkinWord).toBe('TREINO');
  });
});

/** Thirteen members, best first; member `m01` has the most points. */
function thirteen(): Standing[] {
  return Array.from({ length: 13 }, (_, index) => ({
    userId: `m${String(index + 1).padStart(2, '0')}`,
    total: 14 - index,
    checkins: 14 - index,
    position: index + 1,
  }));
}

describe('drawnRows', () => {
  const all = thirteen();

  it('draws rankingSize rows, at most ten', () => {
    expect(drawnRows(all, 25)).toHaveLength(10);
    expect(drawnRows(all, 3)).toHaveLength(3);
    expect(drawnRows(all, 0)).toHaveLength(1);
  });
});

describe('buildRankingModel', () => {
  const all = thirteen();
  const identities = new Map<string, Identity>([
    ['m01', { name: 'Ana', avatar: null, avatarKey: 'a' }],
    ['m02', { name: 'Bia', avatar: null, avatarKey: 'b' }],
  ]);

  it('draws ten rows of thirteen with three more, and marks the caller', () => {
    const model = buildRankingModel({
      figures: [],
      all,
      drawn: drawnRows(all, 25),
      identities,
      userId: 'm02',
      settings: { ...BASE, rankingSize: 25 },
    });
    expect(model.rows).toHaveLength(10);
    expect(model.more).toBe(3);
    expect(model.rows[1]).toMatchObject({ userId: 'm02', you: true, name: 'Bia' });
    expect(model.rows.filter((row) => row.you === true)).toHaveLength(1);
    expect(model.rows[0]).not.toHaveProperty('you');
    expect(model.rows[2]).toMatchObject({ name: 'MEMBRO', avatar: null, avatarKey: 'initial' });
    expect(model).not.toHaveProperty('callerPosition');
  });

  it('draws three rows and counts ten more with rankingSize 3', () => {
    const model = buildRankingModel({
      figures: [],
      all,
      drawn: drawnRows(all, 3),
      identities,
      userId: 'm01',
      settings: { ...BASE, rankingSize: 3 },
    });
    expect(model.rows).toHaveLength(3);
    expect(model.more).toBe(10);
  });

  it('leaves out you and sets callerPosition when the caller is below the cut', () => {
    const model = buildRankingModel({
      figures: [],
      all,
      drawn: drawnRows(all, 3),
      identities,
      userId: 'm12',
      settings: { ...BASE, rankingSize: 3 },
    });
    expect(model.rows.some((row) => row.you === true)).toBe(false);
    expect(model.callerPosition).toBe(12);
  });

  it('has an empty text and no rows for an empty season', () => {
    const model = buildRankingModel({
      figures: [],
      all: [],
      drawn: [],
      identities,
      userId: 'm01',
      settings: BASE,
    });
    expect(model.rows).toEqual([]);
    expect(model.more).toBe(0);
    expect(model.emptyText).toBe('NINGUÉM PAGOU O TREINO AINDA');
    expect(model.pointWord).toBe('PONTOS');
  });
});

describe('figures in the models (D-50)', () => {
  const FILES = ['one.png', 'two.png', 'three.png'];
  const all = thirteen();
  const identities = new Map<string, Identity>();

  it('gives the caller the figure of their id, and none when showFigure is off', () => {
    const on = buildStatsModel({
      standings: all,
      days: ['2026-12-10'],
      today: '2026-12-10',
      userId: 'm02',
      identity: ANA,
      settings: BASE,
      figures: FILES,
    });
    expect(on.figure).toBe(figurePick('m02', FILES));
    const off = buildStatsModel({
      standings: all,
      days: ['2026-12-10'],
      today: '2026-12-10',
      userId: 'm02',
      identity: ANA,
      settings: { ...BASE, showFigure: false },
      figures: FILES,
    });
    expect(off.figure).toBeNull();
  });

  it('gives no stats figure while the index is empty', () => {
    const model = buildStatsModel({
      standings: all,
      days: [],
      today: '2026-12-10',
      userId: 'm02',
      identity: ANA,
      settings: BASE,
      figures: [],
    });
    expect(model.figure).toBeNull();
  });

  it('gives the ranking the figure of the season leader, the first drawn row', () => {
    const model = buildRankingModel({
      all,
      drawn: drawnRows(all, 3),
      identities,
      userId: 'm99',
      settings: BASE,
      figures: FILES,
    });
    expect(model.figure).toBe(figurePick(all[0]?.userId ?? '', FILES));
    const off = buildRankingModel({
      all,
      drawn: drawnRows(all, 3),
      identities,
      userId: 'm99',
      settings: { ...BASE, showFigure: false },
      figures: FILES,
    });
    expect(off.figure).toBeNull();
  });

  it('gives no ranking figure without rows', () => {
    const model = buildRankingModel({
      all: [],
      drawn: [],
      identities,
      userId: 'm99',
      settings: BASE,
      figures: FILES,
    });
    expect(model.figure).toBeNull();
  });
});
