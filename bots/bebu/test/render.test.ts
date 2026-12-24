import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  h,
  type Node,
  rasterise,
  renderPng,
  renderSvg as renderSvgWithFonts,
  setStyleErrorHandler,
  type Size,
} from '@platform/render';

import type {
  LeaderboardModel,
  LeaderboardRowModel,
  MutedRowModel,
  ProfileModel,
} from '../src/types.js';
import { getFonts } from '../src/render/fonts.js';
import { SCALE, leaderboardTree, profileTree } from '../src/render/index.js';
import { PROFILE_HEIGHT, profileSize } from '../src/render/components/RankBadge.js';
import { leaderboardSize } from '../src/render/components/Leaderboard.js';
import { PLATE } from '../src/render/tokens.js';

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const FOOTER = 'Ranking por tempo total de voz · Último mês = 18/11 a 17/12 · Atualizado em 18/12';
const NOTE = 'Último mês = 18/11 a 17/12 · Atualizado em 18/12';

const renderSvg = (tree: Node, size: Size): Promise<string> =>
  renderSvgWithFonts(tree, size, getFonts());

// Component tests must fail on a style error; the handler is reset after each test.
const throwOnStyleError = (error: Error): void => {
  throw error;
};
setStyleErrorHandler(throwOnStyleError);
afterEach(() => {
  setStyleErrorHandler(throwOnStyleError);
  vi.restoreAllMocks();
});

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
];

function row(position: number, name: string, you = false): LeaderboardRowModel {
  return {
    position,
    name,
    voiceTotal: 3600 * (1284 - position * 53),
    messagesTotal: 18432 - position * 611,
    voiceMonth: 3600 * (96 - position * 4),
    messagesMonth: 1204 - position * 37,
    you,
  };
}

/** `count` muted rows, outside the ranking except where `you` says so. */
function mutedRows(count: number, you: number | null = null): MutedRowModel[] {
  return Array.from({ length: count }, (_, i) => ({
    position: i + 1,
    name: NAMES[NAMES.length - 1 - i] ?? 'Membro',
    mutedTotal: 3600 * (1105 - i * 97),
    mutedMonth: 3600 * (64 - i * 5),
    you: i + 1 === you,
  }));
}

function leaderboard(
  rowCount: number,
  you: number | null = 3,
  key: LeaderboardModel['key'] = 'voiceTotal',
): LeaderboardModel {
  const rows = Array.from({ length: rowCount }, (_, i) =>
    row(i + 1, NAMES[i % NAMES.length] ?? 'Membro', i + 1 === you),
  );
  return {
    podium: [
      rows[0] ? { position: 1, name: rows[0].name, subline: '1.284h no canal de voz' } : null,
      rows[1] ? { position: 2, name: rows[1].name, subline: '1.231h no canal de voz' } : null,
      rows[2] ? { position: 3, name: rows[2].name, subline: '1.179h no canal de voz' } : null,
    ],
    rows,
    muted: [],
    key,
    footer: FOOTER,
  };
}

function profile(
  position: number,
  name = 'Ana Ribeiro',
  key: ProfileModel['key'] = 'voiceTotal',
): ProfileModel {
  return {
    position,
    name,
    voiceTotal: 3600 * 1284 + 32 * 60,
    messagesTotal: 18432,
    voiceMonth: 3600 * 96 + 10 * 60,
    messagesMonth: 1204,
    mutedTotal: 3600 * 212 + 5 * 60,
    mutedMonth: 3600 * 19,
    key,
    note: NOTE,
  };
}

async function png(tree: Node, size: Size) {
  return renderPng(tree, size, getFonts(), { scale: SCALE });
}

/** Every node of a tree, depth first. */
function walk(node: Node | string | null | undefined, visit: (n: Node) => void): void {
  if (node === null || node === undefined || typeof node === 'string') return;
  visit(node);
  const children = node.props.children;
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) walk(child, visit);
}

function findAll(tree: Node, predicate: (n: Node) => boolean): Node[] {
  const found: Node[] = [];
  walk(tree, (n) => {
    if (predicate(n)) found.push(n);
  });
  return found;
}

/** The SVG reduced to its tags and the attributes that carry layout and fills, as pago's outline does. */
function svgOutline(svg: string): string[] {
  const keep = new Set(['x', 'y', 'width', 'height', 'fill', 'stroke', 'cx', 'cy', 'r']);
  return [...svg.matchAll(/<([a-zA-Z]+)([^>]*)>/g)].map((match) => {
    const attrs = [...(match[2] ?? '').matchAll(/([\w-]+)="([^"]*)"/g)]
      .filter((a) => keep.has(a[1] ?? ''))
      .map((a) => `${a[1] ?? ''}=${a[2] ?? ''}`);
    return [match[1] ?? '', ...attrs].join(' ');
  });
}

function expectCommon(svg: string): void {
  expect(svg).not.toContain('<filter');
  // The xmlns namespace URI is not a fetch; any other URL would be.
  expect(svg.replaceAll('http://www.w3.org/2000/svg', '')).not.toContain('http');
}

describe('leaderboard', () => {
  it('matches its outline snapshot (eight rows, you in the top eight)', async () => {
    const { tree, size } = leaderboardTree(leaderboard(8, 3));
    const svg = await renderSvg(tree, size);
    expect(svgOutline(svg).join('\n')).toMatchSnapshot();
  });

  it('matches its outline snapshot (two members, empty third place)', async () => {
    const { tree, size } = leaderboardTree(leaderboard(2, 2));
    const svg = await renderSvg(tree, size);
    expect(svgOutline(svg).join('\n')).toMatchSnapshot();
  });

  it('has the fixed size, 720 wide and the height of its rows', () => {
    expect(leaderboardSize(8)).toEqual({ width: 720, height: 657 });
    expect(leaderboardSize(0).height).toBeLessThan(leaderboardSize(1).height);
    expect(leaderboardSize(8).height - leaderboardSize(7).height).toBe(48);
    expect(leaderboardSize(99)).toEqual(leaderboardSize(8));
  });

  it('draws the 34 bubbles and no filter or URL', async () => {
    const { tree, size } = leaderboardTree(leaderboard(8, 3));
    const svg = await renderSvg(tree, size);
    // Satori embeds the bubbles as an SVG data URI, so each circle is percent-encoded.
    expect(svg.match(/%3Ccircle/g)?.length).toBe(34);
    expectCommon(svg);
  });

  it('writes a 2x PNG of 1440 wide', async () => {
    const { tree, size } = leaderboardTree(leaderboard(8, 3));
    const result = await png(tree, size);
    expect([...result.png.subarray(0, 8)]).toEqual(SIGNATURE);
    expect(result.png.readUInt32BE(16)).toBe(1440);
    expect(result.png.readUInt32BE(20)).toBe(leaderboardSize(8).height * SCALE);
  });

  it('never reports a style error', async () => {
    const onError = vi.fn();
    setStyleErrorHandler(onError);
    const { tree, size } = leaderboardTree(leaderboard(8, 3));
    await png(tree, size);
    expect(onError).not.toHaveBeenCalled();
  });

  it('keeps the plate in the foam colour across most of the image', async () => {
    const { tree, size } = leaderboardTree(leaderboard(8, 3));
    const svg = await renderSvg(tree, size);
    const { pixels, width } = rasterise(svg, { keepPixels: true, scale: SCALE });
    expect(pixels).not.toBeNull();
    if (pixels === null) throw new Error('no pixels kept');
    const [r, g, b] = [PLATE.slice(1, 3), PLATE.slice(3, 5), PLATE.slice(5, 7)].map((hex) =>
      parseInt(hex, 16),
    );
    let plate = 0;
    let total = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      total += 1;
      if (pixels[i] === r && pixels[i + 1] === g && pixels[i + 2] === b && pixels[i + 3] === 255) {
        plate += 1;
      }
    }
    expect(width).toBe(1440);
    expect(plate / total).toBeGreaterThan(0.5);
  });

  it('draws the you row once, with the VOCÊ tag, and keeps its real position', () => {
    const replaced = leaderboard(8, 8);
    replaced.rows[7] = row(23, 'Otávio Monteiro', true);
    const { tree } = leaderboardTree(replaced);
    const tags = findAll(tree, (n) => n.props.children === 'VOCÊ');
    expect(tags).toHaveLength(1);
    const you = findAll(tree, (n) => n.props.children === 'OTÁVIO MONTEIRO');
    expect(you).toHaveLength(1);
    expect(findAll(tree, (n) => n.props.children === '23')).toHaveLength(1);
  });

  it('keeps the podium slots, so an empty third place does not move the others', () => {
    const three = leaderboardTree(leaderboard(3, null)).tree;
    const two = leaderboardTree(leaderboard(2, null)).tree;
    const podiumOf = (tree: Node): Node => {
      const [podium] = findAll(tree, (n) => n.props.style?.['alignItems'] === 'flex-end');
      if (podium === undefined) throw new Error('no podium');
      return podium;
    };
    const threeSlots = podiumOf(three).props.children as Node[];
    const twoSlots = podiumOf(two).props.children as Node[];
    expect(threeSlots).toHaveLength(3);
    expect(twoSlots).toHaveLength(3);
    // The first place stays in the middle slot; the empty third slot has no children.
    expect(twoSlots[1]).toEqual(threeSlots[1]);
    expect(twoSlots[2]?.props.children).toEqual([]);
  });

  it('ellipsises names on one line and never wraps them', () => {
    const model = leaderboard(3, null);
    model.rows[1] = {
      ...row(2, 'Maria Eduarda Conceição Albuquerque da Silva Santos'),
      name: 'Maria Eduarda Conceição Albuquerque da Silva Santos',
    };
    const { tree } = leaderboardTree(model);
    const ellipsised = findAll(tree, (n) => n.props.style?.['textOverflow'] === 'ellipsis');
    expect(ellipsised.length).toBeGreaterThan(0);
    for (const node of ellipsised) {
      expect(node.props.style?.['whiteSpace']).toBe('nowrap');
      expect(node.props.style?.['overflow']).toBe('hidden');
      expect(typeof node.props.children).toBe('string');
    }
    const long = findAll(
      tree,
      (n) => n.props.children === 'MARIA EDUARDA CONCEIÇÃO ALBUQUERQUE DA SILVA SANTOS',
    );
    expect(long).toHaveLength(1);
  });
});

describe('the muted section (D-61)', () => {
  const withMuted = (rows: number, muted: number, you: number | null = null): LeaderboardModel => ({
    ...leaderboard(rows),
    muted: mutedRows(muted, you),
  });

  it('matches its outline snapshot (eight rows, five muted, you in both)', async () => {
    const { tree, size } = leaderboardTree(withMuted(8, 5, 4));
    expect(svgOutline(await renderSvg(tree, size)).join('\n')).toMatchSnapshot();
  });

  it('matches its outline snapshot (nobody in the ranking)', async () => {
    const { tree, size } = leaderboardTree(withMuted(0, 2));
    expect(svgOutline(await renderSvg(tree, size)).join('\n')).toMatchSnapshot();
  });

  it('adds its own height and nothing when there is no muted row', () => {
    expect(leaderboardSize(8, 0)).toEqual(leaderboardSize(8));
    expect(leaderboardSize(8, 5)).toEqual({ width: 720, height: 964 });
    expect(leaderboardSize(8, 5).height - leaderboardSize(8, 4).height).toBe(48);
    expect(leaderboardSize(8, 99)).toEqual(leaderboardSize(8, 5));
  });

  it('is absent without muted rows, and stands alone without ranked ones', () => {
    const titles = (model: LeaderboardModel): string[] =>
      ['TEMPO MUTADO', 'MENSAGENS'].filter(
        (title) =>
          findAll(leaderboardTree(model).tree, (n) => n.props.children === title).length > 0,
      );
    expect(titles(leaderboard(8))).toEqual(['MENSAGENS']);
    expect(titles(withMuted(8, 1))).toEqual(['TEMPO MUTADO', 'MENSAGENS']);
    expect(titles(withMuted(0, 1))).toEqual(['TEMPO MUTADO']);
  });

  it('renders without a style error', async () => {
    const onError = vi.fn();
    setStyleErrorHandler(onError);
    const { tree, size } = leaderboardTree(withMuted(8, 5));
    const result = await png(tree, size);
    expect(result.png.readUInt32BE(20)).toBe(leaderboardSize(8, 5).height * SCALE);
    expect(onError).not.toHaveBeenCalled();
  });
});

describe('profile card', () => {
  it('draws a dash and no medal for a member outside the ranking', () => {
    const { tree } = profileTree({ ...profile(1), position: null });
    expect(findAll(tree, (n) => n.props.children === '–')).toHaveLength(1);
    expect(findAll(tree, (n) => n.props.style?.['background'] === '#e5bf55')).toHaveLength(0);
  });

  it('matches its outline snapshot (position 1, by voice)', async () => {
    const { tree, size } = profileTree(profile(1));
    const svg = await renderSvg(tree, size);
    expect(svgOutline(svg).join('\n')).toMatchSnapshot();
  });

  it('matches its outline snapshot (position 14, by messages)', async () => {
    const { tree, size } = profileTree(profile(14, 'Thiago Campos', 'messagesTotal'));
    const svg = await renderSvg(tree, size);
    expect(svgOutline(svg).join('\n')).toMatchSnapshot();
  });

  it('is 400 wide and the height of its rows', () => {
    expect(profileSize()).toEqual({ width: 400, height: PROFILE_HEIGHT });
    expect(PROFILE_HEIGHT).toBe(257);
  });

  it('draws no filter or URL, and a 2x PNG of 800 wide', async () => {
    const { tree, size } = profileTree(profile(2));
    const svg = await renderSvg(tree, size);
    expectCommon(svg);
    const result = await png(tree, size);
    expect([...result.png.subarray(0, 8)]).toEqual(SIGNATURE);
    expect(result.png.readUInt32BE(16)).toBe(800);
    expect(result.png.readUInt32BE(20)).toBe(PROFILE_HEIGHT * SCALE);
  });

  it('leaves the corner transparent and the card filled', async () => {
    const { tree, size } = profileTree(profile(3));
    const svg = await renderSvg(tree, size);
    const { pixels, width } = rasterise(svg, { keepPixels: true, scale: SCALE });
    const alpha = (x: number, y: number): number | undefined => pixels?.[(y * width + x) * 4 + 3];
    expect(alpha(0, 0)).toBe(0);
    expect(alpha(Math.floor(width / 2), Math.floor((pixels?.length ?? 0) / 4 / width / 2))).toBe(
      255,
    );
  });

  it('shows the position block in medal colours for 1 to 3 only', () => {
    const gold = profileTree(profile(1)).tree;
    const plain = profileTree(profile(4)).tree;
    const goldBlocks = findAll(gold, (n) => n.props.style?.['background'] === '#e5bf55');
    const plainBlocks = findAll(plain, (n) => n.props.style?.['background'] === '#e5bf55');
    expect(goldBlocks).toHaveLength(1);
    expect(plainBlocks).toHaveLength(0);
  });

  it('ellipsises a long name on one line', () => {
    const { tree } = profileTree(profile(1, 'Maria Eduarda Conceição Albuquerque da Silva Santos'));
    const name = findAll(
      tree,
      (n) => n.props.style?.['textOverflow'] === 'ellipsis' && n.props.style['fontSize'] === 24,
    );
    expect(name).toHaveLength(1);
    expect(name[0]?.props.style?.['whiteSpace']).toBe('nowrap');
  });

  it('never reports a style error', async () => {
    const onError = vi.fn();
    setStyleErrorHandler(onError);
    const { tree, size } = profileTree(profile(5));
    await png(tree, size);
    expect(onError).not.toHaveBeenCalled();
  });
});

describe('the trees are plain data', () => {
  it('builds elements with h, no React', () => {
    const { tree } = profileTree(profile(1));
    expect(tree.type).toBe('div');
    expect(h('div', null).key).toBeNull();
  });
});
