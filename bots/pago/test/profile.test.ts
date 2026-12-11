import { describe, expect, it } from 'vitest';
import type { MemberRow } from '../src/points.js';
import { dayKey } from '../src/ranking.js';
import {
  achievements,
  addDays,
  buildRankingModel,
  buildStatsModel,
  dayNumber,
  drawnRows,
  newAchievements,
  rollingWeek,
  standings,
  weekdayMon0,
  type Identity,
  type Standing,
} from '../src/profile.js';
import { figurePick } from '../src/render/figure-pick.js';
import { manifestConfig } from './helpers.js';

const config = await manifestConfig();
const BASE = config.defaults();

const at = (iso: string): Date => new Date(iso);

/** Stored rows of one member: [day, points] pairs, multiplier 1, no penalty, no folga unless `restMask` says so. */
function rowsOf(userId: string, entries: [string, number][], restMask = 0): MemberRow[] {
  return entries.map(([day, points]) => ({
    userId,
    day,
    points,
    multiplier: 1,
    atRisk: 0,
    restMask,
    createdAt: at(`${day}T12:00:00Z`),
  }));
}

const NO_PAUSE: ReadonlySet<string> = new Set();
/** A member with no career days: the badges are all unearned. */
const NO_CAREER = { treinos: 0, bestRun: 0 };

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

  it('earns each tier exactly at its threshold (D-52: 10, 50, 150, 365 and 7, 30, 100, 250)', () => {
    expect(achievements(10, 7)).toEqual([
      { kind: 'checkins', tier: 'bronze', value: 10 },
      { kind: 'streak', tier: 'bronze', value: 7 },
    ]);
    expect(achievements(49, 29)).toEqual([
      { kind: 'checkins', tier: 'bronze', value: 10 },
      { kind: 'streak', tier: 'bronze', value: 7 },
    ]);
    expect(achievements(50, 30)).toEqual([
      { kind: 'checkins', tier: 'silver', value: 50 },
      { kind: 'streak', tier: 'silver', value: 30 },
    ]);
    expect(achievements(149, 99)).toEqual([
      { kind: 'checkins', tier: 'silver', value: 50 },
      { kind: 'streak', tier: 'silver', value: 30 },
    ]);
    expect(achievements(150, 100)).toEqual([
      { kind: 'checkins', tier: 'gold', value: 150 },
      { kind: 'streak', tier: 'gold', value: 100 },
    ]);
    expect(achievements(364, 249)).toEqual([
      { kind: 'checkins', tier: 'gold', value: 150 },
      { kind: 'streak', tier: 'gold', value: 100 },
    ]);
    expect(achievements(365, 250)).toEqual([
      { kind: 'checkins', tier: 'pago', value: 365 },
      { kind: 'streak', tier: 'pago', value: 250 },
    ]);
  });

  it('reads 100 treinos as silver and 250 as gold: gold starts at 150 under the career table', () => {
    expect(achievements(100, 0)).toEqual([{ kind: 'checkins', tier: 'silver', value: 50 }]);
    expect(achievements(250, 0)).toEqual([{ kind: 'checkins', tier: 'gold', value: 150 }]);
  });
});

describe('newAchievements (P3)', () => {
  it('lists the tier a check-in reaches, and nothing when no threshold is crossed', () => {
    expect(newAchievements({ treinos: 9, bestRun: 6 }, { treinos: 10, bestRun: 6 })).toEqual([
      { kind: 'checkins', tier: 'bronze', value: 10 },
    ]);
    expect(newAchievements({ treinos: 10, bestRun: 6 }, { treinos: 10, bestRun: 6 })).toEqual([]);
  });

  it('lists both kinds, each lowest tier first, when one check-in crosses both', () => {
    expect(newAchievements({ treinos: 49, bestRun: 29 }, { treinos: 50, bestRun: 30 })).toEqual([
      { kind: 'checkins', tier: 'silver', value: 50 },
      { kind: 'streak', tier: 'silver', value: 30 },
    ]);
  });

  it('lists every tier crossed in one jump, lowest first, and never a tier already held', () => {
    expect(newAchievements({ treinos: 0, bestRun: 0 }, { treinos: 150, bestRun: 0 })).toEqual([
      { kind: 'checkins', tier: 'bronze', value: 10 },
      { kind: 'checkins', tier: 'silver', value: 50 },
      { kind: 'checkins', tier: 'gold', value: 150 },
    ]);
    expect(newAchievements({ treinos: 50, bestRun: 0 }, { treinos: 51, bestRun: 0 })).toEqual([]);
  });
});

describe('standings', () => {
  const rows = [
    ...rowsOf('a', [
      ['2026-12-04', 3],
      ['2026-12-05', 2],
    ]),
    ...rowsOf('b', [
      ['2026-12-01', 2],
      ['2026-12-02', 2],
      ['2026-12-03', 1],
    ]),
    ...rowsOf('c', [['2026-12-06', 2]]),
  ];
  const adjustments = [
    { userId: 'd', points: 4, season: 1 },
    { userId: 'a', points: 9, season: 2 },
  ];

  it('orders by total, then check-ins, shares positions only on equal total and check-ins, and counts adjustments-only members at 0 check-ins', () => {
    expect(
      standings({ rows, adjustments, season: 1, today: '2026-12-10', pausedDays: NO_PAUSE }),
    ).toEqual([
      { userId: 'b', total: 5, position: 1, checkins: 3 },
      { userId: 'a', total: 5, position: 2, checkins: 2 },
      { userId: 'd', total: 4, position: 3, checkins: 0 },
      { userId: 'c', total: 2, position: 4, checkins: 1 },
    ]);
  });
});

describe('buildStatsModel', () => {
  const rows = [
    ...rowsOf('a', [
      ['2026-12-09', 2],
      ['2026-12-10', 3],
    ]),
    ...rowsOf('b', [
      ['2026-12-01', 2],
      ['2026-12-02', 2],
      ['2026-12-03', 1],
    ]),
  ];
  const adjustments = [{ userId: 'd', points: 4, season: 1 }];
  const all = standings({
    rows,
    adjustments,
    season: 1,
    today: '2026-12-10',
    pausedDays: NO_PAUSE,
  });

  it('models a ranked caller, with the streak folded from the caller rows', () => {
    const model = buildStatsModel({
      figures: [],
      standings: all,
      career: NO_CAREER,
      callerRows: rowsOf('a', [
        ['2026-12-09', 2],
        ['2026-12-10', 3],
      ]),
      today: '2026-12-10',
      pausedDays: NO_PAUSE,
      userId: 'a',
      identity: ANA,
      settings: BASE,
    });
    expect(model).toEqual({
      name: 'Ana',
      avatar: null,
      avatarKey: 'ana',
      // Tied on total with b, who has more check-ins: b ranks first, a second (pago invariant 11).
      position: 2,
      total: 5,
      checkins: 2,
      checkinWord: 'TREINOS',
      pointWord: 'PONTOS',
      season: 1,
      streak: 2,
      streakPoints: 3,
      bestStreak: 2,
      career: NO_CAREER,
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
      career: NO_CAREER,
      callerRows: [],
      today: '2026-12-10',
      pausedDays: NO_PAUSE,
      userId: 'z',
      identity: ANA,
      settings: BASE,
    });
    expect(model).not.toHaveProperty('position');
    expect(model.total).toBe(0);
    expect(model.checkins).toBe(0);
    expect(model.streak).toBe(0);
    expect(model.streakPoints).toBe(0);
    expect(model.week.at(-1)).toBe('pending');
    expect(model.achievements).toEqual([]);
  });

  it('models an adjustments-only caller at 0 check-ins', () => {
    const model = buildStatsModel({
      figures: [],
      standings: all,
      career: NO_CAREER,
      callerRows: [],
      today: '2026-12-10',
      pausedDays: NO_PAUSE,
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
    const single = standings({
      rows: rowsOf('s', [['2026-12-10', 1]]),
      adjustments: [],
      season: 1,
      today: '2026-12-10',
      pausedDays: NO_PAUSE,
    });
    const model = buildStatsModel({
      figures: [],
      standings: single,
      career: NO_CAREER,
      callerRows: rowsOf('s', [['2026-12-10', 1]]),
      today: '2026-12-10',
      pausedDays: NO_PAUSE,
      userId: 's',
      identity: ANA,
      settings: BASE,
    });
    // The points word repeats the check-in word under the defaults, so the image says PONTO.
    expect(model.pointWord).toBe('PONTO');
    expect(model.checkinWord).toBe('TREINO');
  });

  it('keeps a run across a weekend folga, as the fold does', () => {
    // Friday with the weekend as rest days; Saturday and Sunday are folga, Monday continues the run.
    // Today is Tuesday, still pending, so the run is alive.
    const callerRows = [
      ...rowsOf('a', [['2026-12-04', 1]], 96),
      ...rowsOf('a', [['2026-12-07', 1]], 96),
    ];
    const model = buildStatsModel({
      figures: [],
      standings: all,
      career: NO_CAREER,
      callerRows,
      today: '2026-12-08',
      pausedDays: NO_PAUSE,
      userId: 'a',
      identity: ANA,
      settings: BASE,
    });
    expect(model.streak).toBe(2);
    expect(model.bestStreak).toBe(2);
  });

  it('ends the run at a missed weekday', () => {
    // Thursday 3 is the last check-in; Friday 4 is a weekday with no check-in, so the run ended.
    const callerRows = rowsOf(
      'a',
      [
        ['2026-12-01', 1],
        ['2026-12-03', 1],
      ],
      96,
    );
    const model = buildStatsModel({
      figures: [],
      standings: all,
      career: NO_CAREER,
      callerRows,
      today: '2026-12-10',
      pausedDays: NO_PAUSE,
      userId: 'a',
      identity: ANA,
      settings: BASE,
    });
    expect(model.streak).toBe(0);
    expect(model.bestStreak).toBe(1);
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

describe('career badges in the stats model (D-52)', () => {
  it('earns the badges from the career numbers, not the season counts', () => {
    // Two check-ins this season (the banner's count) and a career of 50 treinos and a best run of 30.
    const model = buildStatsModel({
      figures: [],
      standings: standings({
        rows: rowsOf('a', [
          ['2026-12-09', 1],
          ['2026-12-10', 1],
        ]),
        adjustments: [],
        season: 1,
        today: '2026-12-10',
        pausedDays: NO_PAUSE,
      }),
      career: { treinos: 50, bestRun: 30 },
      callerRows: rowsOf('a', [
        ['2026-12-09', 1],
        ['2026-12-10', 1],
      ]),
      today: '2026-12-10',
      pausedDays: NO_PAUSE,
      userId: 'a',
      identity: ANA,
      settings: BASE,
    });
    expect(model.checkins).toBe(2);
    expect(model.career).toEqual({ treinos: 50, bestRun: 30 });
    expect(model.achievements).toEqual([
      { kind: 'checkins', tier: 'silver', value: 50 },
      { kind: 'streak', tier: 'silver', value: 30 },
    ]);
  });
});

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
      career: NO_CAREER,
      callerRows: [],
      today: '2026-12-10',
      pausedDays: NO_PAUSE,
      userId: 'm02',
      identity: ANA,
      settings: BASE,
      figures: FILES,
    });
    expect(on.figure).toBe(figurePick('m02', FILES));
    const off = buildStatsModel({
      standings: all,
      career: NO_CAREER,
      callerRows: [],
      today: '2026-12-10',
      pausedDays: NO_PAUSE,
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
      career: NO_CAREER,
      callerRows: [],
      today: '2026-12-10',
      pausedDays: NO_PAUSE,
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
