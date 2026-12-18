/**
 * The notched card behind every canvas: ground, radius 20, one cut corner at
 * the top right. The polygon is written in px for the known box, because the
 * Satori clip-path support is only verified for px (section 2.9).
 */
import { type Child, h, type Node, type Style } from '@platform/render';
import { type ColorTokens, RADIUS } from '../tokens.js';

export interface CardProps {
  width: number;
  height: number;
  /** Size of the cut at the top-right corner. */
  notch: number;
  /** Defaults to relative; the ranking card is absolute inside its root. */
  position?: 'relative' | 'absolute';
  style?: Style;
  children?: Child | Child[];
}

export function Card(props: CardProps, t: ColorTokens): Node {
  const { width, height, notch } = props;
  const px = (n: number): string => `${String(n)}px`;
  const clipPath = `polygon(0px 0px, ${px(width - notch)} 0px, ${px(width)} ${px(notch)}, ${px(width)} ${px(height)}, 0px ${px(height)})`;
  return h(
    'div',
    {
      style: {
        display: 'flex',
        position: props.position ?? 'relative',
        width,
        height,
        boxSizing: 'border-box',
        background: t.ground,
        borderRadius: RADIUS.lg,
        clipPath,
        overflow: 'hidden',
        ...props.style,
      },
    },
    props.children ?? null,
  );
}
