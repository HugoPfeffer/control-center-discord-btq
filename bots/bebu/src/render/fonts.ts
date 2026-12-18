/**
 * The six faces of the Botequeiros type system. The loading and the frozen
 * array identity come from @platform/render; this module only names the faces.
 * The files are the google/fonts TTFs in assets/fonts (see assets/fonts/README.md).
 */
import { loadFonts, type Font, type FontSpec } from '@platform/render';

const SPECS: readonly FontSpec[] = [
  {
    name: 'Barlow',
    weight: 500,
    url: new URL('../../assets/fonts/Barlow/Barlow-Medium.ttf', import.meta.url),
  },
  {
    name: 'Barlow',
    weight: 600,
    url: new URL('../../assets/fonts/Barlow/Barlow-SemiBold.ttf', import.meta.url),
  },
  {
    name: 'Barlow',
    weight: 700,
    url: new URL('../../assets/fonts/Barlow/Barlow-Bold.ttf', import.meta.url),
  },
  {
    name: 'Barlow Condensed',
    weight: 600,
    url: new URL(
      '../../assets/fonts/BarlowCondensed/BarlowCondensed-SemiBold.ttf',
      import.meta.url,
    ),
  },
  {
    name: 'Barlow Condensed',
    weight: 700,
    url: new URL('../../assets/fonts/BarlowCondensed/BarlowCondensed-Bold.ttf', import.meta.url),
  },
  {
    name: 'Barlow Condensed',
    weight: 800,
    url: new URL(
      '../../assets/fonts/BarlowCondensed/BarlowCondensed-ExtraBold.ttf',
      import.meta.url,
    ),
  },
];

/** Read once per process, on first use (see loadFonts). */
export function getFonts(): readonly Font[] {
  return loadFonts(SPECS);
}
