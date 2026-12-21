import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMediaFetcher, MediaFetchError, parseMediaUrl } from './media.js';

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

interface Served {
  status?: number;
  body: Buffer;
  /** Send without Content-Length, so the size is only known while streaming. */
  chunked?: boolean;
  /** Declare 100 bytes, send the first 10 and never finish the response. */
  stall?: boolean;
}

/** A local platform: serves whatever the test puts in `files`, keyed by path, and counts requests. */
interface Stub {
  url: string;
  files: Map<string, Served>;
  requests: string[];
  close(): Promise<void>;
}

async function startStub(): Promise<Stub> {
  const files = new Map<string, Served>();
  const requests: string[] = [];
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const path = req.url ?? '';
    requests.push(path);
    const served = files.get(path);
    if (!served) {
      res.statusCode = 404;
      res.end('not found');
      return;
    }
    res.statusCode = served.status ?? 200;
    if (served.stall) {
      res.setHeader('content-length', '100');
      res.write(served.body.subarray(0, 10));
    } else if (served.chunked) {
      const mid = Math.floor(served.body.length / 2);
      res.write(served.body.subarray(0, mid));
      res.end(served.body.subarray(mid));
    } else {
      res.setHeader('content-length', String(served.body.length));
      res.end(served.body);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${String(port)}`,
    files,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) reject(err);
          else resolve();
        });
        server.closeAllConnections();
      }),
  };
}

/** Puts a file on the stub under its hash name and returns the path a configured URL would hold. */
function publish(stub: Stub, body: Buffer, ext = 'ogg', served: Partial<Served> = {}): string {
  const name = `${sha256(body)}.${ext}`;
  stub.files.set(`/media/${name}`, { body, ...served });
  return `/media/${name}`;
}

const CLIP = Buffer.from('OggS fake opus bytes for the tests');

describe('parseMediaUrl', () => {
  const HASH = 'a'.repeat(64);

  it('accepts a bare path and an http(s) URL on any host', () => {
    expect(parseMediaUrl(`/media/${HASH}.ogg`)).toEqual({ sha256: HASH, ext: 'ogg' });
    expect(parseMediaUrl(`https://cdn.example.com/media/${HASH}.png`)).toEqual({
      sha256: HASH,
      ext: 'png',
    });
    expect(parseMediaUrl(`http://localhost:8080/media/${HASH}.webp`).ext).toBe('webp');
    expect(parseMediaUrl(`/media/${HASH}.jpg?x=1`).ext).toBe('jpg');
  });

  it('refuses anything that is not /media/<64 hex>.<ext>', () => {
    const bad = [
      '',
      `/media/${HASH}.mp3`,
      `/media/${HASH}.OGG`,
      `/media/${'A'.repeat(64)}.ogg`,
      `/media/${'a'.repeat(63)}.ogg`,
      `/media/${'a'.repeat(65)}.ogg`,
      `/other/${HASH}.ogg`,
      `/media/${HASH}.ogg/extra`,
      `//evil.example/media/${HASH}.ogg`,
      `ftp://example.com/media/${HASH}.ogg`,
      'not a url',
      `https://example.com/${HASH}.ogg`,
    ];
    for (const url of bad) {
      expect(() => parseMediaUrl(url), url).toThrow(MediaFetchError);
    }
    try {
      parseMediaUrl('/nope');
    } catch (err) {
      expect((err as MediaFetchError).code).toBe('bad_url');
    }
  });
});

describe('createMediaFetcher', () => {
  let stub: Stub;

  beforeEach(async () => {
    stub = await startStub();
  });

  afterEach(async () => {
    await stub.close();
  });

  it('fetches from PLATFORM_URL by hash, whatever host the configured URL names', async () => {
    const path = publish(stub, CLIP);
    const media = createMediaFetcher({ platformUrl: `${stub.url}/` });

    const bytes = await media.fetch(`https://stored-host.example${path}`);

    expect(bytes.equals(CLIP)).toBe(true);
    expect(stub.requests).toEqual([path]);
  });

  it('rejects a bad URL before any request is made', async () => {
    const media = createMediaFetcher({ platformUrl: stub.url });
    await expect(media.fetch('/media/nope.ogg')).rejects.toMatchObject({ code: 'bad_url' });
    expect(stub.requests).toEqual([]);
  });

  it('reports a missing file as not_found', async () => {
    const media = createMediaFetcher({ platformUrl: stub.url });
    const missing = `/media/${'b'.repeat(64)}.ogg`;
    await expect(media.fetch(missing)).rejects.toMatchObject({ code: 'not_found' });
  });

  it('refuses a body larger than maxBytes, by Content-Length and while streaming', async () => {
    const declared = publish(stub, CLIP);
    const streamed = publish(stub, Buffer.alloc(64, 7), 'ogg', { chunked: true });
    const media = createMediaFetcher({ platformUrl: stub.url });

    await expect(media.fetch(declared, { maxBytes: 8 })).rejects.toMatchObject({
      code: 'too_large',
    });
    await expect(media.fetch(streamed, { maxBytes: 8 })).rejects.toMatchObject({
      code: 'too_large',
    });
    // The default limit is 16 MiB, so the same files pass without an option.
    expect((await media.fetch(declared)).equals(CLIP)).toBe(true);
  });

  it('refuses a body whose hash does not match its name', async () => {
    const name = `${'c'.repeat(64)}.ogg`;
    stub.files.set(`/media/${name}`, { body: CLIP });
    const media = createMediaFetcher({ platformUrl: stub.url });
    await expect(media.fetch(`/media/${name}`)).rejects.toMatchObject({ code: 'mismatch' });
  });

  it('answers a second call from the cache without a request', async () => {
    const path = publish(stub, CLIP);
    const media = createMediaFetcher({ platformUrl: stub.url });

    const first = await media.fetch(path);
    const second = await media.fetch(path);

    expect(first.equals(CLIP)).toBe(true);
    expect(second.equals(CLIP)).toBe(true);
    expect(stub.requests).toHaveLength(1);
  });

  it('returns a copy, so a caller cannot change the cached bytes', async () => {
    const path = publish(stub, CLIP);
    const media = createMediaFetcher({ platformUrl: stub.url });
    const first = await media.fetch(path);
    first.fill(0);
    expect((await media.fetch(path)).equals(CLIP)).toBe(true);
  });

  it('evicts the least recently used file when the cache is over its limit', async () => {
    const a = Buffer.from('aaaa');
    const b = Buffer.from('bbbb');
    const c = Buffer.from('cccc');
    const pa = publish(stub, a);
    const pb = publish(stub, b);
    const pc = publish(stub, c);
    const media = createMediaFetcher({ platformUrl: stub.url, cacheBytes: 10 });

    await media.fetch(pa);
    await media.fetch(pb);
    await media.fetch(pa); // a is now the most recent: order b, a
    await media.fetch(pc); // 12 bytes would be held, so b goes
    expect(stub.requests).toEqual([pa, pb, pc]);

    await media.fetch(pa);
    await media.fetch(pc);
    expect(stub.requests).toEqual([pa, pb, pc]);

    await media.fetch(pb);
    expect(stub.requests).toEqual([pa, pb, pc, pb]);
  });

  it('does not cache a file larger than the whole cache', async () => {
    const path = publish(stub, CLIP);
    const media = createMediaFetcher({ platformUrl: stub.url, cacheBytes: 4 });
    await media.fetch(path);
    await media.fetch(path);
    expect(stub.requests).toHaveLength(2);
  });

  it('refuses a cached file over the caller maxBytes', async () => {
    const path = publish(stub, CLIP);
    const media = createMediaFetcher({ platformUrl: stub.url });
    await media.fetch(path);
    await expect(media.fetch(path, { maxBytes: 4 })).rejects.toMatchObject({ code: 'too_large' });
  });

  it('stops downloading when the caller aborts while the body is streaming', async () => {
    const path = publish(stub, CLIP, 'ogg', { stall: true });
    const media = createMediaFetcher({ platformUrl: stub.url });
    const ac = new AbortController();
    const started = Date.now();
    setTimeout(() => {
      ac.abort();
    }, 50);

    const err = await media.fetch(path, { signal: ac.signal }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(MediaFetchError);
    expect((err as MediaFetchError).code).toBe('network');
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(stub.requests).toEqual([path]);
  });

  it('refuses to start a download when the signal is already aborted', async () => {
    const path = publish(stub, CLIP);
    const media = createMediaFetcher({ platformUrl: stub.url });
    const ac = new AbortController();
    ac.abort();

    await expect(media.fetch(path, { signal: ac.signal })).rejects.toMatchObject({
      code: 'network',
    });
    expect(stub.requests).toEqual([]);
  });

  it('reports an unreachable platform as network', async () => {
    const closed = await startStub();
    const url = closed.url;
    await closed.close();
    const media = createMediaFetcher({ platformUrl: url });
    const err = await media.fetch(`/media/${'d'.repeat(64)}.ogg`).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MediaFetchError);
    expect((err as MediaFetchError).code).toBe('network');
  });

  it('reports a server error other than 404 as network', async () => {
    const path = publish(stub, CLIP, 'ogg', { status: 500 });
    const media = createMediaFetcher({ platformUrl: stub.url });
    await expect(media.fetch(path)).rejects.toMatchObject({ code: 'network' });
  });
});
