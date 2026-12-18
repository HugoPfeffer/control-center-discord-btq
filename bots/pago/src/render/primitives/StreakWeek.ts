/**
 * The rolling week as seven squares (docs/14-pago-images-plan.md, section 2.9).
 * A paid day is filled, a missed day is outlined in `line-strong`, a pending
 * day is a dashed outline, so the state is not carried by colour alone.
 */
import type { DayState } from '../../profile.js';
import { h, type Node, type Style } from '@platform/render';
import { RADIUS, SIZE, SPACE, TYPE, type ColorTokens } from '../tokens.js';

const DAY_LETTERS = ['S', 'T', 'Q', 'Q', 'S', 'S', 'D'] as const;

export interface StreakWeekProps {
  t: ColorTokens;
  /** Seven states, oldest first: `days[0]` is the day at `start`. */
  days: readonly DayState[];
  /** Weekday of `days[0]`, 0 = segunda. */
  start: number;
}

function cellStyle(t: ColorTokens, state: DayState): Style {
  const base: Style = {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    boxSizing: 'border-box',
    flexShrink: 0,
    width: SIZE.streakCell,
    height: SIZE.streakCell,
    borderRadius: RADIUS.sm,
    ...TYPE.dayLetter,
  };
  switch (state) {
    case 'paid':
      return { ...base, backgroundColor: t.pago, color: t.onPago };
    case 'missed':
      return {
        ...base,
        backgroundColor: t.surfaceRaised,
        border: `3px solid ${t.lineStrong}`,
        color: t.inkMuted,
      };
    case 'pending':
      return {
        ...base,
        backgroundColor: 'transparent',
        border: `3px dashed ${t.pago}`,
        color: t.pagoInk,
      };
  }
}

export function StreakWeek({ t, days, start }: StreakWeekProps): Node {
  const cells = days.slice(0, 7).map((state, i): Node => {
    const weekday = (start + i) % 7;
    return h('div', { style: cellStyle(t, state) }, DAY_LETTERS[weekday] ?? '');
  });
  return h('div', { style: { display: 'flex', gap: SPACE[3] } }, ...cells);
}
