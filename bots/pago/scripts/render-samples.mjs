// Dev-time: writes the banner, ranking and badge sample PNGs for both themes.
// Usage: node bots/pago/scripts/render-samples.mjs <out-dir>
// Needs a built dist/ (pnpm --filter @platform/bot-pago build). No network:
// avatars are synthetic PNGs rendered here.
import { mkdirSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { resolve } from 'node:path';

const dist = new URL('../dist/', import.meta.url);
const { renderPng, rasterise, setStyleErrorHandler } = await import(
  new URL('render/render.js', dist).href
);
const { THEMES } = await import(new URL('render/tokens.js', dist).href);
const { ProfileBanner } = await import(new URL('render/components/ProfileBanner.js', dist).href);
const { RankingTable, rankingHeight } = await import(
  new URL('render/components/RankingTable.js', dist).href
);
const { AchievementBadge } = await import(
  new URL('render/primitives/AchievementBadge.js', dist).href
);
const { h } = await import(new URL('render/h.js', dist).href);

const outDir = process.argv[2];
if (outDir === undefined) {
  console.error('usage: render-samples.mjs <out-dir>');
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });
setStyleErrorHandler((error) => {
  throw error;
});

/** A synthetic avatar: a coloured disc with a dot, rendered through resvg. */
function avatar(fill) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><rect width="256" height="256" fill="${fill}"/><circle cx="128" cy="100" r="50" fill="#ffffff" fill-opacity="0.85"/><ellipse cx="128" cy="230" rx="90" ry="60" fill="#ffffff" fill-opacity="0.85"/></svg>`;
  return rasterise(svg).png;
}

/**
 * Stand-in for Discord's default avatar (plan 5.6: a departed member always gets it).
 * No Discord asset is embedded; this is a grey figure, labelled as the default one here only.
 */
const DEFAULT_AVATAR = rasterise(
  `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><rect width="256" height="256" fill="#9aa0a6"/><circle cx="128" cy="100" r="46" fill="#e8eaed"/><ellipse cx="128" cy="240" rx="84" ry="64" fill="#e8eaed"/></svg>`,
).png;

const AVATARS = {
  ana: avatar('#7b3fa0'),
  lucas: avatar('#1f6f8b'),
  marina: avatar('#2e8b57'),
  bruno: avatar('#b5651d'),
  carla: avatar('#8b1e3f'),
  dani: avatar('#4a4e9a'),
  edu: avatar('#5c6b1f'),
};

const WEEK_PAID = ['paid', 'paid', 'paid', 'paid', 'paid', 'paid', 'paid'];
const LUCAS_WEEK = ['missed', 'paid', 'paid', 'paid', 'paid', 'paid', 'pending'];

/** A banner model with the design system's preview values where they apply. */
function banner(overrides) {
  return {
    name: 'Lucas Andrade',
    avatar: AVATARS.lucas,
    avatarKey: 'lucas',
    position: 2,
    total: 1305,
    checkins: 128,
    showCheckins: true,
    checkinWord: 'TREINOS',
    pointWord: 'PONTOS',
    season: 4,
    streak: 5,
    bestStreak: 5,
    week: LUCAS_WEEK,
    weekStart: 0,
    achievements: [
      { kind: 'checkins', tier: 'gold', value: 100 },
      { kind: 'streak', tier: 'silver', value: 14 },
    ],
    ...overrides,
  };
}

const banners = [
  [
    'banner-podium-1st',
    banner({
      name: 'Ana Ribeiro',
      avatar: AVATARS.ana,
      avatarKey: 'ana',
      position: 1,
      week: WEEK_PAID,
      streak: 7,
      bestStreak: 7,
    }),
  ],
  ['banner-second-preview', banner()],
  [
    'banner-seventh-chip',
    banner({
      name: 'Marina Souza',
      avatar: AVATARS.marina,
      avatarKey: 'marina',
      position: 7,
      total: 58,
      checkins: 40,
      achievements: [{ kind: 'checkins', tier: 'bronze', value: 25 }],
    }),
  ],
  [
    'banner-unranked',
    banner({
      name: 'Rafael Gomes',
      avatar: AVATARS.dani,
      avatarKey: 'dani',
      position: undefined,
      total: 0,
      checkins: 0,
      streak: 0,
      bestStreak: 0,
      week: ['missed', 'missed', 'missed', 'missed', 'missed', 'missed', 'pending'],
      achievements: [],
    }),
  ],
  [
    'banner-pending-today',
    banner({
      name: 'Bruno Lima',
      avatar: AVATARS.bruno,
      avatarKey: 'bruno',
      position: 4,
      total: 640,
      checkins: 52,
      streak: 0,
      bestStreak: 3,
      week: ['paid', 'missed', 'missed', 'paid', 'paid', 'paid', 'pending'],
      achievements: [],
    }),
  ],
  [
    'banner-three-badges',
    banner({
      name: 'Carla Mendes',
      avatar: AVATARS.carla,
      avatarKey: 'carla',
      position: 3,
      total: 1200,
      checkins: 110,
      achievements: [
        { kind: 'checkins', tier: 'gold', value: 100 },
        { kind: 'streak', tier: 'silver', value: 14 },
        { kind: 'season', tier: 'pago', value: 4 },
      ],
    }),
  ],
  [
    'banner-long-name',
    banner({
      name: 'Maria Fernanda da Silva Gonçalves de Albuquerque Tavares',
      avatar: AVATARS.edu,
      avatarKey: 'edu',
      position: 5,
      total: 300,
      checkins: 30,
    }),
  ],
  [
    'banner-no-avatar',
    banner({
      name: 'Edu Pacheco',
      avatar: null,
      avatarKey: 'initial',
      position: 6,
      total: 210,
      checkins: 21,
    }),
  ],
  [
    'banner-points-only',
    banner({ name: 'Ana Ribeiro', avatar: AVATARS.ana, avatarKey: 'ana', showCheckins: false }),
  ],
  [
    'banner-points-only-large',
    banner({
      name: 'Dani Rocha',
      avatar: AVATARS.dani,
      avatarKey: 'dani',
      position: 1,
      total: 36600,
      showCheckins: false,
      achievements: [{ kind: 'checkins', tier: 'pago', value: 300 }],
    }),
  ],
  [
    'banner-large-total',
    banner({
      name: 'Dani Rocha',
      avatar: AVATARS.dani,
      avatarKey: 'dani',
      position: 1,
      total: 36600,
      checkins: 366,
      achievements: [{ kind: 'checkins', tier: 'pago', value: 300 }],
    }),
  ],
];

const row = (position, name, avatarPng, total, checkins, extra = {}) => ({
  position,
  userId: `${String(position)}-${name}`,
  total,
  checkins,
  name,
  avatar: avatarPng ?? null,
  avatarKey: avatarPng === null || avatarPng === undefined ? 'initial' : name,
  ...extra,
});

const TEN_ROWS = [
  row(1, 'Ana Ribeiro', AVATARS.ana, 1420, 142),
  row(2, 'Lucas Andrade', AVATARS.lucas, 1305, 128),
  row(3, 'Carla Mendes', AVATARS.carla, 1200, 110),
  row(4, 'Bruno Lima', AVATARS.bruno, 640, 52),
  row(5, 'Dani Rocha', AVATARS.dani, 610, 61, { you: true }),
  row(6, 'Edu Pacheco', null, 540, 48),
  row(7, 'Marina Souza', AVATARS.marina, 58, 40),
  row(8, 'MEMBRO', null, 50, 5),
  row(9, 'EX-MEMBRO', DEFAULT_AVATAR, 40, 4),
  row(10, 'Rafael Gomes', AVATARS.dani, 30, 3),
];

const rankings = [
  [
    'ranking-empty',
    {
      rows: [],
      more: 0,
      showCheckins: false,
      pointWord: 'PONTOS',
      season: 4,
      emptyText: 'NINGUÉM PAGOU O TREINO AINDA',
    },
  ],
  [
    'ranking-three',
    {
      rows: [TEN_ROWS[0], TEN_ROWS[1], TEN_ROWS[2]],
      more: 0,
      showCheckins: true,
      pointWord: 'PONTOS',
      season: 4,
      emptyText: '',
    },
  ],
  [
    'ranking-ten-footer',
    { rows: TEN_ROWS, more: 5, showCheckins: true, pointWord: 'PONTOS', season: 4, emptyText: '' },
  ],
  [
    'ranking-ties',
    {
      rows: [
        row(1, 'Ana Ribeiro', AVATARS.ana, 900, 90),
        row(1, 'Lucas Andrade', AVATARS.lucas, 900, 80),
        row(3, 'Carla Mendes', AVATARS.carla, 700, 70),
      ],
      more: 0,
      showCheckins: false,
      pointWord: 'PONTOS',
      season: 4,
      emptyText: '',
    },
  ],
  [
    'ranking-departed',
    {
      rows: [
        row(1, 'Ana Ribeiro', AVATARS.ana, 900, 90),
        row(2, 'EX-MEMBRO', DEFAULT_AVATAR, 800, 80),
        row(3, 'MEMBRO', null, 700, 70),
      ],
      more: 0,
      showCheckins: true,
      pointWord: 'PONTOS',
      season: 4,
      emptyText: '',
    },
  ],
];

const THEME_IDS = ['night', 'day'];
const report = [];

async function write(name, theme, tree, size) {
  const start = performance.now();
  const { png, satoriMs, resvgMs } = await renderPng(tree, size);
  const file = resolve(outDir, `${theme}-${name}.png`);
  writeFileSync(file, png);
  const ms = performance.now() - start;
  report.push({
    file,
    bytes: png.length,
    ms: Math.round(ms),
    satoriMs: Math.round(satoriMs),
    resvgMs: Math.round(resvgMs),
  });
}

/** The locked badges, as a sample sheet on the ground (section 2.11: never on a canvas). */
function lockedSheet(t) {
  const items = [
    ['checkins', 25],
    ['checkins', 100],
    ['streak', 14],
    ['season', 4],
  ].map(([kind, value]) => AchievementBadge({ t, kind, value, tier: 'gold', locked: true }));
  return h(
    'div',
    {
      style: {
        display: 'flex',
        alignItems: 'center',
        gap: 24,
        width: 960,
        height: 160,
        boxSizing: 'border-box',
        padding: 32,
        background: t.ground,
      },
    },
    ...items,
  );
}

for (const theme of THEME_IDS) {
  const t = THEMES[theme];
  for (const [name, model] of banners) {
    await write(name, theme, ProfileBanner(model, t), { width: 960, height: 416 });
  }
  await write('badges-locked', theme, lockedSheet(t), { width: 960, height: 160 });
  for (const [name, model] of rankings) {
    const height = rankingHeight(model.rows.length, model.more);
    await write(name, theme, RankingTable(model, t), { width: 960, height });
  }
}

for (const entry of report) {
  console.log(
    `${entry.file}  ${String(entry.bytes)} bytes  total ${String(entry.ms)} ms (satori ${String(entry.satoriMs)}, resvg ${String(entry.resvgMs)})`,
  );
}
