/**
 * The three fonts the Pago canvases use. The loading and the frozen array
 * identity come from @platform/render; this module only names the faces.
 */
import { loadFonts, type Font, type FontSpec } from '@platform/render';

const SPECS: readonly FontSpec[] = [
  {
    name: 'Saira Condensed',
    weight: 700,
    url: new URL('../../assets/fonts/SairaCondensed/SairaCondensed-Bold.ttf', import.meta.url),
  },
  {
    name: 'Saira Condensed',
    weight: 800,
    url: new URL('../../assets/fonts/SairaCondensed/SairaCondensed-ExtraBold.ttf', import.meta.url),
  },
  {
    name: 'Barlow',
    weight: 700,
    url: new URL('../../assets/fonts/Barlow/Barlow-Bold.ttf', import.meta.url),
  },
];

/** Read once per process, on first use (see loadFonts). */
export function getFonts(): readonly Font[] {
  return loadFonts(SPECS);
}
