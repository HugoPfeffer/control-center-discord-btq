/**
 * The podium medal: a drawn disc for positions 1 to 3 (rim `tier-deep`, face
 * `tier`), and a `#N` chip from 4th down. The numeral is HTML text over the
 * SVG, because Satori cannot draw text inside <svg> (resvg finds no fonts).
 */
import { h, type Node, type Style } from '@platform/render';
import { type ColorTokens, RADIUS, TYPE, type Tier, tierColors } from '../tokens.js';

export interface MedalProps {
  position: number;
  /** 72 on the banner, 56 in the rows. */
  size: number;
  style?: Style;
}

type PodiumTier = Extract<Tier, 'gold' | 'silver' | 'bronze'>;

export function tierForPosition(position: number): PodiumTier | null {
  if (position === 1) return 'gold';
  if (position === 2) return 'silver';
  if (position === 3) return 'bronze';
  return null;
}

export function Medal(props: MedalProps, t: ColorTokens): Node {
  const { position, size } = props;
  const tier = tierForPosition(position);
  if (tier === null) return chip(props, t);

  const { face, deep } = tierColors(t, tier);
  const fontSize = Math.round((size * 40) / 72);
  const disc = h(
    'svg',
    {
      width: size,
      height: size,
      viewBox: '0 0 72 72',
      xmlns: 'http://www.w3.org/2000/svg',
    },
    h('circle', { cx: 36, cy: 36, r: 36, fill: deep }),
    h('circle', { cx: 36, cy: 36, r: 29, fill: face }),
  );
  const numeral = h(
    'div',
    {
      style: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: size,
        height: size,
        fontFamily: TYPE.position.fontFamily,
        fontWeight: 800,
        fontSize,
        lineHeight: `${String(fontSize)}px`,
        color: t.onMedal,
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
      disc,
    ),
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
      numeral,
    ),
  );
}

/** From 4th down: `#N` in a square chip, the banner's rank marker. */
function chip(props: MedalProps, t: ColorTokens): Node {
  const { position, size } = props;
  const fontSize = Math.round(size * 0.55);
  return h(
    'div',
    {
      style: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        boxSizing: 'border-box',
        flexShrink: 0,
        height: size,
        minWidth: size,
        paddingLeft: Math.round(fontSize * 0.3),
        paddingRight: Math.round(fontSize * 0.3),
        borderRadius: RADIUS.sm,
        background: t.surfaceRaised,
        borderWidth: 4,
        borderStyle: 'solid',
        borderColor: t.ground,
        color: t.ink,
        fontFamily: TYPE.position.fontFamily,
        fontWeight: 800,
        fontSize,
        lineHeight: `${String(fontSize)}px`,
        ...props.style,
      },
    },
    `#${String(position)}`,
  );
}
