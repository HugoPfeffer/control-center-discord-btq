/**
 * Startup self-render. It runs from onReady, before the bot reports itself
 * running, so a missing font or a broken native binary stops start() instead
 * of failing every /stats later (docs/14-pago-images-plan.md, section 2.8).
 */
import type { Logger } from '@platform/sdk';
import { FIGURES_DIR, figureArt, loadFigureIndex } from './figures.js';
import { h, type Node } from './h.js';
import { renderPng, setStyleErrorHandler } from './render.js';
import { THEMES } from './tokens.js';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** A 96 × 96 tile with a `0` in each of the three fonts. */
export function warmElement(): Node {
  const t = THEMES.night;
  const glyph = (family: string, weight: number): Node =>
    h(
      'div',
      { style: { fontFamily: family, fontWeight: weight, fontSize: 40, color: t.ink } },
      '0',
    );
  return h(
    'div',
    {
      style: {
        display: 'flex',
        width: 96,
        height: 96,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 4,
        backgroundColor: t.ground,
      },
    },
    glyph('Saira Condensed', 700),
    glyph('Saira Condensed', 800),
    glyph('Barlow', 700),
  );
}

const ms = (value: number): number => Math.round(value * 10) / 10;

/** `figuresDir` is the index to check; the bot passes nothing, the tests a temporary folder. */
export async function warmRenderer(logger: Logger, figuresDir: URL = FIGURES_DIR): Promise<void> {
  // Runs once from onReady, before the first real render. Satori drops an
  // invalid style and carries on, so this warning is the only trace it leaves.
  setStyleErrorHandler((error) => {
    logger.warn('style error', { err: error.message });
  });
  const { png, satoriMs, resvgMs } = await renderPng(warmElement(), { width: 96, height: 96 });
  if (!png.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    throw new Error('startup render did not produce a PNG');
  }
  logger.info('renderer ready', {
    satoriMs: ms(satoriMs),
    resvgMs: ms(resvgMs),
    pngBytes: png.length,
  });

  // A broken figure index stops the start like a missing font (D-50). The
  // index is empty until the operator imports figures, and then nothing draws.
  const figures = loadFigureIndex(figuresDir);
  logger.info('figures indexed', { count: figures.length });
  const [first] = figures;
  if (first !== undefined) {
    const art = figureArt(first, figuresDir);
    const figure = await renderPng(figureWarmElement(art.figure), { width: 96, height: 96 });
    if (!figure.png.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
      throw new Error('startup figure render did not produce a PNG');
    }
  }
}

/** A 96 × 96 tile with the first figure in it, so its decoding is paid at start. */
function figureWarmElement(src: string): Node {
  return h(
    'div',
    {
      style: {
        display: 'flex',
        width: 96,
        height: 96,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: THEMES.night.ground,
      },
    },
    h('img', { src, width: 96, height: 72 }),
  );
}
