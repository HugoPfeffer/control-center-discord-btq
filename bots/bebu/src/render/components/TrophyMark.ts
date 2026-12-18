/**
 * The mug (Botequeiros TrophyMark, Marcas/caneca.svg with the position numeral):
 * a glass of chope with the place number in it, for places 1 to 3 only. The
 * drawing is inline SVG with fills and strokes as attributes. The numeral is an
 * HTML overlay, because resvg loads no fonts for SVG <text> (docs/17, Satori details).
 */
import { h, type Node, type Style } from '@platform/render';
import { COLOR, FONT, SIZE } from '../tokens.js';

/** The mug's viewBox is 64 units; the numeral sits at x 26.5 and baseline 48, size 22 (the brand's proportions). */
const UNITS = 64;
const NUMERAL_CENTRE_X = 26.5;
const NUMERAL_BASELINE = 48;
const NUMERAL_SIZE = 22;
/** Barlow Condensed: ascender 1000, descender 200 per 1000 em (hhea and typo agree). */
const ASCENT = 1.0;
const DESCENT = 0.2;

export interface TrophyMarkProps {
  /** 1 to 3. */
  position: number;
  /** SIZE.trophySm (40) or SIZE.trophyLg (64). */
  size: number;
  style?: Style;
}

export function trophySize(position: number): number {
  return position === 1 ? SIZE.trophyLg : SIZE.trophySm;
}

/** The mug box: size × size, with the numeral placed by the brand's coordinates. */
export function TrophyMark(props: TrophyMarkProps): Node {
  const { position, size } = props;
  const scale = size / UNITS;
  // Line box equal to the font size, so the baseline sits at ascent minus half the
  // slack: top + (line - (asc + desc) * F) / 2 + asc * F.
  const fontSize = NUMERAL_SIZE * scale;
  const baselineY = NUMERAL_BASELINE * scale;
  const top = baselineY - ((fontSize - (ASCENT + DESCENT) * fontSize) / 2 + ASCENT * fontSize);
  const numeralWidth = 2 * NUMERAL_CENTRE_X * scale;

  const drawing = h(
    'svg',
    {
      width: size,
      height: size,
      viewBox: `0 0 ${String(UNITS)} ${String(UNITS)}`,
      xmlns: 'http://www.w3.org/2000/svg',
    },
    h('path', {
      d: 'M44 27h5.5a6.5 6.5 0 0 1 6.5 6.5v9a6.5 6.5 0 0 1-6.5 6.5H44',
      fill: 'none',
      stroke: COLOR.ink,
      strokeWidth: 4,
    }),
    h('rect', {
      x: 9,
      y: 20,
      width: 35,
      height: 38,
      rx: 4,
      fill: COLOR.brand,
      stroke: COLOR.ink,
      strokeWidth: 3,
    }),
    h('path', {
      d: 'M7.5 24.5c-2.2-4.4 1-9.5 5.9-9.2 1.4-4.6 6.9-6.6 10.8-3.8 3.2-3.6 9.3-3.3 12 .9 4.8-1.2 9.2 2.9 8.3 7.7 2.7 1.3 3.2 4.6 1.2 6.4H7.5z',
      fill: COLOR.onRow,
      stroke: COLOR.ink,
      strokeWidth: 3,
      strokeLinejoin: 'round',
    }),
  );

  const numeral = h(
    'div',
    {
      style: {
        display: 'flex',
        position: 'absolute',
        top,
        left: 0,
        width: numeralWidth,
        justifyContent: 'center',
        fontFamily: FONT.display,
        fontWeight: 800,
        fontSize,
        lineHeight: `${String(fontSize)}px`,
        color: COLOR.onBrand,
      },
    },
    String(position),
  );

  return h(
    'div',
    {
      style: {
        display: 'flex',
        position: 'relative',
        flexShrink: 0,
        width: size,
        height: size,
        ...props.style,
      },
    },
    h(
      'div',
      {
        style: {
          display: 'flex',
          position: 'absolute',
          top: 0,
          left: 0,
          width: size,
          height: size,
        },
      },
      drawing,
    ),
    numeral,
  );
}
