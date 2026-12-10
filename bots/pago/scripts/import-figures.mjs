#!/usr/bin/env node
/* eslint-disable @typescript-eslint/explicit-module-boundary-types -- plain JavaScript: there are no type annotations to give */
/**
 * Imports operator-supplied figures into assets/figures (docs/14-pago-images-plan.md,
 * D-50). The operator runs it, then commits the result; the bot never does.
 *
 *   pnpm --filter @platform/bot-pago figures:import <dir-or-png>...
 *
 * Each PNG must be 512 × 384, 8-bit, with transparency: RGBA (colour type 6),
 * grey with alpha (4), or a palette (3) with a tRNS chunk. New files are copied
 * to assets/figures/<name>.png and appended to index.json, sorted by name within
 * one import. A file already listed is skipped when its hash matches and is an
 * error when it does not. Two shadows are baked here with resvg, not at render
 * time: shadow-512/<name>.png and shadow-352/<name>.png, the alpha blurred
 * (stdDeviation 24: the 24 px of `drop-shadow(0 12px 24px)`, which Chromium
 * reads as the deviation itself), painted black and padded 72 px (3σ) on each
 * side. Everything is checked before anything is written.
 * Relative paths are taken from the directory `pnpm` was started in (INIT_CWD).
 * `--figures-dir <dir>` points the script at another copy (the tests use it).
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inflateSync, crc32 } from 'node:zlib';
import { Resvg } from '@resvg/resvg-js';

const DEFAULT_DIR = fileURLToPath(new URL('../assets/figures/', import.meta.url));
const WIDTH = 512;
const HEIGHT = 384;
/** Shadow padding on each side, and the blur's Gaussian deviation. Keep in step with primitives/Figure.ts. */
const PAD = 72;
const STD_DEVIATION = 24;
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const NAME = /^[A-Za-z0-9_-]+\.png$/;

/** 8-bit colour types that carry transparency, with their bytes per pixel. */
const TRANSPARENT_TYPES = new Map([
  [6, 4], // RGBA
  [4, 2], // grey with alpha
  [3, 1], // palette, transparent through tRNS
]);

/**
 * Throws unless `bytes` is a complete, transparent 8-bit PNG of 512 × 384 (see
 * TRANSPARENT_TYPES). Every chunk's
 * CRC is checked, IEND must come last, and the IDAT stream must inflate to exactly
 * the scanlines the header promises, each with a valid filter byte. A truncated
 * or damaged file fails here, so it never reaches the append-only index.
 */
export function validatePng(bytes, name) {
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(SIGNATURE)) {
    throw new Error(`${name}: not a PNG file`);
  }
  if (bytes.toString('latin1', 12, 16) !== 'IHDR') {
    throw new Error(`${name}: the first chunk is not IHDR`);
  }
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (width !== WIDTH || height !== HEIGHT) {
    throw new Error(
      `${name}: ${String(width)} x ${String(height)}, expected ${String(WIDTH)} x ${String(HEIGHT)}`,
    );
  }
  const colourType = bytes[25];
  const bytesPerPixel = TRANSPARENT_TYPES.get(colourType);
  if (bytes[24] !== 8 || bytesPerPixel === undefined) {
    throw new Error(
      `${name}: must be an 8-bit PNG with transparency: RGBA (colour type 6), grey with alpha (4) or a palette with tRNS (3); got bit depth ${String(bytes[24])}, colour type ${String(colourType)}`,
    );
  }

  const idat = [];
  let sawEnd = false;
  let sawPalette = false;
  let sawTransparency = false;
  let offset = 8;
  while (offset < bytes.length) {
    if (sawEnd) throw new Error(`${name}: data after IEND`);
    if (offset + 12 > bytes.length) throw new Error(`${name}: truncated (chunk header cut off)`);
    const length = bytes.readUInt32BE(offset);
    const end = offset + 12 + length;
    if (end > bytes.length) throw new Error(`${name}: truncated (a chunk runs past the end)`);
    // The CRC covers the chunk type and its data.
    const typeAndData = bytes.subarray(offset + 4, offset + 8 + length);
    if (crc32(typeAndData) !== bytes.readUInt32BE(offset + 8 + length)) {
      throw new Error(`${name}: CRC mismatch in a ${typeAndData.toString('latin1', 0, 4)} chunk`);
    }
    const type = typeAndData.toString('latin1', 0, 4);
    if (type === 'IDAT') idat.push(bytes.subarray(offset + 8, offset + 8 + length));
    if (type === 'PLTE') sawPalette = true;
    if (type === 'tRNS') sawTransparency = true;
    if (type === 'IEND') sawEnd = true;
    offset = end;
  }
  if (!sawEnd) throw new Error(`${name}: truncated (no IEND chunk)`);
  if (idat.length === 0) throw new Error(`${name}: no IDAT data`);
  // A palette image is transparent only through its tRNS chunk; without it the
  // figure would be drawn on an opaque rectangle.
  if (colourType === 3 && (!sawPalette || !sawTransparency)) {
    throw new Error(`${name}: a palette PNG needs a PLTE and a tRNS chunk (transparency)`);
  }

  let raw;
  try {
    raw = inflateSync(Buffer.concat(idat));
  } catch (err) {
    throw new Error(`${name}: image data does not inflate`, { cause: err });
  }
  const stride = 1 + WIDTH * bytesPerPixel;
  if (raw.length !== stride * HEIGHT) {
    throw new Error(
      `${name}: image data holds ${String(raw.length)} bytes, expected ${String(stride * HEIGHT)}`,
    );
  }
  for (let row = 0; row < HEIGHT; row += 1) {
    if (raw[row * stride] > 4)
      throw new Error(`${name}: scanline ${String(row)} has a bad filter byte`);
  }
}

/** The figure's alpha, blurred, painted black and padded, drawn at `width` px wide. */
export function shadowPng(figure, width) {
  const height = (width * HEIGHT) / WIDTH;
  const canvasWidth = width + 2 * PAD;
  const canvasHeight = height + 2 * PAD;
  const href = `data:image/png;base64,${figure.toString('base64')}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${String(canvasWidth)}" height="${String(canvasHeight)}" viewBox="0 0 ${String(canvasWidth)} ${String(canvasHeight)}">
<defs><filter id="s" filterUnits="userSpaceOnUse" x="0" y="0" width="${String(canvasWidth)}" height="${String(canvasHeight)}" color-interpolation-filters="sRGB">
<feColorMatrix type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"/>
<feGaussianBlur stdDeviation="${String(STD_DEVIATION)}"/>
</filter></defs>
<image x="${String(PAD)}" y="${String(PAD)}" width="${String(width)}" height="${String(height)}" preserveAspectRatio="none" href="${href}" xlink:href="${href}" filter="url(#s)"/>
</svg>`;
  return new Resvg(svg, { fitTo: { mode: 'original' }, font: { loadSystemFonts: false } })
    .render()
    .asPng();
}

function readIndex(indexPath) {
  const parsed = JSON.parse(readFileSync(indexPath, 'utf8'));
  if (!Array.isArray(parsed.figures)) throw new Error(`${indexPath}: "figures" must be an array`);
  return parsed;
}

/**
 * Validates every input, then writes. Returns the names added and the names
 * that were already listed with the same hash. Throws, writing nothing, on any
 * problem.
 */
export function importFigures({ figuresDir, inputs }) {
  const indexPath = join(figuresDir, 'index.json');
  const index = readIndex(indexPath);
  const listed = new Map(index.figures.map((entry) => [entry.file, entry]));

  const incoming = new Map();
  for (const path of inputs) {
    const name = basename(path);
    if (!NAME.test(name)) {
      throw new Error(`${name}: the name must be letters, digits, "-" or "_", then .png`);
    }
    const bytes = readFileSync(path);
    validatePng(bytes, name);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const seen = incoming.get(name);
    if (seen === undefined) incoming.set(name, { bytes, sha256 });
    else if (seen.sha256 !== sha256)
      throw new Error(`${name}: given twice with different contents`);
  }

  const added = [];
  const skipped = [];
  for (const name of [...incoming.keys()].sort()) {
    const entry = listed.get(name);
    if (entry !== undefined) {
      if (entry.sha256 !== incoming.get(name).sha256) {
        throw new Error(
          `${name}: listed in the index with another sha256; figures are never replaced`,
        );
      }
      skipped.push(name);
      continue;
    }
    if (existsSync(join(figuresDir, name))) {
      throw new Error(`${name}: already in ${figuresDir} but not in the index; move it away first`);
    }
    added.push(name);
  }

  // Shadows are made before anything is written, so a resvg failure leaves no half import.
  const prepared = added.map((name) => {
    const { bytes, sha256 } = incoming.get(name);
    return {
      name,
      sha256,
      bytes,
      shadow512: shadowPng(bytes, 512),
      shadow352: shadowPng(bytes, 352),
    };
  });

  for (const item of prepared) {
    const shadow512 = join(figuresDir, 'shadow-512');
    const shadow352 = join(figuresDir, 'shadow-352');
    mkdirSync(shadow512, { recursive: true });
    mkdirSync(shadow352, { recursive: true });
    writeFileSync(join(figuresDir, item.name), item.bytes);
    writeFileSync(join(shadow512, item.name), item.shadow512);
    writeFileSync(join(shadow352, item.name), item.shadow352);
  }
  if (prepared.length > 0) {
    for (const item of prepared) index.figures.push({ file: item.name, sha256: item.sha256 });
    writeFileSync(indexPath, `${JSON.stringify(index, null, 2)}\n`);
  }
  return { added, skipped };
}

/** The PNG paths the arguments name: a directory gives its PNG files, sorted. */
/** The directory relative paths are taken from: where `pnpm` was started, not the package folder. */
function startDir() {
  return process.env.INIT_CWD ?? process.cwd();
}

export function collectInputs(args) {
  const paths = [];
  for (const arg of args) {
    const path = resolve(startDir(), arg);
    if (!existsSync(path)) throw new Error(`no such file or directory: ${arg}`);
    if (statSync(path).isDirectory()) {
      // Only lower-case .png files are taken; other files in a folder are ignored.
      for (const entry of readdirSync(path).sort()) {
        if (entry.endsWith('.png')) paths.push(join(path, entry));
      }
    } else {
      paths.push(path);
    }
  }
  return paths;
}

async function main(argv) {
  let figuresDir = DEFAULT_DIR;
  const args = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--figures-dir') {
      if (argv[i + 1] === undefined) {
        console.error('figures:import: --figures-dir needs a directory');
        return 2;
      }
      figuresDir = resolve(startDir(), argv[i + 1]);
      i += 1;
    } else {
      args.push(argv[i]);
    }
  }
  if (args.length === 0) {
    console.error('usage: figures:import [--figures-dir <dir>] <dir-or-png>...');
    return 2;
  }
  try {
    const inputs = collectInputs(args);
    if (inputs.length === 0) throw new Error('no PNG files given');
    const { added, skipped } = importFigures({ figuresDir, inputs });
    for (const name of skipped) console.log(`already imported: ${name}`);
    for (const name of added) console.log(`added: ${name}`);
    console.log(`${String(added.length)} added, ${String(skipped.length)} already imported`);
    return 0;
  } catch (err) {
    console.error(`figures:import: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }
}

if (
  process.argv[1] !== undefined &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  process.exitCode = await main(process.argv.slice(2));
}
