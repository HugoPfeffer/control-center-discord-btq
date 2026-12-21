/** Builds small Ogg Opus streams for tests; the fixtures cover real files. */

/** One Ogg page whose packets each fit in one segment (under 255 bytes). */
export function oggPage(headerType: number, granule: bigint, packets: Buffer[]): Buffer {
  const header = Buffer.alloc(27);
  header.write('OggS', 0, 'ascii');
  header[5] = headerType;
  header.writeBigUInt64LE(granule, 6);
  header.writeUInt32LE(1, 14);
  header[26] = packets.length;
  return Buffer.concat([header, Buffer.from(packets.map((p) => p.length)), ...packets]);
}

/** An OpusHead packet (RFC 7845, 19 bytes). */
export function opusHead(preSkip = 312): Buffer {
  const head = Buffer.alloc(19);
  head.write('OpusHead', 0, 'ascii');
  head[8] = 1;
  head[9] = 1;
  head.writeUInt16LE(preSkip, 10);
  head.writeUInt32LE(48_000, 12);
  return head;
}

/** A synthetic Ogg Opus stream whose last page ends at `lastGranule` samples. */
export function oggOpus(lastGranule: bigint, preSkip = 312): Buffer {
  return Buffer.concat([
    oggPage(0x02, 0n, [opusHead(preSkip)]),
    oggPage(0x04, lastGranule, [Buffer.alloc(40, 1)]),
  ]);
}
