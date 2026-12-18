import { describe, expect, it } from 'vitest';

import { advanceFractions, coveredRanges, readFont } from './cmap.js';
import { buildFixtureFont } from './font-fixture.js';

const cp = (ch: string): number => ch.codePointAt(0) ?? 0;

// Glyph 0 is .notdef; A-C are glyphs 1-3; digits 0-9 are 10-19; the rest follow.
const LETTERS: Record<number, number> = { [cp('A')]: 1, [cp('B')]: 2, [cp('C')]: 3 };
const DIGITS: Record<number, number> = Object.fromEntries(
  Array.from({ length: 10 }, (_, i) => [cp('0') + i, 10 + i]),
);
const PUNCTUATION: Record<number, number> = {
  [cp(' ')]: 20,
  [cp('.')]: 21,
  [cp(',')]: 22,
  0x2212: 23,
};

function fixture(): Uint8Array {
  const advances: number[] = [0];
  advances[1] = 700;
  advances[2] = 650;
  advances[3] = 600;
  for (let g = 10; g < 20; g++) advances[g] = 560; // digits, widest 560
  advances[20] = 250; // space
  advances[21] = 240; // full stop
  advances[22] = 230; // comma
  advances[23] = 580; // minus
  return buildFixtureFont({
    glyphs: { ...LETTERS, ...DIGITS, ...PUNCTUATION },
    advances,
    unitsPerEm: 1000,
  });
}

describe('readFont', () => {
  it('reads the units per em and maps code points to glyphs', () => {
    const font = readFont(fixture());
    expect(font.unitsPerEm).toBe(1000);
    expect(font.glyphId(cp('A'))).toBe(1);
    expect(font.glyphId(cp('7'))).toBe(17);
    expect(font.glyphId(cp('Z'))).toBe(0);
  });

  it('reports the advance of the glyph a code point maps to', () => {
    const font = readFont(fixture());
    expect(font.advance(cp('B'))).toBe(650);
    expect(font.advance(cp('Z'))).toBe(0); // unmapped: .notdef's advance, which is 0 here
  });

  it('lists the mapped code points as sorted inclusive ranges', () => {
    const ranges = readFont(fixture()).codepointRanges();
    expect(ranges).toEqual([
      [0x20, 0x20],
      [0x2c, 0x2c],
      [0x2e, 0x2e],
      [0x30, 0x39],
      [0x41, 0x43],
      [0x2212, 0x2212],
    ]);
  });

  it('rejects bytes that are not a font', () => {
    expect(() => readFont(new Uint8Array(4))).toThrow(/too short/);
  });
});

describe('coveredRanges', () => {
  it('merges the coverage of several fonts into one sorted list', () => {
    const a = readFont(fixture());
    const b = readFont(
      buildFixtureFont({
        glyphs: { [cp('D')]: 1, [cp('C')]: 2 },
        advances: [0, 500, 500],
      }),
    );
    expect(coveredRanges([a, b])).toEqual([
      [0x20, 0x20],
      [0x2c, 0x2c],
      [0x2e, 0x2e],
      [0x30, 0x39],
      [0x41, 0x44],
      [0x2212, 0x2212],
    ]);
  });
});

describe('advanceFractions', () => {
  it('returns the widest digit and the punctuation as fractions of the em', () => {
    const fractions = advanceFractions(readFont(fixture()));
    expect(fractions.digit).toBeCloseTo(0.56);
    expect(fractions.dot).toBeCloseTo(0.24);
    expect(fractions.comma).toBeCloseTo(0.23);
    expect(fractions.minus).toBeCloseTo(0.58);
    expect(fractions.space).toBeCloseTo(0.25);
  });

  it('throws when the font has no glyph for a character it needs', () => {
    const font = readFont(buildFixtureFont({ glyphs: { [cp('0')]: 1 }, advances: [0, 500] }));
    expect(() => advanceFractions(font)).toThrow(/full stop/);
  });
});
