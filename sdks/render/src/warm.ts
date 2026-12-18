/**
 * Startup self-render. A bot calls it from onReady, before it reports itself
 * running, so a missing font or a broken native binary stops start() instead
 * of failing every render later (docs/14-pago-images-plan.md, section 2.8).
 */
import type { Font } from 'satori';
import { h, type Node } from './h.js';
import { renderPng, setStyleErrorHandler } from './render.js';

export interface RenderLog {
  info(msg: string, fields?: Record<string, unknown>): void;
  warn(msg: string, fields?: Record<string, unknown>): void;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const ms = (value: number): number => Math.round(value * 10) / 10;

/** A 96 × 96 tile with a `0` in each font, so every face is decoded once at start. */
export function defaultWarmElement(fonts: readonly Font[]): Node {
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
        backgroundColor: '#000000',
      },
    },
    ...fonts.map((font) =>
      h(
        'div',
        {
          style: {
            fontFamily: font.name,
            fontWeight: font.weight,
            fontSize: 40,
            color: '#ffffff',
          },
        },
        '0',
      ),
    ),
  );
}

/**
 * Installs the style-error warning, renders one tile and checks the PNG
 * signature. `tree` replaces the default tile when a bot wants its own.
 */
export async function warmRenderer(
  logger: RenderLog,
  fonts: readonly Font[],
  tree: Node = defaultWarmElement(fonts),
): Promise<void> {
  // Satori drops an invalid style and carries on, so this warning is the only trace it leaves.
  setStyleErrorHandler((error) => {
    logger.warn('style error', { err: error.message });
  });
  const { png, satoriMs, resvgMs } = await renderPng(tree, { width: 96, height: 96 }, fonts);
  if (!png.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    throw new Error('startup render did not produce a PNG');
  }
  logger.info('renderer ready', {
    satoriMs: ms(satoriMs),
    resvgMs: ms(resvgMs),
    pngBytes: png.length,
  });
}
