/**
 * The /ranking image: 960 × H, drawn from the RankingModel (docs/14-pago-images-plan.md,
 * sections 2.10 and 5.4). The top 112 px stay transparent: the message's
 * own background shows there, as in the design system.
 */
import type { RankingModel, RankingModelRow } from '../../profile.js';
import { footerLabel, formatNumber, seasonLabel } from '../format.js';
import { h, type Node, type Style } from '../h.js';
import { Avatar } from '../primitives/Avatar.js';
import { Card } from '../primitives/Card.js';
import { Digits } from '../primitives/Digits.js';
import { Label } from '../primitives/Label.js';
import { Medal, tierForPosition } from '../primitives/Medal.js';
import { Panel, ShadowStrip } from '../primitives/Panel.js';
import { Target } from '../primitives/Target.js';
import { RADIUS, SIZE, SPACE, TYPE, type ColorTokens } from '../tokens.js';

export const RANKING_WIDTH = 960;
const HEADROOM = SIZE.figureHeadroom;
const HERO = SIZE.heroHeight;
const ROW_HEIGHT = SIZE.rowHeight;
const EMPTY_BODY = 224;
const FOOTER = 48;
const PANEL_WIDTH = RANKING_WIDTH - 2 * SPACE[6];
const PANEL_INNER = PANEL_WIDTH - 2 * SPACE[8];
const COLUMN = SIZE.rankColumn;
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
 */
export function rankingHeight(rows: number, more: number): number {
  const body = rows > 0 ? ROW_HEIGHT * rows : EMPTY_BODY;
  const footer = more > 0 ? FOOTER : 0;
  return HEADROOM + HERO + 4 + SPACE[6] + 32 + SPACE[4] + body + footer + SPACE[6] + SPACE[6];
}

export function RankingTable(model: RankingModel, t: ColorTokens): Node {
  const height = rankingHeight(model.rows.length, model.more);
  const showCheckins = model.showCheckins;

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
    showCheckins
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
              height: EMPTY_BODY,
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
                lineClamp: 5,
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
              showCheckins,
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
    ShadowStrip(
      {
        style: { position: 'absolute', top: HEADROOM + HERO - 24, left: SPACE[6], right: SPACE[6] },
      },
      t,
    ),
    panel,
  );
}

interface RowOptions {
  t: ColorTokens;
  showCheckins: boolean;
  /** A rule under the row; false for the last row. */
  rule: boolean;
}

/** One ranking row: position, avatar, name, check-ins, points (section 2.10). */
function rankRow(row: RankingModelRow, opts: RowOptions): Node {
  const { t, showCheckins } = opts;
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
  const rule =
    row.you !== true && opts.rule
      ? h('div', {
          style: {
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            height: 2,
            backgroundColor: t.line,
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
      ? Digits({ text: String(row.position), font: 'saira-800', size: 40, color: 'inkMuted' }, t)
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

  const count = showCheckins
    ? h(
        'div',
        { style: { display: 'flex', justifyContent: 'flex-end', width: COLUMN, flexShrink: 0 } },
        Digits(
          {
            text: formatNumber(row.checkins),
            font: 'saira-700',
            size: 40,
            maxWidth: COLUMN,
            color: 'inkMuted',
          },
          t,
        ),
      )
    : null;

  const total = h(
    'div',
    { style: { display: 'flex', justifyContent: 'flex-end', width: COLUMN, flexShrink: 0 } },
    Digits(
      {
        text: formatNumber(row.total),
        font: 'saira-800',
        size: 48,
        maxWidth: COLUMN,
        color: 'ink',
      },
      t,
    ),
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
