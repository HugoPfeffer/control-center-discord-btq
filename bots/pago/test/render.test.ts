import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Logger } from '@platform/sdk';

import type { RankingModel, RankingModelRow, StatsModel } from '../src/profile.js';
import { BANNER_SIZE, ProfileBanner } from '../src/render/components/ProfileBanner.js';
import {
  BANNER_STAT_SPACE,
  NAME_COLUMN_MIN,
  pickStatSize,
  statWidth,
} from '../src/render/primitives/Stat.js';
import { RankingTable, rankingHeight } from '../src/render/components/RankingTable.js';
import { getFonts } from '../src/render/fonts.js';
import { Label } from '../src/render/primitives/Label.js';
import { labelWidth } from '../src/render/primitives/labelMetrics.js';
import { h, type Node } from '../src/render/h.js';
import { QueueFullError, RenderQueue } from '../src/render/queue.js';
import { rasterise, renderPng, renderSvg, setStyleErrorHandler } from '../src/render/render.js';
import { warmElement, warmRenderer } from '../src/render/warm.js';
import {
  THEMES,
  TYPE,
  type ColorTokens,
  type TextStyle,
  type ThemeId,
} from '../src/render/tokens.js';

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

// Component tests must fail on a style error, so the test default throws. The
// handler is re-installed after each test, so a test that sets its own is undone.
const throwOnStyleError = (error: Error): void => {
  throw error;
};
setStyleErrorHandler(throwOnStyleError);

afterEach(() => {
  setStyleErrorHandler(throwOnStyleError);
  vi.restoreAllMocks();
});

describe('warm element', () => {
  it('renders a PNG with the signature and the requested size', async () => {
    const svg = await renderSvg(warmElement(), { width: 96, height: 96 });
    const { png, width, height } = rasterise(svg);
    expect([...png.subarray(0, 8)]).toEqual(SIGNATURE);
    expect(width).toBe(96);
    expect(height).toBe(96);
    // IHDR: width and height big-endian at 16 and 20, colour type at 25.
    expect(png.readUInt32BE(16)).toBe(96);
    expect(png.readUInt32BE(20)).toBe(96);
    expect(png[25]).toBe(6);
  });

  it('is opaque where the ground is painted', async () => {
    const svg = await renderSvg(warmElement(), { width: 96, height: 96 });
    const { pixels, width } = rasterise(svg, { keepPixels: true });
    expect(pixels).not.toBeNull();
    const alpha = (x: number, y: number): number | undefined => pixels?.[(y * width + x) * 4 + 3];
    expect(alpha(0, 0)).toBe(255);
    expect(alpha(48, 48)).toBe(255);
    expect(alpha(95, 95)).toBe(255);
  });

  it('builds an SVG with no filter and no URL', async () => {
    const svg = await renderSvg(warmElement(), { width: 96, height: 96 });
    expect(svg).not.toContain('<filter');
    // The xmlns namespace URI is not a fetch; any other URL would be.
    expect(svg.replaceAll('http://www.w3.org/2000/svg', '')).not.toContain('http');
  });

  it('never reports a style error', async () => {
    const onError = vi.fn();
    setStyleErrorHandler(onError);
    await renderPng(warmElement(), { width: 96, height: 96 });
    expect(onError).not.toHaveBeenCalled();
  });

  it('writes nothing to disk during a render', async () => {
    const writeFileSync = vi.spyOn(fs, 'writeFileSync');
    const mkdirSync = vi.spyOn(fs, 'mkdirSync');
    const writeFile = vi.spyOn(fsp, 'writeFile');
    const mkdir = vi.spyOn(fsp, 'mkdir');
    await renderPng(warmElement(), { width: 96, height: 96 });
    expect(writeFileSync).not.toHaveBeenCalled();
    expect(mkdirSync).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
    expect(mkdir).not.toHaveBeenCalled();
  });
});

/** Height in px of a red box holding `Ag` in the given style, as Satori lays it out. */
async function boxHeight(style: TextStyle): Promise<number> {
  const tree = h(
    'div',
    { style: { display: 'flex', flexDirection: 'column', width: 600, height: 400 } },
    h('div', { style: { display: 'flex', backgroundColor: '#ff0000', ...style } }, 'Ag'),
  );
  const svg = await renderSvg(tree, { width: 600, height: 400 });
  const rect = /<rect[^>]*fill="#ff0000"[^>]*>/u.exec(svg)?.[0] ?? '';
  const height = /height="([\d.]+)"/u.exec(rect)?.[1];
  return Number(height);
}

describe('type styles', () => {
  it('lays out a line-height style at its px value, not as a multiplier', async () => {
    expect(await boxHeight(TYPE.label)).toBe(32);
    expect(await boxHeight(TYPE.dayLetter)).toBe(28);
    expect(await boxHeight(TYPE.memberName)).toBe(64);
    expect(await boxHeight(TYPE.rankingTitle)).toBe(101);
  });

  it('writes line height as whole px strings', () => {
    expect(TYPE.label.lineHeight).toBe('32px');
    expect(TYPE.rankingTitle.lineHeight).toBe('101px');
    expect(TYPE.total(128).lineHeight).toBe('87px');
  });
});

describe('fonts', () => {
  it('returns the same array on every call, with the three faces', () => {
    const first = getFonts();
    expect(getFonts()).toBe(first);
    expect(first.map((f) => `${f.name} ${String(f.weight)}`)).toEqual([
      'Saira Condensed 700',
      'Saira Condensed 800',
      'Barlow 700',
    ]);
  });
});

describe('RenderQueue', () => {
  it('runs jobs one at a time, in arrival order', async () => {
    const queue = new RenderQueue(8);
    const log: string[] = [];
    const job =
      (name: string): (() => Promise<void>) =>
      async () => {
        log.push(`start ${name}`);
        await new Promise((resolve) => setTimeout(resolve, 5));
        log.push(`end ${name}`);
      };
    await Promise.all([queue.run(job('a')), queue.run(job('b')), queue.run(job('c'))]);
    expect(log).toEqual(['start a', 'end a', 'start b', 'end b', 'start c', 'end c']);
  });

  it('rejects with QueueFullError beyond maxWaiting', async () => {
    const queue = new RenderQueue(1);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const running = queue.run(() => gate); // running
    const waiting = queue.run(() => Promise.resolve('b')); // waiting, fills the line
    await expect(queue.run(() => Promise.resolve('c'))).rejects.toBeInstanceOf(QueueFullError);
    release();
    await expect(running).resolves.toBeUndefined();
    await expect(waiting).resolves.toBe('b');
  });

  it('keeps running after a failing job', async () => {
    const queue = new RenderQueue(4);
    const failing = queue.run(() => Promise.reject(new Error('boom')));
    const next = queue.run(() => Promise.resolve('ok'));
    await expect(failing).rejects.toThrow('boom');
    await expect(next).resolves.toBe('ok');
  });
});

describe('warmRenderer', () => {
  it('logs renderer ready with numeric timings and the PNG size', async () => {
    const info = vi.fn<Logger['info']>();
    const logger = {
      debug: vi.fn<Logger['debug']>(),
      info,
      warn: vi.fn<Logger['warn']>(),
      error: vi.fn<Logger['error']>(),
      child: (): Logger => {
        throw new Error('not used');
      },
    } satisfies Logger;
    await warmRenderer(logger);
    expect(info).toHaveBeenCalledTimes(1);
    const [message, fields] = info.mock.calls[0] ?? [];
    expect(message).toBe('renderer ready');
    expect(typeof fields?.['satoriMs']).toBe('number');
    expect(typeof fields?.['resvgMs']).toBe('number');
    expect(typeof fields?.['pngBytes']).toBe('number');
    expect(fields?.['pngBytes']).toBeGreaterThan(0);
  });
});

// Profile banner and ranking: the components of section 6.8's render row.

const EMPTY_TEXT = 'NINGUÉM PAGOU O TREINO AINDA';

function bannerModel(): StatsModel {
  return {
    name: 'Lucas Andrade',
    avatar: null,
    avatarKey: 'initial',
    position: 2,
    total: 1305,
    checkins: 128,
    showCheckins: true,
    checkinWord: 'TREINOS',
    pointWord: 'PONTOS',
    season: 4,
    streak: 5,
    bestStreak: 5,
    week: ['missed', 'paid', 'paid', 'paid', 'paid', 'paid', 'pending'],
    weekStart: 0,
    achievements: [
      { kind: 'checkins', tier: 'gold', value: 100 },
      { kind: 'streak', tier: 'silver', value: 14 },
    ],
  };
}

function rankingRows(n: number): RankingModelRow[] {
  return Array.from({ length: n }, (_, i): RankingModelRow => {
    const row: RankingModelRow = {
      position: i + 1,
      userId: `user-${String(i + 1)}`,
      total: 1000 - i * 10,
      checkins: 100 - i,
      name: `Membro ${String(i + 1)}`,
      avatar: null,
      avatarKey: 'initial',
    };
    return i === 1 ? { ...row, you: true } : row;
  });
}

function rankingModel(rows: number, more: number): RankingModel {
  return {
    rows: rankingRows(rows),
    more,
    showCheckins: true,
    pointWord: 'PONTOS',
    season: 4,
    emptyText: EMPTY_TEXT,
  };
}

interface Drawn {
  svg: string;
  png: Buffer;
  pixels: Buffer;
  width: number;
  height: number;
}

async function draw(tree: Node, size: { width: number; height: number }): Promise<Drawn> {
  const svg = await renderSvg(tree, size);
  const raster = rasterise(svg, { keepPixels: true });
  if (raster.pixels === null) throw new Error('pixels were requested');
  return {
    svg,
    png: raster.png,
    pixels: raster.pixels,
    width: raster.width,
    height: raster.height,
  };
}

/** RGBA of one pixel. */
function at(drawn: Drawn, x: number, y: number): [number, number, number, number] {
  const i = (y * drawn.width + x) * 4;
  return [
    drawn.pixels[i] ?? -1,
    drawn.pixels[i + 1] ?? -1,
    drawn.pixels[i + 2] ?? -1,
    drawn.pixels[i + 3] ?? -1,
  ];
}

function hexRgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1, 7), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Element names and the attributes that matter for layout; path and image data dropped. */
function svgOutline(svg: string): string[] {
  const keep = new Set(['x', 'y', 'width', 'height', 'fill', 'clip-path']);
  return [...svg.matchAll(/<([a-zA-Z]+)([^>]*)>/g)].map((match) => {
    const attrs = [...(match[2] ?? '').matchAll(/([\w-]+)="([^"]*)"/g)]
      .filter((a) => keep.has(a[1] ?? ''))
      .map((a) => `${a[1] ?? ''}=${a[2] ?? ''}`);
    return [match[1] ?? '', ...attrs].join(' ');
  });
}

function expectCommonSvg(svg: string): void {
  // Plan 6.8: no filter at all. The rules and flap lips are children, not inset shadows.
  expect(svg).not.toContain('<filter');
  expect(svg.replaceAll('http://www.w3.org/2000/svg', '')).not.toContain('http');
}

describe('label width', () => {
  // The Stat's step-down trusts labelWidth; check it against what Satori lays out.
  for (const text of ['PONTOS', 'TREINOS', 'PONTOS DE PRESENÇA', 'SEMANA · 5 DIAS SEGUIDOS']) {
    it(`matches the drawn width of ${text}`, async () => {
      const t = THEMES.night;
      // A sentinel box right after the label: its x is where the label ends.
      const tree = h(
        'div',
        { style: { display: 'flex', width: 960, height: 40 } },
        Label({ text }, t),
        h('div', { style: { width: 10, height: 10, backgroundColor: t.pago } }),
      );
      const svg = await renderSvg(tree, { width: 960, height: 40 });
      const x = /<rect x="([\d.]+)"[^>]*fill="#ee0000"/u.exec(svg)?.[1];
      expect(x).toBeDefined();
      expect(Math.abs(Number(x) - labelWidth(text, 28))).toBeLessThanOrEqual(3);
    });
  }
});

describe('stat width', () => {
  // Plan 2.9: the name column keeps its 240 px floor, labels included, down to the step-down floor.
  const cases: [string, string, string | null, string | null][] = [
    ['1.305', 'PONTOS', null, null],
    ['128', 'TREINOS', '1.305', 'PONTOS'],
    ['128', 'TREINOS', '1.305', 'PONTOS DE PRESENÇA'],
    ['128', 'TREINOS', '1.305', 'PONTOS ACUMULADOS NA TEMPORADA'],
    ['1.234.567', 'PONTOS', null, null],
    ['1.234.567', 'TREINOS', '1.234.567', 'PONTOS DE PRESENÇA'],
  ];
  for (const [value, label, secondary, secondaryLabel] of cases) {
    it(`keeps the name column at 240 px or more for ${value} ${label} ${secondary ?? '-'}`, () => {
      const main = { value, label };
      const sub =
        secondary === null || secondaryLabel === null
          ? null
          : { value: secondary, label: secondaryLabel };
      const size = pickStatSize(main, sub);
      const width = statWidth(value, label, size, sub ?? undefined);
      if (size > (sub === null ? 96 : 80))
        expect(BANNER_STAT_SPACE - width).toBeGreaterThanOrEqual(NAME_COLUMN_MIN);
      else expect(BANNER_STAT_SPACE - width).toBeGreaterThan(0);
    });
  }

  it('keeps the 128 px stat for the default points-only banner', () => {
    expect(pickStatSize({ value: '1.305', label: 'PONTOS' }, null)).toBe(128);
  });
});

describe('profile banner', () => {
  it('paints the crosshair motif behind the rows', async () => {
    // Satori paints positioned boxes after in-flow ones; the rows must be
    // positioned too or the absolute motif covers the Stat's label and bar.
    const t = THEMES.night;
    const svg = await renderSvg(ProfileBanner(bannerModel(), t), BANNER_SIZE);
    const motif = svg.indexOf('viewBox=%220 0 480 416%22');
    const bar = svg.indexOf(`width="24" height="6" fill="${t.pago}"`);
    expect(motif).toBeGreaterThan(-1);
    expect(bar).toBeGreaterThan(motif);
  });

  for (const theme of ['night', 'day'] as ThemeId[]) {
    it(`draws 960 × 416 RGBA with the notch cut and the ground inside (${theme})`, async () => {
      const t: ColorTokens = THEMES[theme];
      const onError = vi.fn();
      setStyleErrorHandler(onError);
      const drawn = await draw(ProfileBanner(bannerModel(), t), BANNER_SIZE);
      expect([...drawn.png.subarray(0, 8)]).toEqual(SIGNATURE);
      expect(drawn.png.readUInt32BE(16)).toBe(960);
      expect(drawn.png.readUInt32BE(20)).toBe(416);
      expect(drawn.png[25]).toBe(6);
      expect(at(drawn, 958, 1)[3]).toBe(0);
      expect(at(drawn, 700, 395)).toEqual([...hexRgb(t.ground), 255]);
      expectCommonSvg(drawn.svg);
      expect(onError).not.toHaveBeenCalled();
    });
  }

  it('writes nothing to disk during a render', async () => {
    const writeFileSync = vi.spyOn(fs, 'writeFileSync');
    const mkdirSync = vi.spyOn(fs, 'mkdirSync');
    const writeFile = vi.spyOn(fsp, 'writeFile');
    const mkdir = vi.spyOn(fsp, 'mkdir');
    await renderPng(ProfileBanner(bannerModel(), THEMES.night), BANNER_SIZE);
    expect(writeFileSync).not.toHaveBeenCalled();
    expect(mkdirSync).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
    expect(mkdir).not.toHaveBeenCalled();
  });

  it('matches its outline snapshot (night, ranked)', async () => {
    const svg = await renderSvg(ProfileBanner(bannerModel(), THEMES.night), BANNER_SIZE);
    expect(svgOutline(svg).join('\n')).toMatchSnapshot();
  });
});

describe('ranking table', () => {
  // Rows 0, 1, 3, 10 with and without the footer, both themes.
  for (const theme of ['night', 'day'] as ThemeId[]) {
    for (const rows of [0, 1, 3, 10]) {
      for (const more of [0, 5]) {
        it(`draws ${String(rows)} rows, footer ${String(more)}, ${theme}`, async () => {
          const onError = vi.fn();
          setStyleErrorHandler(onError);
          const t: ColorTokens = THEMES[theme];
          const model = rankingModel(rows, more);
          const height = rankingHeight(rows, more);
          const drawn = await draw(RankingTable(model, t), { width: 960, height });
          expect([...drawn.png.subarray(0, 8)]).toEqual(SIGNATURE);
          expect(drawn.png.readUInt32BE(16)).toBe(960);
          expect(drawn.png.readUInt32BE(20)).toBe(height);
          expect(drawn.png[25]).toBe(6);
          // Headroom above the card is transparent.
          for (const x of [100, 480, 900]) expect(at(drawn, x, 50)[3]).toBe(0);
          expect(at(drawn, 958, 113)[3]).toBe(0);
          // Card ground to the left of the panel.
          expect(at(drawn, 10, 200)).toEqual([...hexRgb(t.ground), 255]);
          // The 24 px bottom inset is ground, not panel surface.
          const inset = at(drawn, 480, height - 12);
          expect(inset).toEqual([...hexRgb(t.ground), 255]);
          expect(inset).not.toEqual([...hexRgb(t.surface), 255]);
          expectCommonSvg(drawn.svg);
          expect(onError).not.toHaveBeenCalled();
        });
      }
    }
  }

  it('is 1292 px tall for ten rows and a footer', () => {
    expect(rankingHeight(10, 5)).toBe(1292);
  });

  it('writes nothing to disk during a render', async () => {
    const writeFileSync = vi.spyOn(fs, 'writeFileSync');
    const mkdirSync = vi.spyOn(fs, 'mkdirSync');
    const writeFile = vi.spyOn(fsp, 'writeFile');
    const mkdir = vi.spyOn(fsp, 'mkdir');
    await renderPng(RankingTable(rankingModel(3, 0), THEMES.night), {
      width: 960,
      height: rankingHeight(3, 0),
    });
    expect(writeFileSync).not.toHaveBeenCalled();
    expect(mkdirSync).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
    expect(mkdir).not.toHaveBeenCalled();
  });

  it('matches its outline snapshot (night, ten rows and footer)', async () => {
    const svg = await renderSvg(RankingTable(rankingModel(10, 5), THEMES.night), {
      width: 960,
      height: rankingHeight(10, 5),
    });
    expect(svgOutline(svg).join('\n')).toMatchSnapshot();
  });
});
