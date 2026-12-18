/**
 * Width of a label (Barlow 700, 0.08em tracking) measured from the advance
 * widths of the font file the renderer ships, so it cannot drift from what
 * Satori draws. Used to size the Stat so the banner's name column keeps its
 * floor (docs/14-pago-images-plan.md, section 2.9).
 */
import { readFont, type FontMap } from '@platform/render';
import { getFonts } from '../fonts.js';

/** CSS letter-spacing of every label: 0.08em. */
const TRACKING_EM = 0.08;

let barlow: FontMap | null = null;

function barlowFont(): FontMap {
  if (barlow === null) {
    const entry = getFonts().find((font) => font.name === 'Barlow' && font.weight === 700);
    if (entry === undefined) throw new Error('Barlow 700 is not among the loaded fonts');
    barlow = readFont(new Uint8Array(entry.data));
  }
  return barlow;
}

/** Rendered width in px of a label at `fontSize`, tracking included after every character. */
export function labelWidth(text: string, fontSize: number): number {
  const font = barlowFont();
  let em = 0;
  for (const ch of text)
    em += font.advance(ch.codePointAt(0) ?? 0x20) / font.unitsPerEm + TRACKING_EM;
  return Math.ceil(em * fontSize);
}
