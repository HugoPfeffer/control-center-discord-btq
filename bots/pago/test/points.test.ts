import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { addDays, weekdayMon0 } from '../src/days.js';
import {
  atRiskFor,
  careerStats,
  foldSeason,
  memberTotals,
  multiplierFor,
  priceCheckin,
  rulesFrom,
  weekdayMask,
  type FoldAdjustment,
  type MemberRow,
  type PointRow,
  type ScoringRules,
} from '../src/points.js';

const NONE: ReadonlySet<string> = new Set();
const WEEKEND = 96; // bits 5 and 6: sábado and domingo
const ALL_DAYS = 127;
const RULES = rulesFrom({ pointsPerCheckin: 1 });

/** Monday 2027-01-04 is weekdayMon0 0 (day 1 of the worked example). */
const MON = '2027-01-04';

/** `n` consecutive days from `start`, as `YYYY-MM-DD`. */
function span(start: string, n: number): string[] {
  return Array.from({ length: n }, (_, i) => addDays(start, i));
}

function at(day: string): Date {
  return new Date(`${day}T20:00:00Z`);
}

/** A stored row exactly as the database would hold it. */
function manual(
  day: string,
  points: number,
  multiplier: number,
  atRisk: number,
  restMask: number,
): PointRow {
  return { day, points, multiplier, atRisk, restMask, createdAt: at(day) };
}

/** Prices each day in turn under `rules` and stores the result, as `/pago` does. */
function play(
  days: readonly string[],
  rules: ScoringRules = RULES,
  paused: ReadonlySet<string> = NONE,
): PointRow[] {
  const rows: PointRow[] = [];
  for (const today of days) {
    const priced = priceCheckin(rows, today, rules, paused);
    rows.push({
      day: today,
      points: priced.points,
      multiplier: priced.multiplier,
      atRisk: priced.atRisk,
      restMask: priced.restMask,
      createdAt: at(today),
    });
  }
  return rows;
}

function fold(
  rows: readonly PointRow[],
  today: string,
  adjustments: readonly FoldAdjustment[] = [],
  pausedDays: ReadonlySet<string> = NONE,
) {
  return foldSeason({ rows, adjustments, today, pausedDays });
}

describe('weekdayMask', () => {
  it('sets bit i for weekdayMon0 i, from the manifest names', () => {
    expect(weekdayMask(['sábado', 'domingo'])).toBe(WEEKEND);
    expect(weekdayMask(['segunda'])).toBe(1);
    expect(weekdayMask(['terça'])).toBe(2);
    expect(weekdayMask(['domingo'])).toBe(64);
    expect(weekdayMask([])).toBe(0);
  });

  it('ignores duplicates and unknown names', () => {
    expect(weekdayMask(['segunda', 'segunda', 'funday'])).toBe(1);
    expect(weekdayMask(['sábado', 'sábado'])).toBe(32);
  });

  it('agrees with weekdayMon0 for the first week of 2027', () => {
    expect(weekdayMon0(MON)).toBe(0);
    expect(weekdayMon0('2027-01-09')).toBe(5);
    expect(weekdayMon0('2027-01-10')).toBe(6);
  });
});

describe('multiplierFor', () => {
  it('is 1 everywhere with flat scoring', () => {
    for (let s = 1; s <= 40; s += 1) expect(multiplierFor(s, [])).toBe(1);
  });

  it('climbs 1, 1, 2, 2, 3, 3 with the defaults, then holds the cap', () => {
    const climb = [1, 2, 3, 4, 5, 6].map((s) => multiplierFor(s, RULES.steps));
    expect(climb).toEqual([1, 1, 2, 2, 3, 3]);
    expect(multiplierFor(30, RULES.steps)).toBe(3);
  });

  it('takes the largest applicable multiplier for non-monotone and duplicate steps', () => {
    const steps = [
      { fromStreak: 5, multiplier: 3 },
      { fromStreak: 3, multiplier: 2 },
      { fromStreak: 3, multiplier: 4 },
      { fromStreak: 4, multiplier: 1 },
    ];
    expect(multiplierFor(2, steps)).toBe(1);
    expect(multiplierFor(3, steps)).toBe(4);
    expect(multiplierFor(4, steps)).toBe(4);
    expect(multiplierFor(9, steps)).toBe(4);
  });

  it('never falls as the streak grows, whatever the steps', () => {
    const steps = [
      { fromStreak: 7, multiplier: 2 },
      { fromStreak: 2, multiplier: 5 },
      { fromStreak: 4, multiplier: 3 },
    ];
    let previous = 1;
    for (let s = 1; s <= 12; s += 1) {
      const current = multiplierFor(s, steps);
      expect(current).toBeGreaterThanOrEqual(previous);
      previous = current;
    }
  });
});

describe('atRiskFor', () => {
  it('gives the penalty of each mode for a x3 check-in worth 3', () => {
    expect(atRiskFor(3, 3, 1, 'bonus')).toBe(2);
    expect(atRiskFor(3, 3, 1, 'lastCheckin')).toBe(3);
    expect(atRiskFor(3, 3, 1, 'none')).toBe(0);
  });

  it('is 0 for a x1 check-in under either penalty', () => {
    expect(atRiskFor(1, 1, 1, 'bonus')).toBe(0);
    expect(atRiskFor(1, 1, 1, 'lastCheckin')).toBe(0);
  });

  it('stays within [0, points] even for inconsistent input', () => {
    expect(atRiskFor(2, 1, 1, 'bonus')).toBe(0);
    expect(atRiskFor(1, 3, 1, 'bonus')).toBe(1);
    expect(atRiskFor(1, 3, 1, 'none')).toBe(0);
  });
});

describe('rulesFrom', () => {
  it('uses the spec defaults when the fields are absent', () => {
    expect(rulesFrom({ pointsPerCheckin: 2 })).toEqual({
      base: 2,
      steps: [
        { fromStreak: 3, multiplier: 2 },
        { fromStreak: 5, multiplier: 3 },
      ],
      penalty: 'bonus',
      restMask: WEEKEND,
    });
  });

  it('keeps explicit empty values: [] is flat scoring, [] rest days is no folga', () => {
    const rules = rulesFrom({
      pointsPerCheckin: 1,
      streakSteps: [],
      streakPenalty: 'none',
      restWeekdays: [],
    });
    expect(rules.steps).toEqual([]);
    expect(rules.penalty).toBe('none');
    expect(rules.restMask).toBe(0);
  });
});

describe('foldSeason', () => {
  it('counts 84 for 30 perfect days', () => {
    const rows = play(span(MON, 30));
    const result = fold(rows, '2027-02-03');
    expect(result.total).toBe(84);
    expect(result.checkins).toBe(30);
    expect(result.best).toBe(30);
  });

  it('reproduces the worked example of section 9.1 day by day (Ana)', () => {
    // Mon 04 to Fri 08, then Mon 11 and Tue 12, each priced against the rows
    // before it, as /pago would; Sat 09 and Sun 10 are folga and have no row.
    const weekRows = play([...span(MON, 5), '2027-01-11', '2027-01-12']);
    expect(weekRows.map((row) => row.points)).toEqual([1, 1, 2, 2, 3, 3, 3]);
    expect(weekRows.map((row) => row.multiplier)).toEqual([1, 1, 2, 2, 3, 3, 3]);
    expect(weekRows.at(-2)?.atRisk).toBe(2);

    // Through Sun 10 (today is Mon 11, so Mon 11 is pending, not a row yet).
    const sunday = fold(weekRows.slice(0, 5), '2027-01-11');
    expect(sunday.streak).toBe(5);
    expect(sunday.balance).toBe(9);
    expect(sunday.folgasSinceLastCheckin).toBe(2);
    expect(sunday.breaks).toEqual([]);

    const tuesday = fold(weekRows.slice(0, 6), '2027-01-12');
    expect(tuesday.streak).toBe(6);
    expect(tuesday.balance).toBe(12);

    const wednesday = fold(weekRows, '2027-01-13');
    expect(wednesday.streak).toBe(7);
    expect(wednesday.balance).toBe(15);
    expect(wednesday.breaks).toEqual([]);

    // Wed 13 has no check-in: a break of a run of 7 that costs the Tue 12 bonus (2).
    const thursday = fold(weekRows, '2027-01-14');
    expect(thursday.streak).toBe(0);
    expect(thursday.balance).toBe(13);
    expect(thursday.breaks).toEqual([{ day: '2027-01-13', streakLost: 7, lost: 2 }]);

    const evaluated = fold(weekRows, '2027-01-18');
    expect(evaluated.total).toBe(13);
  });

  it('reproduces the worked example for Bruno (36) and Caio (2)', () => {
    const bruno = play(span(MON, 14));
    expect(fold(bruno, '2027-01-18').total).toBe(36);

    const caio = play(['2027-01-04', '2027-01-07']);
    const caioFold = fold(caio, '2027-01-18');
    expect(caioFold.total).toBe(2);
    expect(caioFold.breaks.every((b) => b.lost === 0)).toBe(true);
  });

  it('a gap after a run below x2 costs nothing', () => {
    const rows = play(['2027-01-04', '2027-01-05', '2027-01-07']);
    const result = fold(rows, '2027-01-08');
    expect(result.breaks).toEqual([{ day: '2027-01-06', streakLost: 2, lost: 0 }]);
    expect(result.total).toBe(3);
  });

  it('charges one penalty per gap, however long the gap is', () => {
    const rows = play(span(MON, 5)); // balance 9, the Fri 08 row at risk 2
    const result = fold(rows, '2027-02-01');
    expect(result.breaks).toEqual([{ day: '2027-01-11', streakLost: 5, lost: 2 }]);
    expect(result.total).toBe(7);
    expect(result.balance).toBe(7);
  });

  it('a weekend folga keeps the streak and does not raise it', () => {
    const rows = play(span(MON, 5));
    const sunday = fold(rows, '2027-01-11');
    expect(sunday.streak).toBe(5);
    expect(sunday.folgasSinceLastCheckin).toBe(2);
    expect(sunday.breaks).toEqual([]);
  });

  it('a weekday miss breaks the streak to 0', () => {
    const rows = play(span(MON, 3)); // Mon, Tue, Wed; Wed row at risk 1
    const result = fold(rows, '2027-01-08');
    expect(result.streak).toBe(0);
    expect(result.breaks).toEqual([{ day: '2027-01-07', streakLost: 3, lost: 1 }]);
    expect(result.total).toBe(3);
  });

  it("decides a folga from the run's stored mask, not from current settings", () => {
    const noFolga = [
      manual('2027-01-04', 1, 1, 0, 0),
      manual('2027-01-05', 1, 1, 0, 0),
      manual('2027-01-06', 2, 2, 1, 0),
      manual('2027-01-07', 2, 2, 1, 0),
      manual('2027-01-08', 3, 3, 2, 0),
    ];
    const broken = fold(noFolga, '2027-01-10');
    expect(broken.breaks).toEqual([{ day: '2027-01-09', streakLost: 5, lost: 2 }]);
    expect(broken.total).toBe(7);

    const weekendFolga = noFolga.map((row) => ({ ...row, restMask: WEEKEND }));
    const rested = fold(weekendFolga, '2027-01-10');
    expect(rested.breaks).toEqual([]);
    expect(rested.total).toBe(9);
  });

  it('treats today without a check-in as pending, never missed', () => {
    const rows = play(span(MON, 4));
    const result = fold(rows, '2027-01-08');
    expect(result.breaks).toEqual([]);
    expect(result.streak).toBe(4);
    expect(result.total).toBe(6);
  });

  it('counts a row dated after today as a check-in', () => {
    const rows = [
      ...play(span(MON, 4)),
      manual('2027-01-09', 3, 3, 2, WEEKEND), // a Saturday after an evaluation on Fri 08
    ];
    const result = fold(rows, '2027-01-08');
    expect(result.breaks).toEqual([]);
    expect(result.streak).toBe(5);
    expect(result.total).toBe(9);
    expect(result.lastRow?.day).toBe('2027-01-09');
  });

  it('collapses duplicate days and keeps the earlier row', () => {
    const rows = [
      { ...manual('2027-01-04', 5, 1, 0, 0), createdAt: at('2027-01-04') },
      {
        ...manual('2027-01-04', 1, 1, 0, 0),
        createdAt: new Date('2027-01-04T08:00:00Z'),
      },
    ];
    const result = fold(rows, '2027-01-05');
    expect(result.checkins).toBe(1);
    expect(result.total).toBe(1);
  });

  it('gives the same result whatever the input order', () => {
    const rows = play(span(MON, 9));
    const adjustments: FoldAdjustment[] = [{ points: -2, day: '2027-01-06' }, { points: 3 }];
    const ordered = fold(rows, '2027-01-14', adjustments);
    const shuffled = fold([...rows].reverse(), '2027-01-14', [...adjustments].reverse());
    expect(shuffled).toEqual(ordered);
  });

  it('floors a dated adjustment at 0 on its day', () => {
    const rows = [
      manual('2027-01-04', 1, 1, 0, ALL_DAYS),
      manual('2027-01-05', 1, 1, 0, ALL_DAYS),
      manual('2027-01-07', 2, 1, 0, ALL_DAYS),
    ];
    // Wed 06 has no check-in. Rest on every day keeps the run, so the
    // penalty lands on Wed, the balance hits 0 and Thu's points are kept.
    const result = fold(rows, '2027-01-08', [{ points: -5, day: '2027-01-06' }]);
    expect(result.total).toBe(2);
  });

  it('applies undated adjustments after the fold with debt semantics', () => {
    const rows = [
      manual('2027-01-04', 1, 1, 0, ALL_DAYS),
      manual('2027-01-05', 1, 1, 0, ALL_DAYS),
      manual('2027-01-07', 2, 1, 0, ALL_DAYS),
    ];
    expect(fold(rows, '2027-01-08', [{ points: -5 }]).total).toBe(0);

    // A later point pays the debt first: 6 - 5 = 1.
    const more = [...rows, manual('2027-01-08', 2, 1, 0, ALL_DAYS)];
    expect(fold(more, '2027-01-09', [{ points: -5 }]).total).toBe(1);
  });

  it('adds dated adjustments on or after today without a floor', () => {
    const rows = play(span(MON, 2));
    const result = fold(rows, '2027-01-08', [{ points: 4, day: '2027-01-08' }]);
    expect(result.total).toBe(6);
  });

  it('ignores a paused date that is not a real calendar day', () => {
    const rows = play(span(MON, 5), RULES);
    const withInvalid = fold(rows, '2027-02-01', [], new Set(['2027-02-30']));
    const without = fold(rows, '2027-02-01');
    expect(withInvalid).toEqual(without);
    expect(withInvalid.breaks.length).toBe(1);
  });
});

describe('paused days', () => {
  it('restores the streak and cancels the penalty, without re-pricing later rows', () => {
    const paused: ReadonlySet<string> = new Set(['2027-01-07']);
    // Mon, Tue, Wed, then Fri (Thu is paused, so Fri continues the run).
    const rows = play(['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-08'], RULES, paused);
    expect(rows.map((row) => row.multiplier)).toEqual([1, 1, 2, 2]);

    const withPause = fold(rows, '2027-01-09', [], paused);
    expect(withPause.breaks).toEqual([]);
    expect(withPause.streak).toBe(4);
    expect(withPause.balance).toBe(6);
    expect(withPause.total).toBe(6);

    // The same stored rows without the pause break on Thu and lose the bonus of Wed.
    const withoutPause = fold(rows, '2027-01-09');
    expect(withoutPause.breaks).toEqual([{ day: '2027-01-07', streakLost: 3, lost: 1 }]);
    expect(withoutPause.total).toBe(5);
  });
});

describe('priceCheckin', () => {
  it('continues from yesterday and across a weekend', () => {
    const priors = play(span(MON, 5));
    const priced = priceCheckin(priors, '2027-01-11', RULES, NONE);
    expect(priced.streak).toBe(6);
    expect(priced.multiplier).toBe(3);
    expect(priced.points).toBe(3);
    expect(priced.lost).toBe(0);
    expect(priced.streakLost).toBe(0);
    expect(priced.folgasSinceLastCheckin).toBe(2);
    expect(priced.next).toBeNull();
    // Distinct days in [Jan 05, Jan 11]: Tue 05 to Fri 08, and Mon 11.
    expect(priced.week).toBe(5);
  });

  it('resets after a break and reports it', () => {
    const priors = [
      manual('2027-01-04', 1, 1, 0, WEEKEND),
      manual('2027-01-05', 1, 1, 0, WEEKEND),
      manual('2027-01-06', 2, 2, 1, WEEKEND),
    ];
    const priced = priceCheckin(priors, '2027-01-08', RULES, NONE);
    expect(priced.streak).toBe(1);
    expect(priced.points).toBe(1);
    expect(priced.lost).toBe(1);
    expect(priced.streakLost).toBe(3);
    expect(priced.folgasSinceLastCheckin).toBe(0);
    // Distinct days in [Jan 02, Jan 08]: Mon, Tue, Wed and today.
    expect(priced.week).toBe(4);
  });

  it('prices a first check-in of a season as s = 1 with the next step ahead', () => {
    const priced = priceCheckin([], MON, RULES, NONE);
    expect(priced.streak).toBe(1);
    expect(priced.multiplier).toBe(1);
    expect(priced.points).toBe(1);
    expect(priced.next).toEqual({ multiplier: 2, atStreak: 3 });
    expect(priced.week).toBe(1);
    expect(priced.lost).toBe(0);
  });

  it('reports the next step and nothing after the cap', () => {
    const afterOne = priceCheckin(play([MON]), '2027-01-05', RULES, NONE);
    expect(afterOne.streak).toBe(2);
    expect(afterOne.multiplier).toBe(1);
    expect(afterOne.next).toEqual({ multiplier: 2, atStreak: 3 });

    const atCap = priceCheckin(
      play([...span(MON, 5), '2027-01-11', '2027-01-12']),
      '2027-01-13',
      RULES,
      NONE,
    );
    expect(atCap.streak).toBe(8);
    expect(atCap.multiplier).toBe(3);
    expect(atCap.next).toBeNull();
  });

  it('computes at_risk for each penalty mode', () => {
    const priors = play(['2027-01-04', '2027-01-05'], rulesFrom({ pointsPerCheckin: 1 }));
    const bonus = priceCheckin(
      priors,
      '2027-01-06',
      rulesFrom({ pointsPerCheckin: 1, streakPenalty: 'bonus' }),
      NONE,
    );
    const last = priceCheckin(
      priors,
      '2027-01-06',
      rulesFrom({ pointsPerCheckin: 1, streakPenalty: 'lastCheckin' }),
      NONE,
    );
    const none = priceCheckin(
      priors,
      '2027-01-06',
      rulesFrom({ pointsPerCheckin: 1, streakPenalty: 'none' }),
      NONE,
    );
    // s' = 3, so x2 and 2 points: bonus 1, lastCheckin 2, none 0.
    expect(bonus.points).toBe(2);
    expect(bonus.atRisk).toBe(1);
    expect(last.atRisk).toBe(2);
    expect(none.atRisk).toBe(0);
  });

  it('snapshots the rest mask of the rules it was priced under', () => {
    const rules = rulesFrom({ pointsPerCheckin: 1, restWeekdays: ['segunda'] });
    expect(priceCheckin([], MON, rules, NONE).restMask).toBe(1);
  });

  it('ignores prior rows on or after today', () => {
    const priors = [manual('2027-01-04', 1, 1, 0, 0), manual('2027-01-08', 1, 1, 0, 0)];
    const priced = priceCheckin(priors, '2027-01-05', RULES, NONE);
    expect(priced.streak).toBe(2);
  });

  it('honours a paused day in the gap', () => {
    const paused: ReadonlySet<string> = new Set(['2027-01-06']);
    const priors = play(['2027-01-04', '2027-01-05'], RULES, paused);
    const priced = priceCheckin(priors, '2027-01-07', RULES, paused);
    expect(priced.lost).toBe(0);
    expect(priced.streakLost).toBe(0);
    expect(priced.streak).toBe(3);
  });
});

describe('the property: stored values are all that count', () => {
  it('leaves every total unchanged when the rules change after the rows exist', () => {
    const rulesA = rulesFrom({ pointsPerCheckin: 1 });
    const rulesB = rulesFrom({
      pointsPerCheckin: 3,
      streakSteps: [{ fromStreak: 2, multiplier: 5 }],
      streakPenalty: 'none',
      restWeekdays: [],
    });
    // Ana's season, with the open gap after Tue 12 still pending on Mon 18.
    const rows = play([...span(MON, 5), '2027-01-11', '2027-01-12'], rulesA);
    const before = fold(rows, '2027-01-18');
    expect(before.total).toBe(13);

    // Pricing a new check-in under rules B does not touch the stored rows.
    const next = priceCheckin(rows, '2027-01-18', rulesB, NONE);
    expect(next.points).toBe(3);
    expect(fold(rows, '2027-01-18')).toEqual(before);
    expect(fold([...rows], '2027-01-18').total).toBe(13);
  });
});

describe('memberTotals', () => {
  it('folds each member once, counts only the season, and hides nothing with check-ins', () => {
    const rows: MemberRow[] = [
      ...play(span(MON, 5)).map((row) => ({ ...row, userId: 'ana' })),
      ...play(span(MON, 14)).map((row) => ({ ...row, userId: 'bruno' })),
      ...play(['2027-01-04', '2027-01-07']).map((row) => ({ ...row, userId: 'caio' })),
    ];
    const totals = memberTotals({
      rows,
      adjustments: [
        { userId: 'caio', points: 5, season: 1 },
        { userId: 'caio', points: 9, season: 2 },
        { userId: 'dani', points: -2, season: 1 },
        { userId: 'ana', points: 100, season: 2 },
      ],
      season: 1,
      today: '2027-01-18',
      pausedDays: NONE,
    });

    expect(totals.map((t) => t.userId)).toEqual(['ana', 'bruno', 'caio', 'dani']);
    const byId = Object.fromEntries(totals.map((t) => [t.userId, t]));
    // Fri 08 is followed by a weekday with no check-in: the break costs 2.
    expect(byId['ana']).toMatchObject({ total: 7, checkins: 5 });
    expect(byId['bruno']).toMatchObject({ total: 36, checkins: 14 });
    expect(byId['caio']).toMatchObject({ total: 7, checkins: 2 });
    expect(byId['dani']).toEqual({ userId: 'dani', total: 0, checkins: 0, lastAt: null });
  });

  it('lists a member with check-ins at 0 and a member with only adjustments at 0', () => {
    const rows: MemberRow[] = [{ ...manual('2027-01-04', 1, 1, 0, 0), userId: 'eve' }];
    const totals = memberTotals({
      rows,
      adjustments: [{ userId: 'eve', points: -1, season: 1 }],
      season: 1,
      today: '2027-01-05',
      pausedDays: NONE,
    });
    expect(totals).toEqual([{ userId: 'eve', total: 0, checkins: 1, lastAt: at('2027-01-04') }]);
  });
});

describe('idle days in the fold', () => {
  it('finishes fast with a dated adjustment far before the first row, and counts it', () => {
    const rows = play(span(MON, 5));
    const started = performance.now();
    const dated = fold(rows, '2027-01-10', [{ points: 5, day: '0001-01-01' }]);
    const elapsed = performance.now() - started;
    expect(elapsed).toBeLessThan(50);
    // A positive dated adjustment on 0001 lifts the balance before any row, the same as an undated one after the fold.
    const undated = fold(rows, '2027-01-10', [{ points: 5 }]);
    expect(dated.total).toBe(undated.total);
    expect(dated.total).toBe(14);
  });

  it('floors a dated negative adjustment on an idle day, as it does on any day', () => {
    const rows = play(span(MON, 5));
    expect(fold(rows, '2027-01-10', [{ points: -3, day: '0001-01-01' }]).total).toBe(9);
  });

  it('still applies a dated adjustment that falls after a break, on its own day', () => {
    const rows = play(span(MON, 5));
    // Mon 11 breaks the run (lost 2, balance 9 to 7); the idle walk then reaches 2027-03-10.
    const result = fold(rows, '2027-03-18', [{ points: -1, day: '2027-03-10' }]);
    expect(result.breaks).toEqual([{ day: '2027-01-11', streakLost: 5, lost: 2 }]);
    expect(result.total).toBe(6);
  });
});

describe('priceCheckin with adjustments', () => {
  it('does not report a loss from a dated adjustment that took the balance down', () => {
    const rows = play(span(MON, 5));
    expect(rows.map((row) => row.points)).toEqual([1, 1, 2, 2, 3]);
    expect(rows.map((row) => row.atRisk)).toEqual([0, 0, 1, 1, 2]);
    const adjustments: FoldAdjustment[] = [{ points: -9, day: '2027-01-08' }];

    const priced = priceCheckin(rows, '2027-01-12', RULES, NONE, adjustments);
    expect(priced.lost).toBe(0);
    expect(priced.streakLost).toBe(5);
    expect(priced.streak).toBe(1);
  });

  it('keeps the loss when no adjustment is passed', () => {
    const rows = play(span(MON, 5));
    const priced = priceCheckin(rows, '2027-01-12', RULES, NONE);
    expect(priced.lost).toBe(2);
    expect(priced.streakLost).toBe(5);
  });
});

describe('careerStats (D-52)', () => {
  const NO_DAYS: ReadonlySet<string> = new Set();
  const day = (value: string, restMask = 0) => ({ day: value, restMask });

  it('counts distinct days, so a season-change day counts once', () => {
    // Mon 04 to Thu 07 in season 1 and season 2 (the 6th twice, with different masks). One run of four.
    const days = [...span(MON, 4).map((value) => day(value)), day('2027-01-06', 96)];
    const stats = careerStats(days, '2027-01-08', NO_DAYS);
    expect(stats).toEqual({ treinos: 4, bestRun: 4 });
  });

  it('keeps the run across a weekend folga of the career run', () => {
    // Fri 08, Sat 09 and Sun 10 are folga under the stored mask; Mon 11 continues the run.
    const days = [
      day('2027-01-08', 96),
      day('2027-01-09', 96),
      day('2027-01-10', 96),
      day('2027-01-11', 96),
    ];
    expect(careerStats(days, '2027-01-12', NO_DAYS)).toEqual({ treinos: 4, bestRun: 4 });
  });

  it('breaks a pre-0.6.0 run (mask 0) on the weekend', () => {
    // The rows before 0.6.0 store no folga, so Sat 09 and Sun 10 are misses and break the run.
    const days = [day('2027-01-08'), day('2027-01-11')];
    expect(careerStats(days, '2027-01-12', NO_DAYS)).toEqual({ treinos: 2, bestRun: 1 });
  });

  it('keeps a run across a paused day', () => {
    const days = [day('2027-01-04'), day('2027-01-05'), day('2027-01-07')];
    expect(careerStats(days, '2027-01-08', new Set(['2027-01-06']))).toEqual({
      treinos: 3,
      bestRun: 3,
    });
    // Without the pause the Wednesday is a miss, and the best run is the first two days.
    expect(careerStats(days, '2027-01-08', NO_DAYS)).toEqual({ treinos: 3, bestRun: 2 });
  });

  it('takes the strongest mask of a day listed twice', () => {
    // Listed first with no folga, then with the weekend: the weekend mask must win, so Sat 09 is folga.
    const days = [day('2027-01-08', 0), day('2027-01-08', 96), day('2027-01-11', 96)];
    expect(careerStats(days, '2027-01-12', NO_DAYS)).toEqual({ treinos: 2, bestRun: 2 });
  });

  it('leaves today pending and counts no run for an empty career', () => {
    expect(careerStats([], '2027-01-12', NO_DAYS)).toEqual({ treinos: 0, bestRun: 0 });
    expect(careerStats([day('2027-01-12')], '2027-01-12', NO_DAYS)).toEqual({
      treinos: 1,
      bestRun: 1,
    });
  });
});
