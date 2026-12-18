# @platform/render

The shared image renderer for bots (D-54). Satori turns an element tree into SVG, resvg turns the SVG into PNG. It came out of `bots/pago/src/render`, and `bots/bebu` draws with it too.

The package holds the engine and nothing bot-specific. Each bot brings its own tokens, components, fonts and glyph table. It is built with `pnpm --filter @platform/render build` and consumed through `dist/`.

## API

| Export                                                     | What it does                                                                                                 |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `h`, `Node`, `Style`, `Child`                              | Element factory. Plain objects with the shape of a React element, so no JSX and no React.                    |
| `renderSvg(tree, size, fonts)`                             | Satori to an SVG string.                                                                                     |
| `rasterise(svg, { keepPixels?, scale? })`                  | resvg to a PNG. `scale` 1 (default) draws at the SVG size; above 1 it zooms.                                 |
| `renderPng(tree, size, fonts, { scale? })`                 | Both steps, with the Satori and resvg timings.                                                               |
| `setStyleErrorHandler(fn)`                                 | Where Satori's dropped style declarations go.                                                                |
| `RenderQueue`, `QueueFullError`                            | Serial render queue with a bounded waiting line.                                                             |
| `loadFonts(specs)`, `FontSpec`                             | Reads each `{ name, weight, url }` once and returns the same frozen array every time.                        |
| `warmRenderer(logger, fonts, tree?)`, `RenderLog`          | Start-up self-render: one tile, PNG signature checked, `renderer ready` logged.                              |
| `readFont`, `coveredRanges`, `advanceFractions`, `FontMap` | TrueType cmap and advance reader. Pure: takes bytes, never a path.                                           |
| `graphemes`, `createGlyphFilter(covered)`                  | Grapheme split, and a filter built from a bot's coverage table.                                              |
| `generateGlyphTable(fonts)`                                | The text of a bot's `glyphs.generated.ts` (coverage ranges and digit, dot, comma, minus and space advances). |

Fonts are an argument everywhere. Satori caches each font by its Buffer, so a bot loads its fonts once and passes that same array to every render.

## Rules every consumer keeps (D-49)

1. No blur: no `filter`, no `boxShadow` with a blur radius, no `<filter>` in the SVG.
2. Renders run one at a time through `RenderQueue`. Each render is followed by `gc()` and a turn of the event loop, so the bot must start with `node --expose-gc`.
3. Fonts are in the image: Satori converts text to paths, and resvg runs with `loadSystemFonts: false`.
4. No network at render time: Satori gets no URL, and every `<img>` is a `data:` URI the bot fetched itself, with a timeout.

## Dependencies

`satori` and `@resvg/resvg-js` are pinned exactly, and only this package depends on them. Upgrading either one needs the consuming bot's outline snapshots reviewed.
