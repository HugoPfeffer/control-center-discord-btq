import { describe, expect, it } from 'vitest';

import { createGlyphFilter, graphemes } from './text.js';

// A stand-in coverage table: printable ASCII and the Latin-1 letters Ã, Ç and ã.
const COVERED: [number, number][] = [
  [0x20, 0x7e],
  [0xc3, 0xc3],
  [0xc7, 0xc7],
  [0xe3, 0xe3],
];

describe('graphemes', () => {
  it('splits by grapheme, so an emoji with a skin tone is one unit', () => {
    expect(graphemes('a👍🏽b')).toHaveLength(3);
  });

  it('keeps a combining sequence together', () => {
    expect(graphemes('éx')).toHaveLength(2);
  });
});

describe('createGlyphFilter', () => {
  const filter = createGlyphFilter(COVERED);

  it('finds covered code points by binary search', () => {
    expect(filter.isCovered('A'.codePointAt(0) ?? 0)).toBe(true);
    expect(filter.isCovered(0xc3)).toBe(true);
    expect(filter.isCovered(0xc4)).toBe(false);
    expect(filter.isCovered(0x1f3c6)).toBe(false);
    expect(filter.isCovered(0)).toBe(false);
  });

  it('drops graphemes with an uncovered code point', () => {
    expect(filter.stripUncovered('Ana 🏆 Lima')).toBe('Ana Lima');
    expect(filter.stripUncovered('李 Иван Hugo')).toBe('Hugo');
  });

  it('applies NFC first, so a decomposed covered letter is kept', () => {
    expect(filter.stripUncovered('Cão')).toBe('Cão');
  });

  it('keeps the letters either side of an ignorable joiner', () => {
    expect(filter.stripUncovered('Ana‍Lima')).toBe('AnaLima');
  });

  it('collapses whitespace runs and trims', () => {
    expect(filter.stripUncovered('  Ana \t\n  Lima  ')).toBe('Ana Lima');
  });

  it('keeps whitespace even when no font maps its control character', () => {
    expect(filter.stripUncovered('a\tb')).toBe('a b');
  });

  it('returns an empty string when nothing is covered', () => {
    expect(filter.stripUncovered('🏆🏆')).toBe('');
  });

  it('accepts an empty table, so everything but whitespace is dropped', () => {
    expect(createGlyphFilter([]).stripUncovered('Ana 🏆')).toBe('');
  });
});
