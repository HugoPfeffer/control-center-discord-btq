/**
 * The member's picture in a tier ring. Three nested boxes: the ring in the
 * tier colour, a `ground` gap, and the picture or the initial. The picture is
 * an <img> with a data URI, never a remote URL or an SVG child (section 2.9).
 * Ring and gap default to the design system's formula, which gives 8 and 4 at
 * 176 px (the banner) and 3 and 2 at 56 px (the rows).
 */
import { graphemes } from '../text.js';
import { h, type Node, type Style } from '../h.js';
import { type ColorTokens, TYPE, type Tier, tierColors } from '../tokens.js';

export interface AvatarProps {
  size: number;
  name: string;
  /** Ring colour; defaults to `pago`. */
  tier?: Tier;
  /** PNG bytes of the picture. Without them the initial is drawn. */
  png?: Uint8Array;
  ring?: number;
  gap?: number;
  style?: Style;
}

export function Avatar(props: AvatarProps, t: ColorTokens): Node {
  const { size, name } = props;
  const ring = props.ring ?? Math.max(3, Math.round(size * 0.045));
  const gap = props.gap ?? Math.max(2, Math.round(ring / 2));
  const inner = size - 2 * (ring + gap);
  const innerBox = { width: inner, height: inner, borderRadius: '50%' };

  const picture =
    props.png === undefined
      ? h(
          'div',
          {
            style: {
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              ...innerBox,
              background: t.pagoSoft,
              color: t.pagoInk,
              fontFamily: TYPE.position.fontFamily,
              fontWeight: 800,
              fontSize: Math.round(size * 0.45),
              lineHeight: `${String(Math.round(size * 0.45))}px`,
            },
          },
          graphemes(name.trim())[0]?.toLocaleUpperCase('pt-BR') ?? '?',
        )
      : h('img', {
          src: `data:image/png;base64,${Buffer.from(props.png).toString('base64')}`,
          width: inner,
          height: inner,
          style: { objectFit: 'cover', borderRadius: '50%' },
        });

  return h(
    'div',
    {
      style: {
        display: 'flex',
        flexShrink: 0,
        boxSizing: 'border-box',
        width: size,
        height: size,
        padding: ring,
        borderRadius: '50%',
        background: tierColors(t, props.tier ?? 'pago').face,
        ...props.style,
      },
    },
    h(
      'div',
      {
        style: {
          display: 'flex',
          flexShrink: 0,
          boxSizing: 'border-box',
          width: size - 2 * ring,
          height: size - 2 * ring,
          padding: gap,
          borderRadius: '50%',
          background: t.ground,
        },
      },
      picture,
    ),
  );
}
