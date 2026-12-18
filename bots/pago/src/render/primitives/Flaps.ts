/**
 * Split flaps: one flap per character of a formatted number, the scoreboard
 * numeral of the `Stat` component (docs/14-pago-images-plan.md, section 2.9).
 * Separators `.` and `,` sit between flaps, not on one.
 */
import { ADVANCES } from '../glyphs.generated.js';
import { h, type Node, type Style } from '@platform/render';
import { TYPE, type ColorTokens } from '../tokens.js';

export interface FlapsProps {
  t: ColorTokens;
  /** Already formatted by formatNumber: digits, '.', ',' and '−'. */
  text: string;
  /** Flap height in px. */
  size: number;
}

/** Height of the flap's lower lip, in px. */
const FLAP_LIP = 4;

export function flapWidth(size: number): number {
  return Math.round(0.62 * size);
}

export function flapGap(size: number): number {
  return Math.max(3, Math.round(size / 28));
}

/** Height of the `ground` cut through the middle of each flap. */
export function flapCut(size: number): number {
  return Math.max(2, Math.round(size / 40));
}

/** Advance of a separator in px, or null when the character sits on a flap. */
function separatorAdvance(ch: string, fontSize: number): number | null {
  if (ch === '.') return ADVANCES['saira-800'].dot * fontSize;
  if (ch === ',') return ADVANCES['saira-800'].comma * fontSize;
  return null;
}

/**
 * Rendered width of a flap row: every flap, every separator's advance and the
 * gaps between all children. Exact for the formatted text formatNumber makes.
 */
export function flapsWidth(text: string, size: number): number {
  const fontSize = TYPE.total(size).fontSize;
  const chars = Array.from(text);
  let width = 0;
  for (const ch of chars) {
    width += separatorAdvance(ch, fontSize) ?? flapWidth(size);
  }
  return width + flapGap(size) * Math.max(0, chars.length - 1);
}

export function Flaps({ t, text, size }: FlapsProps): Node {
  const numeral = TYPE.total(size);
  // Satori reads a bare line-height number as a multiplier; line-height 1 here is the flap height in px.
  const digit: Style = { ...numeral, lineHeight: `${String(numeral.fontSize)}px` };
  const cut = flapCut(size);
  const cells = Array.from(text, (ch): Node => {
    if (ch === '.' || ch === ',') {
      return h(
        'div',
        {
          style: {
            ...digit,
            display: 'flex',
            alignItems: 'flex-end',
            flexShrink: 0,
            height: size,
            color: t.inkMuted,
          },
        },
        ch,
      );
    }
    // The cut is a child, not ::after: Satori has no pseudo-elements. It comes after the
    // numeral so it paints over it, as the design system's ::after does.
    return h(
      'div',
      {
        style: {
          position: 'relative',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
          boxSizing: 'border-box',
          overflow: 'hidden',
          width: flapWidth(size),
          height: size,
          borderRadius: Math.max(3, Math.round(size / 16)),
          backgroundColor: t.surfaceRaised,
        },
      },
      // The lip is a child, not an inset box-shadow: Satori turns every inset shadow into a
      // filter, and resvg runs each one (section 2.8 and plan 6.8: no <filter> in the SVG).
      h('div', {
        style: {
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          height: FLAP_LIP,
          backgroundColor: t.line,
        },
      }),
      h(
        'div',
        { style: { ...digit, position: 'relative', top: numeral.fontSize * 0.02, color: t.ink } },
        ch,
      ),
      h('div', {
        style: {
          position: 'absolute',
          left: 0,
          right: 0,
          top: (size - cut) / 2,
          height: cut,
          backgroundColor: t.ground,
        },
      }),
    );
  });
  return h(
    'div',
    { style: { display: 'flex', alignItems: 'flex-end', gap: flapGap(size), flexShrink: 0 } },
    ...cells,
  );
}
