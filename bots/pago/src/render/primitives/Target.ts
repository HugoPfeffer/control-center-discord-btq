/**
 * The target slab behind the ranking title: a `pago` rounded rectangle with
 * three rings and a crosshair cut out in `ground`. The caller places it
 * (absolute, in the ranking and the banner); this only draws it.
 */
import { h, type Node, type Style } from '@platform/render';
import type { ColorTokens } from '../tokens.js';

export interface TargetProps {
  style?: Style;
  /** Drawn size; the artwork is 400 × 224 and scales with the viewBox. The banner's is 312 × 175. */
  width?: number;
  height?: number;
}

export function Target(props: TargetProps, t: ColorTokens): Node {
  const cut = { fill: 'none', stroke: t.ground, strokeWidth: 8 };
  return h(
    'svg',
    {
      width: props.width ?? 400,
      height: props.height ?? 224,
      viewBox: '0 0 400 224',
      xmlns: 'http://www.w3.org/2000/svg',
      style: { ...props.style },
    },
    h('rect', { x: 0, y: 0, width: 400, height: 224, rx: 12, fill: t.pago }),
    h('circle', { cx: 216, cy: 64, r: 56, ...cut }),
    h('circle', { cx: 216, cy: 64, r: 112, ...cut }),
    h('circle', { cx: 216, cy: 64, r: 168, ...cut }),
    h('line', { x1: 216, y1: 0, x2: 216, y2: 224, stroke: t.ground, strokeWidth: 8 }),
    h('line', { x1: 0, y1: 64, x2: 400, y2: 64, stroke: t.ground, strokeWidth: 8 }),
  );
}
