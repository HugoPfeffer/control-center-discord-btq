import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { crc32, deflateSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { figurePick, fnv1a32 } from '../src/render/figure-pick.js';
import { FIGURES_DIR, figureArt, loadFigureIndex } from '../src/render/figures.js';
import { placeholderFigurePng } from './helpers.js';

const run = promisify(execFile);
const SCRIPT = fileURLToPath(new URL('../scripts/import-figures.mjs', import.meta.url));
const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const temps: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pago-figures-'));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A new figures folder holding only an empty index; the repository's own folder is never copied or written. */
function emptyFiguresDir(): string {
  const dir = tempDir();
  writeFileSync(join(dir, 'index.json'), '{\n  "figures": []\n}\n');
  return dir;
}

/** Runs the import script; resolves with the exit code and both streams. */
async function importFigures(
  figuresDir: string,
  inputs: string[],
): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await run(
      process.execPath,
      [SCRIPT, '--figures-dir', figuresDir, ...inputs],
      { encoding: 'utf8' },
    );
    return { code: 0, stdout, stderr };
  } catch (err) {
    const failure = err as { code?: number; stdout?: string; stderr?: string };
    return { code: failure.code ?? 1, stdout: failure.stdout ?? '', stderr: failure.stderr ?? '' };
  }
}

function writePlaceholder(dir: string, name: string, colours?: { band: string }): string {
  const path = join(dir, name);
  writeFileSync(path, placeholderFigurePng(colours));
  return path;
}

/**
 * An original abstract placeholder as an 8-bit palette PNG (colour type 3): a disc
 * over a block, index 0 transparent through tRNS unless `transparent` is false.
 */
function palettePng(transparent = true): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([head, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(512, 0);
  ihdr.writeUInt32BE(384, 4);
  ihdr[8] = 8;
  ihdr[9] = 3;
  const rows: Buffer[] = [];
  for (let y = 0; y < 384; y += 1) {
    const row = Buffer.alloc(513);
    for (let x = 0; x < 512; x += 1) {
      const head = (x - 290) ** 2 + (y - 34) ** 2 < 26 ** 2;
      const body = y > 70 && x > 180 && x < 400;
      row[1 + x] = head ? 1 : body ? 2 : 0;
    }
    rows.push(row);
  }
  return Buffer.concat([
    Buffer.from(SIGNATURE),
    chunk('IHDR', ihdr),
    chunk('PLTE', Buffer.from([0, 0, 0, 0x99, 0x99, 0x99, 0x55, 0x5f, 0x6b])),
    ...(transparent ? [chunk('tRNS', Buffer.from([0]))] : []),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function readIndex(dir: string): { figures: { file: string; sha256: string }[] } {
  return JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')) as {
    figures: { file: string; sha256: string }[];
  };
}

function size(path: string): { width: number; height: number; signature: number[] } {
  const bytes = readFileSync(path);
  return {
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
    signature: [...bytes.subarray(0, 8)],
  };
}

describe('FNV-1a pick', () => {
  it('matches the reference vectors', () => {
    expect(fnv1a32('')).toBe(0x811c9dc5);
    expect(fnv1a32('a')).toBe(0xe40c292c);
  });

  it('returns null for an empty set', () => {
    expect(figurePick('123', [])).toBeNull();
  });

  it('gives one member the same file every time, and a single file to everyone', () => {
    const files = ['a.png', 'b.png', 'c.png'];
    expect(figurePick('123456789012345678', files)).toBe(figurePick('123456789012345678', files));
    for (const id of ['1', '2', '3']) expect(figurePick(id, ['only.png'])).toBe('only.png');
  });

  it('spreads members over the files roughly evenly', () => {
    const files = ['a.png', 'b.png', 'c.png', 'd.png'];
    const counts = new Map<string, number>();
    for (let i = 0; i < 4000; i += 1) {
      const file = figurePick(`10000000000000${String(i)}`, files);
      counts.set(file ?? '', (counts.get(file ?? '') ?? 0) + 1);
    }
    for (const file of files) {
      expect(counts.get(file)).toBeGreaterThan(800);
      expect(counts.get(file)).toBeLessThan(1200);
    }
  });
});

describe('figure index', () => {
  it('ships a parseable index whose every entry loads, whether or not the operator has imported figures', () => {
    const shipped = JSON.parse(readFileSync(new URL('index.json', FIGURES_DIR), 'utf8')) as {
      figures: { file: string; sha256: string }[];
    };
    expect(Array.isArray(shipped.figures)).toBe(true);
    expect(loadFigureIndex()).toEqual(shipped.figures.map((entry) => entry.file));
  });

  it('reads an index with a valid figure and its shadows', async () => {
    const dir = emptyFiguresDir();
    const one = writePlaceholder(tempDir(), 'one.png');
    expect((await importFigures(dir, [one])).code).toBe(0);
    expect(loadFigureIndex(new URL(`file://${dir}/`))).toEqual(['one.png']);
  });

  it('throws when the index is not JSON', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'index.json'), '{ nope');
    expect(() => loadFigureIndex(new URL(`file://${dir}/`))).toThrow(/cannot read/);
  });

  it('throws when a listed figure is missing', () => {
    const dir = tempDir();
    writeFileSync(
      join(dir, 'index.json'),
      JSON.stringify({ figures: [{ file: 'gone.png', sha256: '0'.repeat(64) }] }),
    );
    expect(() => loadFigureIndex(new URL(`file://${dir}/`))).toThrow(
      /gone\.png is listed but missing/,
    );
  });

  it('throws when a figure does not match its sha256', async () => {
    const dir = emptyFiguresDir();
    await importFigures(dir, [writePlaceholder(tempDir(), 'one.png')]);
    writeFileSync(join(dir, 'one.png'), placeholderFigurePng({ band: '#ff0000' }));
    expect(() => loadFigureIndex(new URL(`file://${dir}/`))).toThrow(/does not match its sha256/);
  });

  it('throws when a shadow is missing', async () => {
    const dir = emptyFiguresDir();
    await importFigures(dir, [writePlaceholder(tempDir(), 'one.png')]);
    rmSync(join(dir, 'shadow-352', 'one.png'));
    expect(() => loadFigureIndex(new URL(`file://${dir}/`))).toThrow(/run figures:import/);
  });

  it('throws when a shadow has the wrong size, as after a change to the padding', async () => {
    const dir = emptyFiguresDir();
    await importFigures(dir, [writePlaceholder(tempDir(), 'one.png')]);
    writeFileSync(
      join(dir, 'shadow-512', 'one.png'),
      readFileSync(join(dir, 'shadow-352', 'one.png')),
    );
    expect(() => loadFigureIndex(new URL(`file://${dir}/`))).toThrow(/expected 656 x 528/);
  });

  it('throws on a malformed entry or a name outside the pattern', () => {
    const dir = tempDir();
    writeFileSync(
      join(dir, 'index.json'),
      JSON.stringify({ figures: [{ file: '../escape.png', sha256: '0'.repeat(64) }] }),
    );
    expect(() => loadFigureIndex(new URL(`file://${dir}/`))).toThrow(/bad file name/);
    writeFileSync(
      join(dir, 'index.json'),
      JSON.stringify({ figures: [{ file: 'ok.png', sha256: 'XYZ' }] }),
    );
    expect(() => loadFigureIndex(new URL(`file://${dir}/`))).toThrow(/bad sha256/);
  });

  it('refuses a name outside the pattern when reading art', () => {
    expect(() => figureArt('../index.json')).toThrow(/figure name refused/);
  });
});

describe('import-figures', () => {
  it('validates, appends in name order, keeps earlier entries in place, and writes shadows of 656 × 528 and 496 × 408', async () => {
    const dir = emptyFiguresDir();
    const inputs = tempDir();
    const b = writePlaceholder(inputs, 'b-two.png', { band: '#00aa00' });
    const a = writePlaceholder(inputs, 'a-one.png');
    const first = await importFigures(dir, [b, a]);
    expect(first.code).toBe(0);
    expect(first.stdout).toContain('2 added');
    expect(readIndex(dir).figures.map((entry) => entry.file)).toEqual(['a-one.png', 'b-two.png']);

    const c = writePlaceholder(inputs, 'c-three.png', { band: '#0000ff' });
    expect((await importFigures(dir, [c])).code).toBe(0);
    expect(readIndex(dir).figures.map((entry) => entry.file)).toEqual([
      'a-one.png',
      'b-two.png',
      'c-three.png',
    ]);

    const shadow512 = size(join(dir, 'shadow-512', 'a-one.png'));
    const shadow352 = size(join(dir, 'shadow-352', 'a-one.png'));
    expect([shadow512.width, shadow512.height]).toEqual([656, 528]);
    expect([shadow352.width, shadow352.height]).toEqual([496, 408]);
    expect(size(join(dir, 'a-one.png')).signature).toEqual(SIGNATURE);
  });

  it('skips a file already listed with the same hash, and leaves the index as it was', async () => {
    const dir = emptyFiguresDir();
    const inputs = tempDir();
    const a = writePlaceholder(inputs, 'a-one.png');
    await importFigures(dir, [a]);
    const before = readFileSync(join(dir, 'index.json'), 'utf8');
    const again = await importFigures(dir, [a]);
    expect(again.code).toBe(0);
    expect(again.stdout).toContain('already imported: a-one.png');
    expect(readFileSync(join(dir, 'index.json'), 'utf8')).toBe(before);
  });

  it('refuses a listed name whose hash differs, and writes nothing', async () => {
    const dir = emptyFiguresDir();
    const inputs = tempDir();
    await importFigures(dir, [writePlaceholder(inputs, 'a-one.png')]);
    const before = readFileSync(join(dir, 'index.json'), 'utf8');
    const other = tempDir();
    const changed = writePlaceholder(other, 'a-one.png', { band: '#ff00ff' });
    const extra = writePlaceholder(other, 'z-extra.png', { band: '#00ffff' });
    const result = await importFigures(dir, [changed, extra]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('another sha256');
    expect(readFileSync(join(dir, 'index.json'), 'utf8')).toBe(before);
    expect(existsSync(join(dir, 'z-extra.png'))).toBe(false);
  });

  it('refuses a file that is not a PNG, one of the wrong size and one of the wrong colour type', async () => {
    const dir = emptyFiguresDir();
    const inputs = tempDir();
    const notPng = join(inputs, 'text.png');
    writeFileSync(notPng, 'hello');
    const result = await importFigures(dir, [notPng]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('not a PNG file');

    const { Resvg } = await import('@resvg/resvg-js');
    const small = new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="48"/>', {
      fitTo: { mode: 'original' },
    })
      .render()
      .asPng();
    const smallPath = join(inputs, 'small.png');
    writeFileSync(smallPath, small);
    const sized = await importFigures(dir, [smallPath]);
    expect(sized.code).toBe(1);
    expect(sized.stderr).toContain('64 x 48, expected 512 x 384');

    // An 8-bit grey PNG of the right size fails on the colour type, not the size.
    const grey = Buffer.from(small);
    grey.writeUInt32BE(512, 16);
    grey.writeUInt32BE(384, 20);
    grey[25] = 0;
    const greyPath = join(inputs, 'grey.png');
    writeFileSync(greyPath, grey);
    const coloured = await importFigures(dir, [greyPath]);
    expect(coloured.code).toBe(1);
    expect(coloured.stderr).toContain('colour type 6');
    expect(readIndex(dir).figures).toEqual([]);
  });

  it('imports a palette PNG with transparency and refuses one without', async () => {
    const dir = emptyFiguresDir();
    const inputs = tempDir();
    const opaque = join(inputs, 'opaque.png');
    writeFileSync(opaque, palettePng(false));
    const refused = await importFigures(dir, [opaque]);
    expect(refused.code).toBe(1);
    expect(refused.stderr).toContain('needs a PLTE and a tRNS chunk');
    expect(readIndex(dir).figures).toEqual([]);

    const indexed = join(inputs, 'indexed.png');
    writeFileSync(indexed, palettePng());
    const result = await importFigures(dir, [indexed]);
    expect(result.code).toBe(0);
    expect(readIndex(dir).figures.map((entry) => entry.file)).toEqual(['indexed.png']);
    expect(size(join(dir, 'shadow-512', 'indexed.png'))).toMatchObject({ width: 656, height: 528 });

    // The shadow follows the transparency: clear in a corner, dark under the block.
    const { Resvg } = await import('@resvg/resvg-js');
    const shadow = readFileSync(join(dir, 'shadow-512', 'indexed.png')).toString('base64');
    const pixels = new Resvg(
      `<svg xmlns="http://www.w3.org/2000/svg" width="656" height="528"><image width="656" height="528" href="data:image/png;base64,${shadow}"/></svg>`,
      { fitTo: { mode: 'original' } },
    ).render().pixels;
    const alpha = (x: number, y: number): number => pixels[(y * 656 + x) * 4 + 3] ?? 0;
    expect(alpha(2, 2)).toBe(0);
    expect(alpha(72 + 290, 72 + 300)).toBeGreaterThan(200);
    expect(loadFigureIndex(new URL(`file://${dir}/`))).toEqual(['indexed.png']);
  });

  it('imports every PNG in a folder and ignores other files', async () => {
    const dir = emptyFiguresDir();
    const inputs = tempDir();
    writePlaceholder(inputs, 'x-one.png');
    writeFileSync(join(inputs, 'notes.txt'), 'not a figure');
    expect((await importFigures(dir, [inputs])).code).toBe(0);
    expect(readIndex(dir).figures.map((entry) => entry.file)).toEqual(['x-one.png']);
  });

  it('refuses a truncated PNG, one with a damaged chunk and one with bytes after IEND, and writes nothing', async () => {
    const dir = emptyFiguresDir();
    const inputs = tempDir();
    const good = readFileSync(writePlaceholder(inputs, 'good-source.png'));
    const truncated = join(inputs, 'cut.png');
    writeFileSync(truncated, good.subarray(0, 200));
    const result = await importFigures(dir, [truncated]);
    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/truncated/);

    // Flip one byte inside the IDAT data: the chunk's CRC no longer matches.
    const damaged = Buffer.from(good);
    const idat = damaged.indexOf('IDAT', 8, 'latin1');
    expect(idat).toBeGreaterThan(0);
    damaged[idat + 8] = (damaged[idat + 8] ?? 0) ^ 0xff;
    const damagedPath = join(inputs, 'damaged.png');
    writeFileSync(damagedPath, damaged);
    const crc = await importFigures(dir, [damagedPath]);
    expect(crc.code).toBe(1);
    expect(crc.stderr).toContain('CRC mismatch');

    const trailing = Buffer.concat([good, Buffer.from('junk')]);
    const trailingPath = join(inputs, 'trailing.png');
    writeFileSync(trailingPath, trailing);
    const after = await importFigures(dir, [trailingPath]);
    expect(after.code).toBe(1);
    expect(after.stderr).toContain('after IEND');

    expect(readIndex(dir).figures).toEqual([]);
    expect(existsSync(join(dir, 'cut.png'))).toBe(false);
  });

  it('refuses a name that is not safe for the index', async () => {
    const dir = emptyFiguresDir();
    const inputs = tempDir();
    const odd = writePlaceholder(inputs, 'with space.png');
    const result = await importFigures(dir, [odd]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('the name must be letters');
  });
});
