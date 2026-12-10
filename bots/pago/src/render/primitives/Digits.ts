/**
 * Fixed-width numerals. Saira Condensed has no tabular figures and its digit
 * advances vary (310 to 489 units), so each character gets a cell of the
 * advance from glyphs.generated.ts: digits at the widest digit advance, the
 * separators and the minus sign at their own. measureDigits and fitDigitsSize
 * let callers check a width before drawing.
 */
import { ADVANCES } from '../glyphs.generated.js';
import { h, type Node, type Style } from '../h.js';
import { type ColorTokens, TYPE } from '../tokens.js';

export type DigitFont = 'saira-700' | 'saira-800';

export interface DigitsProps {
  text: string;
  font: DigitFont;
  size: number;
  /** When set, the font steps down (integer px) until the row fits. */
  maxWidth?: number;
  /** Token name; defaults to `ink`. */
  color?: keyof ColorTokens;
  style?: Style;
}

/** Width of one character cell in px, rounded per cell so the sum is whole px. */
function cellWidth(ch: string, font: DigitFont, size: number): number {
  const a = ADVANCES[font];
  let advance: number;
  if (ch === '.') advance = a.dot;
  else if (ch === ',') advance = a.comma;
  else if (ch === '−' || ch === '-') advance = a.minus;
  else if (ch === ' ') advance = a.space;
  else advance = a.digit;
  return Math.round(advance * size);
}

export function measureDigits(text: string, font: DigitFont, size: number): number {
  let total = 0;
  for (const ch of Array.from(text)) total += cellWidth(ch, font, size);
  return total;
}

/** The largest size ≤ `size` at which `text` fits `maxWidth`; never below 1 px. */
export function fitDigitsSize(
  text: string,
  font: DigitFont,
  size: number,
  maxWidth: number,
): number {
  let fitted = size;
  while (fitted > 1 && measureDigits(text, font, fitted) > maxWidth) fitted -= 1;
  return fitted;
}

export function Digits(props: DigitsProps, t: ColorTokens): Node {
  const size =
    props.maxWidth === undefined
      ? props.size
      : fitDigitsSize(props.text, props.font, props.size, props.maxWidth);
  const weight = props.font === 'saira-800' ? 800 : 700;
  const cellStyle = {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    height: size,
    fontFamily: TYPE.position.fontFamily,
    fontWeight: weight,
    fontSize: size,
    lineHeight: `${String(size)}px`,
    color: t[props.color ?? 'ink'],
  } satisfies Style;

  const cells = Array.from(props.text).map((ch) =>
    h(
      'div',
      { style: { ...cellStyle, width: cellWidth(ch, props.font, size) } },
      ch === ' ' ? null : ch,
    ),
  );
  return h(
    'div',
    {
      style: {
        display: 'flex',
        flexShrink: 0,
        alignItems: 'center',
        width: measureDigits(props.text, props.font, size),
        height: size,
        ...props.style,
      },
    },
    cells,
  );
}
