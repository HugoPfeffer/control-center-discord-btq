import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { oggOpusDuration } from '../src/fechando/ogg.js';

const FIXTURE = readFileSync(new URL('./fixtures/sine-1s-opus.ogg', import.meta.url));

/** One Ogg page with one packet of `payload` bytes, as RFC 3533 lays it out. */
function page(payload: Uint8Array, granule: bigint, flags = 0, sequence = 0): Uint8Array {
  const header = new Uint8Array(27 + 1);
  header.set([0x4f, 0x67, 0x67, 0x53, 0, flags]); // OggS, version 0, header type
  new DataView(header.buffer).setBigUint64(6, granule, true);
  new DataView(header.buffer).setUint32(14, 1, true); // serial
  new DataView(header.buffer).setUint32(18, sequence, true);
  header[26] = 1; // one segment
  header[27] = payload.length; // segment table: the payload fits one segment
  return concat(header, payload);
}

function opusHead(preSkip: number): Uint8Array {
  const head = new Uint8Array(19);
  head.set(new TextEncoder().encode('OpusHead'), 0);
  head[8] = 1; // version
  head[9] = 2; // channels
  new DataView(head.buffer).setUint16(10, preSkip, true);
  new DataView(head.buffer).setUint32(12, 48_000, true);
  return head;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

describe('oggOpusDuration', () => {
  it('reads the fixture as one second of Opus at 48 kHz', () => {
    const seconds = oggOpusDuration(FIXTURE);
    expect(seconds).not.toBeNull();
    expect(seconds).toBeCloseTo(1, 1);
  });

  it('takes the pre-skip off the last granule position', () => {
    const bytes = concat(
      page(opusHead(312), 0n, 0x02, 0),
      page(new Uint8Array([1, 2, 3]), 48_312n, 0x04, 2),
    );
    expect(oggOpusDuration(bytes)).toBe(1);
  });

  it('reads the last page that has a granule position, not a page with none', () => {
    const noGranule = 0xffffffffffffffffn;
    const bytes = concat(
      page(opusHead(0), 0n, 0x02, 0),
      page(new Uint8Array([9]), 96_000n, 0, 1),
      page(new Uint8Array([9]), noGranule, 0, 2),
    );
    expect(oggOpusDuration(bytes)).toBe(2);
  });

  it('is zero for a stream with no samples after the pre-skip', () => {
    const bytes = concat(page(opusHead(312), 0n, 0x02, 0), page(new Uint8Array([1]), 100n, 0, 1));
    expect(oggOpusDuration(bytes)).toBe(0);
  });

  it('is null for bytes that are not an Ogg stream', () => {
    expect(oggOpusDuration(new TextEncoder().encode('ID3 not ogg at all, really'))).toBeNull();
    expect(oggOpusDuration(new Uint8Array())).toBeNull();
  });

  it('is null when the first packet is not OpusHead', () => {
    const vorbis = new Uint8Array(19);
    vorbis.set(new TextEncoder().encode('\u0001vorbis'), 0);
    expect(oggOpusDuration(concat(page(vorbis, 48_000n, 0x02, 0)))).toBeNull();
  });

  it('is null for a truncated page', () => {
    expect(oggOpusDuration(FIXTURE.subarray(0, FIXTURE.length - 10))).toBeNull();
  });

  it('is null for trailing bytes that are not a page', () => {
    expect(oggOpusDuration(concat(FIXTURE, new Uint8Array([1, 2, 3])))).toBeNull();
  });
});
