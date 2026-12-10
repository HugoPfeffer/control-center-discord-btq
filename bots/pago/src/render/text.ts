/**
 * Glyph filter for names and labels (D-49 (11)). Satori falls back per glyph
 * across the loaded fonts, so a character is kept when at least one font maps
 * it; emoji, CJK and Cyrillic are not in any of the three fonts and would
 * otherwise render as boxes.
 */
import { COVERED } from './glyphs.generated.js';

const segmenter = new Intl.Segmenter('pt-BR', { granularity: 'grapheme' });

export function graphemes(s: string): string[] {
  return Array.from(segmenter.segment(s), (part) => part.segment);
}

export function isCovered(cp: number): boolean {
  let lo = 0;
  let hi = COVERED.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const range = COVERED[mid];
    if (range === undefined) return false;
    if (cp < range[0]) {
      hi = mid - 1;
    } else if (cp > range[1]) {
      lo = mid + 1;
    } else {
      return true;
    }
  }
  return false;
}

/**
 * Default-ignorable code points (joiners, variation selectors, tags) that no font
 * draws. Intl.Segmenter attaches them to the
 * letter before, so left in, an uncovered joiner would take that covered letter
 * with it ("Ana\u200DLima" would lose "a"). Emoji sequences still go, because
 * their emoji code points are uncovered.
 */
const DEFAULT_IGNORABLE = /\p{Default_Ignorable_Code_Point}/gu;

/**
 * NFC, drop every grapheme that has an uncovered code point, collapse runs of
 * whitespace and trim. Whitespace graphemes are kept even when a font does not
 * map their control character, so "a\tb" becomes "a b".
 */
export function stripUncovered(s: string): string {
  const kept = graphemes(s.normalize('NFC').replace(DEFAULT_IGNORABLE, '')).filter((g) => {
    if (/^\s+$/u.test(g)) return true;
    for (const ch of g) {
      const cp = ch.codePointAt(0);
      if (cp === undefined || !isCovered(cp)) return false;
    }
    return true;
  });
  return kept.join('').replace(/\s+/gu, ' ').trim();
}

/** The name shown for a member: display name, then username, then `last`. */
export function displayName(primary: string, username: string | null, last = 'MEMBRO'): string {
  const fromPrimary = stripUncovered(primary);
  if (fromPrimary !== '') return fromPrimary;
  const fromUsername = username === null ? '' : stripUncovered(username);
  if (fromUsername !== '') return fromUsername;
  return last;
}
