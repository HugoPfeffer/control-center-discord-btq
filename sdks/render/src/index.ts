/**
 * @platform/render: the shared image renderer for bots (D-54). Satori turns an
 * element tree into SVG, resvg turns the SVG into PNG. Fonts are passed in,
 * never bundled, and nothing is read from the network or the disk while a
 * render runs.
 */
export { h, type Child, type Node, type Style } from './h.js';
export {
  rasterise,
  renderPng,
  renderSvg,
  setStyleErrorHandler,
  type RasteriseOptions,
  type Raster,
  type RenderOptions,
  type RenderResult,
  type Size,
} from './render.js';
export { QueueFullError, RenderQueue } from './queue.js';
export {
  advanceFractions,
  coveredRanges,
  readFont,
  type FontAdvanceFractions,
  type FontMap,
} from './cmap.js';
export { createGlyphFilter, graphemes, type GlyphFilter } from './text.js';
export { loadFonts, type FontSpec } from './fonts.js';
export { defaultWarmElement, warmRenderer, type RenderLog } from './warm.js';
export { generateGlyphTable, type FontSource } from './glyph-table.js';
export type { Font } from 'satori';
