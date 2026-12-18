/**
 * A tiny TrueType file for the tests: just the tables cmap.ts reads (head,
 * hhea, hmtx and one format 4 cmap subtable). It draws nothing, so it is only
 * good for coverage and advance questions.
 */
export interface FixtureFont {
  /** Code point to glyph id. Glyph 0 is .notdef and is never mapped. */
  glyphs: Record<number, number>;
  /** Advance width in font units, indexed by glyph id. */
  advances: number[];
  unitsPerEm?: number;
}

export function buildFixtureFont(font: FixtureFont): Uint8Array {
  const unitsPerEm = font.unitsPerEm ?? 1000;
  const cps = Object.keys(font.glyphs)
    .map(Number)
    .sort((a, b) => a - b);

  // Runs of consecutive code points with consecutive glyph ids share one segment.
  const segments: { start: number; end: number; delta: number }[] = [];
  for (const cp of cps) {
    const gid = font.glyphs[cp] ?? 0;
    const last = segments[segments.length - 1];
    if (last !== undefined && cp === last.end + 1 && (gid - cp) & 0xffff) {
      if (((last.delta + cp) & 0xffff) === gid) {
        last.end = cp;
        continue;
      }
    }
    segments.push({ start: cp, end: cp, delta: (gid - cp) & 0xffff });
  }
  segments.push({ start: 0xffff, end: 0xffff, delta: 1 });
  const segCount = segments.length;

  const subtableLength = 16 + segCount * 8;
  const subtable = new DataView(new ArrayBuffer(subtableLength));
  subtable.setUint16(0, 4);
  subtable.setUint16(2, subtableLength);
  subtable.setUint16(6, segCount * 2);
  const endCodes = 14;
  const startCodes = endCodes + segCount * 2 + 2;
  const idDeltas = startCodes + segCount * 2;
  segments.forEach((seg, i) => {
    subtable.setUint16(endCodes + i * 2, seg.end);
    subtable.setUint16(startCodes + i * 2, seg.start);
    subtable.setUint16(idDeltas + i * 2, seg.delta);
  });

  const cmap = new DataView(new ArrayBuffer(12));
  cmap.setUint16(2, 1); // one subtable
  cmap.setUint16(4, 3); // Microsoft
  cmap.setUint16(6, 1); // Unicode BMP
  cmap.setUint32(8, 12); // subtable follows the header and the record
  const cmapBytes = concat(new Uint8Array(cmap.buffer), new Uint8Array(subtable.buffer));

  const head = new DataView(new ArrayBuffer(54));
  head.setUint16(18, unitsPerEm);

  const hhea = new DataView(new ArrayBuffer(36));
  hhea.setUint16(34, font.advances.length);

  const hmtx = new DataView(new ArrayBuffer(font.advances.length * 4));
  font.advances.forEach((advance, i) => {
    hmtx.setUint16(i * 4, advance);
  });

  const tables: [string, Uint8Array][] = [
    ['cmap', cmapBytes],
    ['head', new Uint8Array(head.buffer)],
    ['hhea', new Uint8Array(hhea.buffer)],
    ['hmtx', new Uint8Array(hmtx.buffer)],
  ];

  const directoryLength = 12 + tables.length * 16;
  const header = new DataView(new ArrayBuffer(directoryLength));
  header.setUint32(0, 0x00010000);
  header.setUint16(4, tables.length);
  let offset = directoryLength;
  const bodies: Uint8Array[] = [];
  tables.forEach(([tag, bytes], i) => {
    const at = 12 + i * 16;
    for (let k = 0; k < 4; k++) header.setUint8(at + k, tag.charCodeAt(k));
    header.setUint32(at + 8, offset);
    header.setUint32(at + 12, bytes.length);
    bodies.push(bytes);
    offset += bytes.length;
  });
  return concat(new Uint8Array(header.buffer), ...bodies);
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
