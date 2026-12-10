/**
 * Design tokens for the Pago images. Transcribed from the Pago Profile design
 * system (https://claude.ai/artifact/JhzUYigCeKTcV7LEyZtwRS), not from
 * tokens.css, which lacks rank-column, plate-width, figure-banner and row-count.
 *
 * Source as read:
 *   lastChange.at         2026-12-10T15:38:01Z
 *   tokens.json           eaaca274ff4190078b7e889be034fb46aa208c7c5cfb9dbf8b3f0a9f5eaa08f8
 *   README.md             2b0cb1dbd92a1cf8effae5afaffdb91c38e84dddf92e2c8654adec77cc9209f0
 *   components/bundle.js  0a51ac788e57dd33b963f589f3d3ebb3bf812c840410e258a83b440900fb9a20
 *   components/bundle.css 9e2287f4d59dc8177c846b3a00983c1d68877dddb27b986c6bdd8221d7ed4c39
 *
 * Every colour is read from THEMES[theme] by the components; no hex literal
 * lives in a component (section 2.11).
 */

export type ThemeId = 'night' | 'day';

export interface ColorTokens {
  ground: string;
  surface: string;
  surfaceRaised: string;
  line: string;
  lineStrong: string;
  ink: string;
  inkMuted: string;
  pago: string;
  pagoInk: string;
  onPago: string;
  pagoSoft: string;
  pagoDeep: string;
  gold: string;
  goldDeep: string;
  silver: string;
  silverDeep: string;
  bronze: string;
  bronzeDeep: string;
  onMedal: string;
  /** The colour of `shadow-panel`; only the gradient strip uses it. */
  shadowPanel: string;
  /**
   * Opacity of a figure's baked shadow (`shadow-figure`, D-50). The shadow is
   * black; night's #000000cc is black at 0.8. Day's #13141766 is #131417 at 0.4:
   * black at 0.4 is the accepted approximation (the colour difference is
   * below what the shadow shows).
   */
  figureShadowOpacity: number;
}

export const THEMES: Record<ThemeId, ColorTokens> = {
  night: {
    ground: '#111214',
    surface: '#18191c',
    surfaceRaised: '#202125',
    line: '#2f3036',
    lineStrong: '#74767f',
    ink: '#f2f2f4',
    inkMuted: '#a0a2aa',
    pago: '#ee0000',
    pagoInk: '#ff4040',
    onPago: '#ffffff',
    pagoSoft: '#3d0b0b',
    pagoDeep: '#cc0000',
    gold: '#f5c84c',
    goldDeep: '#a87a12',
    silver: '#c7d0d8',
    silverDeep: '#76838e',
    bronze: '#d98c4e',
    bronzeDeep: '#9a5a2a',
    onMedal: '#1a1306',
    shadowPanel: '#000000b3',
    figureShadowOpacity: 0.8,
  },
  day: {
    ground: '#f5f5f6',
    surface: '#ffffff',
    surfaceRaised: '#eaeaed',
    line: '#d8d9de',
    lineStrong: '#7b7e88',
    ink: '#131417',
    inkMuted: '#53565f',
    pago: '#ee0000',
    pagoInk: '#c40000',
    onPago: '#ffffff',
    pagoSoft: '#fde2e2',
    pagoDeep: '#990000',
    gold: '#f5c84c',
    goldDeep: '#8a6410',
    silver: '#c7d0d8',
    silverDeep: '#5e6b76',
    bronze: '#d98c4e',
    bronzeDeep: '#7a4219',
    onMedal: '#1a1306',
    shadowPanel: '#1314173d',
    figureShadowOpacity: 0.4,
  },
};

export const SPACE = { 1: 4, 2: 8, 3: 12, 4: 16, 6: 24, 8: 32, 12: 48 } as const;

export const RADIUS = { sm: 6, md: 12, lg: 20 } as const;

export const SIZE = {
  bannerWidth: 960,
  bannerHeight: 416,
  notch: 40,
  avatarBanner: 176,
  medalBanner: 72,
  streakCell: 64,
  achievementBanner: 96,
  figureHeadroom: 112,
  heroHeight: 208,
  rowHeight: 80,
  avatarRow: 56,
  medalRow: 56,
  rankColumn: 136,
  ringWidth: 8,
  /** The figure drawn on the ranking, 512 wide (height 384). */
  figureWidth: 512,
  /** The figure drawn on the banner, 352 wide (height 264). */
  figureBanner: 352,
  /** The front plate on the banner, 344 wide. */
  plateWidth: 344,
} as const;

/**
 * Satori reads a bare number as a multiplier of the font size, so line height
 * is always a px string here; a number would make a 64 px line 64 × 64 px.
 */
export interface TextStyle {
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  lineHeight: string;
  /** In px, already multiplied out from the em value in tokens.json. */
  letterSpacing: number;
}

const DISPLAY = 'Saira Condensed';
const TEXT = 'Barlow';

/** `lineHeightPx` is the line height in px, already multiplied out from tokens.json. */
function textStyle(
  fontFamily: string,
  fontSize: number,
  fontWeight: number,
  lineHeightPx: number,
  trackingEm = 0,
): TextStyle {
  return {
    fontFamily,
    fontSize,
    fontWeight,
    lineHeight: `${String(Math.round(lineHeightPx))}px`,
    letterSpacing: trackingEm * fontSize,
  };
}

/** Type styles from tokens.json `type.groups`, section 2.11. */
export const TYPE = {
  /** Stat flap numerals: 0.8 × flap height, line 0.85, tracking −0.01em. */
  total: (flapHeight: number): TextStyle => {
    const fontSize = Math.round(0.8 * flapHeight);
    return textStyle(DISPLAY, fontSize, 800, 0.85 * fontSize, -0.01);
  },
  /** Achievement numeral at a given rendered size (canvas 256 scaled by size/256). */
  badgeNumeral: (fontSize: number): TextStyle => textStyle(DISPLAY, fontSize, 800, 0.9 * fontSize),
  memberName: textStyle(DISPLAY, 64, 700, 64),
  rankingTitle: textStyle(DISPLAY, 112, 800, 0.9 * 112, -0.01),
  rowName: textStyle(DISPLAY, 40, 700, 40),
  rowCount: textStyle(DISPLAY, 40, 700, 40),
  rowTotal: textStyle(DISPLAY, 48, 800, 48),
  /** Chip, row numerals and the 40 px digits of positions 4th and below. */
  position: textStyle(DISPLAY, 40, 800, 40),
  /** Every word on a canvas; the smallest text any canvas carries. */
  label: textStyle(TEXT, 28, 700, 32, 0.08),
  dayLetter: textStyle(TEXT, 28, 700, 28),
} as const;

export type Tier = 'bronze' | 'silver' | 'gold' | 'pago';

/**
 * Face and rim colours of a tier. A locked badge (dashboard and docs only,
 * never on a canvas) takes `line-strong` for both, as in bundle.css
 * (`.pg-tier-locked`).
 */
export function tierColors(t: ColorTokens, tier: Tier | 'locked'): { face: string; deep: string } {
  switch (tier) {
    case 'gold':
      return { face: t.gold, deep: t.goldDeep };
    case 'silver':
      return { face: t.silver, deep: t.silverDeep };
    case 'bronze':
      return { face: t.bronze, deep: t.bronzeDeep };
    case 'pago':
      return { face: t.pago, deep: t.pagoDeep };
    case 'locked':
      return { face: t.lineStrong, deep: t.lineStrong };
  }
}
