/**
 * Font loading for Satori. Satori caches parsed fonts by Buffer identity, so
 * handing it new Buffers on every render would grow memory (docs/14-pago-images-plan.md,
 * section 2.3). loadFonts therefore reads each file once and returns the same frozen array.
 */
import { readFileSync } from 'node:fs';
import type { Font } from 'satori';

export interface FontSpec {
  /** The family name a style refers to with fontFamily. */
  name: string;
  weight: NonNullable<Font['weight']>;
  url: URL;
}

const loaded = new Map<string, readonly Font[]>();

/**
 * Reads the font files on first use, not at import: a missing file then throws
 * at the call site (a bot's start), not when the module loads. A later call
 * with the same specs returns the same array without reading again.
 */
export function loadFonts(specs: readonly FontSpec[]): readonly Font[] {
  const key = JSON.stringify(specs.map((s) => [s.name, s.weight, s.url.href]));
  const existing = loaded.get(key);
  if (existing !== undefined) return existing;
  const fonts: Font[] = specs.map((spec) => ({
    name: spec.name,
    data: readFileSync(spec.url),
    weight: spec.weight,
    style: 'normal',
  }));
  // Frozen so no caller can swap an entry out from under Satori's cache.
  const frozen = Object.freeze(fonts);
  loaded.set(key, frozen);
  return frozen;
}
