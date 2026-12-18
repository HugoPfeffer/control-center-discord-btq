/**
 * A ranking number: one text run in Saira Condensed, not one box per digit. Saira
 * has no tabular figures, so Chromium's reference draws proportional digits (the
 * bundle's `font-variant-numeric: tabular-nums` does nothing there), and so does
 * this. With `width` the run is right-aligned in that box. Satori spills a run
 * wider than a right-aligned box to the left, so a column that may overflow
 * (the ranking's numbers) places the run with an auto margin instead (`style`).
 */
import { h, type Node, type Style } from '@platform/render';
import { type ColorTokens, TYPE } from '../tokens.js';

export type NumeralFont = 'saira-700' | 'saira-800';

export interface NumeralProps {
  text: string;
  font: NumeralFont;
  size: number;
  /** Token name; defaults to `ink`. */
  color?: keyof ColorTokens;
  /** The box width in px. Omitted, the run is its natural width. */
  width?: number;
  /** Placement in the parent, such as an auto margin. */
  style?: Style;
}

export function Numeral(props: NumeralProps, t: ColorTokens): Node {
  const style: Style = {
    fontFamily: TYPE.position.fontFamily,
    fontWeight: props.font === 'saira-800' ? 800 : 700,
    fontSize: props.size,
    lineHeight: `${String(props.size)}px`,
    color: t[props.color ?? 'ink'],
    whiteSpace: 'nowrap',
    ...(props.width === undefined ? {} : { width: props.width, textAlign: 'right' }),
    ...props.style,
  };
  return h('div', { style }, props.text);
}
