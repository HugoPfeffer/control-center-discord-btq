/**
 * Pago's glyph filter (D-49 (11)): the generic filter bound to the code points
 * the three Pago fonts map. displayName stays here because its fallback words
 * are Pago copy.
 */
import { createGlyphFilter } from '@platform/render';
import { COVERED } from './glyphs.generated.js';

const glyphs = createGlyphFilter(COVERED);

export const isCovered = glyphs.isCovered;
export const stripUncovered = glyphs.stripUncovered;

/** The name shown for a member: display name, then username, then `last`. */
export function displayName(primary: string, username: string | null, last = 'MEMBRO'): string {
  const fromPrimary = stripUncovered(primary);
  if (fromPrimary !== '') return fromPrimary;
  const fromUsername = username === null ? '' : stripUncovered(username);
  if (fromUsername !== '') return fromUsername;
  return last;
}
