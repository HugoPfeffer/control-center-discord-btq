# Fonts

The three font files pago's images are drawn with (`src/render/fonts.ts` names them; `loadFonts` in `@platform/render` reads them). The renderer reads them from here and nothing else: Satori gets no URL and resvg loads no system fonts.

| File                                          | Family, weight      | Used for                                                                           |
| --------------------------------------------- | ------------------- | ---------------------------------------------------------------------------------- |
| `SairaCondensed/SairaCondensed-Bold.ttf`      | Saira Condensed 700 | `member-name`, `row-name`, `row-count`                                             |
| `SairaCondensed/SairaCondensed-ExtraBold.ttf` | Saira Condensed 800 | `total`, `badge-numeral`, `ranking-title`, `row-total`, `position`, medal numerals |
| `Barlow/Barlow-Bold.ttf`                      | Barlow 700          | `label`, `day-letter`                                                              |

## Source

[google/fonts](https://github.com/google/fonts) at commit `1179807583d55291a13604e30b6affd988d08bb4` (2026-12-07), folders `ofl/sairacondensed/` and `ofl/barlow/`. Each family folder here carries the `OFL.txt` from the same commit. Both families are under the SIL Open Font License 1.1, which allows bundling them with the licence text.

| File                                          | SHA-256                                                            |
| --------------------------------------------- | ------------------------------------------------------------------ |
| `SairaCondensed/SairaCondensed-Bold.ttf`      | `560297e4bccfb8c6e643095e716b5ea2ea9d7289801ddd79ab901698ffb0dee6` |
| `SairaCondensed/SairaCondensed-ExtraBold.ttf` | `8821cabbc8bb3b0727be0a82d192c96baadbaf608012aff557eaaced1897ae84` |
| `SairaCondensed/OFL.txt`                      | `0e2ccc5da1dd979f08ba82bca2fb61592506a1e58d3cbfc26d904f0db71bd812` |
| `Barlow/Barlow-Bold.ttf`                      | `84e6a4d61e7c3e21f3c50ea6a4f7e5303a3467864c038be6ea3759bab8d547f9` |
| `Barlow/OFL.txt`                              | `186d750eb496a4c17a76385f82be6aea2ac1cf2de074a811d63786cf374ea73f` |

## Changing a font

Replace the file, update the table above, then regenerate the glyph coverage and digit advances and commit the result:

```sh
pnpm --filter @platform/bot-pago build
pnpm --filter @platform/bot-pago glyphs
```

`test/glyphs.test.ts` fails until `src/render/glyphs.generated.ts` matches the files here.
