// Dev-time: writes the banner, ranking and badge sample PNGs for both themes,
// with and without the figure (D-50). Figures here are original placeholders.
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
const { ProfileBanner, bannerSize } = await import(
  new URL('render/components/ProfileBanner.js', dist).href
);
const { RankingTable, rankingHeight } = await import(
  new URL('render/components/RankingTable.js', dist).href
);
const { AchievementBadge } = await import(
  new URL('render/primitives/AchievementBadge.js', dist).href
);
const { h } = await import(new URL('render/h.js', dist).href);
// The figure sample set: an original placeholder and its two baked shadows (import-figures.mjs).
const { shadowPng } = await import('./import-figures.mjs');
const { Resvg } = await import('@resvg/resvg-js');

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

/**
 * The parity cases (docs/14-pago-images-plan.md, section 2.9). Each banner and
 * ranking is drawn here and by the design system's bundle from the same props
 * (ref-spec.json, written next to the PNGs), so the two can be diffed.
 */
const banners = [
  ['banner-podium-2nd', banner({})],
  [
    'banner-podium-1st',
    banner({
      name: 'Ana Ribeiro',
      avatar: AVATARS.ana,
      avatarKey: 'ana',
      position: 1,
      total: 1420,
      checkins: 142,
      week: WEEK_PAID,
      streak: 7,
      bestStreak: 7,
      achievements: [
        { kind: 'checkins', tier: 'gold', value: 100 },
        { kind: 'streak', tier: 'silver', value: 14 },
        { kind: 'season', tier: 'pago', value: 4 },
      ],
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
    'banner-4digit',
    banner({
      name: 'Bruno Lima',
      avatar: AVATARS.bruno,
      avatarKey: 'bruno',
      position: 4,
      total: 1234,
      checkins: 123,
      achievements: [{ kind: 'checkins', tier: 'bronze', value: 25 }],
    }),
  ],
  [
    'banner-7digit',
    banner({
      name: 'Dani Rocha',
      avatar: AVATARS.dani,
      avatarKey: 'dani',
      position: 1,
      total: 1234567,
      checkins: 1234,
      achievements: [{ kind: 'checkins', tier: 'pago', value: 300 }],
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
];

const rankings = [
  [
    'ranking-empty',
    {
      rows: [],
      more: 0,
      pointWord: 'PONTOS',
      season: 4,
      emptyText: 'NINGUÉM PAGOU O TREINO AINDA',
    },
  ],
  [
    'ranking-three',
    { rows: TEN_ROWS.slice(0, 3), more: 0, pointWord: 'PONTOS', season: 4, emptyText: '' },
  ],
  [
    'ranking-ten-footer',
    { rows: TEN_ROWS, more: 5, pointWord: 'PONTOS', season: 4, emptyText: '' },
  ],
  [
    'ranking-ties',
    {
      rows: [
        row(1, 'Ana Ribeiro', AVATARS.ana, 900, 90),
        row(1, 'Lucas Andrade', AVATARS.lucas, 900, 80),
        row(3, 'Carla Mendes', AVATARS.carla, 700, 70),
        row(4, 'Bruno Lima', AVATARS.bruno, 650, 65, { you: true }),
      ],
      more: 0,
      pointWord: 'PONTOS',
      season: 4,
      emptyText: '',
    },
  ],
  [
    'ranking-negative',
    {
      rows: [
        row(1, 'Ana Ribeiro', AVATARS.ana, 900, 90),
        row(2, 'Rafael Gomes', AVATARS.dani, -3, 12),
        row(3, 'EX-MEMBRO', DEFAULT_AVATAR, 1234567, 1234),
      ],
      more: 0,
      pointWord: 'PONTOS',
      season: 4,
      emptyText: '',
    },
  ],
];

const THEME_IDS = ['night', 'day'];
const report = [];
const refSpec = [];

/** Writes every avatar the cases use, so the design system's bundle gets the same pictures. */
const avatarDir = resolve(outDir, 'avatars');
mkdirSync(avatarDir, { recursive: true });
const AVATAR_FILES = new Map();
for (const [key, png] of [...Object.entries(AVATARS), ['default', DEFAULT_AVATAR]]) {
  const file = resolve(avatarDir, `${key}.png`);
  writeFileSync(file, png);
  AVATAR_FILES.set(png, file);
}
const avatarFile = (png) => AVATAR_FILES.get(png) ?? null;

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

/** The props the design system's bundle takes for the same banner (ref-spec.json). */
function refBanner(model) {
  return {
    name: model.name,
    position: model.position,
    checkins: model.checkins,
    total: model.total,
    season: model.season,
    streak: model.streak,
    week: model.week,
    weekStart: model.weekStart,
    achievements: model.achievements,
    pointLabel: model.pointWord.toLowerCase(),
    checkinLabel: model.checkinWord.toLowerCase(),
  };
}

/** The props the bundle takes for the same ranking. Rows keep their order and tie positions. */
function refRanking(model) {
  return {
    season: model.season,
    pointLabel: model.pointWord.toLowerCase(),
    checkinLabel: 'treinos',
    more: model.more,
    emptyText: model.emptyText,
    rows: model.rows.map((r) => {
      const avatar = avatarFile(r.avatar);
      return {
        position: r.position,
        name: r.name,
        checkins: r.checkins,
        total: r.total,
        ...(r.you === true ? { you: true } : {}),
        ...(avatar === null ? {} : { avatar }),
      };
    }),
  };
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

/** A figure's art as the components take it: the PNG and its two shadows as data URIs. */
// An original placeholder: flat greys, a coloured band, cropped at the bottom (D-50).
const figureBytes = new Resvg(
  `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="384" viewBox="0 0 512 384"><circle cx="290" cy="34" r="26" fill="#9a9a9a"/><path d="M180 384 L180 150 Q180 92 240 86 L340 86 Q400 92 400 150 L400 384 Z" fill="#5c5c62"/><rect x="180" y="200" width="220" height="24" fill="#2b59c3"/></svg>`,
  { fitTo: { mode: 'original' }, font: { loadSystemFonts: false } },
)
  .render()
  .asPng();
const dataUri = (png) => `data:image/png;base64,${png.toString('base64')}`;
const FIGURE_ART = {
  figure: dataUri(figureBytes),
  shadow512: dataUri(shadowPng(figureBytes, 512)),
  shadow352: dataUri(shadowPng(figureBytes, 352)),
};
const figureFile = resolve(outDir, 'placeholder-figure.png');
writeFileSync(figureFile, figureBytes);

/** The banners and rankings drawn with the placeholder figure; the leader's figure on the ranking. */
const figureBanners = [
  ['banner-figure-podium-2nd', banner({})],
  ['banner-figure-unranked', banner({ position: undefined, achievements: [] })],
];
const figureRankings = [
  ['ranking-figure-three', rankings.find(([n]) => n === 'ranking-three')[1]],
  ['ranking-figure-ten', rankings.find(([n]) => n === 'ranking-ten-footer')[1]],
];

for (const theme of THEME_IDS) {
  const t = THEMES[theme];
  for (const [name, model] of figureBanners) {
    const id = `${theme}-${name}`;
    await write(name, theme, ProfileBanner(model, t, FIGURE_ART), bannerSize(true));
    refSpec.push({
      name: id,
      component: 'ProfileBanner',
      theme,
      props: refBanner(model),
      figure: figureFile,
      ...(avatarFile(model.avatar) === null ? {} : { avatar: avatarFile(model.avatar) }),
    });
  }
  for (const [name, model] of figureRankings) {
    const height = rankingHeight(model.rows.length, model.more);
    await write(name, theme, RankingTable(model, t, FIGURE_ART), { width: 960, height });
    refSpec.push({
      name: `${theme}-${name}`,
      component: 'RankingTable',
      theme,
      props: refRanking(model),
      figure: figureFile,
    });
  }
}

for (const theme of THEME_IDS) {
  const t = THEMES[theme];
  for (const [name, model] of banners) {
    const id = `${theme}-${name}`;
    await write(name, theme, ProfileBanner(model, t), { width: 960, height: 416 });
    refSpec.push({
      name: id,
      component: 'ProfileBanner',
      theme,
      props: refBanner(model),
      ...(avatarFile(model.avatar) === null ? {} : { avatar: avatarFile(model.avatar) }),
    });
  }
  await write('badges-locked', theme, lockedSheet(t), { width: 960, height: 160 });
  for (const [name, model] of rankings) {
    const height = rankingHeight(model.rows.length, model.more);
    await write(name, theme, RankingTable(model, t), { width: 960, height });
    refSpec.push({
      name: `${theme}-${name}`,
      component: 'RankingTable',
      theme,
      props: refRanking(model),
    });
  }
}
writeFileSync(resolve(outDir, 'ref-spec.json'), JSON.stringify(refSpec, null, 1));

for (const entry of report) {
  console.log(
    `${entry.file}  ${String(entry.bytes)} bytes  total ${String(entry.ms)} ms (satori ${String(entry.satoriMs)}, resvg ${String(entry.resvgMs)})`,
  );
}
