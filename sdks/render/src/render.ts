/**
 * The only module that imports satori and @resvg/resvg-js. Text is converted
 * to paths by Satori and resvg gets no URL to fetch, so a render reads and
 * writes nothing outside memory. The fonts are an argument: the caller loads
 * them once (loadFonts) and passes the same array to every render.
 */
import { Resvg } from '@resvg/resvg-js';
import satori, { type Font } from 'satori';
import { performance } from 'node:perf_hooks';
import type { Node } from './h.js';

export interface Size {
  width: number;
  height: number;
}

export interface Raster {
  png: Buffer;
  width: number;
  height: number;
  /** RGBA pixels, only when asked for (tests). */
  pixels: Buffer | null;
  resvgMs: number;
}

export interface RenderResult {
  png: Buffer;
  satoriMs: number;
  resvgMs: number;
}

export interface RasteriseOptions {
  /** Keep the RGBA pixels in the result (tests). */
  keepPixels?: boolean;
  /** Output scale. Default 1 draws the SVG at its own size; 2 doubles it. */
  scale?: number;
}

export interface RenderOptions {
  /** Output scale, see RasteriseOptions. */
  scale?: number;
}

type StyleErrorHandler = (error: Error) => void;

// Satori drops an invalid style declaration and keeps going unless told
// otherwise. warmRenderer installs the logger's warn in production; the
// default ignores the error so a bare render never fails on it.
let styleErrorHandler: StyleErrorHandler = () => undefined;

export function setStyleErrorHandler(handler: StyleErrorHandler): void {
  styleErrorHandler = handler;
}

export function renderSvg(tree: Node, size: Size, fonts: readonly Font[]): Promise<string> {
  return satori(tree, {
    width: size.width,
    height: size.height,
    // A copy of the array: Satori caches each font by its Buffer, which is shared, not copied.
    fonts: [...fonts],
    onStyleError: (error) => {
      styleErrorHandler(error);
    },
  });
}

function fitTo(scale: number): { mode: 'original' } | { mode: 'zoom'; value: number } {
  if (!(scale > 0)) throw new RangeError(`scale must be a positive number, got ${String(scale)}`);
  return scale === 1 ? { mode: 'original' } : { mode: 'zoom', value: scale };
}

export function rasterise(svg: string, opts: RasteriseOptions = {}): Raster {
  const start = performance.now();
  // loadSystemFonts is off: the text is already paths, and Alpine has no fonts.
  const rendered = new Resvg(svg, {
    fitTo: fitTo(opts.scale ?? 1),
    font: { loadSystemFonts: false },
  }).render();
  const png = rendered.asPng();
  const pixels = opts.keepPixels === true ? rendered.pixels : null;
  return {
    png,
    width: rendered.width,
    height: rendered.height,
    pixels,
    resvgMs: performance.now() - start,
  };
}

export async function renderPng(
  tree: Node,
  size: Size,
  fonts: readonly Font[],
  opts: RenderOptions = {},
): Promise<RenderResult> {
  const satoriStart = performance.now();
  const svg = await renderSvg(tree, size, fonts);
  const satoriMs = performance.now() - satoriStart;
  const { png, resvgMs } = rasterise(svg, opts.scale === undefined ? {} : { scale: opts.scale });
  return { png, satoriMs, resvgMs };
}
