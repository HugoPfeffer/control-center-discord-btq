/**
 * Botequeiros design tokens for bebu's images (docs/17-bebu-plan.md, Design Handoff).
 *
 * Source as read:
 *   artifact              https://claude.ai/artifact/1pZAZ6YBc5V8d6Twg7azhA
 *   lastChange.at         2026-12-18T19:08:52Z
 *   tokens.json           3f061b8d5a6a480ce0db044706271aa9fc342c422e1fe6712c97f03ecfe15dc1
 *   README.md             b5ad782dbcd8a8821c82552507a75b7e8dc7315fb29ef5f5038412f826431b6b
 *   components/bundle.css b5d6c6c03adc118fe7ff20d2ed4c443902472af27527815c5f56a2579abe6852
 *
 * Two adaptations, decided by the operator (plan, Design Handoff):
 *   1. Dark host: the Leaderboard sits on a filled plate in `on-row` (PLATE, radius-md).
 *   2. No blur: shadow-plate is dropped; shadow-row is a 1 px top border (SHADOW_ROW).
 *
 * Every colour a component draws is read from COLOR; no hex literal lives in a component.
 */

export const SOURCE = {
  artifact: 'https://claude.ai/artifact/1pZAZ6YBc5V8d6Twg7azhA',
  lastChangeAt: '2026-12-18T19:08:52Z',
  tokensJsonSha256: '3f061b8d5a6a480ce0db044706271aa9fc342c422e1fe6712c97f03ecfe15dc1',
  readmeSha256: 'b5ad782dbcd8a8821c82552507a75b7e8dc7315fb29ef5f5038412f826431b6b',
  bundleCssSha256: 'b5d6c6c03adc118fe7ff20d2ed4c443902472af27527815c5f56a2579abe6852',
} as const;

/** Colours. Names follow tokens.json, camel-cased. */
export const COLOR = {
  /** Text drawn straight on a transparent canvas (white host), and on the plate. */
  ink: '#2b1a0e',
  inkMuted: '#6e5641',
  brandStrong: '#8f4f06',
  /** Chope amber: fills only. Text on it is onBrand. */
  brand: '#e09a2b',
  onBrand: '#2b1a0e',
  /** Decorative rules on the transparent canvas. */
  line: '#d8bf98',
  /** Wood: fills of rows, the RankBadge card. */
  row: '#3b2617',
  rowAlt: '#46301f',
  rowHighlight: '#6b4214',
  rowLine: '#7a5a3c',
  /** Foam: text on wood, the collar of the mug. Also the Leaderboard plate (adaptation 1). */
  onRow: '#fbf1df',
  onRowMuted: '#d9c5a8',
  onRowAccent: '#f2b544',
  medalGold: '#e5bf55',
  medalSilver: '#c8d0d4',
  medalBronze: '#c98b52',
  onMedal: '#1a1406',
} as const;

/** The Leaderboard plate: the foam colour, filled behind the whole image (adaptation 1). */
export const PLATE = COLOR.onRow;

/** shadow-row, drawn as a 1 px top border (adaptation 2). */
export const SHADOW_ROW = 'rgba(251, 241, 223, 0.08)';

/** The bubbles texture: stroke colour and width, from assets/design/bolhas.json. */
export const BUBBLE_STROKE = '#e09a2b';

export const FONT = {
  display: 'Barlow Condensed',
  sans: 'Barlow',
} as const;

/** A Satori text style. lineHeight is a px string; letterSpacing is px. */
export interface TextStyle {
  fontFamily: string;
  fontSize: number;
  lineHeight: string;
  fontWeight: 500 | 600 | 700 | 800;
  letterSpacing: number;
}

const px = (value: number): string => `${String(value)}px`;

/** The thirteen type styles of tokens.json. em letter spacing is converted to px at the style's size. */
export const TYPE = {
  /** display-xl: 64px, line-height 0.95, 800, 0.01em. Title of a banner (not drawn here). */
  displayXl: style(FONT.display, 64, 64 * 0.95, 800, 0.01),
  /** display-lg: 40px, line-height 1, 800. Position number in the RankBadge block. */
  displayLg: style(FONT.display, 40, 40, 800, 0),
  /** rank-numeral: 32px, line-height 1, 800. Medal disc of the square variant (not drawn here). */
  rankNumeral: style(FONT.display, 32, 32, 800, 0),
  /** title: 24px / 28px, 700, 0.02em. Member name in the RankBadge. */
  title: style(FONT.display, 24, 28, 700, 0.02),
  /** row-name: 17px / 22px, 600, 0.03em. Name in a row, and the first podium name. */
  rowName: style(FONT.display, 17, 22, 600, 0.03),
  /** row-rank: 17px / 22px, 700, 0.03em. Position in a row. */
  rowRank: style(FONT.display, 17, 22, 700, 0.03),
  /** name-sm: 15px / 20px, 600, 0.06em. Second and third podium names. */
  nameSm: style(FONT.display, 15, 20, 600, 0.06),
  /** label: 13px / 16px, 600, 0.1em. Column heads, groups, card labels. */
  label: style(FONT.display, 13, 16, 600, 0.1),
  /** tag: 13px / 16px, 700, 0.06em. The VOCÊ tag. */
  tag: style(FONT.display, 13, 16, 700, 0.06),
  /** stat-lg: 28px / 32px, 700. Key number of the RankBadge (sans). */
  statLg: style(FONT.sans, 28, 32, 700, 0),
  /** stat: 16px / 22px, 600. Table numbers and secondary card numbers (sans). */
  stat: style(FONT.sans, 16, 22, 600, 0),
  /** stat-sm: 14px / 20px, 600. The last-month band of the RankBadge (sans). */
  statSm: style(FONT.sans, 14, 20, 600, 0),
  /** caption: 13px / 16px, 500, 0.02em. Footers, podium sublines, notes (sans). */
  caption: style(FONT.sans, 13, 16, 500, 0.02),
} as const;

function style(
  fontFamily: string,
  fontSize: number,
  lineHeight: number,
  fontWeight: TextStyle['fontWeight'],
  emSpacing: number,
): TextStyle {
  return {
    fontFamily,
    fontSize,
    lineHeight: px(lineHeight),
    fontWeight,
    letterSpacing: Math.round(emSpacing * fontSize * 100) / 100,
  };
}

/** space-1 .. space-8 from tokens.json, in px. */
export const SPACE = { 1: 4, 2: 8, 3: 12, 4: 16, 6: 24, 8: 32 } as const;

/** radius-sm, radius-md, radius-pill in px. */
export const RADIUS = { sm: 3, md: 8, pill: 999 } as const;

/** Sizes from tokens.json, in px at 1x, plus the layout widths of the two images. */
export const SIZE = {
  rowHeight: 40,
  trophySm: 40,
  trophyLg: 64,
  badgeMd: 400,
  boardW: 720,
  /** The Leaderboard's inner width: board-w less space-6 on each side. */
  boardInner: 672,
  /** Table columns: rank 52, four stat columns of 84, column gap 8 (space-2). */
  rankColumn: 52,
  statColumn: 84,
  /** Podium column width: wide enough for "1.204 mensagens no último mês" on one line. */
  podiumColumn: 200,
  /** The RankBadge rank block: 88 wide, at least 112 tall. */
  rankBlockWidth: 88,
  rankBlockMinHeight: 112,
} as const;
