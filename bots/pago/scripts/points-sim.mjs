// Deterministic comparison of pago points systems. Plain Node, no dependencies, seeded PRNG (mulberry32).
// Run: node sim.mjs [seeds=400]
// Day model: integer day index, day 0 = a Monday. weekday(d) = d mod 7 (0 = Mon .. 6 = Sun).
// Calendar week of d = floor(d / 7) (equivalent to weekStart(n) = n - ((n+3) mod 7) in epoch-day space).
// "today" = first day that is NOT closed (pending). End of a season of L days: today = L (all of 0..L-1 closed).

const SEEDS = Number(process.argv[2] ?? 400);

// ---------------------------------------------------------------- PRNG
function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const randInt = (rng, lo, hi) => lo + Math.floor(rng() * (hi - lo + 1)); // inclusive

// ---------------------------------------------------------------- systems
// ladder: [{from, pts}] -> points for the check-in that makes the streak s (base 1, so pts == multiplier).
// atRisk(s, pts): amount stored on the row, charged once at a break. rest: {mode: 'none'|'week'|'rolling7', n}.
const ptsFor = (s, ladder) => {
  let p = 1;
  for (const st of ladder) if (s >= st.from) p = st.pts;
  return p;
};

const L125 = (cap) => [
  { from: 1, pts: 1 },
  { from: 3, pts: 2 },
  { from: 5, pts: cap },
];
const L123_5 = [
  { from: 1, pts: 1 },
  { from: 3, pts: 2 },
  { from: 5, pts: 3 },
];
const L123_7 = [
  { from: 1, pts: 1 },
  { from: 3, pts: 2 },
  { from: 7, pts: 3 },
];

function hugoLiteral(cap, thr, name) {
  return {
    name,
    ladder: L125(cap),
    rest: { mode: 'none', n: 0 },
    atRisk: (s, p) => (s >= thr ? p : 0),
  };
}

const SYSTEMS = [
  { name: 'CURRENT', ladder: [], rest: { mode: 'none', n: 0 }, atRisk: () => 0 },
  hugoLiteral(5, 3, 'HUGO-LITERAL'),
  hugoLiteral(5, 1, 'HUGO-LIT(s>=1)'),
  {
    name: 'FAITHFUL',
    ladder: L123_5,
    rest: { mode: 'week', n: 1 },
    atRisk: (s, p) => (s >= 3 ? p - 1 : 0),
  },
  {
    name: 'FORGIVING',
    ladder: L123_7,
    rest: { mode: 'rolling7', n: 1 },
    atRisk: (s, p) => (p > 1 ? p - 1 : 0),
  },
  {
    name: 'COMPETITIVE',
    ladder: L123_7,
    rest: { mode: 'week', n: 2 },
    atRisk: (s, p) => (p >= 2 ? p : 0),
  },
  {
    name: 'SYNTH-R1',
    ladder: L123_7,
    rest: { mode: 'rolling7', n: 1 },
    atRisk: (s, p) => (p > 1 ? p - 1 : 0),
  },
  {
    name: 'SYNTH-R2',
    ladder: L123_7,
    rest: { mode: 'rolling7', n: 2 },
    atRisk: (s, p) => (p > 1 ? p - 1 : 0),
  },
  {
    name: 'SYNTH-W2',
    ladder: L123_7,
    rest: { mode: 'week', n: 2 },
    atRisk: (s, p) => (p > 1 ? p - 1 : 0),
  },
  {
    name: 'WEEKEND@5',
    ladder: L123_5,
    rest: { mode: 'weekend', n: 0 },
    atRisk: (s, p) => (p > 1 ? p - 1 : 0),
  },
  {
    name: 'SYNTH-R1@5',
    ladder: L123_5,
    rest: { mode: 'rolling7', n: 1 },
    atRisk: (s, p) => (p > 1 ? p - 1 : 0),
  },
];
const SENSITIVITY = [
  hugoLiteral(3, 3, 'HUGO cap3'),
  hugoLiteral(4, 3, 'HUGO cap4'),
  hugoLiteral(5, 3, 'HUGO cap5'),
  hugoLiteral(3, 1, 'HUGO cap3 s>=1'),
  hugoLiteral(4, 1, 'HUGO cap4 s>=1'),
  hugoLiteral(5, 1, 'HUGO cap5 s>=1'),
];

// ---------------------------------------------------------------- fold (one member, one season)
// days: array of check-in day indices (any order, duplicates collapse). today: first not-closed day.
// Returns balance (floored running), streak, check-ins, breaks, history and floor statistics.
function fold(days, today, sys) {
  const set = new Set(days);
  const sorted = [...set].sort((a, b) => a - b);
  const r = {
    balance: 0,
    streak: 0,
    best: 0,
    checkins: 0,
    breaks: 0,
    lost: 0,
    maxLoss: 0,
    floorBinds: 0,
    hitZero: 0,
    rests: 0,
    history: [],
  };
  if (sorted.length === 0) return r;
  let atRisk = 0;
  const restWeek = new Map(); // calendar week -> used
  const restDays = []; // for rolling7
  const last = Math.max(sorted.at(-1), today - 1);
  for (let d = sorted[0]; d <= last; d++) {
    if (set.has(d)) {
      r.streak += 1;
      const p = ptsFor(r.streak, sys.ladder);
      r.balance += p;
      r.checkins += 1;
      atRisk = sys.atRisk(r.streak, p);
      r.best = Math.max(r.best, r.streak);
      r.history.push({ d, kind: 'paid', streak: r.streak, p, balance: r.balance });
      continue;
    }
    if (d >= today) continue; // pending
    if (r.streak === 0) continue; // idle
    if (sys.rest.mode === 'weekend' && d % 7 >= 5) {
      r.rests++;
      r.history.push({ d, kind: 'rest', balance: r.balance });
      continue;
    }
    if (sys.rest.mode === 'week') {
      const w = Math.floor(d / 7),
        u = restWeek.get(w) ?? 0;
      if (u < sys.rest.n) {
        restWeek.set(w, u + 1);
        r.rests++;
        r.history.push({ d, kind: 'rest', balance: r.balance });
        continue;
      }
    } else if (sys.rest.mode === 'rolling7') {
      const used = restDays.filter((x) => x > d - 7).length;
      if (used < sys.rest.n) {
        restDays.push(d);
        r.rests++;
        r.history.push({ d, kind: 'rest', balance: r.balance });
        continue;
      }
    }
    const lost = Math.min(atRisk, r.balance);
    if (atRisk > r.balance) r.floorBinds++;
    r.balance -= lost;
    r.lost += lost;
    r.maxLoss = Math.max(r.maxLoss, lost);
    if (lost > 0 && r.balance === 0) r.hitZero++;
    r.breaks++;
    r.history.push({ d, kind: 'break', streakLost: r.streak, lost, balance: r.balance });
    r.streak = 0;
    atRisk = 0;
  }
  return r;
}

// ---------------------------------------------------------------- self-checks against the specs' worked examples
function assertEq(label, got, want) {
  if (got !== want) {
    console.error(`CHECK FAILED ${label}: got ${got}, want ${want}`);
    process.exit(1);
  }
}
{
  const F = SYSTEMS.find((s) => s.name === 'FAITHFUL');
  const perfect30 = Array.from({ length: 30 }, (_, i) => i);
  assertEq('FAITHFUL 30 perfect', fold(perfect30, 30, F).balance, 84);
  // days 1-9 paid, 10 rest, 11 break (-2), 12 paid -> 20 (days chosen so 10 and 11 share a calendar week)
  assertEq('FAITHFUL rest/break', fold([1, 2, 3, 4, 5, 6, 7, 8, 9, 12], 13, F).balance, 20);
  const G = SYSTEMS.find((s) => s.name === 'FORGIVING');
  const gd = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 15, 16, 17];
  const g = fold(gd, 18, G);
  assertEq('FORGIVING trace total', g.balance, 33);
  assertEq('FORGIVING trace streak', g.streak, 3);
  const C = SYSTEMS.find((s) => s.name === 'COMPETITIVE');
  const c = fold([0, 1, 2, 3, 4, 7, 8, 9, 14, 15], 16, C);
  assertEq('COMPETITIVE example total', c.balance, 15);
  assertEq('COMPETITIVE example streak', c.streak, 2);
  const H = SYSTEMS.find((s) => s.name === 'HUGO-LITERAL');
  // 1,1,2,2,5 = 11, break at s5 -> -5 = 6, then 1 -> 7
  assertEq('HUGO literal', fold([0, 1, 2, 3, 4, 6], 7, H).balance, 7);
}

// ---------------------------------------------------------------- archetypes
const ARCH = [
  { id: 'grinder', label: 'daily grinder 97%' },
  { id: 'six7', label: 'consistent 6/7' },
  { id: 'five7', label: 'weekday-only 5/7' },
  { id: 'flaky80', label: 'good-but-flaky 80%' },
  { id: 'weekend', label: 'weekend warrior 2-3/wk' },
  { id: 'streaky', label: 'streaky bursts' },
  { id: 'late', label: 'latecomer (day 20, 90%)' },
  { id: 'comeback', label: 'comeback (away d10-23)' },
  { id: 'casual', label: 'casual 40%' },
];
function genDays(id, L, rng) {
  const out = [];
  const iid = (p, from = 0, to = L) => {
    for (let d = from; d < to; d++) if (rng() < p) out.push(d);
  };
  switch (id) {
    case 'grinder':
      iid(0.97);
      break;
    case 'six7': {
      const skip = randInt(rng, 0, 6);
      for (let d = 0; d < L; d++) if (d % 7 !== skip && rng() < 0.97) out.push(d);
      break;
    }
    case 'five7':
      for (let d = 0; d < L; d++) if (d % 7 < 5 && rng() < 0.97) out.push(d);
      break;
    case 'flaky80':
      iid(0.8);
      break;
    case 'weekend':
      for (let w = 0; w * 7 < L; w++) {
        const days = [5, 6];
        if (rng() < 0.5) days.push(randInt(rng, 0, 4));
        for (const wd of days) {
          const d = w * 7 + wd;
          if (d < L && rng() < 0.95) out.push(d);
        }
      }
      break;
    case 'streaky': {
      let d = randInt(rng, 0, 3);
      while (d < L) {
        const b = randInt(rng, 5, 15);
        for (let i = 0; i < b && d < L; i++, d++) out.push(d);
        d += randInt(rng, 2, 6);
      }
      break;
    }
    case 'late':
      iid(0.9, 20);
      break;
    case 'comeback':
      iid(0.9, 0, 10);
      iid(0.9, 24);
      break;
    case 'casual':
      iid(0.4);
      break;
  }
  return out.sort((a, b) => a - b);
}

// ---------------------------------------------------------------- statistics helpers
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const quant = (a, q) => {
  const s = [...a].sort((x, y) => x - y);
  const i = (s.length - 1) * q;
  const lo = Math.floor(i);
  return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo);
};
const median = (a) => quant(a, 0.5);
function kendallTauB(x, y) {
  let c = 0,
    dd = 0,
    tx = 0,
    ty = 0;
  for (let i = 0; i < x.length; i++)
    for (let j = i + 1; j < x.length; j++) {
      const a = Math.sign(x[i] - x[j]),
        b = Math.sign(y[i] - y[j]);
      if (a === 0 && b === 0) continue;
      if (a === 0) {
        tx++;
        continue;
      }
      if (b === 0) {
        ty++;
        continue;
      }
      if (a === b) c++;
      else dd++;
    }
  const den = Math.sqrt((c + dd + tx) * (c + dd + ty));
  return den === 0 ? 1 : (c - dd) / den;
}
const f1 = (x) => (Number.isFinite(x) ? x.toFixed(1) : '-');
const f2 = (x) => (Number.isFinite(x) ? x.toFixed(2) : '-');
const pct = (x) => `${(100 * x).toFixed(0)}%`;

// ---------------------------------------------------------------- one scenario
function runScenario(L, systems) {
  // groups: one member per archetype, SEEDS groups; same day lists for every system (common random numbers)
  const groups = [];
  for (let s = 0; s < SEEDS; s++) {
    const rng = mulberry32(0x9e3779b9 ^ (s * 7919 + L * 104729));
    groups.push(ARCH.map((a) => genDays(a.id, L, rng)));
  }
  const res = {};
  for (const sys of systems) {
    const pts = ARCH.map(() => []);
    const cnt = ARCH.map(() => []);
    const taus = [],
      lm = [],
      sixBeats = [],
      sixRatio = [],
      lateAt60 = [],
      lateRatio60 = [];
    let totalPts = 0,
      totalCheck = 0,
      maxLoss = 0,
      floorBinds = 0,
      hitZero = 0,
      breaks = 0,
      memberSeasons = 0,
      lostSum = 0;
    const effPer = ARCH.map(() => [0, 0]);
    for (const g of groups) {
      const finals = g.map((days) => fold(days, L, sys));
      finals.forEach((f, i) => {
        pts[i].push(f.balance);
        cnt[i].push(f.checkins);
        totalPts += f.balance;
        totalCheck += f.checkins;
        effPer[i][0] += f.balance;
        effPer[i][1] += f.checkins;
        maxLoss = Math.max(maxLoss, f.maxLoss);
        floorBinds += f.floorBinds;
        hitZero += f.hitZero;
        breaks += f.breaks;
        lostSum += f.lost;
        memberSeasons++;
      });
      const pv = finals.map((f) => f.balance),
        cv = finals.map((f) => f.checkins);
      taus.push(kendallTauB(pv, cv));
      const med = median(pv);
      lm.push(med > 0 ? Math.max(...pv) / med : NaN);
      const i6 = ARCH.findIndex((a) => a.id === 'six7'),
        i8 = ARCH.findIndex((a) => a.id === 'flaky80');
      sixBeats.push(pv[i6] > pv[i8] ? 1 : pv[i6] === pv[i8] ? 0.5 : 0);
      sixRatio.push(pv[i6] / Math.max(1, pv[i8]));
      if (L >= 60) {
        const at60 = g.map(
          (days) =>
            fold(
              days.filter((d) => d < 60),
              60,
              sys,
            ).balance,
        );
        const iL = ARCH.findIndex((a) => a.id === 'late');
        const m60 = median(at60);
        lateAt60.push(at60[iL] >= m60 ? 1 : 0);
        lateRatio60.push(at60[iL] / Math.max(1, m60));
      }
    }
    // rank order of archetypes by mean points vs by mean check-ins
    const meanPts = pts.map(mean),
      meanCnt = cnt.map(mean);
    res[sys.name] = {
      meanPts,
      p10: pts.map((a) => quant(a, 0.1)),
      p90: pts.map((a) => quant(a, 0.9)),
      meanCnt,
      tau: mean(taus),
      tauMeans: kendallTauB(meanPts, meanCnt),
      lm: mean(lm.filter(Number.isFinite)),
      eff: totalPts / totalCheck,
      effPer: effPer.map(([p, c]) => p / c),
      maxLoss,
      floorBindsPer1k: (1000 * floorBinds) / memberSeasons,
      hitZeroPer1k: (1000 * hitZero) / memberSeasons,
      breaksPerMember: breaks / memberSeasons,
      lostPerMember: lostSum / memberSeasons,
      sixBeats: mean(sixBeats),
      sixRatio: mean(sixRatio),
      lateAt60: lateAt60.length ? mean(lateAt60) : NaN,
      lateRatio60: lateRatio60.length ? mean(lateRatio60) : NaN,
      rankOrder: [...ARCH.keys()].sort((a, b) => meanPts[b] - meanPts[a]),
    };
  }
  return res;
}

// ---------------------------------------------------------------- deterministic recovery test for the consistent 6/7 member
// Twin A: trains every day except Sunday, 60-day season. Twin B: same, plus one extra miss on a weekday in week 4.
// Reports: final gap (points B is behind A at season end), gap expressed in days of training at the cap rate,
// days of check-ins after the miss until B's balance is back to what it was before the miss.
function recovery(sys, missWeekday) {
  const L = 60,
    missDay = 3 * 7 + missWeekday; // week 4
  const A = [];
  for (let d = 0; d < L; d++) if (d % 7 !== 6) A.push(d);
  const B = A.filter((d) => d !== missDay);
  const a = fold(A, L, sys),
    b = fold(B, L, sys);
  // the break the extra miss causes (maybe deferred: a rest day absorbs the miss and the next miss breaks)
  const extraPenalty = b.lost - a.lost,
    extraBreaks = b.breaks - a.breaks;
  const brk =
    extraPenalty > 0 || extraBreaks > 0
      ? b.history.find((h) => h.d >= missDay && h.kind === 'break')
      : null;
  let regain = 0,
    n = 0;
  if (brk && extraPenalty > 0) {
    const before = brk.balance + brk.lost;
    regain = NaN;
    for (const h of b.history)
      if (h.d > brk.d && h.kind === 'paid') {
        n++;
        if (h.balance >= before) {
          regain = n;
          break;
        }
      }
  }
  const cap = Math.max(1, ...sys.ladder.map((s) => s.pts));
  const capFlat = sys.ladder.length ? cap : 1;
  return {
    gap: a.balance - b.balance,
    gapDays: (a.balance - b.balance) / capFlat,
    penalty: extraPenalty,
    extraBreaks,
    breakOn: brk ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][brk.d % 7] : 'none',
    regain,
    aTotal: a.balance,
    aBreaks: a.breaks,
  };
}

// ---------------------------------------------------------------- output
const out = [];
const p = (s = '') => out.push(s);
const names = SYSTEMS.map((s) => s.name);
p(
  `# Pago points simulation (${SEEDS} seeded groups of 9 members per season length, mulberry32, common random numbers across systems)`,
);
p();
p(
  'Self-checks passed: FAITHFUL 30 perfect = 84 and rest/break = 20; FORGIVING trace = 33 (streak 3); COMPETITIVE example = 15 (streak 2); HUGO literal 1,1,2,2,5 break(-5) +1 = 7.',
);
const scen = {};
for (const L of [30, 60, 90]) {
  const r = runScenario(L, SYSTEMS);
  scen[L] = r;
  p();
  p(`## Season ${L} days`);
  p();
  p(`### Final points per archetype: mean (p10-p90); check-ins = mean count`);
  p();
  p(`| archetype | check-ins | ${names.join(' | ')} |`);
  p(`|---|---|${names.map(() => '---').join('|')}|`);
  ARCH.forEach((a, i) =>
    p(
      `| ${a.label} | ${f1(r[names[0]].meanCnt[i])} | ${names.map((n) => `${f1(r[n].meanPts[i])} (${f1(r[n].p10[i])}-${f1(r[n].p90[i])})`).join(' | ')} |`,
    ),
  );
  p();
  p(`### Points per check-in (effective multiplier) per archetype`);
  p();
  p(`| archetype | ${names.join(' | ')} |`);
  p(`|---|${names.map(() => '---').join('|')}|`);
  ARCH.forEach((a, i) => p(`| ${a.label} | ${names.map((n) => f2(r[n].effPer[i])).join(' | ')} |`));
  p();
  p(`### Summary metrics`);
  p();
  const rows = [
    ['Kendall tau vs check-in ranking (mean per group)', (x) => f2(x.tau)],
    ['Kendall tau of archetype means vs check-in means', (x) => f2(x.tauMeans)],
    ['leader / median (mean per group)', (x) => f2(x.lm)],
    ['effective points per check-in (all members)', (x) => f2(x.eff)],
    ['max single-day loss seen', (x) => String(x.maxLoss)],
    ['streak breaks per member-season (penalised or not)', (x) => f2(x.breaksPerMember)],
    ['points lost to penalties per member-season', (x) => f2(x.lostPerMember)],
    ['floor binds (at_risk > balance) per 1000 member-seasons', (x) => f1(x.floorBindsPer1k)],
    ['penalty took balance to exactly 0, per 1000 member-seasons', (x) => f1(x.hitZeroPer1k)],
    ['6/7 beats 80% (share of groups)', (x) => pct(x.sixBeats)],
    ['6/7 points / 80% points (mean ratio)', (x) => f2(x.sixRatio)],
  ];
  if (L >= 60)
    rows.push(
      ['latecomer >= group median at day 60 (share)', (x) => pct(x.lateAt60)],
      ['latecomer / median at day 60', (x) => f2(x.lateRatio60)],
    );
  p(`| metric | ${names.join(' | ')} |`);
  p(`|---|${names.map(() => '---').join('|')}|`);
  for (const [lab, fn] of rows) p(`| ${lab} | ${names.map((n) => fn(r[n])).join(' | ')} |`);
  p();
  p(`### Archetype rank order by mean points (1 = top)`);
  p();
  const byCnt = [...ARCH.keys()].sort((a, b) => r[names[0]].meanCnt[b] - r[names[0]].meanCnt[a]);
  p(`- by check-ins: ${byCnt.map((i) => ARCH[i].id).join(' > ')}`);
  for (const n of names) p(`- ${n}: ${r[n].rankOrder.map((i) => ARCH[i].id).join(' > ')}`);
}

p();
p(
  '## Recovery after one extra miss, consistent 6/7 member (Sunday off, 60 days, extra miss in week 4)',
);
p();
p(
  'gap = points behind a twin who did not miss, at season end; gap in cap-days = gap / cap points per day; regain = counted check-ins after the break (the break can come days after the miss, when a rest day absorbs it) until the balance is back to its pre-break value; 0 = the miss cost no penalty.',
);
p();
p(
  '| system | twin total | twin breaks | miss on | extra breaks | extra break on | extra penalty | final gap | gap in cap-days | check-ins to regain pre-break balance |',
);
p('|---|---|---|---|---|---|---|---|---|---|');
for (const sys of [...SYSTEMS])
  for (const wd of [0, 2, 5]) {
    const r = recovery(sys, wd);
    p(
      `| ${sys.name} | ${r.aTotal} | ${r.aBreaks} | ${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][wd]} | ${r.extraBreaks} | ${r.breakOn} | ${r.penalty} | ${r.gap} | ${f1(r.gapDays)} | ${Number.isNaN(r.regain) ? '-' : r.regain} |`,
    );
  }

p();
p(
  '## Sensitivity: HUGO-LITERAL caps (ladder 1-2 -> 1, 3-4 -> 2, 5+ -> cap; break loses pointsFor(streak); no rest)',
);
p();
for (const L of [30, 60, 90]) {
  const r = runScenario(L, SENSITIVITY);
  const sn = SENSITIVITY.map((s) => s.name);
  p(`### Season ${L} days`);
  p();
  p(`| metric | ${sn.join(' | ')} |`);
  p(`|---|${sn.map(() => '---').join('|')}|`);
  ARCH.forEach((a, i) =>
    p(`| pts: ${a.label} | ${sn.map((n) => f1(r[n].meanPts[i])).join(' | ')} |`),
  );
  const rows = [
    ['Kendall tau vs check-ins', (x) => f2(x.tau)],
    ['leader / median', (x) => f2(x.lm)],
    ['pts per check-in', (x) => f2(x.eff)],
    ['max single-day loss', (x) => String(x.maxLoss)],
    ['lost per member-season', (x) => f2(x.lostPerMember)],
    ['penalty to 0 per 1000', (x) => f1(x.hitZeroPer1k)],
    ['6/7 beats 80%', (x) => pct(x.sixBeats)],
    ['6/7 / 80%', (x) => f2(x.sixRatio)],
  ];
  if (L >= 60) rows.push(['latecomer >= median d60', (x) => pct(x.lateAt60)]);
  for (const [lab, fn] of rows) p(`| ${lab} | ${sn.map((n) => fn(r[n])).join(' | ')} |`);
  p();
}
console.log(out.join('\n'));
