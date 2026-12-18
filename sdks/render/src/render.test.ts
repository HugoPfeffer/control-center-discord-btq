import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { h } from './h.js';
import { rasterise, renderPng, renderSvg, setStyleErrorHandler } from './render.js';

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const RED_BOX_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10" viewBox="0 0 20 10">' +
  '<rect width="20" height="10" fill="#ff0000"/></svg>';

// A box with no text: no font is needed, so the tests pass an empty font list.
const box = (width: number, height: number, color = '#00ff00') =>
  h('div', { style: { display: 'flex', width, height, backgroundColor: color } });

afterEach(() => {
  setStyleErrorHandler(() => undefined);
  vi.restoreAllMocks();
});

describe('rasterise', () => {
  it('writes a PNG with the signature at the SVG size by default', () => {
    const { png, width, height, pixels } = rasterise(RED_BOX_SVG);
    expect([...png.subarray(0, 8)]).toEqual(SIGNATURE);
    expect(width).toBe(20);
    expect(height).toBe(10);
    expect(pixels).toBeNull();
    expect(png.readUInt32BE(16)).toBe(20);
    expect(png.readUInt32BE(20)).toBe(10);
  });

  it('keeps the RGBA pixels when asked, opaque where the rectangle is painted', () => {
    const { pixels, width } = rasterise(RED_BOX_SVG, { keepPixels: true });
    expect(pixels).not.toBeNull();
    const at = (x: number, y: number): number[] => {
      const i = (y * width + x) * 4;
      return [
        pixels?.[i] ?? -1,
        pixels?.[i + 1] ?? -1,
        pixels?.[i + 2] ?? -1,
        pixels?.[i + 3] ?? -1,
      ];
    };
    expect(at(10, 5)).toEqual([255, 0, 0, 255]);
  });

  it('scales the output with a scale above 1', () => {
    const { png, width, height } = rasterise(RED_BOX_SVG, { scale: 3 });
    expect(width).toBe(60);
    expect(height).toBe(30);
    expect(png.readUInt32BE(16)).toBe(60);
    expect(png.readUInt32BE(20)).toBe(30);
  });

  it('treats a scale of 1 as the original size', () => {
    expect(rasterise(RED_BOX_SVG, { scale: 1 }).width).toBe(20);
  });

  it('rejects a scale that is not positive', () => {
    expect(() => rasterise(RED_BOX_SVG, { scale: 0 })).toThrow(RangeError);
    expect(() => rasterise(RED_BOX_SVG, { scale: -2 })).toThrow(RangeError);
    expect(() => rasterise(RED_BOX_SVG, { scale: Number.NaN })).toThrow(RangeError);
  });
});

describe('renderPng', () => {
  it('renders a tree to a PNG at its size, with the timings', async () => {
    const result = await renderPng(box(40, 24), { width: 40, height: 24 }, []);
    expect([...result.png.subarray(0, 8)]).toEqual(SIGNATURE);
    expect(result.png.readUInt32BE(16)).toBe(40);
    expect(result.png.readUInt32BE(20)).toBe(24);
    expect(typeof result.satoriMs).toBe('number');
    expect(typeof result.resvgMs).toBe('number');
  });

  it('multiplies the output size by the scale option', async () => {
    const result = await renderPng(box(40, 24), { width: 40, height: 24 }, [], { scale: 2 });
    expect(result.png.readUInt32BE(16)).toBe(80);
    expect(result.png.readUInt32BE(20)).toBe(48);
  });

  it('writes nothing to disk during a render', async () => {
    const writeFileSync = vi.spyOn(fs, 'writeFileSync');
    const mkdirSync = vi.spyOn(fs, 'mkdirSync');
    const writeFile = vi.spyOn(fsp, 'writeFile');
    const mkdir = vi.spyOn(fsp, 'mkdir');
    await renderPng(box(16, 16), { width: 16, height: 16 }, []);
    expect(writeFileSync).not.toHaveBeenCalled();
    expect(mkdirSync).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
    expect(mkdir).not.toHaveBeenCalled();
  });
});

describe('renderSvg', () => {
  it('draws the tree at the given size and paints no URL', async () => {
    const svg = await renderSvg(box(30, 20), { width: 30, height: 20 }, []);
    expect(svg).toContain('width="30"');
    expect(svg).toContain('height="20"');
    expect(svg.replaceAll('http://www.w3.org/2000/svg', '')).not.toContain('http');
  });

  it('passes an invalid style to the installed handler and keeps rendering', async () => {
    const onError = vi.fn<(error: Error) => void>();
    setStyleErrorHandler(onError);
    const tree = h('div', { style: { display: 'flex', width: 'twelve', height: 10 } });
    await renderSvg(tree, { width: 20, height: 20 }, []);
    expect(onError).toHaveBeenCalled();
  });

  it('does not report a style error for a valid tree', async () => {
    const onError = vi.fn<(error: Error) => void>();
    setStyleErrorHandler(onError);
    await renderPng(box(20, 20), { width: 20, height: 20 }, []);
    expect(onError).not.toHaveBeenCalled();
  });
});
