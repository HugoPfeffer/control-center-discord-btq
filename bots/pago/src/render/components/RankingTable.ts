/**
 * The /ranking image: 960 × H, drawn from the RankingModel (docs/14-pago-images-plan.md,
 * sections 2.10 and 5.4). The top 112 px stay transparent: the message's
 * own background shows there, as in the design system.
 */
import type { RankingModel, RankingModelRow } from '../../profile.js';
import { footerLabel, formatNumber, seasonLabel } from '../format.js';
import type { FigureArt } from '../figure-pick.js';
import { h, type Node, type Style } from '@platform/render';
import { Avatar } from '../primitives/Avatar.js';
import { Card } from '../primitives/Card.js';
import { Figure } from '../primitives/Figure.js';
import { Label } from '../primitives/Label.js';
import { labelWidth } from '../primitives/labelMetrics.js';
import { Medal, tierForPosition } from '../primitives/Medal.js';
import { Numeral } from '../primitives/Numeral.js';
import { Panel, ShadowStrip } from '../primitives/Panel.js';
import { Target } from '../primitives/Target.js';
import { RADIUS, SIZE, SPACE, TYPE, type ColorTokens } from '../tokens.js';

export const RANKING_WIDTH = 960;
const HEADROOM = SIZE.figureHeadroom;
const HERO = SIZE.heroHeight;
const ROW_HEIGHT = SIZE.rowHeight;
/** The empty text's line box: TYPE.label's 32 px. The body is 32 px above and below the lines (bundle.css `.pg-rank-empty`). */
const EMPTY_LINE = 32;
const EMPTY_PAD = 32;
/** The empty text is clamped to five lines, as before the body grew with it. */
const EMPTY_MAX_LINES = 5;
const FOOTER = 48;
const PANEL_WIDTH = RANKING_WIDTH - 2 * SPACE[6];
const PANEL_INNER = PANEL_WIDTH - 2 * SPACE[8];
const COLUMN = SIZE.rankColumn;

/**
 * Lines the empty text takes at the panel's inner width, wrapped greedily by
 * word with the label's measured advances. Wrapping at a width no narrower than
 * the browser's keeps the estimate at or above the lines Satori draws.
 */
export function emptyLineCount(text: string): number {
  const words = text.split(/\s+/).filter((word) => word.length > 0);
  if (words.length === 0) return 1;
  const budget = PANEL_INNER - 8;
  let lines = 1;
  let line = '';
  for (const word of words) {
    const candidate = line === '' ? word : `${line} ${word}`;
    if (line === '' || labelWidth(candidate, 28) <= budget) {
      line = candidate;
    } else {
      lines += 1;
      line = word;
    }
  }
  return Math.min(lines, EMPTY_MAX_LINES);
}

/** The empty body's height: the padding, one 32 px line per wrapped line, the padding. */
export function emptyBody(text: string): number {
  return 2 * EMPTY_PAD + EMPTY_LINE * emptyLineCount(text);
}
/**
 * Header labels ellipsise inside their 136 px column rather than run into the
 * next one, and end at the column's right edge, over the numbers.
 */
const HEADER_CLIP = {
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  maxWidth: COLUMN,
  textAlign: 'right',
} as const;

/**
 * Canvas height: 444 + body + footer (section 2.10). The 444 holds the headroom,
 * the hero, the panel's 4 px top edge, its paddings, the header and the bottom inset.
 * An empty ranking's body grows with its wrapped text (`emptyText`).
 */
export function rankingHeight(rows: number, more: number, emptyText = ''): number {
  const body = rows > 0 ? ROW_HEIGHT * rows : emptyBody(emptyText);
  const footer = more > 0 ? FOOTER : 0;
  return HEADROOM + HERO + 4 + SPACE[6] + 32 + SPACE[4] + body + footer + SPACE[6] + SPACE[6];
}

/**
 * The ranking image. With `art` the figure is drawn after the card, the target
 * and the title, and before the shadow strip and the panel, so the panel covers
 * the cropped waist (D-50).
 */
export function RankingTable(
  model: RankingModel,
  t: ColorTokens,
  art: FigureArt | null = null,
): Node {
  const height = rankingHeight(model.rows.length, model.more, model.emptyText);
  // The check-in column is drawn only with rows, as bundle.js does (`counts`).
  const counted = model.rows.length > 0;

  const header = h(
    'div',
    {
      style: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'flex-end',
        height: 32,
        gap: SPACE[6],
      },
    },
    counted
      ? h(
          'div',
          { style: { display: 'flex', justifyContent: 'flex-end', width: COLUMN, flexShrink: 0 } },
          Label({ text: 'TREINOS', style: HEADER_CLIP }, t),
        )
      : null,
    h(
      'div',
      { style: { display: 'flex', justifyContent: 'flex-end', width: COLUMN, flexShrink: 0 } },
      Label({ text: model.pointWord, color: 'pagoInk', style: HEADER_CLIP }, t),
    ),
  );

  const body =
    model.rows.length === 0
      ? h(
          'div',
          {
            style: {
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              height: emptyBody(model.emptyText),
            },
          },
          h(
            'div',
            {
              style: {
                ...TYPE.label,
                color: t.inkMuted,
                textAlign: 'center',
                whiteSpace: 'normal',
                width: PANEL_INNER,
                lineClamp: EMPTY_MAX_LINES,
              },
            },
            model.emptyText,
          ),
        )
      : h(
          'div',
          {
            style: {
              display: 'flex',
              flexDirection: 'column',
              marginLeft: -SPACE[4],
              marginRight: -SPACE[4],
            },
          },
          ...model.rows.map((row, i) =>
            rankRow(row, {
              t,
              rule: i < model.rows.length - 1,
            }),
          ),
        );

  const footer =
    model.more > 0
      ? h(
          'div',
          {
            style: {
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              height: 32,
            },
          },
          Label({ text: footerLabel(model.more) }, t),
        )
      : null;

  const panel = Panel(
    {
      style: {
        position: 'absolute',
        top: HEADROOM + HERO,
        left: SPACE[6],
        right: SPACE[6],
        bottom: SPACE[6],
        paddingTop: SPACE[6],
        paddingBottom: SPACE[6],
        paddingLeft: SPACE[8],
        paddingRight: SPACE[8],
        gap: SPACE[4],
      },
      children: [header, body, footer],
    },
    t,
  );

  return h(
    'div',
    {
      style: {
        display: 'flex',
        position: 'relative',
        width: RANKING_WIDTH,
        height,
      },
    },
    Card(
      {
        width: RANKING_WIDTH,
        height: height - HEADROOM,
        notch: SIZE.notch,
        position: 'absolute',
        style: { top: HEADROOM, left: 0 },
      },
      t,
    ),
    Target({ style: { position: 'absolute', top: HEADROOM + SPACE[6], left: 512 } }, t),
    h(
      'div',
      {
        style: {
          display: 'flex',
          flexDirection: 'column',
          position: 'absolute',
          top: HEADROOM + SPACE[12],
          left: SPACE[12],
          gap: SPACE[2],
        },
      },
      Label({ text: seasonLabel(model.season), color: 'pagoInk' }, t),
      h('div', { style: { ...TYPE.rankingTitle, color: t.ink, whiteSpace: 'nowrap' } }, 'RANKING'),
    ),
    // The figure paints over the title (bundle: figure z-index 1, title 0), behind the panel.
    ...(art === null ? [] : Figure({ art, width: SIZE.figureWidth, left: 440, top: 0 }, t)),
    ShadowStrip(
      {
        style: { position: 'absolute', top: HEADROOM + HERO - 24, left: SPACE[6], right: SPACE[6] },
      },
      t,
    ),
    panel,
  );
}

/**
 * A number column: 136 px, numbers right-aligned. A number wider than the column
 * is not shrunk; it runs past the column's right edge, as the bundle's text does.
 * The run's auto left margin takes the free space when it fits and drops to 0 when
 * it does not, so an overflow goes right, never left over the column before it.
 */
function numberColumn(
  text: string,
  style: { font: 'saira-700' | 'saira-800'; size: number; color: 'ink' | 'inkMuted' },
  t: ColorTokens,
): Node {
  return h(
    'div',
    { style: { display: 'flex', width: COLUMN, flexShrink: 0 } },
    Numeral(
      {
        text,
        font: style.font,
        size: style.size,
        color: style.color,
        style: { marginLeft: 'auto', flexShrink: 0 },
      },
      t,
    ),
  );
}

interface RowOptions {
  t: ColorTokens;
  /** A rule under the row; false for the last row. */
  rule: boolean;
}

/** One ranking row: position, avatar, name, check-ins, points (section 2.10). */
function rankRow(row: RankingModelRow, opts: RowOptions): Node {
  const { t } = opts;
  const tier = tierForPosition(row.position);
  // The caller's row is tinted and has no rule; the others get the rule except the last.
  const style: Style = {
    display: 'flex',
    position: 'relative',
    alignItems: 'center',
    gap: SPACE[6],
    height: ROW_HEIGHT,
    paddingLeft: SPACE[4],
    paddingRight: SPACE[4],
    borderRadius: RADIUS.sm,
    boxSizing: 'border-box',
    ...(row.you === true ? { backgroundColor: t.pagoSoft } : {}),
  };
  // The rule is a child, not an inset box-shadow, so no <filter> reaches the SVG (plan 6.8).
  // It is the bottom border of a box the row's size and radius, so its ends curl up
  // the rounded corners as the bundle's inset shadow does, without clipping the row:
  // a number running past its column must stay visible.
  const rule =
    row.you !== true && opts.rule
      ? h('div', {
          style: {
            position: 'absolute',
            left: 0,
            right: 0,
            top: 0,
            bottom: 0,
            borderRadius: RADIUS.sm,
            borderBottomWidth: 2,
            borderBottomStyle: 'solid',
            borderBottomColor: t.line,
          },
        })
      : null;

  const position = h(
    'div',
    {
      style: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        width: SIZE.medalRow,
      },
    },
    tier === null
      ? Numeral({ text: String(row.position), font: 'saira-800', size: 40, color: 'inkMuted' }, t)
      : Medal({ position: row.position, size: SIZE.medalRow }, t),
  );

  const name = h(
    'div',
    {
      style: {
        ...TYPE.rowName,
        color: t.ink,
        flexShrink: 1,
        minWidth: 0,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
    },
    row.name,
  );

  const who = h(
    'div',
    {
      style: {
        display: 'flex',
        alignItems: 'center',
        flexGrow: 1,
        flexShrink: 1,
        minWidth: 0,
        gap: SPACE[4],
      },
    },
    name,
    row.you === true ? Label({ text: 'VOCÊ', color: 'pagoInk' }, t) : null,
  );

  const count = numberColumn(
    formatNumber(row.checkins),
    { font: 'saira-700', size: 40, color: 'inkMuted' },
    t,
  );
  const total = numberColumn(
    formatNumber(row.total),
    { font: 'saira-800', size: 48, color: 'ink' },
    t,
  );

  return h(
    'div',
    { style },
    position,
    Avatar(
      {
        size: SIZE.avatarRow,
        name: row.name,
        tier: tier ?? 'pago',
        ...(row.avatar === null ? {} : { png: row.avatar }),
      },
      t,
    ),
    who,
    count,
    total,
    rule,
  );
}
