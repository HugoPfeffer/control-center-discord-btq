/**
 * Number and label formatting for canvas text (docs/14-pago-images-plan.md,
 * section 6.5). Pure. Canvas words are uppercase and letter-spaced, one fact
 * per label; the uppercase is done here so tests assert final strings.
 */
import { stripUncovered } from './text.js';

const UPPER_LOCALE = 'pt-BR';
const MINUS = '−';
const ORDINAL = 'º';
const MIDDLE_DOT = '·';

export function upper(s: string): string {
  return s.toLocaleUpperCase(UPPER_LOCALE);
}

/** Truncates, groups thousands with '.', writes negatives with U+2212. Not Intl: it writes a hyphen-minus. */
export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) throw new RangeError('formatNumber needs a finite number');
  const whole = Math.trunc(Math.abs(n));
  const digits = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return n < 0 && whole !== 0 ? `${MINUS}${digits}` : digits;
}

export function pluralWord(n: number, singular: string, plural: string): string {
  return n === 1 ? singular : plural;
}

/** `3º NO RANKING`. */
export function positionLabel(n: number): string {
  return upper(`${formatNumber(n)}${ORDINAL} no ranking`);
}

/** `TEMPORADA 4`. */
export function seasonLabel(n: number): string {
  return upper(`Temporada ${formatNumber(n)}`);
}

/** `SEMANA`, `SEMANA · 1 TREINO SEGUIDO`, `SEMANA · 5 TREINOS SEGUIDOS` (D-52). */
export function weekLabel(streak: number): string {
  if (streak <= 0) return upper('Semana');
  const treinos = pluralWord(streak, 'treino seguido', 'treinos seguidos');
  return upper(`Semana ${MIDDLE_DOT} ${formatNumber(streak)} ${treinos}`);
}

/** `E MAIS 1 PARTICIPANTE`, `E MAIS 15 PARTICIPANTES`. */
export function footerLabel(more: number): string {
  const members = pluralWord(more, 'participante', 'participantes');
  return upper(`e mais ${formatNumber(more)} ${members}`);
}

/** `TREINO` for exactly one, `TREINOS` otherwise. */
export function checkinWord(n: number): string {
  return upper(pluralWord(n, 'treino', 'treinos'));
}

/** Font size of an achievement numeral on a 256 canvas: 112, 92 or 76 for up to 2, 3 or 4 characters. */
export function numeralSize(chars: number): number {
  if (chars <= 2) return 112;
  if (chars === 3) return 92;
  return 76;
}

/**
 * Canvas text for free copy (the empty-ranking text): glyph filter, trailing
 * full stop removed, whitespace collapsed, uppercase. The filter runs again
 * after uppercasing, because a case mapping can produce a code point no font
 * maps.
 */
export function canvasText(s: string): string {
  const filtered = stripUncovered(s).replace(/\.$/u, '').trimEnd();
  return stripUncovered(upper(filtered));
}
