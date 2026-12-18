/**
 * An achievement as one shape and one numeral (docs/14-pago-images-plan.md,
 * sections 2.9 and 2.11). The shapes are inline SVG; the numeral is HTML text
 * over them, because resvg has no system fonts for SVG `<text>`.
 */
import type { Achievement } from '../../profile.js';
import { numeralSize } from '../format.js';
import { h, type Node, type Style } from '@platform/render';
import { SIZE, TYPE, tierColors, type ColorTokens, type Tier } from '../tokens.js';

export interface AchievementBadgeProps {
  t: ColorTokens;
  kind: Achievement['kind'];
  /** The threshold reached, not the count. The season for `season`, written `T{value}`. */
  value: number;
  tier: Tier;
  /** Dashboard and docs only: a locked badge is never drawn on a canvas. */
  locked?: boolean;
  /** Canvas size in px; 96 on the banner. */
  size?: number;
}

const TARGET_VIEW = 256;

function shapes(kind: Achievement['kind'], t: ColorTokens, tier: Tier | 'locked'): Node[] {
  const { face, deep } = tierColors(t, tier);
  if (kind === 'streak') {
    // A rotated rounded square, the diamond: the same rect is drawn three times, body, rim and ring.
    const diamond = {
      x: 52,
      y: 52,
      width: 152,
      height: 152,
      rx: 18,
      transform: 'rotate(45 128 128)',
    };
    return [
      h('rect', { ...diamond, fill: t.surfaceRaised }),
      h('rect', { ...diamond, fill: 'none', stroke: deep, strokeWidth: 20 }),
      h('rect', { ...diamond, fill: 'none', stroke: face, strokeWidth: 12 }),
    ];
  }
  if (kind === 'season') {
    const d = 'M128 20 L222 52 V122 C222 178 184 218 128 240 C72 218 34 178 34 122 V52 Z';
    return [
      h('path', { d, fill: t.surfaceRaised }),
      h('path', { d, fill: 'none', stroke: deep, strokeWidth: 20, strokeLinejoin: 'round' }),
      h('path', { d, fill: 'none', stroke: face, strokeWidth: 12, strokeLinejoin: 'round' }),
    ];
  }
  // The target: a disc with a rim and a ring, and crosshair ticks out to the edge.
  const disc = { cx: 128, cy: 128, r: 100 };
  const tick = { stroke: face, strokeWidth: 12, strokeLinecap: 'butt' };
  return [
    h('circle', { ...disc, fill: t.surfaceRaised }),
    h('circle', { ...disc, fill: 'none', stroke: deep, strokeWidth: 20 }),
    h('circle', { ...disc, fill: 'none', stroke: face, strokeWidth: 12 }),
    h('line', { ...tick, x1: 128, y1: 6, x2: 128, y2: 50 }),
    h('line', { ...tick, x1: 128, y1: 206, x2: 128, y2: 250 }),
    h('line', { ...tick, x1: 6, y1: 128, x2: 50, y2: 128 }),
    h('line', { ...tick, x1: 206, y1: 128, x2: 250, y2: 128 }),
  ];
}

export function AchievementBadge({
  t,
  kind,
  value,
  tier,
  locked,
  size = SIZE.achievementBanner,
}: AchievementBadgeProps): Node {
  const isLocked = locked === true;
  const text = kind === 'season' ? `T${String(value)}` : String(value);
  const fontSize = (numeralSize(text.length) * size) / TARGET_VIEW;
  // The numeral's baseline sits at y 130 in the 256 view (122 for the shield), so its centre is offset from 128.
  const centreY = kind === 'season' ? 122 : 130;
  const offsetY = ((centreY - 128) / TARGET_VIEW) * size;
  const numeral: Style = {
    position: 'absolute',
    left: 0,
    top: offsetY,
    width: size,
    height: size,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    ...TYPE.badgeNumeral(fontSize),
    color: isLocked ? t.inkMuted : t.ink,
  };
  return h(
    'div',
    {
      style: {
        position: 'relative',
        display: 'flex',
        flexShrink: 0,
        width: size,
        height: size,
      },
    },
    h(
      'svg',
      { width: size, height: size, viewBox: `0 0 ${String(TARGET_VIEW)} ${String(TARGET_VIEW)}` },
      ...shapes(kind, t, isLocked ? 'locked' : tier),
    ),
    h('div', { style: numeral }, text),
  );
}
