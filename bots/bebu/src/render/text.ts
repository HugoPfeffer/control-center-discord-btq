/**
 * Text helpers for names that go into images. The glyph filter is built from
 * the generated COVERED table, so emoji, CJK and Cyrillic never reach Satori
 * as boxes. Names are uppercased in pt-BR (docs/17, Case), then filtered again,
 * because uppercasing can produce a code point the fonts do not map.
 */
import { createGlyphFilter } from '@platform/render';
import { COVERED } from './glyphs.generated.js';
import { upper } from './format.js';

const glyphs = createGlyphFilter(COVERED);

export const isCovered = glyphs.isCovered;
export const stripUncovered = glyphs.stripUncovered;

const FALLBACK = 'MEMBRO';

/** The name drawn for a member: filtered, whitespace collapsed, pt-BR uppercase, or MEMBRO when nothing is left. */
export function canvasName(raw: string): string {
  const name = stripUncovered(upper(stripUncovered(raw)));
  return name === '' ? FALLBACK : name;
}
