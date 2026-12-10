/**
 * Avatar bytes for the images (docs/14-pago-images-plan.md sections 2.5 and
 * 2.8, D-49 (12)): a small LRU keyed by URL, one-hour expiry, and one fetch in
 * flight per URL. Only PNG bytes from a 200 response are kept. Any failure is
 * null, never an exception, so a row falls back to its initial and the image
 * is still drawn.
 */
import { defaultAvatarIndex } from './identities.js';

const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const DEFAULT_MAX_ENTRIES = 64;
const DEFAULT_TTL_MS = 3_600_000;

/** What one caller's lookups found: a cache hit, a fresh download, or a failure. */
export interface AvatarTally {
  cached: number;
  fetched: number;
  failed: number;
}

export interface Avatars {
  /**
   * PNG bytes for `url`, or null. Never rejects. `tally`, when given, counts
   * this call's outcome; a lookup joined to another caller's download is not
   * counted, because the first caller already counted it.
   */
  get(url: string, signal: AbortSignal, tally?: AvatarTally): Promise<Buffer | null>;
}

export interface AvatarsOptions {
  fetch?: typeof fetch;
  now?: () => number;
  /** Entries kept in the LRU. */
  max?: number;
  /** How long an entry lives after it was stored. */
  ttlMs?: number;
}

/** Discord's default avatar for a user with no picture of their own. */
export function defaultAvatarUrl(userId: string): string {
  return `https://cdn.discordapp.com/embed/avatars/${String(defaultAvatarIndex(userId))}.png`;
}

export function createAvatars(opts: AvatarsOptions = {}): Avatars {
  // Looked up on each call, not captured, so a stub installed later is used.
  const doFetch: typeof fetch = opts.fetch ?? ((input, init) => fetch(input, init));
  const now = opts.now ?? Date.now;
  const max = opts.max ?? DEFAULT_MAX_ENTRIES;
  const ttlMs = opts.ttlMs ?? DEFAULT_TTL_MS;

  // Map order is recency: a hit is re-inserted at the end, the first key is evicted.
  const cache = new Map<string, { bytes: Buffer; expires: number }>();
  // Failures are not cached: a transient error must not hide an avatar for an hour.
  const inFlight = new Map<string, Promise<Buffer | null>>();

  function recall(url: string): Buffer | null {
    const hit = cache.get(url);
    if (hit === undefined) return null;
    cache.delete(url);
    if (hit.expires <= now()) return null;
    cache.set(url, hit);
    return hit.bytes;
  }

  function remember(url: string, bytes: Buffer): void {
    cache.delete(url);
    cache.set(url, { bytes, expires: now() + ttlMs });
    while (cache.size > max) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
  }

  async function discard(res: Response): Promise<void> {
    try {
      await res.body?.cancel();
    } catch {
      // The body is unused either way.
    }
  }

  async function download(url: string, signal: AbortSignal): Promise<Buffer | null> {
    try {
      if (signal.aborted) return null;
      const res = await doFetch(url, { signal });
      if (res.status !== 200) {
        await discard(res);
        return null;
      }
      // A missing or non-numeric header yields NaN, which passes; the real length is checked below.
      if (Number(res.headers.get('content-length') ?? NaN) > MAX_AVATAR_BYTES) {
        await discard(res);
        return null;
      }
      const bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.byteLength > MAX_AVATAR_BYTES) return null;
      if (!bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) return null;
      return bytes;
    } catch {
      return null;
    }
  }

  return {
    async get(url, signal, tally) {
      try {
        const hit = recall(url);
        if (hit !== null) {
          if (tally !== undefined) tally.cached += 1;
          return hit;
        }
        // A joined caller gets the first caller's signal; callers pass the same 1500 ms timeout.
        const pending = inFlight.get(url);
        if (pending !== undefined) return await pending;
        const started = download(url, signal).then((bytes) => {
          if (bytes !== null) remember(url, bytes);
          return bytes;
        });
        inFlight.set(url, started);
        try {
          const bytes = await started;
          if (tally !== undefined) {
            if (bytes === null) tally.failed += 1;
            else tally.fetched += 1;
          }
          return bytes;
        } finally {
          inFlight.delete(url);
        }
      } catch {
        return null;
      }
    },
  };
}
