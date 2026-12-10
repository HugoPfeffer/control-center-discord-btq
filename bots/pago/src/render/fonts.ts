/**
 * The three fonts the Pago canvases use, read once per process. Satori caches
 * parsed fonts by Buffer identity, so handing it new Buffers on every render
 * would grow memory (docs/14-pago-images-plan.md, section 2.3).
 */
import { readFileSync } from 'node:fs';
import type { Font } from 'satori';

let fonts: Font[] | null = null;

/**
 * Reads the font files on first use, not at import: a missing file then
 * throws inside warmRenderer, where start() can report it, instead of
 * killing the process before the protocol server runs.
 */
export function getFonts(): Font[] {
  if (fonts === null) {
    const loaded: Font[] = [
      {
        name: 'Saira Condensed',
        data: readFileSync(
          new URL('../../assets/fonts/SairaCondensed/SairaCondensed-Bold.ttf', import.meta.url),
        ),
        weight: 700,
        style: 'normal',
      },
      {
        name: 'Saira Condensed',
        data: readFileSync(
          new URL(
            '../../assets/fonts/SairaCondensed/SairaCondensed-ExtraBold.ttf',
            import.meta.url,
          ),
        ),
        weight: 800,
        style: 'normal',
      },
      {
        name: 'Barlow',
        data: readFileSync(new URL('../../assets/fonts/Barlow/Barlow-Bold.ttf', import.meta.url)),
        weight: 700,
        style: 'normal',
      },
    ];
    // Frozen so no caller can swap an entry out from under Satori's cache.
    Object.freeze(loaded);
    fonts = loaded;
  }
  return fonts;
}
