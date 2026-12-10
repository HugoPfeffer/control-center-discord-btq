import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Logger } from '@platform/sdk';

import { getFonts } from '../src/render/fonts.js';
import { h } from '../src/render/h.js';
import { QueueFullError, RenderQueue } from '../src/render/queue.js';
import { rasterise, renderPng, renderSvg, setStyleErrorHandler } from '../src/render/render.js';
import { warmElement, warmRenderer } from '../src/render/warm.js';
import { TYPE, type TextStyle } from '../src/render/tokens.js';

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
