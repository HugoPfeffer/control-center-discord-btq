/**
 * The ranking panel: a `surface` card with a 4 px `pago` top edge and radius
 * 20. Its shadow is not a box-shadow (no blur allowed, section 2.8): the
 * ShadowStrip is a separate 24 px gradient the caller places just above it.
 */
import { h, type Child, type Node, type Style } from '@platform/render';
import { type ColorTokens, RADIUS } from '../tokens.js';

export interface PanelProps {
  style?: Style;
  children?: Child | Child[];
}

export function Panel(props: PanelProps, t: ColorTokens): Node {
  return h(
    'div',
    {
      style: {
        display: 'flex',
        flexDirection: 'column',
        boxSizing: 'border-box',
        background: t.surface,
        borderRadius: RADIUS.lg,
        borderTopWidth: 4,
        borderTopStyle: 'solid',
        borderTopColor: t.pago,
        ...props.style,
      },
    },
    props.children ?? null,
  );
}

export interface ShadowStripProps {
  /** Callers set left, right and top; the height defaults to 24 px. */
  style?: Style;
}

export function ShadowStrip(props: ShadowStripProps, t: ColorTokens): Node {
  return h('div', {
    style: {
      display: 'flex',
      height: 24,
      backgroundImage: `linear-gradient(to top, ${t.shadowPanel}, transparent)`,
      ...props.style,
    },
  });
}
