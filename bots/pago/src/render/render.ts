/**
 * The only module that imports satori and @resvg/resvg-js. Text is converted
 * to paths by Satori and resvg gets no URL to fetch, so a render reads and
 * writes nothing outside memory.
 */
import { Resvg } from '@resvg/resvg-js';
import satori from 'satori';
import { performance } from 'node:perf_hooks';
import { getFonts } from './fonts.js';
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

type StyleErrorHandler = (error: Error) => void;

// Satori drops an invalid style declaration and keeps going unless told
// otherwise. warmRenderer installs the logger's warn in production; the
// default ignores the error so a bare render never fails on it.
let styleErrorHandler: StyleErrorHandler = () => undefined;

export function setStyleErrorHandler(handler: StyleErrorHandler): void {
  styleErrorHandler = handler;
}

export function renderSvg(tree: Node, size: Size): Promise<string> {
  return satori(tree, {
    width: size.width,
    height: size.height,
    fonts: getFonts(),
    onStyleError: (error) => {
      styleErrorHandler(error);
    },
  });
}

export function rasterise(svg: string, opts: { keepPixels?: boolean } = {}): Raster {
  const start = performance.now();
  // loadSystemFonts is off: the text is already paths, and Alpine has no fonts.
  const rendered = new Resvg(svg, {
    fitTo: { mode: 'original' },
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

export async function renderPng(tree: Node, size: Size): Promise<RenderResult> {
  const satoriStart = performance.now();
  const svg = await renderSvg(tree, size);
  const satoriMs = performance.now() - satoriStart;
  const { png, resvgMs } = rasterise(svg);
  return { png, satoriMs, resvgMs };
}
