/**
 * ctx.media.fetch: bytes of a file the Control Center uploaded (D-58).
 *
 * A configured URL is only a pointer. The bot asks for the file by its hash
 * over the internal network (PLATFORM_URL), never from the host the URL names,
 * and checks the body against the hash in the name, so what the bot plays is
 * exactly what the operator uploaded.
 */
import { createHash } from 'node:crypto';

export const MEDIA_EXTENSIONS = ['ogg', 'png', 'jpg', 'gif', 'webp'] as const;
export type MediaExtension = (typeof MEDIA_EXTENSIONS)[number];

export type MediaFetchErrorCode = 'bad_url' | 'not_found' | 'too_large' | 'mismatch' | 'network';

export class MediaFetchError extends Error {
  override readonly name = 'MediaFetchError';
  constructor(
    readonly code: MediaFetchErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export interface MediaFetchOptions {
  signal?: AbortSignal;
  /** Refuse bodies larger than this. Defaults to 16 MiB. */
  maxBytes?: number;
}

export interface MediaFetcher {
  fetch(url: string, opts?: MediaFetchOptions): Promise<Buffer>;
}

export interface MediaFetcherOptions {
  /** PLATFORM_URL from the environment: the control plane's internal address. */
  platformUrl: string;
  /** Total bytes kept in memory across all cached files. Defaults to 32 MiB. */
  cacheBytes?: number;
}

const DEFAULT_MAX_BYTES = 16 * 1024 * 1024;
const DEFAULT_CACHE_BYTES = 32 * 1024 * 1024;

const MEDIA_PATH = new RegExp(`^/media/([0-9a-f]{64})\\.(${MEDIA_EXTENSIONS.join('|')})$`);

interface MediaRef {
  sha256: string;
  ext: MediaExtension;
}

function badUrl(url: string): MediaFetchError {
  return new MediaFetchError('bad_url', `not a media URL: ${url}`);
}

/**
 * Accepts an absolute http(s) URL on any host, or a bare path, whose path is
 * /media/<64 hex>.<ext>. Anything else is refused before a request is made.
 */
export function parseMediaUrl(url: string): MediaRef {
  let path: string;
  if (url.startsWith('//')) {
    throw badUrl(url);
  } else if (url.startsWith('/')) {
    path = url.split(/[?#]/)[0] ?? '';
  } else {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw badUrl(url);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw badUrl(url);
    path = parsed.pathname;
  }
  const match = MEDIA_PATH.exec(path);
  if (!match) throw badUrl(url);
  return { sha256: match[1] ?? '', ext: match[2] as MediaExtension };
}

/** Least-recently-used byte cache. A Map keeps insertion order, so the first key is the oldest. */
class ByteLru {
  private readonly entries = new Map<string, Buffer>();
  private bytes = 0;

  constructor(private readonly limit: number) {}

  get(key: string): Buffer | undefined {
    const value = this.entries.get(key);
    if (value !== undefined) {
      this.entries.delete(key);
      this.entries.set(key, value);
    }
    return value;
  }

  set(key: string, value: Buffer): void {
    // A file bigger than the whole cache would only evict everything else.
    if (value.byteLength > this.limit) return;
    const prior = this.entries.get(key);
    if (prior !== undefined) {
      this.entries.delete(key);
      this.bytes -= prior.byteLength;
    }
    this.entries.set(key, value);
    this.bytes += value.byteLength;
    for (const [oldKey, old] of this.entries) {
      if (this.bytes <= this.limit) break;
      this.entries.delete(oldKey);
      this.bytes -= old.byteLength;
    }
  }
}

async function readBody(res: Response, maxBytes: number): Promise<Buffer> {
  if (!res.body) return Buffer.alloc(0);
  const reader: ReadableStreamDefaultReader<Uint8Array> = res.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new MediaFetchError('too_large', `media is larger than ${String(maxBytes)} bytes`);
    }
    chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
  }
  return Buffer.concat(chunks, total);
}

async function download(target: string, maxBytes: number, signal?: AbortSignal): Promise<Buffer> {
  let res: Response;
  try {
    res = await fetch(target, signal ? { signal } : {});
  } catch (err) {
    throw new MediaFetchError('network', `media request failed: ${errorText(err)}`);
  }
  if (res.status === 404) {
    await res.body?.cancel().catch(() => undefined);
    throw new MediaFetchError('not_found', 'media not found');
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    throw new MediaFetchError('network', `media request answered ${String(res.status)}`);
  }
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => undefined);
    throw new MediaFetchError('too_large', `media is larger than ${String(maxBytes)} bytes`);
  }
  try {
    return await readBody(res, maxBytes);
  } catch (err) {
    if (err instanceof MediaFetchError) throw err;
    throw new MediaFetchError('network', `media body failed: ${errorText(err)}`);
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function createMediaFetcher(options: MediaFetcherOptions): MediaFetcher {
  const platformUrl = options.platformUrl.replace(/\/+$/, '');
  const cache = new ByteLru(options.cacheBytes ?? DEFAULT_CACHE_BYTES);

  return {
    async fetch(url, opts = {}) {
      const ref = parseMediaUrl(url);
      const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
      const name = `${ref.sha256}.${ref.ext}`;

      const cached = cache.get(ref.sha256);
      if (cached !== undefined) {
        if (cached.byteLength > maxBytes) {
          throw new MediaFetchError('too_large', `media is larger than ${String(maxBytes)} bytes`);
        }
        return Buffer.from(cached);
      }

      const body = await download(`${platformUrl}/media/${name}`, maxBytes, opts.signal);
      const digest = createHash('sha256').update(body).digest('hex');
      if (digest !== ref.sha256) {
        throw new MediaFetchError('mismatch', `media ${name} does not match its hash`);
      }
      cache.set(ref.sha256, body);
      return Buffer.from(body);
    },
  };
}
