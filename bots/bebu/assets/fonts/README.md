# Fonts

The Botequeiros type system: Barlow and Barlow Condensed, six faces. They are
loaded once by `src/render/fonts.ts` (through `@platform/render`'s `loadFonts`)
and drawn by Satori. No image reads a font from the network.

| Family           | Weight | File                                            | SHA-256                                                            |
| ---------------- | ------ | ----------------------------------------------- | ------------------------------------------------------------------ |
| Barlow           | 500    | `Barlow/Barlow-Medium.ttf`                      | `f8906f762cb73dca441da034bc363b2d8e2e68bc10d5c05e58717646c20cc4b4` |
| Barlow           | 600    | `Barlow/Barlow-SemiBold.ttf`                    | `86577cb32f8abe3673db53ca0f4221e6856751a4f6730c867e00f720f8bb1fc5` |
| Barlow           | 700    | `Barlow/Barlow-Bold.ttf`                        | `84e6a4d61e7c3e21f3c50ea6a4f7e5303a3467864c038be6ea3759bab8d547f9` |
| Barlow Condensed | 600    | `BarlowCondensed/BarlowCondensed-SemiBold.ttf`  | `7b619d14bc2327509a9ef32b0890f709626f7ecc9ff61191c2a4314c5499d2d9` |
| Barlow Condensed | 700    | `BarlowCondensed/BarlowCondensed-Bold.ttf`      | `e476562ec9c1e16cf16475895b511f08c804f438cc9a9f80a44ea50a0eeb5b65` |
| Barlow Condensed | 800    | `BarlowCondensed/BarlowCondensed-ExtraBold.ttf` | `724c9c25952d5f4a2d87185d9767aa006144c5f0d944dc05bf7d5d603551c260` |

Source: google/fonts at commit `1179807583d55291a13604e30b6affd988d08bb4`
(the Botequeiros design system ships the same faces as WOFF2 in `fonts/`; the
TTFs are the ones Satori reads). Licence: SIL Open Font License 1.1, in
`Barlow/OFL.txt` and `BarlowCondensed/OFL.txt`.

The glyph table `src/render/glyphs.generated.ts` is generated from these files by
`pnpm --filter @platform/bot-bebu glyphs`. Regenerate it when a face changes.
