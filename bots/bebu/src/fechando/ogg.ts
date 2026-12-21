/**
 * Reads the duration of an Ogg Opus file from its pages (docs/18-bebu-fechando-bar-plan.md,
 * D-57). The same rule as the control plane's parser: the last page's granule position minus
 * the OpusHead pre-skip, over 48 000. A copy, because bots never import control-plane code.
 * Pure, and it never throws: anything that is not a complete Ogg Opus stream is null.
 */

const OPUS_RATE = 48_000;
const PAGE_HEADER_BYTES = 27;
/** A granule of all ones means no packet ends on the page (RFC 3533). */
const NO_GRANULE = 0xffffffffffffffffn;

/** The duration in seconds, or null when the bytes are not an Ogg Opus stream with a usable last page. */
export function oggOpusDuration(bytes: Uint8Array): number | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;
  let preSkip: number | null = null;
  let lastGranule: bigint | null = null;

  while (offset + PAGE_HEADER_BYTES <= bytes.length) {
    if (!isCapturePattern(bytes, offset)) return null;
    const segments = bytes[offset + 26] ?? 0;
    const tableEnd = offset + PAGE_HEADER_BYTES + segments;
    if (tableEnd > bytes.length) return null;
    let payload = 0;
    for (let i = 0; i < segments; i += 1) payload += bytes[offset + PAGE_HEADER_BYTES + i] ?? 0;
    const dataStart = tableEnd;
    const pageEnd = dataStart + payload;
    if (pageEnd > bytes.length) return null;

    if (preSkip === null) {
      // The first page starts with the OpusHead packet: magic, version, channels, then pre-skip (LE).
      if (!startsWithOpusHead(bytes, dataStart, pageEnd)) return null;
      preSkip = view.getUint16(dataStart + 10, true);
    }
    const granule = view.getBigUint64(offset + 6, true);
    if (granule !== NO_GRANULE) lastGranule = granule;
    offset = pageEnd;
  }

  if (preSkip === null || lastGranule === null || offset !== bytes.length) return null;
  const samples = lastGranule - BigInt(preSkip);
  return samples <= 0n ? 0 : Number(samples) / OPUS_RATE;
}

function isCapturePattern(bytes: Uint8Array, at: number): boolean {
  return (
    bytes[at] === 0x4f && // O
    bytes[at + 1] === 0x67 && // g
    bytes[at + 2] === 0x67 && // g
    bytes[at + 3] === 0x53 && // S
    bytes[at + 4] === 0 // stream structure version
  );
}

function startsWithOpusHead(bytes: Uint8Array, at: number, end: number): boolean {
  if (end - at < 19) return false;
  const magic = 'OpusHead';
  for (let i = 0; i < magic.length; i += 1) {
    if (bytes[at + i] !== magic.charCodeAt(i)) return false;
  }
  return true;
}
