import { describe, expect, it } from 'vitest';

import {
  canvasText,
  checkinWord,
  footerLabel,
  formatNumber,
  numeralSize,
  positionLabel,
  seasonLabel,
  upper,
  weekLabel,
} from '../src/render/format.js';

/** The manifest default of emptyRankingText. */
const EMPTY_TEXT = 'Ninguém pagou o treino ainda.';

describe('formatNumber', () => {
  it('groups thousands with a full stop and writes negatives with U+2212', () => {
    expect(formatNumber(0)).toBe('0');
    expect(formatNumber(1234)).toBe('1.234');
    expect(formatNumber(-3)).toBe('−3');
    expect(formatNumber(1234567)).toBe('1.234.567');
  });

  it('truncates instead of rounding and never shows a minus for zero', () => {
    expect(formatNumber(999.9)).toBe('999');
    expect(formatNumber(-0.5)).toBe('0');
  });

  it('rejects values that are not finite', () => {
    expect(() => formatNumber(Number.NaN)).toThrow(RangeError);
  });
});

describe('labels', () => {
  it('upper-cases with pt-BR rules', () => {
    expect(upper('você')).toBe('VOCÊ');
  });

  it('writes the position with a masculine ordinal indicator', () => {
    expect(positionLabel(3)).toBe('3º NO RANKING');
  });

  it('writes the season', () => {
    expect(seasonLabel(4)).toBe('TEMPORADA 4');
  });

  it('writes the week label for 0, 1 and 5 days', () => {
    expect(weekLabel(0)).toBe('SEMANA');
    expect(weekLabel(1)).toBe('SEMANA · 1 TREINO SEGUIDO');
    expect(weekLabel(5)).toBe('SEMANA · 5 TREINOS SEGUIDOS');
  });

  it('writes the footer singular and plural', () => {
    expect(footerLabel(1)).toBe('E MAIS 1 PARTICIPANTE');
    expect(footerLabel(15)).toBe('E MAIS 15 PARTICIPANTES');
  });

  it('writes the check-in word singular and plural', () => {
    expect(checkinWord(1)).toBe('TREINO');
    expect(checkinWord(0)).toBe('TREINOS');
    expect(checkinWord(2)).toBe('TREINOS');
  });
});

describe('numeralSize', () => {
  it('steps the badge numeral down with the number of characters', () => {
    expect(numeralSize(1)).toBe(112);
    expect(numeralSize(2)).toBe(112);
    expect(numeralSize(3)).toBe(92);
    expect(numeralSize(4)).toBe(76);
  });
});

describe('canvasText', () => {
  it('uppercases the default empty-ranking text and drops its full stop', () => {
    expect(canvasText(EMPTY_TEXT)).toBe('NINGUÉM PAGOU O TREINO AINDA');
  });

  it('strips emoji', () => {
    expect(canvasText('Ninguém pagou 🥇 ainda')).toBe('NINGUÉM PAGOU AINDA');
  });

  it('removes a trailing full stop and collapses whitespace', () => {
    expect(canvasText('  Treino   feito.  ')).toBe('TREINO FEITO');
  });
});
