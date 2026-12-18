/**
 * A minimal TrueType reader: table directory, head, hhea, hmtx and the cmap
 * subtables of format 4 and 12. Used by the glyph generator and its test to
 * learn which code points a font covers and how wide its digits are. Pure: it
 * takes bytes, never a path.
 */

export interface FontMap {
  readonly unitsPerEm: number;
  /** Sorted, merged, inclusive [start, end] pairs of mapped code points. */
  codepointRanges(): [number, number][];
  /** Glyph id for a code point, 0 (.notdef) when the font does not map it. */
  glyphId(cp: number): number;
  /** Advance width in font units of the glyph the code point maps to (.notdef's when unmapped). */
  advance(cp: number): number;
}

export interface FontAdvanceFractions {
  /** Widest of the ten digits, as a fraction of the em. */
  digit: number;
  dot: number;
  comma: number;
  minus: number;
  space: number;
}

const PLATFORM_UNICODE = 0;
const PLATFORM_MICROSOFT = 3;

/** Subtable choice in order: Microsoft Unicode full repertoire, Microsoft BMP, then any Unicode. */
const PREFERRED: readonly (readonly [number, number])[] = [
  [PLATFORM_MICROSOFT, 10],
  [PLATFORM_MICROSOFT, 1],
  [PLATFORM_UNICODE, 3],
  [PLATFORM_UNICODE, 4],
  [PLATFORM_UNICODE, 0],
  [PLATFORM_UNICODE, 1],
  [PLATFORM_UNICODE, 2],
  [PLATFORM_UNICODE, 5],
];

export function readFont(bytes: Uint8Array): FontMap {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tables = readTableDirectory(view);

  const head = tableRange(tables, 'head');
  const unitsPerEm = view.getUint16(head.offset + 18);
  if (unitsPerEm === 0) throw new Error('head.unitsPerEm is zero');

  const hhea = tableRange(tables, 'hhea');
  const numberOfHMetrics = view.getUint16(hhea.offset + 34);
  const hmtx = tableRange(tables, 'hmtx');
  const advances = new Uint16Array(numberOfHMetrics);
  for (let i = 0; i < numberOfHMetrics; i++) {
    advances[i] = view.getUint16(hmtx.offset + i * 4);
  }

  const cmap = tableRange(tables, 'cmap');
  const subtable = chooseSubtable(view, cmap.offset);
  const lookup =
    subtable.format === 4 ? format4(view, subtable.offset) : format12(view, subtable.offset);

  const advanceOf = (gid: number): number => {
    if (advances.length === 0) return 0;
    return advances[Math.min(gid, advances.length - 1)] ?? 0;
  };

  return {
    unitsPerEm,
    codepointRanges: () => lookup.ranges(),
    glyphId: (cp) => lookup.glyph(cp),
    advance: (cp) => advanceOf(lookup.glyph(cp)),
  };
}

/** Union of several fonts' coverage, sorted and merged. */
export function coveredRanges(fonts: readonly FontMap[]): [number, number][] {
  const all = fonts.flatMap((f) => f.codepointRanges()).sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const [start, end] of all) {
    const last = merged[merged.length - 1];
    if (last !== undefined && start <= last[1] + 1) {
      last[1] = Math.max(last[1], end);
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}

/** Advances of the characters the images use, as fractions of the em. Throws if a glyph is missing. */
export function advanceFractions(font: FontMap): FontAdvanceFractions {
  let digit = 0;
  for (let cp = 0x30; cp <= 0x39; cp++) {
    digit = Math.max(digit, font.advance(cp));
  }
  const em = font.unitsPerEm;
  const mapped = (cp: number, name: string): number => {
    if (font.glyphId(cp) === 0) throw new Error(`font has no glyph for ${name}`);
    return font.advance(cp) / em;
  };
  return {
    digit: digit / em,
    dot: mapped(0x2e, 'full stop'),
    comma: mapped(0x2c, 'comma'),
    minus: mapped(0x2212, 'minus sign'),
    space: mapped(0x20, 'space'),
  };
}

interface TableRecord {
  offset: number;
  length: number;
}

function readTableDirectory(view: DataView): Map<string, TableRecord> {
  if (view.byteLength < 12) throw new Error('font is too short for an offset table');
  const tag = readTag(view, 0);
  if (tag === 'ttcf') throw new Error('font collections are not supported');
  const numTables = view.getUint16(4);
  const tables = new Map<string, TableRecord>();
  for (let i = 0; i < numTables; i++) {
    const at = 12 + i * 16;
    checkBounds(view, at, 16);
    const offset = view.getUint32(at + 8);
    const length = view.getUint32(at + 12);
    checkBounds(view, offset, length);
    tables.set(readTag(view, at), { offset, length });
  }
  return tables;
}

function tableRange(tables: Map<string, TableRecord>, tag: string): TableRecord {
  const table = tables.get(tag);
  if (table === undefined) throw new Error(`font has no ${tag} table`);
  return table;
}

function subtableKey(platform: number | string, encoding: number | string): string {
  return String(platform) + '/' + String(encoding);
}

function chooseSubtable(view: DataView, cmapOffset: number): { offset: number; format: number } {
  const count = view.getUint16(cmapOffset + 2);
  const found = new Map<string, { offset: number; format: number }>();
  for (let i = 0; i < count; i++) {
    const at = cmapOffset + 4 + i * 8;
    const platform = view.getUint16(at);
    const encoding = view.getUint16(at + 2);
    const offset = cmapOffset + view.getUint32(at + 4);
    const format = view.getUint16(offset);
    if (format !== 4 && format !== 12) continue;
    found.set(subtableKey(platform, encoding), { offset, format });
  }
  for (const [platform, encoding] of PREFERRED) {
    const hit = found.get(subtableKey(platform, encoding));
    if (hit !== undefined) return hit;
  }
  // Any remaining Unicode platform encoding, since the table is then still a Unicode map.
  for (const [key, hit] of found) {
    if (key.startsWith(subtableKey(PLATFORM_UNICODE, ''))) return hit;
  }
  throw new Error('font has no format 4 or 12 cmap subtable');
}

interface Lookup {
  glyph(cp: number): number;
  ranges(): [number, number][];
}

function format4(view: DataView, at: number): Lookup {
  const segCount = view.getUint16(at + 6) / 2;
  const endCodes = at + 14;
  const startCodes = endCodes + segCount * 2 + 2; // skip reservedPad
  const idDeltas = startCodes + segCount * 2;
  const idRangeOffsets = idDeltas + segCount * 2;
  const segments = Array.from({ length: segCount }, (_, i) => ({
    start: view.getUint16(startCodes + i * 2),
    end: view.getUint16(endCodes + i * 2),
    delta: view.getUint16(idDeltas + i * 2),
    rangeOffset: view.getUint16(idRangeOffsets + i * 2),
    rangeAt: idRangeOffsets + i * 2,
  }));

  const glyphOf = (cp: number): number => {
    for (const seg of segments) {
      if (cp < seg.start || cp > seg.end) continue;
      if (seg.rangeOffset === 0) return (cp + seg.delta) & 0xffff;
      const gid = view.getUint16(seg.rangeAt + seg.rangeOffset + 2 * (cp - seg.start));
      return gid === 0 ? 0 : (gid + seg.delta) & 0xffff;
    }
    return 0;
  };

  return {
    glyph: glyphOf,
    ranges: () => {
      // Format 4 has one glyph per code point, so enumerate the BMP directly.
      const out: [number, number][] = [];
      let runStart = -1;
      for (let cp = 0; cp <= 0xffff; cp++) {
        const mapped = cp !== 0xffff && glyphOf(cp) !== 0;
        if (mapped && runStart < 0) runStart = cp;
        if (!mapped && runStart >= 0) {
          out.push([runStart, cp - 1]);
          runStart = -1;
        }
      }
      return out;
    },
  };
}

function format12(view: DataView, at: number): Lookup {
  const groups = view.getUint32(at + 12);
  const records = Array.from({ length: groups }, (_, i) => {
    const g = at + 16 + i * 12;
    return {
      start: view.getUint32(g),
      end: view.getUint32(g + 4),
      startGlyph: view.getUint32(g + 8),
    };
  });

  const glyphOf = (cp: number): number => {
    for (const g of records) {
      if (cp >= g.start && cp <= g.end) return g.startGlyph + (cp - g.start);
    }
    return 0;
  };

  return {
    glyph: glyphOf,
    ranges: () =>
      // Glyph ids of a group are startGlyph + offset; only a zero start glyph can make its first code point unmapped.
      records
        .map((g): [number, number] => [g.startGlyph === 0 ? g.start + 1 : g.start, g.end])
        .filter(([s, e]) => s <= e),
  };
}

function readTag(view: DataView, at: number): string {
  checkBounds(view, at, 4);
  return String.fromCharCode(
    view.getUint8(at),
    view.getUint8(at + 1),
    view.getUint8(at + 2),
    view.getUint8(at + 3),
  );
}

function checkBounds(view: DataView, at: number, length: number): void {
  if (at < 0 || at + length > view.byteLength) throw new Error('font table is out of bounds');
}
