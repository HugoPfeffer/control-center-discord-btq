/**
 * The member profile card (Botequeiros RankBadge): a wood card on a transparent
 * canvas, 400 px wide. The position block (medal colours for 1 to 3), the name,
 * the two totals with the key number in stat-lg, the "Último mês" band, the
 * "Mutado" line (D-61) and the dates note. Drawn with its own fill, so no shadow (adaptation 2) and no plate.
 */
import { h, type Node, type Size } from '@platform/render';
import { canvasName } from '../text.js';
import { formatCount, formatHoursMinutes, formatPosition, upper } from '../format.js';
import type { ProfileModel, RankKey } from '../../types.js';
import { Bubbles } from './Bubbles.js';
import { COLOR, RADIUS, SIZE, SPACE, TYPE } from '../tokens.js';

export const PROFILE_WIDTH = SIZE.badgeMd;
const PADDING = SPACE[4];
const NAME_LINE = 28;
const GAP_NAME = SPACE[3];
/** The key total (label 16 + stat-lg 32), a space-1 gap, then the other total (label 16 + stat 22). */
const STAT_KEY_HEIGHT = 16 + 32;
const STAT_OTHER_HEIGHT = 16 + 22;
const STATS_HEIGHT = STAT_KEY_HEIGHT + SPACE[1] + STAT_OTHER_HEIGHT;
/** The top row: the name, the gap and the stacked totals, or the position block, whichever is taller. */
const RIGHT_HEIGHT = NAME_LINE + GAP_NAME + STATS_HEIGHT;
const TOP_ROW = Math.max(SIZE.rankBlockMinHeight, RIGHT_HEIGHT);
const BAND_LINE = 20;
const BAND_HEIGHT = 1 + SPACE[2] + BAND_LINE + SPACE[1] + BAND_LINE;
const NOTE_LINE = 16;
const GAP = SPACE[3];
const RANK_GAP = SPACE[4];

/** A 1 px border on each side, so the content box is the height less the borders and the padding. */
const BORDER = 1;

/** The card's height, from its rows: padding, borders, the top row, the band (two lines) and the note. */
export const PROFILE_HEIGHT =
  2 * PADDING + 2 * BORDER + TOP_ROW + GAP + BAND_HEIGHT + GAP + NOTE_LINE;

export function profileSize(): Size {
  return { width: PROFILE_WIDTH, height: PROFILE_HEIGHT };
}

/** Medal colours for 1 to 3 (the block's fill and its text colour). */
function medal(position: number): { fill: string; text: string } | null {
  if (position === 1) return { fill: COLOR.medalGold, text: COLOR.onMedal };
  if (position === 2) return { fill: COLOR.medalSilver, text: COLOR.onMedal };
  if (position === 3) return { fill: COLOR.medalBronze, text: COLOR.onMedal };
  return null;
}

/** Voice keys put voice first on the card; message keys put messages first (docs/17). */
function voiceFirst(key: RankKey): boolean {
  return key === 'voiceTotal' || key === 'voiceMonth';
}

function statColumn(label: string, value: string, key: boolean): Node {
  return h(
    'div',
    { style: { display: 'flex', flexDirection: 'column', flexShrink: 0 } },
    h('div', { style: { display: 'flex', ...TYPE.label, color: COLOR.onRowMuted } }, label),
    h(
      'div',
      {
        style: {
          display: 'flex',
          ...(key ? TYPE.statLg : TYPE.stat),
          color: key ? COLOR.onRowAccent : COLOR.onRow,
        },
      },
      value,
    ),
  );
}

/** The position block. A member outside the ranking (only muted time) gets a dash. */
function rankBlock(position: number | null): Node {
  const tint = position === null ? null : medal(position);
  return h(
    'div',
    {
      style: {
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        width: SIZE.rankBlockWidth,
        minHeight: SIZE.rankBlockMinHeight,
        boxSizing: 'border-box',
        borderRadius: RADIUS.sm,
        background: tint?.fill ?? COLOR.rowAlt,
        borderWidth: tint === null ? 1 : 0,
        borderStyle: 'solid',
        borderColor: COLOR.rowLine,
        color: tint?.text ?? COLOR.onRow,
      },
    },
    h(
      'div',
      { style: { display: 'flex', ...TYPE.displayLg } },
      position === null ? '–' : formatPosition(position),
    ),
    h(
      'div',
      { style: { display: 'flex', ...TYPE.label, color: tint?.text ?? COLOR.onRowMuted } },
      upper('Posição'),
    ),
  );
}

function monthValue(value: string, unit: string): Node {
  return h(
    'div',
    { style: { display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 } },
    h('div', { style: { display: 'flex', ...TYPE.statSm, color: COLOR.onRow } }, value),
    h(
      'div',
      { style: { display: 'flex', ...TYPE.statSm, fontWeight: 500, color: COLOR.onRowMuted } },
      unit,
    ),
  );
}

/** The 400 px profile card. Its size is profileSize(). */
export function RankBadge(model: ProfileModel): Node {
  const { width, height } = profileSize();
  const voiceLeads = voiceFirst(model.key);
  // The large number is the total of the key's family: voice for the voice keys, messages for the message keys.
  const voiceStat = statColumn('TOTAL · VOZ', formatHoursMinutes(model.voiceTotal), voiceLeads);
  const messagesStat = statColumn(
    'TOTAL · MENSAGENS',
    formatCount(model.messagesTotal),
    !voiceLeads,
  );
  const stats = voiceLeads ? [voiceStat, messagesStat] : [messagesStat, voiceStat];

  const right = h(
    'div',
    {
      style: {
        display: 'flex',
        flexDirection: 'column',
        flex: 1,
        minWidth: 0,
        gap: GAP_NAME,
      },
    },
    h(
      'div',
      {
        style: {
          display: 'flex',
          height: NAME_LINE,
          minWidth: 0,
          overflow: 'hidden',
          whiteSpace: 'nowrap',
          textOverflow: 'ellipsis',
          ...TYPE.title,
          color: COLOR.onRow,
        },
      },
      canvasName(model.name),
    ),
    h(
      'div',
      { style: { display: 'flex', flexDirection: 'column', gap: SPACE[1], height: STATS_HEIGHT } },
      ...stats,
    ),
  );

  const topRow = h(
    'div',
    {
      style: {
        display: 'flex',
        alignItems: 'stretch',
        gap: RANK_GAP,
        height: TOP_ROW,
        flexShrink: 0,
      },
    },
    rankBlock(model.position),
    right,
  );

  const bandLine = (label: string, color: string, ...values: Node[]): Node =>
    h(
      'div',
      {
        style: {
          display: 'flex',
          alignItems: 'center',
          gap: SPACE[2],
          height: BAND_LINE,
          whiteSpace: 'nowrap',
        },
      },
      h('div', { style: { display: 'flex', ...TYPE.label, color } }, upper(label)),
      ...values,
    );
  const band = h(
    'div',
    {
      style: {
        display: 'flex',
        flexDirection: 'column',
        gap: SPACE[1],
        flexShrink: 0,
        boxSizing: 'border-box',
        height: BAND_HEIGHT,
        borderTopWidth: 1,
        borderTopStyle: 'solid',
        borderTopColor: COLOR.rowLine,
        paddingTop: SPACE[2],
      },
    },
    bandLine(
      'Último mês',
      COLOR.onRowAccent,
      monthValue(formatHoursMinutes(model.voiceMonth), 'voz'),
      monthValue(formatCount(model.messagesMonth), 'msgs'),
    ),
    bandLine(
      'Mutado',
      COLOR.onRowMuted,
      monthValue(formatHoursMinutes(model.mutedTotal), 'total'),
      monthValue(formatHoursMinutes(model.mutedMonth), 'último mês'),
    ),
  );

  const note = h(
    'div',
    {
      style: {
        display: 'flex',
        flexShrink: 0,
        height: NOTE_LINE,
        overflow: 'hidden',
        whiteSpace: 'nowrap',
        textOverflow: 'ellipsis',
        ...TYPE.caption,
        color: COLOR.onRowMuted,
      },
    },
    model.note,
  );

  return h(
    'div',
    {
      style: {
        display: 'flex',
        position: 'relative',
        flexDirection: 'column',
        boxSizing: 'border-box',
        width,
        height,
        padding: PADDING,
        gap: GAP,
        overflow: 'hidden',
        borderRadius: RADIUS.md,
        background: COLOR.row,
        borderWidth: BORDER,
        borderStyle: 'solid',
        borderColor: COLOR.rowLine,
      },
    },
    Bubbles(width, height, 0.5),
    h(
      'div',
      {
        style: {
          display: 'flex',
          position: 'relative',
          flexDirection: 'column',
          gap: GAP,
          height: height - 2 * PADDING - 2 * BORDER,
        },
      },
      topRow,
      band,
      note,
    ),
  );
}
