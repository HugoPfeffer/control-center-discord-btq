/**
 * The figure cut-out and its drop shadow (docs/14-pago-images-plan.md, D-50).
 * Both are <img> elements holding PNGs that were prepared offline: the shadow
 * is already blurred (deviation 24 px, as Chromium's `drop-shadow(0 12px 24px)`
 * reads it), painted black and padded 72 px (3σ) on every side, so nothing
 * blurs at render time (pago invariant 21). The shadow is drawn first, at
 * (left − 72, top − 72 + 12), which puts it 12 px below the figure. Its opacity
 * comes from the theme.
 */
import { h, type Node } from '@platform/render';
import type { FigureArt } from '../figure-pick.js';
import { type ColorTokens } from '../tokens.js';

/** The padding of a baked shadow on each side, in px. Keep in step with scripts/import-figures.mjs. */
export const SHADOW_PAD = 72;
/** The vertical offset of the shadow's light source, in px (the 12 of `drop-shadow(0 12px 24px)`). */
export const SHADOW_DROP = 12;

export interface FigureProps {
  art: FigureArt;
  /** The drawn width: 512 on the ranking, 352 on the banner. Height is 3/4 of it. */
  width: 512 | 352;
  left: number;
  top: number;
}

/** The shadow `<img>` then the figure `<img>`, both absolutely positioned: the figure's layers in paint order. */
export function Figure({ art, width, left, top }: FigureProps, t: ColorTokens): Node[] {
  const height = (width * 3) / 4;
  const shadowSrc = width === 512 ? art.shadow512 : art.shadow352;
  const shadow = h('img', {
    src: shadowSrc,
    width: width + 2 * SHADOW_PAD,
    height: height + 2 * SHADOW_PAD,
    style: {
      position: 'absolute',
      top: top - SHADOW_PAD + SHADOW_DROP,
      left: left - SHADOW_PAD,
      opacity: t.figureShadowOpacity,
    },
  });
  const figure = h('img', {
    src: art.figure,
    width,
    height,
    style: { position: 'absolute', top, left },
  });
  return [shadow, figure];
}
