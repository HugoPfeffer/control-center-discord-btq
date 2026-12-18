/**
 * Every word on a canvas: Barlow 700, 28 px, tracked 0.08em, one line. The
 * text arrives already uppercase (format.ts), so nothing transforms it here.
 */
import { type Node, h, type Style } from '@platform/render';
import { type ColorTokens, TYPE } from '../tokens.js';

export interface LabelProps {
  text: string;
  /** Token name; defaults to `inkMuted`. */
  color?: keyof ColorTokens;
  style?: Style;
}

export function Label(props: LabelProps, t: ColorTokens): Node {
  return h(
    'div',
    {
      style: {
        ...TYPE.label,
        color: t[props.color ?? 'inkMuted'],
        whiteSpace: 'nowrap',
        ...props.style,
      },
    },
    props.text,
  );
}
