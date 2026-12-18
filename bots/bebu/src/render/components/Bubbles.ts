/**
 * The bolhas texture (assets/design/bolhas.json, from Texturas/bolhas.svg): 34 outline
 * circles in a 1200 × 630 viewBox, stroke #e09a2b, width 2.5, opacity 0.45. Stroke only,
 * never filled. Stored here as data so no render reads a file.
 */
import { h, type Node } from '@platform/render';
import { BUBBLE_STROKE } from '../tokens.js';

export const VIEW = { width: 1200, height: 630 } as const;
export const STROKE_WIDTH = 2.5;
export const STROKE_OPACITY = 0.45;

/** [cx, cy, r] in the 1200 × 630 viewBox. */
export const CIRCLES: readonly (readonly [number, number, number])[] = [
  [104, 511, 3],
  [116, 62, 6],
  [511, 86, 4],
  [83, 252, 4],
  [24, 340, 8],
  [223, 358, 4],
  [118, 388, 6],
  [381, 573, 5],
  [97, 60, 5],
  [1154, 381, 3],
  [44, 579, 6],
  [912, 491, 14],
  [711, 496, 3],
  [569, 50, 10],
  [1088, 184, 6],
  [1001, 113, 3],
  [349, 161, 6],
  [1044, 345, 4],
  [1151, 612, 10],
  [266, 102, 10],
  [1041, 182, 4],
  [131, 431, 8],
  [1090, 559, 14],
  [1097, 253, 3],
  [150, 279, 3],
  [109, 337, 5],
  [920, 101, 5],
  [287, 528, 6],
  [180, 219, 5],
  [149, 590, 8],
  [1089, 192, 10],
  [1102, 564, 5],
  [1054, 398, 8],
  [245, 509, 10],
];

/**
 * The texture scaled to cover a width × height box, centred, drawn behind the
 * content as an absolutely positioned inline SVG. `opacity` multiplies the
 * stroke opacity (1 is the design; a RankBadge uses 0.5).
 */
export function Bubbles(width: number, height: number, opacity = 1): Node {
  const scale = Math.max(width / VIEW.width, height / VIEW.height);
  const offsetX = (width - VIEW.width * scale) / 2;
  const offsetY = (height - VIEW.height * scale) / 2;
  const strokeWidth = STROKE_WIDTH * scale;
  const strokeOpacity = STROKE_OPACITY * opacity;
  return h(
    'svg',
    {
      width,
      height,
      viewBox: `0 0 ${String(width)} ${String(height)}`,
      xmlns: 'http://www.w3.org/2000/svg',
      style: { position: 'absolute', top: 0, left: 0 },
    },
    ...CIRCLES.map(([cx, cy, r]) =>
      h('circle', {
        cx: offsetX + cx * scale,
        cy: offsetY + cy * scale,
        r: r * scale,
        fill: 'none',
        stroke: BUBBLE_STROKE,
        strokeWidth,
        strokeOpacity,
      }),
    ),
  );
}
