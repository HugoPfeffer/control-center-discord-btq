/**
 * The pure half of the figures (docs/14-pago-images-plan.md, D-50): the FNV-1a
 * pick and the art a component draws. No filesystem, so profile.ts can import
 * it. figures.ts reads the assets and re-exports these.
 */

/** A figure as the components draw it: the PNG and its two baked shadows (D-50). */
export interface FigureArt {
  /** `data:image/png;base64,…` of `assets/figures/<file>`. */
  figure: string;
  /** The figure's shadow drawn at 512 px wide, black, padded 72 px (ranking). */
  shadow512: string;
  /** The same at 352 px wide (banner). */
  shadow352: string;
}

const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

/** 32-bit FNV-1a of the UTF-8 bytes of `text`, as an unsigned integer. */
export function fnv1a32(text: string): number {
  let hash = FNV_OFFSET;
  for (const byte of new TextEncoder().encode(text)) {
    hash ^= byte;
    hash = Math.imul(hash, FNV_PRIME) >>> 0;
  }
  return hash >>> 0;
}

/**
 * The figure a member gets: `files[fnv1a32(userId) % files.length]`, or null
 * when there are none. The index is append-only, so a member keeps their
 * figure as more are imported (pago invariant 30).
 */
export function figurePick(userId: string, files: readonly string[]): string | null {
  if (files.length === 0) return null;
  return files[fnv1a32(userId) % files.length] ?? null;
}
