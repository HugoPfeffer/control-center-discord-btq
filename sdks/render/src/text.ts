/**
 * Text helpers for names and labels that go into images. The glyph filter is
 * built from a bot's own coverage table (the code point ranges its fonts map),
 * so this package holds no font data (D-49 (11)). Satori falls back per glyph
 * across the loaded fonts, so a character is kept when at least one font maps
 * it; emoji, CJK and Cyrillic are not in the bot's fonts and would otherwise
 * render as boxes.
 */

const segmenter = new Intl.Segmenter('pt-BR', { granularity: 'grapheme' });

export function graphemes(s: string): string[] {
  return Array.from(segmenter.segment(s), (part) => part.segment);
}

/**
 * Default-ignorable code points (joiners, variation selectors, tags) that no font
 * draws. Intl.Segmenter attaches them to the letter before, so left in, an
 * uncovered joiner would take that covered letter with it ("Ana‍Lima" would
 * lose "a"). Emoji sequences still go, because their emoji code points are uncovered.
 */
const DEFAULT_IGNORABLE = /\p{Default_Ignorable_Code_Point}/gu;

export interface GlyphFilter {
  /** True when a code point is inside the coverage table (binary search). */
  isCovered: (cp: number) => boolean;
  /**
   * NFC, drop every grapheme that has an uncovered code point, collapse runs of
   * whitespace and trim. Whitespace graphemes are kept even when a font does not
   * map their control character, so "a\tb" becomes "a b".
   */
  stripUncovered: (s: string) => string;
}

/** `covered` must be sorted, merged, inclusive [start, end] pairs, as the generated tables are. */
export function createGlyphFilter(covered: readonly (readonly [number, number])[]): GlyphFilter {
  const isCovered = (cp: number): boolean => {
    let lo = 0;
    let hi = covered.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const range = covered[mid];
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
  };

  const stripUncovered = (s: string): string => {
    const kept = graphemes(s.normalize('NFC').replace(DEFAULT_IGNORABLE, '')).filter((g) => {
      if (/^\s+$/u.test(g)) return true;
      for (const ch of g) {
        const cp = ch.codePointAt(0);
        if (cp === undefined || !isCovered(cp)) return false;
      }
      return true;
    });
    return kept.join('').replace(/\s+/gu, ' ').trim();
  };

  return { isCovered, stripUncovered };
}
