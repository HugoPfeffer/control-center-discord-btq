/**
 * The crosshair motif in the banner's top-right corner: three rings and two
 * hairlines in `line`, no fill. Plain inline SVG, which Satori lays out as a
 * shape (section 2.9).
 */
import { h, type Node, type Style } from '@platform/render';
import type { ColorTokens } from '../tokens.js';

export interface MotifProps {
  style?: Style;
}

export function Motif(props: MotifProps, t: ColorTokens): Node {
  return h(
    'svg',
    {
      width: 480,
      height: 416,
      viewBox: '0 0 480 416',
      xmlns: 'http://www.w3.org/2000/svg',
      style: { position: 'absolute', top: 0, right: 0, ...props.style },
    },
    h('circle', { cx: 420, cy: 40, r: 110, fill: 'none', stroke: t.line, strokeWidth: 4 }),
    h('circle', { cx: 420, cy: 40, r: 210, fill: 'none', stroke: t.line, strokeWidth: 4 }),
    h('circle', { cx: 420, cy: 40, r: 310, fill: 'none', stroke: t.line, strokeWidth: 4 }),
    h('line', { x1: 420, y1: 0, x2: 420, y2: 416, stroke: t.line, strokeWidth: 4 }),
    h('line', { x1: 40, y1: 40, x2: 480, y2: 40, stroke: t.line, strokeWidth: 4 }),
  );
}
