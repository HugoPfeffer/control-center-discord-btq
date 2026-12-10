/**
 * The operator-imported figures (docs/14-pago-images-plan.md section 2.9, D-50).
 * `assets/figures/index.json` is a frozen, append-only list; each PNG has two
 * shadows baked offline by scripts/import-figures.mjs. Nothing is blurred here.
 * Read at first use, like the fonts, so a broken index stops the bot from
 * warmRenderer, not at import.
 */
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type FigureArt } from './figure-pick.js';
import { SHADOW_PAD } from './primitives/Figure.js';

export { fnv1a32, figurePick, type FigureArt } from './figure-pick.js';

/** The figures directory, resolved from this file as fonts.ts resolves its own. */
export const FIGURES_DIR = new URL('../../assets/figures/', import.meta.url);

const FILE_PATTERN = /^[A-Za-z0-9_-]+\.png$/;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;

let defaultIndex: readonly string[] | null = null;
const artCache = new Map<string, FigureArt>();

function indexError(message: string): Error {
  return new Error(`figure index: ${message}`);
}

/** The file names of the index, in order. Throws when an entry is malformed or its files are missing or altered. */
export function loadFigureIndex(dir: URL = FIGURES_DIR): readonly string[] {
  const isDefault = dir.href === FIGURES_DIR.href;
  if (isDefault && defaultIndex !== null) return defaultIndex;
  const files = readIndex(dir);
  if (isDefault) defaultIndex = files;
  return files;
}

function readIndex(dir: URL): string[] {
  const indexPath = new URL('index.json', dir);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(indexPath, 'utf8'));
  } catch (err) {
    throw indexError(`cannot read ${fileURLToPath(indexPath)}: ${String(err)}`);
  }
  const entries =
    typeof parsed === 'object' && parsed !== null && 'figures' in parsed
      ? parsed.figures
      : undefined;
  if (!Array.isArray(entries)) throw indexError('"figures" must be an array');

  const seen = new Set<string>();
  const files: string[] = [];
  for (const entry of entries as unknown[]) {
    const { file, sha256 } = (entry ?? {}) as { file?: unknown; sha256?: unknown };
    if (typeof file !== 'string' || !FILE_PATTERN.test(file)) {
      throw indexError(`entry has a bad file name: ${JSON.stringify(file)}`);
    }
    if (typeof sha256 !== 'string' || !SHA256_PATTERN.test(sha256)) {
      throw indexError(`${file} has a bad sha256`);
    }
    if (seen.has(file)) throw indexError(`${file} is listed twice`);
    seen.add(file);

    const png = new URL(file, dir);
    if (!existsSync(png)) throw indexError(`${file} is listed but missing`);
    const digest = createHash('sha256').update(readFileSync(png)).digest('hex');
    if (digest !== sha256) throw indexError(`${file} does not match its sha256`);
    for (const width of [512, 352] as const) {
      const shadow = shadowUrl(dir, width, file);
      if (!existsSync(shadow)) {
        throw indexError(`${fileURLToPath(shadow)} is missing; run figures:import`);
      }
      // A shadow padded with another SHADOW_PAD would draw stretched, with no other error.
      const expected = shadowSize(width);
      const actual = pngSize(readFileSync(shadow), fileURLToPath(shadow));
      if (actual.width !== expected.width || actual.height !== expected.height) {
        throw indexError(
          `${fileURLToPath(shadow)} is ${String(actual.width)} x ${String(actual.height)}, expected ${String(expected.width)} x ${String(expected.height)}; run figures:import again`,
        );
      }
    }
    files.push(file);
  }
  return files;
}

const PNG_SIGNATURE_BYTES = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** The IHDR size of a PNG. Throws when the bytes are not a PNG. */
function pngSize(bytes: Buffer, name: string): { width: number; height: number } {
  if (bytes.length < 24 || !PNG_SIGNATURE_BYTES.every((b, i) => bytes[i] === b)) {
    throw indexError(`${name} is not a PNG`);
  }
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** The size of a baked shadow: the figure's size plus SHADOW_PAD on each side (figure 512 × 384 or 352 × 264). */
function shadowSize(width: 512 | 352): { width: number; height: number } {
  const height = (width * 3) / 4;
  return { width: width + 2 * SHADOW_PAD, height: height + 2 * SHADOW_PAD };
}

/** `shadow-512/<file>` or `shadow-352/<file>` under the figures directory. */
export function shadowUrl(dir: URL, width: 512 | 352, file: string): URL {
  return new URL(`shadow-${String(width)}/${file}`, dir);
}

const dataUri = (path: URL): string =>
  `data:image/png;base64,${readFileSync(path).toString('base64')}`;

/** The PNG and both shadows of one listed figure, read once and cached. */
export function figureArt(file: string, dir: URL = FIGURES_DIR): FigureArt {
  if (!FILE_PATTERN.test(file)) throw new Error(`figure name refused: ${file}`);
  const key = `${dir.href}|${file}`;
  const cached = artCache.get(key);
  if (cached !== undefined) return cached;
  const art: FigureArt = {
    figure: dataUri(new URL(file, dir)),
    shadow512: dataUri(shadowUrl(dir, 512, file)),
    shadow352: dataUri(shadowUrl(dir, 352, file)),
  };
  artCache.set(key, art);
  return art;
}
