import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { advanceFractions, coveredRanges, readFont } from '@platform/render';
import { ADVANCES, COVERED } from '../src/render/glyphs.generated.js';
import { canvasName, isCovered, stripUncovered } from '../src/render/text.js';

const fontFiles = {
  'barlow-500': new URL('../assets/fonts/Barlow/Barlow-Medium.ttf', import.meta.url),
  'barlow-600': new URL('../assets/fonts/Barlow/Barlow-SemiBold.ttf', import.meta.url),
  'barlow-700': new URL('../assets/fonts/Barlow/Barlow-Bold.ttf', import.meta.url),
  'barlowcondensed-600': new URL(
    '../assets/fonts/BarlowCondensed/BarlowCondensed-SemiBold.ttf',
    import.meta.url,
  ),
  'barlowcondensed-700': new URL(
    '../assets/fonts/BarlowCondensed/BarlowCondensed-Bold.ttf',
    import.meta.url,
  ),
  'barlowcondensed-800': new URL(
    '../assets/fonts/BarlowCondensed/BarlowCondensed-ExtraBold.ttf',
    import.meta.url,
  ),
} as const;

type FontId = keyof typeof fontFiles;

const fonts = Object.fromEntries(
  (Object.keys(fontFiles) as FontId[]).map((id) => [id, readFont(readFileSync(fontFiles[id]))]),
) as Record<FontId, ReturnType<typeof readFont>>;

/** The copy that goes in display type (Barlow Condensed): uppercase labels, names and titles. */
const DISPLAY_COPY = [
  'A B C D E F G H I J K L M N O P Q R S T U V W X Y Z',
  'ÁÂÃÀÇÉÊÍÓÔÕÚ',
  '0123456789',
  'POSIÇÃO',
  'ÚLTIMO MÊS',
  'TOTAL',
  'MENSAGENS',
  'VOZ',
  'POS.',
  'NOME',
  'VOCÊ',
  'MEMBRO',
  'TOTAL · VOZ',
  'TOTAL · MENSAGENS',
  '01 02 03 100',
];

/** The copy that goes in sans type (Barlow): captions, units, footers and stats. */
const SANS_COPY = [
  'Ranking por tempo total de voz · Último mês = 18/11 a 17/12 · Atualizado em 18/12',
  'tempo de voz no último mês',
  'mensagens no último mês',
  'total de mensagens',
  'Último mês = dd/mm a dd/mm',
  '1.284h no canal de voz',
  '96h de voz no último mês',
  '1.204 mensagens no último mês',
  '1 mensagem',
  '1h 32min 0min 45min 59min',
  '96h 10min voz 1.204 msgs',
  '18.432 1.284h 96h 0 º = / h m i n',
  'abcdefghijklmnopqrstuvwxyz',
];

const DISPLAY_IDS: FontId[] = ['barlowcondensed-600', 'barlowcondensed-700', 'barlowcondensed-800'];
const SANS_IDS: FontId[] = ['barlow-500', 'barlow-600', 'barlow-700'];

function uncovered(font: (typeof fonts)[FontId], text: string): string[] {
  const missing: string[] = [];
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (ch === ' ' || ch === '\n') continue;
    if (font.glyphId(cp) === 0) missing.push(ch);
  }
  return missing;
}

describe('committed glyph data matches the font files', () => {
  it('COVERED equals the union of the six cmaps', () => {
    expect(COVERED).toEqual(coveredRanges(Object.values(fonts)));
  });

  it('ADVANCES equals the advances recomputed from the font files', () => {
    for (const id of Object.keys(fontFiles) as FontId[]) {
      expect(ADVANCES[id]).toEqual(advanceFractions(fonts[id]));
    }
  });
});

describe('the copy is covered by the fonts that draw it', () => {
  for (const id of DISPLAY_IDS) {
    it(`${id} maps every display character`, () => {
      for (const line of DISPLAY_COPY) {
        expect(uncovered(fonts[id], line), line).toEqual([]);
      }
    });
  }

  for (const id of SANS_IDS) {
    it(`${id} maps every sans character`, () => {
      for (const line of SANS_COPY) {
        expect(uncovered(fonts[id], line), line).toEqual([]);
      }
    });
  }

  it('the accented pt-BR capitals are in the covered table', () => {
    for (const ch of 'ÁÂÃÀÇÉÊÍÓÔÕÚºª·') {
      expect(isCovered(ch.codePointAt(0) ?? 0), ch).toBe(true);
    }
  });
});

describe('stripUncovered and canvasName', () => {
  it('keeps the accented capitals and drops emoji', () => {
    expect(stripUncovered('Ana 🏆 Lima')).toBe('Ana Lima');
  });

  it('drops CJK and Cyrillic', () => {
    expect(stripUncovered('李 Иван Hugo')).toBe('Hugo');
  });

  it('uppercases in pt-BR and keeps the accents', () => {
    expect(canvasName('júlia figueiredo')).toBe('JÚLIA FIGUEIREDO');
    expect(canvasName('joão açaí')).toBe('JOÃO AÇAÍ');
  });

  it('collapses whitespace and trims', () => {
    expect(canvasName('  Ana \t  Ribeiro  ')).toBe('ANA RIBEIRO');
  });

  it('falls back to MEMBRO when nothing is left', () => {
    expect(canvasName('')).toBe('MEMBRO');
    expect(canvasName('   ')).toBe('MEMBRO');
    expect(canvasName('🏆🎉')).toBe('MEMBRO');
    expect(canvasName('李')).toBe('MEMBRO');
  });

  it('keeps the uppercase result inside the covered table', () => {
    // ŉ uppercases to ʼN, which the fonts do not map; the second filter drops the mark, not the letter.
    const name = canvasName('ŉa');
    for (const ch of name) expect(isCovered(ch.codePointAt(0) ?? 0), ch).toBe(true);
  });
});
