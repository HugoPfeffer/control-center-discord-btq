import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { advanceFractions, coveredRanges, readFont } from '../src/render/cmap.js';
import { ADVANCES, COVERED } from '../src/render/glyphs.generated.js';
import { displayName, graphemes, isCovered, stripUncovered } from '../src/render/text.js';

const fontFiles = {
  'saira-700': new URL('../assets/fonts/SairaCondensed/SairaCondensed-Bold.ttf', import.meta.url),
  'saira-800': new URL(
    '../assets/fonts/SairaCondensed/SairaCondensed-ExtraBold.ttf',
    import.meta.url,
  ),
  'barlow-700': new URL('../assets/fonts/Barlow/Barlow-Bold.ttf', import.meta.url),
};

const fonts = Object.fromEntries(
  Object.entries(fontFiles).map(([id, url]) => [id, readFont(readFileSync(url))]),
) as Record<keyof typeof fontFiles, ReturnType<typeof readFont>>;

describe('committed glyph data matches the font files', () => {
  it('COVERED equals the union of the three cmaps', () => {
    expect(COVERED).toEqual(coveredRanges(Object.values(fonts)));
  });

  it('ADVANCES equals the advances recomputed from the font files', () => {
    for (const id of Object.keys(fontFiles) as (keyof typeof fontFiles)[]) {
      expect(ADVANCES[id]).toEqual(advanceFractions(fonts[id]));
    }
  });
});

describe('characters the canvases need are in all three fonts', () => {
  const needed = ['−', 'º', '·', 'Ê', 'Ç', '…', '#', '.'];
  for (const id of Object.keys(fontFiles) as (keyof typeof fontFiles)[]) {
    it(`${id} maps every needed character`, () => {
      for (const ch of needed) {
        expect(fonts[id].glyphId(ch.codePointAt(0) ?? 0), ch).not.toBe(0);
      }
    });
  }
});

describe('stripUncovered', () => {
  it('keeps Latin letters with diacritics the fonts map', () => {
    expect(stripUncovered('ÁÃÕÇÑğı')).toBe('ÁÃÕÇÑğı');
  });

  it('strips emoji', () => {
    expect(stripUncovered('Ana 🏆 Lima')).toBe('Ana Lima');
  });

  it('strips CJK, Cyrillic and mathematical alphanumerics', () => {
    expect(stripUncovered('李 Иван 𝓗𝓾𝓰𝓸 Hugo')).toBe('Hugo');
  });

  it('applies NFC before the filter, so decomposed accents are kept', () => {
    const decomposed = 'José';
    expect(stripUncovered(decomposed)).toBe('José');
  });

  it('collapses whitespace runs and trims', () => {
    expect(stripUncovered('  Ana \t\n  Lima  ')).toBe('Ana Lima');
  });

  it('splits by grapheme so a combined emoji sequence goes as one unit', () => {
    expect(graphemes('a👍🏽b')).toHaveLength(3);
    expect(stripUncovered('a👍🏽b')).toBe('ab');
  });

  it('keeps the letters either side of a zero-width joiner', () => {
    expect(stripUncovered('Ana\u200DLima')).toBe('AnaLima');
    expect(stripUncovered('Ana\u200BLima')).toBe('AnaLima');
  });

  it('keeps the letter before a variation selector', () => {
    expect(stripUncovered('Ana\uFE0FLima')).toBe('AnaLima');
    expect(stripUncovered('Ana\u034FLima')).toBe('AnaLima');
    expect(stripUncovered('Ana\u{E0101}Lima')).toBe('AnaLima');
  });

  it('still strips emoji sequences joined by a zero-width joiner', () => {
    expect(stripUncovered('👨\u200D👩\u200D👧 Ana')).toBe('Ana');
  });

  it('finds covered code points by binary search', () => {
    expect(isCovered('A'.codePointAt(0) ?? 0)).toBe(true);
    expect(isCovered(0x1f3c6)).toBe(false);
  });
});

describe('displayName', () => {
  it('uses the display name when it has covered characters', () => {
    expect(displayName('Ana Lima', 'ana')).toBe('Ana Lima');
  });

  it('falls back to the username when the display name is only emoji', () => {
    expect(displayName('🏆🏆', 'ana')).toBe('ana');
  });

  it('falls back to MEMBRO when neither has covered characters', () => {
    expect(displayName('李', 'Иван')).toBe('MEMBRO');
    expect(displayName('', null)).toBe('MEMBRO');
  });

  it('uses the given last fallback', () => {
    expect(displayName('', null, 'EX-MEMBRO')).toBe('EX-MEMBRO');
  });

  it('collapses whitespace in the chosen name', () => {
    expect(displayName('  Ana   Lima ', null)).toBe('Ana Lima');
  });
});
