// Dev-time: writes the leaderboard and profile sample PNGs (2x) for review.
// Usage: node bots/bebu/scripts/render-samples.mjs <out-dir>
// Needs a built dist/ (pnpm --filter @platform/bot-bebu build). No network and
// no Discord: the members below are invented names with invented numbers.
import { mkdirSync, writeFileSync } from 'node:fs';

const dist = new URL('../dist/', import.meta.url);
const { renderPng, setStyleErrorHandler } = await import('@platform/render');
const { getFonts, leaderboardTree, profileTree, SCALE } = await import(
  new URL('render/index.js', dist).href
);
const { leaderboardFooter, podiumSubline } = await import(new URL('render/format.js', dist).href);

const outDir = process.argv[2];
if (outDir === undefined) {
  console.error('usage: render-samples.mjs <out-dir>');
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });
setStyleErrorHandler((error) => {
  throw error;
});

const TODAY = '2026-12-18';
const FROM = '2026-11-18';
const TO = '2026-12-17';
const NAMES = [
  'Ana Ribeiro',
  'Kenji Mori',
  'Lucas Prado',
  'Beatriz Almeida',
  'Rafael Souza',
  'Camila Torres',
  'Diego Nunes',
  'Júlia Figueiredo',
  'Thiago Campos',
  'Larissa Gomes',
  'Matheus Ferreira',
  'Isabela Rocha',
  'Gustavo Lima',
  'Bianca Duarte',
  'Felipe Araújo',
  'Carolina Melo',
  'Renan Barbosa',
  'Priscila Castro',
  'Vinícius Dias',
  'Fernanda Pires',
  'Gabriel Moura',
  'Tatiane Cunha',
  'Henrique Vieira',
  'Aline Siqueira',
  'Otávio Monteiro',
  'Paula Teixeira',
];
const LONG = [
  'Maria Eduarda Conceição Albuquerque da Silva 🏆',
  'João 🎉 Pedro Santos Oliveira Fernandes Júnior',
  '李 Иван Kenji',
];

/** A member's numbers, falling as the position grows. */
function member(i, name) {
  const voiceTotal = 3600 * (1284 - i * 53) + 1920 * (i % 3);
  const messagesTotal = 18432 - i * 611;
  const voiceMonth = 3600 * (96 - i * 4) + 600 * (i % 5);
  const messagesMonth = 1204 - i * 37;
  const mutedTotal = 3600 * (1105 - i * 97) + 300;
  const mutedMonth = 3600 * (64 - i * 5) + 300;
  return {
    userId: String(i + 1),
    name,
    voiceTotal,
    messagesTotal,
    voiceMonth,
    messagesMonth,
    mutedTotal,
    mutedMonth,
  };
}

function rowsFrom(list, key, youPosition = null) {
  return list.map((m, i) => ({
    position: i + 1,
    name: m.name,
    voiceTotal: m.voiceTotal,
    messagesTotal: m.messagesTotal,
    voiceMonth: m.voiceMonth,
    messagesMonth: m.messagesMonth,
    you: i + 1 === youPosition,
  }));
}

/** The muted list: the members given, in order, `you` by position. */
function mutedFrom(list, youPosition = null) {
  return list.map((m, i) => ({
    position: i + 1,
    name: m.name,
    mutedTotal: member(i, m.name).mutedTotal,
    mutedMonth: member(i, m.name).mutedMonth,
    you: i + 1 === youPosition,
  }));
}

function model(members, key, youPosition = null, muted = []) {
  const ranked = rowsFrom(members, key, youPosition);
  const podium = [0, 1, 2].map((i) => {
    const row = ranked[i];
    if (row === undefined) return null;
    const value = row[key];
    return {
      position: row.position,
      name: row.name,
      subline: podiumSubline(key, value),
    };
  });
  return {
    podium,
    rows: ranked.slice(0, 8).map((row) => ({ ...row, you: row.you })),
    muted,
    key,
    footer: leaderboardFooter(key, FROM, TO, TODAY),
  };
}

const samples = [];
const top8 = Array.from({ length: 8 }, (_, i) => member(i, NAMES[i]));
samples.push(['leaderboard-8-rows-you-top8', model(top8, 'voiceTotal', 3)]);

// You outside the top 8: the 8th row is replaced by yours, at position 23.
const replaced = Array.from({ length: 8 }, (_, i) => member(i, NAMES[i]));
replaced[7] = member(22, 'Otávio Monteiro');
samples.push(['leaderboard-you-replaces-row-8', model(replaced, 'voiceTotal', 8)]);
// Put the real position 23 on the replaced row.
samples.at(-1)[1].rows[7].position = 23;

samples.push(['leaderboard-2-members', model(top8.slice(0, 2), 'voiceTotal', 2)]);
const longs = [
  member(0, LONG[0]),
  member(1, LONG[1]),
  member(2, LONG[2]),
  member(3, NAMES[3]),
  member(4, NAMES[4]),
];
samples.push(['leaderboard-long-names-emoji', model(longs, 'voiceTotal', 2)]);
samples.push(['leaderboard-key-messages-total', model(top8, 'messagesTotal', 5)]);

// Muted lists: people outside the top 8, one of the podium, and the caller.
const mutedNames = [NAMES[11], NAMES[1], NAMES[14], NAMES[2], NAMES[20]].map((name) => ({ name }));
samples.push(['leaderboard-muted', model(top8, 'voiceTotal', 3, mutedFrom(mutedNames, 4))]);
samples.push([
  'leaderboard-muted-one',
  model(top8.slice(0, 4), 'voiceTotal', 1, mutedFrom(mutedNames.slice(0, 1))),
]);
samples.push([
  'leaderboard-muted-only',
  model([], 'voiceTotal', null, mutedFrom(mutedNames.slice(0, 2))),
]);
samples.at(-1)[1].footer = 'Contando desde 18/12 · Atualizado em 18/12';
samples.push(['leaderboard-first-day', model(top8, 'voiceMonth', 3, mutedFrom(mutedNames, 4))]);
samples.at(-1)[1].footer = leaderboardFooter('voiceMonth', FROM, TO, TODAY, TODAY);

const profiles = [
  ['profile-position-1', 1, 'voiceTotal'],
  ['profile-position-2', 2, 'voiceTotal'],
  ['profile-position-3', 3, 'voiceTotal'],
  ['profile-position-14', 14, 'voiceTotal'],
];

function profile(position, key, name = 'Ana Ribeiro', numbers = null) {
  const base = member(position - 1, name);
  const values = numbers ?? base;
  return {
    position,
    name,
    voiceTotal: values.voiceTotal,
    messagesTotal: values.messagesTotal,
    voiceMonth: values.voiceMonth,
    messagesMonth: values.messagesMonth,
    mutedTotal: values.mutedTotal,
    mutedMonth: values.mutedMonth,
    key,
    note: `Último mês = ${FROM.slice(8)}/${FROM.slice(5, 7)} a ${TO.slice(8)}/${TO.slice(5, 7)} · Atualizado em ${TODAY.slice(8)}/${TODAY.slice(5, 7)}`,
  };
}

const zero = {
  voiceTotal: 0,
  messagesTotal: 0,
  voiceMonth: 0,
  messagesMonth: 0,
  mutedTotal: 0,
  mutedMonth: 0,
};

const tasks = [
  ...samples.map(([name, m]) => ({ name, build: () => leaderboardTree(m) })),
  ...profiles.map(([name, position, key]) => ({
    name,
    build: () => profileTree(profile(position, key, NAMES[position - 1])),
  })),
  {
    name: 'profile-key-messages-month',
    build: () => profileTree(profile(5, 'messagesMonth', 'Beatriz Almeida', { ...member(4, 'x') })),
  },
  {
    name: 'profile-zero-activity',
    build: () => profileTree(profile(9, 'voiceTotal', 'Renan Barbosa', zero)),
  },
  {
    name: 'profile-muted-only',
    build: () =>
      profileTree({
        ...profile(9, 'voiceTotal', 'Isabela Rocha', {
          ...zero,
          mutedTotal: 45300,
          mutedMonth: 11100,
        }),
        position: null,
      }),
  },
];

const fonts = getFonts();
for (const task of tasks) {
  const { tree, size } = task.build();
  const result = await renderPng(tree, size, fonts, { scale: SCALE });
  const file = new URL(`${task.name}.png`, `file://${outDir.replace(/\/?$/, '/')}`);
  writeFileSync(file, result.png);
  console.log(
    `${task.name}: ${String(size.width * SCALE)}x${String(size.height * SCALE)} -> ${file.pathname}`,
  );
}
