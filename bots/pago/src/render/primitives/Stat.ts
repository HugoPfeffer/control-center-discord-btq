/**
 * The banner's split-flap stat: flaps, a red bar with its label, and an
 * optional smaller flap row for a second number (docs/14-pago-images-plan.md,
 * sections 2.9 and 2.10). The delta chip was removed from the design system on
 * 2026-12-10 and is not built.
 */
import { h, type Node } from '@platform/render';
import { SPACE, TYPE, type ColorTokens } from '../tokens.js';
import { Flaps, flapsWidth } from './Flaps.js';

export interface StatSecondary {
  /** Already formatted, like the main value. */
  value: string;
  label: string;
}

export interface StatProps {
  t: ColorTokens;
  /** Already formatted by formatNumber. */
  value: string;
  label: string;
  /** Flap height in px: 112 on the banner. */
  size: number;
  /** 'end' on the banner: everything hugs the right edge and the rows reverse. */
  align?: 'start' | 'end';
  secondary?: StatSecondary;
}

/** The banner's stat flaps: 112 px with the treinos and points rows (bundle.js, ProfileBanner). */
export const BANNER_STAT_SIZE = 112;

/** Gap between the cap's bar and its label, and between the secondary flaps and its label. */
const CAP_GAP = SPACE[2];
const CAP_BAR = SPACE[6];
const SUB_GAP = SPACE[3];
/** Labels stop at this width so a long label cannot push the name column away. */
const STAT_MAX = 384;

/** Flap height of the secondary row: 0.4 × size, at least 44 so its numeral stays above 28 px. */
export function secondarySize(size: number): number {
  return Math.max(44, Math.round(0.4 * size));
}

/** Labels are one line and ellipsise inside the stat's room instead of pushing the name column. */
const labelClip = {
  ...TYPE.label,
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  minWidth: 0,
  flexShrink: 1,
} as const;

export function Stat({ t, value, label, size, align, secondary }: StatProps): Node {
  const end = align === 'end';
  // Bundle's `.pg-stat-end` reverses the cap and the secondary row (bundle.css), not the column.
  const rowDirection = end ? 'row-reverse' : 'row';
  const cap = h(
    'div',
    {
      style: {
        display: 'flex',
        flexDirection: rowDirection,
        alignItems: 'center',
        gap: SPACE[2],
        marginTop: SPACE[1],
      },
    },
    h('div', {
      style: { width: SPACE[6], height: 6, flexShrink: 0, backgroundColor: t.pago },
    }),
    h(
      'div',
      { style: { ...labelClip, color: t.pagoInk, maxWidth: STAT_MAX - CAP_BAR - CAP_GAP } },
      label,
    ),
  );
  const subFlaps = secondary === undefined ? 0 : flapsWidth(secondary.value, secondarySize(size));
  const sub =
    secondary === undefined
      ? null
      : h(
          'div',
          {
            style: {
              display: 'flex',
              flexDirection: rowDirection,
              alignItems: 'center',
              gap: SPACE[3],
              marginTop: SPACE[2],
              paddingTop: SPACE[3],
              borderTop: `2px solid ${t.line}`,
            },
          },
          Flaps({ t, text: secondary.value, size: secondarySize(size) }),
          h(
            'div',
            {
              style: {
                ...labelClip,
                color: t.inkMuted,
                maxWidth: Math.max(0, STAT_MAX - subFlaps - SUB_GAP),
              },
            },
            secondary.label,
          ),
        );
  return h(
    'div',
    {
      style: {
        display: 'flex',
        flexDirection: 'column',
        flexShrink: 0,
        gap: SPACE[2],
        alignItems: end ? 'flex-end' : 'stretch',
      },
    },
    Flaps({ t, text: value, size }),
    cap,
    sub,
  );
}
