/**
 * Pago's startup self-render. The generic render check runs first (it stops
 * the start on a missing font or a broken binary); the figure index check
 * stops it too (D-50). Both run from onReady, before the bot reports itself running.
 */
import type { Logger } from '@platform/sdk';
import { h, type Node, renderPng, warmRenderer as warmRender } from '@platform/render';
import { FIGURES_DIR, figureArt, loadFigureIndex } from './figures.js';
import { getFonts } from './fonts.js';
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

/** `figuresDir` is the index to check; the bot passes nothing, the tests a temporary folder. */
export async function warmRenderer(logger: Logger, figuresDir: URL = FIGURES_DIR): Promise<void> {
  const fonts = getFonts();
  await warmRender(logger, fonts, warmElement());

  // A broken figure index stops the start like a missing font (D-50). The
  // index is empty until the operator imports figures, and then nothing draws.
  const figures = loadFigureIndex(figuresDir);
  logger.info('figures indexed', { count: figures.length });
  const [first] = figures;
  if (first !== undefined) {
    const art = figureArt(first, figuresDir);
    const figure = await renderPng(figureWarmElement(art.figure), { width: 96, height: 96 }, fonts);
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
