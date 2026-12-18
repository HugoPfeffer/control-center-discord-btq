/**
 * The ranking image (Botequeiros Leaderboard): 720 px wide, on the foam plate
 * (adaptation 1, radius-md, no shadow). The podium of the three top members in
 * TrophyMarks (order 2 · 1 · 3, empty slots kept), the grouped header (Total |
 * Último mês), up to eight rows of wood, and the footer caption. Every height
 * comes from the constants below, so leaderboardSize(rows) is exact.
 */
import { h, type Node, type Size } from '@platform/render';
import { canvasName } from '../text.js';
import { formatCount, formatHours, formatPosition, upper } from '../format.js';
import type { LeaderboardModel, LeaderboardRowModel, RankKey } from '../../types.js';
import { Bubbles } from './Bubbles.js';
import { TrophyMark, trophySize } from './TrophyMark.js';
import { COLOR, PLATE, RADIUS, SHADOW_ROW, SIZE, SPACE, TYPE } from '../tokens.js';

export const MAX_ROWS = 8;
const WIDTH = SIZE.boardW;
const INNER = SIZE.boardInner;
const PAD_TOP = SPACE[8];
const PAD_BOTTOM = SPACE[6];
const PODIUM_HEIGHT = 110;
const AFTER_PODIUM = SPACE[8];
/** The header: a group line (16 px label, 4 px, 1 px rule) above the column line (16 px). */
const GROUP_ROW = 16 + SPACE[1] + 1;
const COLUMN_ROW = 16;
const HEADER_GAP = 6;
const HEADER_HEIGHT = GROUP_ROW + HEADER_GAP + COLUMN_ROW;
const ROW_GAP = SPACE[2];
const FOOTER_GAP = SPACE[4];
const FOOTER_LINE = 16;
const STAT_COLUMN = SIZE.statColumn;
const RANK_COLUMN = SIZE.rankColumn;
const CELL_GAP = SPACE[2];
const ROW_PAD = SPACE[4];
const BORDER = 1;

/** The keys of the four stat columns, in table order (voice, messages | voice, messages in the month). */
const STAT_KEYS: readonly RankKey[] = [
  'voiceTotal',
  'messagesTotal',
  'voiceMonth',
  'messagesMonth',
];

/** Height of the image for `rows` rows (clamped to MAX_ROWS). */
export function leaderboardSize(rows: number): Size {
  const n = Math.min(Math.max(0, Math.trunc(rows)), MAX_ROWS);
  const rowsHeight = n === 0 ? 0 : ROW_GAP + n * SIZE.rowHeight + (n - 1) * ROW_GAP;
  const height =
    PAD_TOP +
    PODIUM_HEIGHT +
    AFTER_PODIUM +
    HEADER_HEIGHT +
    rowsHeight +
    FOOTER_GAP +
    FOOTER_LINE +
    PAD_BOTTOM;
  return { width: WIDTH, height };
}

function statValue(row: LeaderboardRowModel, key: RankKey): string {
  switch (key) {
    case 'voiceTotal':
    case 'voiceMonth':
      return formatHours(key === 'voiceTotal' ? row.voiceTotal : row.voiceMonth);
    case 'messagesTotal':
      return formatCount(row.messagesTotal);
    case 'messagesMonth':
      return formatCount(row.messagesMonth);
  }
}

/** The name in a row: ellipsised on one line, with the VOCÊ tag kept whole. */
function nameCell(row: LeaderboardRowModel): Node {
  const text = h(
    'div',
    {
      style: {
        display: 'flex',
        flexShrink: 1,
        minWidth: 0,
        overflow: 'hidden',
        whiteSpace: 'nowrap',
        textOverflow: 'ellipsis',
        ...TYPE.rowName,
        color: COLOR.onRow,
      },
    },
    canvasName(row.name),
  );
  const tag = row.you
    ? h(
        'div',
        {
          style: {
            display: 'flex',
            flexShrink: 0,
            paddingTop: 1,
            paddingBottom: 1,
            paddingLeft: SPACE[2] - 2,
            paddingRight: SPACE[2] - 2,
            borderRadius: RADIUS.sm,
            background: COLOR.brand,
            color: COLOR.onBrand,
            ...TYPE.tag,
          },
        },
        'VOCÊ',
      )
    : null;
  return h(
    'div',
    {
      style: {
        display: 'flex',
        flexGrow: 1,
        minWidth: 0,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
      },
    },
    text,
    tag,
  );
}

function statCell(row: LeaderboardRowModel, index: number, key: RankKey): Node {
  const isKey = STAT_KEYS[index] === key;
  return h(
    'div',
    {
      style: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        boxSizing: 'border-box',
        width: STAT_COLUMN,
        ...TYPE.stat,
        color: isKey ? COLOR.onRowAccent : COLOR.onRow,
        ...(index === 2
          ? {
              borderLeftWidth: 1,
              borderLeftStyle: 'solid',
              borderLeftColor: COLOR.rowLine,
            }
          : {}),
      },
    },
    statValue(row, STAT_KEYS[index] ?? 'voiceTotal'),
  );
}

function rowView(row: LeaderboardRowModel, key: RankKey): Node {
  return h(
    'div',
    {
      style: {
        display: 'flex',
        alignItems: 'center',
        gap: CELL_GAP,
        flexShrink: 0,
        boxSizing: 'border-box',
        width: INNER,
        height: SIZE.rowHeight,
        paddingLeft: ROW_PAD,
        paddingRight: ROW_PAD,
        borderRadius: RADIUS.sm,
        background: row.you ? COLOR.rowHighlight : COLOR.row,
        borderWidth: BORDER,
        borderStyle: 'solid',
        borderColor: row.you ? COLOR.brand : COLOR.rowLine,
        borderTopColor: row.you ? COLOR.brand : SHADOW_ROW,
        color: COLOR.onRow,
      },
    },
    h(
      'div',
      {
        style: {
          display: 'flex',
          flexShrink: 0,
          width: RANK_COLUMN,
          ...TYPE.rowRank,
          color: COLOR.onRow,
        },
      },
      formatPosition(row.position),
    ),
    nameCell(row),
    ...STAT_KEYS.map((_, index) => statCell(row, index, key)),
  );
}

/** Two header lines: the groups (Total, Último mês) over the column labels, on the same grid as the rows. */
function header(): Node {
  const group = (text: string, color: string): Node =>
    h(
      'div',
      {
        style: {
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'flex-start',
          flexShrink: 0,
          boxSizing: 'border-box',
          width: 2 * STAT_COLUMN + CELL_GAP,
          height: GROUP_ROW,
          paddingBottom: SPACE[1],
          borderBottomWidth: BORDER,
          borderBottomStyle: 'solid',
          borderBottomColor: COLOR.line,
          ...TYPE.label,
          color,
        },
      },
      text,
    );
  const groups = h(
    'div',
    {
      style: {
        display: 'flex',
        alignItems: 'flex-start',
        gap: CELL_GAP,
        paddingLeft: ROW_PAD,
        paddingRight: ROW_PAD,
        height: GROUP_ROW,
      },
    },
    h('div', { style: { display: 'flex', width: RANK_COLUMN, flexShrink: 0 } }),
    h('div', { style: { display: 'flex', flexGrow: 1, minWidth: 0 } }),
    group(upper('Total'), COLOR.inkMuted),
    group(upper('Último mês'), COLOR.brandStrong),
  );
  const label = (text: string, extra: Record<string, string | number>): Node =>
    h(
      'div',
      {
        style: {
          display: 'flex',
          justifyContent: 'center',
          flexShrink: 0,
          boxSizing: 'border-box',
          overflow: 'hidden',
          whiteSpace: 'nowrap',
          textOverflow: 'ellipsis',
          ...TYPE.label,
          color: COLOR.inkMuted,
          ...extra,
        },
      },
      text,
    );
  const columns = h(
    'div',
    {
      style: {
        display: 'flex',
        alignItems: 'center',
        gap: CELL_GAP,
        paddingLeft: ROW_PAD,
        paddingRight: ROW_PAD,
        height: COLUMN_ROW,
      },
    },
    label('POS.', { width: RANK_COLUMN, justifyContent: 'flex-start' }),
    label('NOME', { flexGrow: 1, minWidth: 0 }),
    label('VOZ', { width: STAT_COLUMN }),
    label('MENSAGENS', { width: STAT_COLUMN }),
    label('VOZ', {
      width: STAT_COLUMN,
      borderLeftWidth: BORDER,
      borderLeftStyle: 'solid',
      borderLeftColor: COLOR.rowLine,
    }),
    label('MENSAGENS', { width: STAT_COLUMN }),
  );
  return h(
    'div',
    {
      style: {
        display: 'flex',
        flexDirection: 'column',
        flexShrink: 0,
        gap: HEADER_GAP,
        height: HEADER_HEIGHT,
      },
    },
    groups,
    columns,
  );
}

/** One line of text, centred in a fixed-width box and ellipsised when it does not fit (the box is the flex parent, the text the shrinking child). */
function centredLine(text: string, style: Record<string, string | number>): Node {
  return h(
    'div',
    {
      style: {
        display: 'flex',
        justifyContent: 'center',
        width: SIZE.podiumColumn,
        overflow: 'hidden',
      },
    },
    h(
      'div',
      {
        style: {
          display: 'flex',
          flexShrink: 1,
          minWidth: 0,
          overflow: 'hidden',
          whiteSpace: 'nowrap',
          textOverflow: 'ellipsis',
          ...style,
        },
      },
      text,
    ),
  );
}

/** A podium place: the mug, the name (ellipsised) and the unit line, centred in a fixed column. */
function podiumPlace(place: LeaderboardModel['podium'][number], position: 1 | 2 | 3): Node {
  const column = (children: Node[]): Node =>
    h(
      'div',
      {
        style: {
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          flexShrink: 0,
          width: SIZE.podiumColumn,
          gap: SPACE[1],
          marginBottom: position === 1 ? 0 : SPACE[1],
        },
      },
      ...children,
    );
  if (place === null) return column([]);
  const first = position === 1;
  const size = trophySize(position);
  return column([
    TrophyMark({ position, size }),
    centredLine(canvasName(place.name), {
      ...(first ? TYPE.rowName : TYPE.nameSm),
      color: COLOR.ink,
    }),
    centredLine(place.subline, { ...TYPE.caption, color: COLOR.inkMuted }),
  ]);
}

/** The Leaderboard image, drawn at 1x; the renderer scales it to 2x. */
export function Leaderboard(model: LeaderboardModel): { tree: Node; size: Size } {
  const size = leaderboardSize(model.rows.length);
  const rows = model.rows.slice(0, MAX_ROWS);
  const [first, second, third] = model.podium;
  // Podium order 2 · 1 · 3. Empty places keep their column, so the others stay put.
  const podium = h(
    'div',
    {
      style: {
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'center',
        flexShrink: 0,
        width: INNER,
        height: PODIUM_HEIGHT,
        marginBottom: AFTER_PODIUM,
        gap: SPACE[6],
      },
    },
    podiumPlace(second, 2),
    podiumPlace(first, 1),
    podiumPlace(third, 3),
  );

  const table = h(
    'div',
    {
      style: {
        display: 'flex',
        flexDirection: 'column',
        flexShrink: 0,
        width: INNER,
        gap: ROW_GAP,
      },
    },
    header(),
    ...rows.map((row) => rowView(row, model.key)),
  );

  const footer = h(
    'div',
    {
      style: {
        display: 'flex',
        justifyContent: 'flex-end',
        flexShrink: 0,
        width: INNER,
        height: FOOTER_LINE,
        marginTop: FOOTER_GAP,
        overflow: 'hidden',
        whiteSpace: 'nowrap',
        ...TYPE.caption,
        color: COLOR.inkMuted,
      },
    },
    model.footer,
  );

  const tree = h(
    'div',
    {
      style: {
        display: 'flex',
        position: 'relative',
        flexDirection: 'column',
        boxSizing: 'border-box',
        width: size.width,
        height: size.height,
        paddingTop: PAD_TOP,
        paddingLeft: SPACE[6],
        paddingRight: SPACE[6],
        paddingBottom: PAD_BOTTOM,
        overflow: 'hidden',
        borderRadius: RADIUS.md,
        background: PLATE,
      },
    },
    Bubbles(size.width, size.height, 1),
    h(
      'div',
      {
        style: {
          display: 'flex',
          position: 'relative',
          flexDirection: 'column',
          width: INNER,
          height: size.height - PAD_TOP - PAD_BOTTOM,
        },
      },
      podium,
      table,
      footer,
    ),
  );
  return { tree, size };
}
