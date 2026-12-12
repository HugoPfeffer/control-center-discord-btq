# Pago images plan

Last updated 2026-12-10. Status: P2 to P5 implemented on branch `feat/pago-images` (one commit each); the figure variants (D-50) implemented on top of them, with an empty figure set until the operator imports one; P6 production verification not started. Owner: Hugo.

## Summary

pago gains two member commands, `/stats` and `/ranking`. Each answers with a PNG rendered on the spot from the database and the guild's configuration: `/stats` draws the caller's profile banner, `/ranking` draws the season's ranking table. The images follow the Pago Profile design system. They are built as Satori element trees, turned into SVG by Satori, and rasterised to PNG by resvg, inside the pago container, with no network access at render time.

`/pago` does not change, its error path included. Embeds stay for three named cases only (section 3). Nothing changes in `platform/protocol`, the SDKs, the control plane or the dashboard code, so `contractVersion` stays `1` and root rule 7 has no Python gap to record. pago gains no direct `discord.js` dependency. The new runtime knobs are four guild-scoped config fields.

Work is split into six milestones (section 7). The first three change nothing a member sees; the fifth ships the commands as pago 0.5.0.

**The visual spec** is the Pago Profile design system, live at <https://claude.ai/artifact/JhzUYigCeKTcV7LEyZtwRS>. It is still being edited. This plan quotes it as read on 2026-12-10 (its `lastChange.at` was `2026-12-10T15:38:01Z`, "Stat: the delta chip (+1 HOJE) removed."). `tokens.json` carries `"version": 1`, which did not move when the system changed, so the version is not a usable marker. Every milestone that draws or writes design-system copy (P2, P3, P4, P5) re-reads it before writing code, and `bots/pago/src/render/tokens.ts` records the `lastChange.at` it was transcribed from and the SHA-256 of `tokens.json`, `README.md`, `components/bundle.js` and `components/bundle.css` as read. Where this plan and the live design system disagree on a visual detail, the design system wins. Where they disagree on behaviour (what is sent, when, to whom, as what), this plan and D-49 win until a new decision says otherwise. The design system's own behaviour rules that D-49 overrides are listed in section 2.9.

The measurements quoted below come from spikes run on 2026-12-10 against satori 0.64.3 and @resvg/resvg-js 2.6.2, on the desktop (glibc, Node 26.14) and in `node:26-alpine` (musl, Node 26.15), with and without `--memory=256m --cpus=0.5`. They are research results, not production numbers. Anything not verified is marked **unverified**.

## Decisions

The operator accepted these on 2026-12-10. They are recorded as **D-49** in `docs/09-decision-log.md` (draft text in appendix A). This plan cites them as D-49 (n).

1. `/pago`'s reply is unchanged: text plus the operator-configured embed. A banner option on `/pago` may come later.
2. Embeds remain only for: `/pago`'s configured embed (D-43); the render-failure fallback for `/stats` and `/ranking` (pt-BR text plus `buildRankingEmbed`, via `editReply`, never a rethrow); the fallback when the PNG exceeds the interaction's attachment size limit or the bot lacks Attach Files. Guard replies (no guild, no database, `config.version` null, cooldown) are ephemeral plain text.
3. Delivery is a bare PNG attachment with a pt-BR alt-text `description` (at most 1024 characters) plus one short content line, with `allowedMentions: { parse: [] }`.
4. Both commands are public by default. Guild booleans `statsEphemeral` and `rankingEphemeral` (default `false`) make them private. Visibility is decided before `deferReply`.
5. The ranking image draws `min(rankingSize, 10)` rows, then `E MAIS N PARTICIPANTES`. `rankingSize` and its maximum are unchanged and still govern the text ranking.
6. A caller ranked below the drawn rows gets no extra row; the content line states their position.
7. Figures: amended by D-50. Figures ship behind the guild boolean `showFigure` (default `true`), imported by the operator into a frozen, append-only list; `FNV-1a(userId) % N` picks a member's figure, the season leader's appears on `/ranking`, and shadows are pre-baked into the PNGs. An empty list draws no figure.
8. Guild enum `imageTheme`: `["night","day"]`, default `night`.
9. All three achievement shapes are built. Target (check-in count) and diamond (best streak in the season) are wired in v1. Shield (past-season podium) is deferred to v1.1 because past podiums would be recomputed with current adjustments (OD-22).
10. Render code lives in `bots/pago/src/render/`, written with a small `h()` element factory, no `.tsx`.
11. Glyph fallback: no network at render time. Strip graphemes outside the fonts' character maps, using a codepoint set generated at dev time and committed; then the username; then `MEMBRO`.
12. Caching: no PNG cache. Fonts load once at module level. Avatar bytes sit in a small LRU keyed by URL. Names are fetched fresh on every call.
13. Cooldown: guild field `imageCooldownSeconds` (0 to 300, default 10), keyed `guild:user:command`, checked before the defer, answered ephemerally with `<t:…:R>`. One in-flight `/ranking` per guild is shared.
14. No Control Center image preview in v1 (D-45 passed over a render endpoint; root rule 3).
15. `/stats` and `/ranking` refuse while `config.version` is null, with the same guard as `/pago`.
16. The week strip is the rolling last 7 days ending today (7 cells).
17. The streak label shows the current streak; the diamond uses the best streak in the season.
18. Departed members stay in `/ranking`: `client.users.fetch` for `globalName ?? username`, the default avatar by `(BigInt(id) >> 22n) % 6n`, then the label `EX-MEMBRO`.
19. Medals are always drawn on images, whatever `showMedals` says. That toggle is about emoji in text.
20. `emptyRankingText` on a canvas is uppercased, with emoji and a trailing full stop stripped, drawn as a wrapping label.
21. Memory: keep `mem_limit: 256m`. Run `node --expose-gc` and call `gc()` after each serialised render. No blur anywhere (no `filter: drop-shadow`, no blurred `box-shadow`); the panel shadow is a gradient strip. Measure `docker stats` after deploy.
22. The embed colour default is unchanged. The operator may set `#ee0000` in the Control Center.
23. "Real time" means rendered fresh per invocation. Posted images are never edited afterwards. A self-updating ranking message is out of scope.

How this plan reads two of them:

- D-49 (13), "one in-flight `/ranking` per guild is shared": concurrent `/ranking` calls in a guild share their in-flight member lookups, and share one render when their images would be identical. Each call still reads totals itself, so sharing never makes an image older than the command (section 6.3).
- D-49 (18): a departed member's name comes from `client.users.fetch`, the avatar is always the default avatar, and `EX-MEMBRO` replaces the name when the user cannot be fetched.

## 1. Rendering-stack requirements

### 1.1 Assets the bot needs

| Asset              | Command           | Canvas                                                                     | What it shows                                                                                                                          | Design-system component     |
| ------------------ | ----------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| Profile banner     | `/stats`          | 960 × 416, RGBA                                                            | Caller's avatar and medal, name, position, season, check-ins and points, the last seven days, current streak, up to three achievements | `ProfileBanner` (no figure) |
| Ranking table      | `/ranking`        | 960 × H, H from the row count (section 2.10), RGBA, top 112 px transparent | Season title, up to 10 rows of position, avatar, name, check-ins, points, the caller's row picked out, `E MAIS N PARTICIPANTES`        | `RankingTable` (no figure)  |
| Achievement badges | inside the banner | 96 px                                                                      | Target (check-ins) and diamond (best streak) in v1; shield built, not wired                                                            | `AchievementBadge`          |
| Medals and chips   | inside both       | 72 (banner), 56 (rows)                                                     | Podium position as a drawn gold, silver or bronze disc; `#N` chip or numeral from 4th down                                             | `RankMedal`                 |

Not in v1: `ProfileBadge` (the 256 px thumbnail, no command needs it), the `Cover` (a design-system preview page, not a member-facing image).

### 1.2 Why a rendering pipeline and not embeds

An embed is text in a fixed frame. What these two images need is outside it:

| Need                                                          | Embed                                                                                  | Rendered PNG                                                               |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Ten members' avatars                                          | One thumbnail and one author icon per embed                                            | One drawn per row                                                          |
| Aligned number columns                                        | Inline fields wrap differently on desktop and mobile; description text is proportional | Fixed 136 px columns; each number one proportional text run, right-aligned |
| Medals, badges, split-flap numerals, the notch, the crosshair | Emoji only, drawn differently on every client                                          | Shapes drawn from the design system's tokens                               |
| Brand type (Saira Condensed, Barlow)                          | Client font only                                                                       | Fonts shipped in the container                                             |
| One colour system across both themes                          | A side bar colour                                                                      | Full token set, `night` or `day` per guild                                 |
| Current data                                                  | Current, but plain                                                                     | Current: drawn from the database at the moment of the command              |

The images are worth building only if they are current. A PNG prepared in advance, or served from a cache with a time-to-live, would show a stale total after a `/pago`. So the pipeline runs inside the bot, on each invocation, from the same `buildRanking` and `rank` the text ranking uses (pago invariants 10 and 11). That is the core justification, and it is also the main cost: CPU and memory on a 256 MB container, on every call.

What the images cost and how each cost is handled:

- **CPU and memory per call.** Satori plus resvg without blur, with resvg's synchronous call: banner about 90 ms, ranking about 159 ms end to end at 0.5 CPU and 256 MB (musl spike). Peak RSS 148 MB with `gc()` and an event-loop turn after each render (127 MB for rankings alone). resvg's `renderAsync` was measured too and is not used: every libuv thread that has rendered keeps about 35 MB, so the same loop peaked at 210 MB with the default pool of four threads, and `gc()` barely helped (section 2.8). With the design system's blurred shadows the ranking's raster step took 1133 ms and a benchmark was OOM-killed at 256 MB. Hence no blur (D-49 (21)).
- **Image size.** About 31 to 38.5 MB of `node_modules` (satori ships several builds) plus about 0.3 MB of fonts.
- **Accessibility.** An image hides its text from screen readers. A plain attachment carries a `description` (alt text, up to 1024 characters); an embed image does not. Every image goes out with a pt-BR alt text and a content line, so nothing appears only in the image (design-system README, "What the images are for").

### 1.3 Constraints

| Constraint                                                                                                                                                                                  | Source                                                                                                                                                                                                                                              | Consequence                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Initial response within 3 s; token valid 15 min                                                                                                                                             | Discord interactions docs                                                                                                                                                                                                                           | Guards and cooldown answer directly; everything else after `deferReply()`                                                                                                                                                                                              |
| Ephemeral state is fixed at the defer                                                                                                                                                       | Discord interactions docs                                                                                                                                                                                                                           | Read `statsEphemeral` or `rankingEphemeral` before `deferReply`                                                                                                                                                                                                        |
| SDK error path sends a public English "Something went wrong." after a public defer                                                                                                          | `sdks/typescript/src/interactions.ts:37-48`; Discord ignores the ephemeral flag on that follow-up                                                                                                                                                   | Handlers catch everything after the defer and end in their own `editReply`                                                                                                                                                                                             |
| Only the `Guilds` intent                                                                                                                                                                    | `bot.manifest.json`                                                                                                                                                                                                                                 | No member list. Names and avatars come from `GET /guilds/{g}/members/{u}` (no intent needed) one by one, and from the interaction payload for the caller                                                                                                               |
| pago depends only on `@platform/sdk`; `discord.js` is not hoisted, and the SDK re-exports builders, `PermissionFlagsBits`, `MessageFlags`, `ChannelType` and four types, but no error class | `bots/pago/package.json`; `sdks/typescript/src/index.ts:68-85`                                                                                                                                                                                      | pago imports nothing from `discord.js`. Discord errors are matched by their numeric `code`; member and guild types are derived from the SDK's `ChatInputCommandInteraction<'cached'>`, after `interaction.inCachedGuild()` (section 5.2). No SDK change                |
| `interaction.member` is `GuildMember \| APIInteractionGuildMember \| null` until narrowed                                                                                                   | `discord.js` 14.28.1 `typings/index.d.ts:2198, 1379`                                                                                                                                                                                                | Read `member.displayName` and `displayAvatarURL` only after `inCachedGuild()`                                                                                                                                                                                          |
| `/v1/health` within 1 s even while busy                                                                                                                                                     | `docs/02-bot-contract.md` section 2.1, contract check 4                                                                                                                                                                                             | No blur; the synchronous raster blocks the main thread for at most about 160 ms per render at 0.5 CPU; renders serialised                                                                                                                                              |
| `mem_limit: 256m`                                                                                                                                                                           | `deploy/compose.yaml:139`                                                                                                                                                                                                                           | `--expose-gc`; after each render `gc()` then `await setImmediate()`; one render at a time; synchronous resvg                                                                                                                                                           |
| Nothing written to disk inside the container                                                                                                                                                | contract section 3 "Logging". Not enforced: neither the contract runner (`platform/contract-tests/src/target.ts`) nor compose sets a read-only root filesystem; CI's `--read-only` runs replace the entry point with `deploy/test/discord-live.mjs` | Render to Buffers only; `loadSystemFonts: false`; a render test spies on `fs` writes (section 6.8)                                                                                                                                                                     |
| `linux/amd64`, `node:26-alpine`                                                                                                                                                             | `ci.yml:108`, `bots/pago/Dockerfile`                                                                                                                                                                                                                | The `@resvg/resvg-js-linux-x64-musl` prebuild. Verified to install with `pnpm install --frozen-lockfile --ignore-scripts` from a glibc-made lockfile, and to render after `pnpm deploy --prod`. arm64-musl is **unverified** and not needed while CI builds amd64 only |
| Files outside `package.json` `files` are not deployed                                                                                                                                       | verified with `pnpm deploy --prod`                                                                                                                                                                                                                  | Add `assets` to `files`                                                                                                                                                                                                                                                |
| `prettier --check .` covers generated `.ts` files; ESLint ignores `**/*.generated.ts`                                                                                                       | root `package.json` `format:check`, `.prettierignore`, `eslint.config.js`                                                                                                                                                                           | The glyph generator pipes its output through prettier, as `generate` does for `config.generated.ts`                                                                                                                                                                    |
| Logs are JSON on stdout; no names in logs                                                                                                                                                   | contract section 3, check 8                                                                                                                                                                                                                         | Never `console.log` in the render path; log ids and timings only                                                                                                                                                                                                       |
| No bot-specific dashboard code                                                                                                                                                              | root rule 3                                                                                                                                                                                                                                         | Visual settings are plain schema fields (`enum`, `boolean`, `integer`); no preview                                                                                                                                                                                     |
| Commands for members only                                                                                                                                                                   | root rule 12, pago invariant 1                                                                                                                                                                                                                      | No options, no permission gate                                                                                                                                                                                                                                         |
| Replies never ping                                                                                                                                                                          | pago invariant 12                                                                                                                                                                                                                                   | Every reply these commands send, guards and fallbacks included, sets `allowedMentions: { parse: [] }`                                                                                                                                                                  |
| `src/index.ts` has no unit tests                                                                                                                                                            | pago invariant 18                                                                                                                                                                                                                                   | Guards, cooldown and visibility live in `src/images.ts`, where they are tested; `index.ts` only maps command names to handlers                                                                                                                                         |

### 1.4 Edge cases

| Case                                                                                              | Handling                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Display name with emoji, CJK, Cyrillic, math letters (`𝓗𝓾𝓰𝓸`)                                     | Graphemes outside the three fonts' character maps are stripped (D-49 (11)). If nothing printable is left, the username goes through the same filter; then `MEMBRO`                                                                                     |
| Name longer than the column                                                                       | One line, ellipsis (`whiteSpace: nowrap`, `overflow: hidden`, `textOverflow: ellipsis` on its own element)                                                                                                                                             |
| Animated, WebP or AVIF avatar                                                                     | Always request `extension: 'png', forceStatic: true` (resvg 2.6.2 draws nothing for WebP, verified)                                                                                                                                                    |
| No avatar                                                                                         | Default avatar PNG from `cdn.discordapp.com/embed/avatars/{(BigInt(id) >> 22n) % 6n}.png`; if that fails, the initial-letter avatar                                                                                                                    |
| Avatar fetch slow or failing                                                                      | 1500 ms timeout per fetch, then the initial-letter avatar                                                                                                                                                                                              |
| Member left the guild                                                                             | REST 404, code 10007 (Unknown Member) → `interaction.client.users.fetch(id, { force: true })` for `globalName ?? username` and always the default avatar; on 10013 (Unknown User) or any failure there, `EX-MEMBRO` and the default avatar (D-49 (18)) |
| Member fetch times out or fails otherwise                                                         | `MEMBRO` and the initial-letter avatar. The member cache is never read: without the `GuildMembers` intent it is never kept current, and names are fetched fresh (D-49 (12))                                                                            |
| Guild not in the client's cache (`inCachedGuild()` false; not expected under the `Guilds` intent) | Caller from `interaction.user` (`globalName ?? username`, `interaction.user.displayAvatarURL(...)`); other rows through `interaction.client.users.fetch` only, so global names instead of nicknames; logged at `warn`                                  |
| Ties                                                                                              | Shared positions (1, 1, 3) from `rank()`, two golds and no silver                                                                                                                                                                                      |
| Negative total after an adjustment                                                                | Drawn `−3` (U+2212); text keeps `-3`                                                                                                                                                                                                                   |
| Member with adjustments only                                                                      | Listed by `buildRanking` with `checkins` 0                                                                                                                                                                                                             |
| Empty season                                                                                      | Ranking draws the empty label (D-49 (20)); banner shows total 0, no medal, no position label                                                                                                                                                           |
| Caller not ranked                                                                                 | Banner without medal and without `Nº NO RANKING`; `/ranking` has no `VOCÊ` row                                                                                                                                                                         |
| Caller ranked below the drawn rows                                                                | No extra row; content line says the position (D-49 (6))                                                                                                                                                                                                |
| `rankingSize` below 10                                                                            | Image draws `rankingSize` rows; the footer counts the rest                                                                                                                                                                                             |
| Points equal check-ins everywhere (`pointsPerCheckin` 1, no adjustments)                          | The check-ins column and the banner's secondary flap row are not drawn                                                                                                                                                                                 |
| `pointsPerCheckin` above 1 and labels left at `treino`/`treinos`                                  | The points word repeats the check-in word: the images print `PONTO`/`PONTOS` instead (`imagePointWord`, D-50). Alt text and replies keep the configured words                                                                                          |
| Large totals (a season at 100 points per check-in reaches `36.600`)                               | Numbers are not shrunk: a number wider than its 136 px column runs past the column's right edge, as the bundle's text does (section 2.10)                                                                                                              |
| `config.version` null                                                                             | Refuse, as `/pago` (D-49 (15))                                                                                                                                                                                                                         |
| Day boundary, `dayStartHour`, Lisbon DST                                                          | `today = dayKey(interaction.createdAt, timezone, dayStartHour)`, date-string arithmetic in UTC (pago invariant 3)                                                                                                                                      |
| Season 1000 and above                                                                             | Only the shield writes `T{season}`; deferred with the shield                                                                                                                                                                                           |
| Bot lacks Attach Files in the channel                                                             | Text fallback (D-49 (2)). Whether interaction replies need Attach Files is **unverified**; P6 check 7 settles it                                                                                                                                       |
| PNG above `interaction.attachmentSizeLimit`                                                       | Text fallback. Expected sizes are 60 to 140 KB against a 20 MiB default                                                                                                                                                                                |
| Burst of calls                                                                                    | Cooldown per member and command; shared in-flight member lookups and identical renders per guild; one render at a time; queue capped                                                                                                                   |
| Alt text with astral characters (emoji in names)                                                  | Clipped in UTF-16 code units, never splitting a surrogate pair (section 4.6)                                                                                                                                                                           |

## 2. Satori and resvg integration

### 2.1 Pipeline

```
store (read-only snapshot) ─┐
config (forGuild, once) ────┼─> pure model (src/profile.ts) ─> element tree (src/render/components/*)
Discord identities ─────────┘                                         │
  (names, avatar bytes)                                               ▼
                                     satori(tree, { width, height, fonts })   → SVG string  (main thread)
                                     new Resvg(svg, opts).render().asPng()    → PNG Buffer  (main thread, synchronous)
                                     globalThis.gc?.(); await setImmediate()  (queue, before the next job)
                                                                      │
                                                                      ▼
                            editReply({ content, files: [{ attachment, name, description }], allowedMentions })
```

The model functions take no Discord or Postgres types. The element builders take a model plus a theme and return a tree. `render.ts` is the only module that imports `satori` and `@resvg/resvg-js`.

### 2.2 Dependencies

Added to `bots/pago/package.json` `dependencies`, exact versions, no caret:

| Package           | Version  | Licence | Why this version, why pinned                                                                                                                                                                                                                                         |
| ----------------- | -------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `satori`          | `0.64.3` | MPL-2.0 | Published 2026-12-01; 12 releases in 7 weeks. It renders `calc(%)` inside `clip-path` although its README says percentages in `calc()` are ignored there, so behaviour can change between patches. The SVG outline snapshot (section 6.8) shows any drift on upgrade |
| `@resvg/resvg-js` | `2.6.2`  | MPL-2.0 | Latest stable (2024-03-26); `next` is an alpha. Ships the `linux-x64-musl` optional prebuild with no install script, so the Dockerfile's `--ignore-scripts` is fine                                                                                                  |

Both are used unmodified. Upgrades go through a PR whose diff includes the outline snapshot update and a sample render compared by eye. `sharp` and `@resvg/resvg-wasm` were measured as alternatives and are not used: wasm is about 3 times slower and stays the fallback if native memory misbehaves (section 6.2).

No `discord.js` dependency is added (section 1.3).

No React and no `@types/react` dependency in pago. satori's `.d.ts` imports `ReactNode` from `react`; in this workspace that resolves to the `@types/react` 19 that pnpm hoists into `node_modules/.pnpm/node_modules` for the dashboard, not to `any`. A plain `{ type, props }` object is then not a `ReactNode` and `tsc` fails (TS2345, reproduced with the repository's `tsc`, NodeNext, strict). The element factory therefore returns `{ type, key: null, props }`, which is structurally a `ReactElement` and compiles (section 2.4).

### 2.3 Fonts

Three files, shipped in the image:

| File                                                       | Family, weight      | Used for                                                                           |
| ---------------------------------------------------------- | ------------------- | ---------------------------------------------------------------------------------- |
| `assets/fonts/SairaCondensed/SairaCondensed-Bold.ttf`      | Saira Condensed 700 | `member-name`, `row-name`, `row-count`                                             |
| `assets/fonts/SairaCondensed/SairaCondensed-ExtraBold.ttf` | Saira Condensed 800 | `total`, `badge-numeral`, `ranking-title`, `row-total`, `position`, medal numerals |
| `assets/fonts/Barlow/Barlow-Bold.ttf`                      | Barlow 700          | `label`, `day-letter`                                                              |

Barlow 500 is used only by `doc-body`, never on a canvas, and is not shipped.

- Source: `google/fonts`, folders `ofl/sairacondensed/` and `ofl/barlow/`, at a commit recorded in `assets/fonts/README.md` with the SHA-256 of each file. Each family folder carries its own `OFL.txt` copied from the same commit. Both families are OFL, which allows bundling with the licence text.
- `bots/pago/package.json` `"files"` becomes `["dist", "bot.manifest.json", "migrations", "assets"]`.
- A new root `.gitattributes` marks `*.ttf binary` and `*.png binary`. The repository tracks no binary today.
- `src/render/fonts.ts` exports `getFonts()`. On first use it reads the three files with `readFileSync(new URL('../../assets/fonts/…', import.meta.url))`, builds one frozen array and keeps it in a module-level variable; every later call returns the same array. The path resolves to `bots/pago/assets` both from `dist/render/` and from `src/render/` under Vitest. Satori caches parsed fonts by Buffer identity, and new Buffers per call grew RSS to 465 MB over 300 renders in the spike, so the same array is passed on every call. This is D-49 (12)'s "fonts load once": once per process, held at module level.
- The read is deferred to first use, not done at import, so that a missing file throws inside `warmRenderer` in `onReady` (section 2.8). `start()` then fails with a JSON-logged fatal and exit code 1. A read at import would kill the process with a non-JSON uncaught error before the protocol server starts.
- There is no "wait for fonts" step: the Buffers are synchronous.

### 2.4 Element factory, not TSX

`src/render/h.ts`, about 30 lines:

```ts
export type Style = Record<string, string | number>;
export type Child = Node | string | null | false | undefined;
export interface Node {
  type: string;
  key: null; // makes Node a structural ReactElement for satori's ReactNode parameter (section 2.2)
  props: { style?: Style; children?: Node | string | (Node | string)[]; [attr: string]: unknown };
}

export function h(
  type: string,
  props: Record<string, unknown> | null,
  ...children: (Child | Child[])[]
): Node {
  const kept = children
    .flat()
    .filter((c): c is Node | string => c !== null && c !== false && c !== undefined);
  const [only] = kept;
  // A single text child stays a string: Satori applies ellipsis only to text without inline children.
  return {
    type,
    key: null,
    props: { ...props, children: kept.length === 1 && only !== undefined ? only : kept },
  };
}
```

Satori accepts plain objects of this shape (verified, with and without `key`). No change to `tsconfig`, ESLint or Vitest configuration is needed. `satori/jsx` works too but its README calls it experimental. Style typing is weak either way (satori's `CSSProperties` is an index signature), so the styles are built from typed token objects (section 2.9).

### 2.5 Module layout

```
bots/pago/
  assets/fonts/SairaCondensed/{SairaCondensed-Bold.ttf, SairaCondensed-ExtraBold.ttf, OFL.txt}
  assets/fonts/Barlow/{Barlow-Bold.ttf, OFL.txt}
  assets/fonts/README.md          source commit, file hashes, licence
  scripts/glyph-coverage.mjs      dev-time: writes src/render/glyphs.generated.ts from the TTFs
  scripts/render-samples.mjs      dev-time: writes sample PNGs to a folder given on the command line
  src/
    index.ts          + `stats` and `ranking` mapped to handleStats and handleRanking; onReady warm-up (glue only)
    commands.ts       + /stats and /ranking definitions
    store.ts          + ProfileStore: two read-only methods
    profile.ts        new, pure: day arithmetic, streaks, week, achievements, standings, ranking view, models
    images.ts         new: prepareImageCommand (guards, cooldown, visibility, defer), handleStats, handleRanking,
                      runStats, runRanking with injected dependencies; withFallback; in-flight sharing
    identities.ts     new: caller identity, member and user resolution with timeouts and concurrency 4
    avatars.ts        new: avatar fetch (PNG check, size cap, timeout) and the LRU
    cooldown.ts       new: Cooldowns
    replies.ts        new: content lines, alt text, guard and fallback texts (pt-BR)
    render/
      h.ts                 element factory
      tokens.ts            THEMES (night, day), SPACE, RADIUS, SIZE, TYPE, tierColors; transcribed from tokens.json
      format.ts            formatNumber, labels, plural, numeralSize, canvasText
      glyphs.generated.ts  covered codepoint ranges, digit and separator advances per font (generated, prettier-formatted, committed)
      cmap.ts              TrueType cmap, hhea, hmtx, head reader used by the generator and its test
      text.ts              graphemes, stripUncovered, displayName fallback chain
      fonts.ts             getFonts (memoised)
      render.ts            renderSvg, rasterise, renderPng; onStyleError
      queue.ts             serial render queue, depth cap, gc and an event-loop turn after each job
      warm.ts              the startup self-render
      primitives/
        Card.ts            notched card (clip-path in px, radius)
        Motif.ts           banner crosshair rings
        Target.ts          ranking hero slab with rings cut out
        Avatar.ts          ring, ground gap, picture or initial
        Medal.ts           podium disc with overlaid numeral, or chip
        Label.ts           label text style
        Numeral.ts         one proportional text run per number, right-aligned in its column
        Flaps.ts           split-flap row
        Stat.ts            flaps, bar, label, secondary row
        StreakWeek.ts      seven day cells
        AchievementBadge.ts target, diamond, shield with overlaid numeral
        Panel.ts           surface panel with pago top edge, and the gradient shadow strip
      components/
        ProfileBanner.ts   960 × 416
        RankingTable.ts    960 × H
  test/
    profile.test.ts  format.test.ts  glyphs.test.ts  render.test.ts  images.test.ts
    identities.test.ts  cooldown.test.ts  (+ pago.test.ts, store.integration.test.ts, helpers.ts changed)
```

`scripts/*.mjs` are added to `allowDefaultProject` and to the `disableTypeChecked` block in `eslint.config.js`, as `deploy/test/*.mjs` are today (six files then match, under typescript-eslint's default cap of eight).

**Module interfaces.** Agents in P2 to P5 write these in parallel, so the signatures are fixed here:

```ts
// src/render/render.ts
export interface Size {
  width: number;
  height: number;
}
export function renderSvg(tree: Node, size: Size): Promise<string>; // satori, getFonts(), onStyleError
export function rasterise(
  svg: string,
  opts?: { keepPixels?: boolean },
): { png: Buffer; width: number; height: number; pixels: Buffer | null; resvgMs: number }; // synchronous Resvg; pixels only for tests
export interface RenderResult {
  png: Buffer;
  satoriMs: number;
  resvgMs: number;
}
export function renderPng(tree: Node, size: Size): Promise<RenderResult>;

// src/render/queue.ts
export class RenderQueue {
  constructor(maxWaiting: number);
  run<T>(job: () => Promise<T>): Promise<T>;
} // rejects with QueueFullError

// src/profile.ts (declared with the model, so P3 needs nothing from identities.ts)
export interface Identity {
  name: string;
  avatar: Buffer | null;
  avatarKey: string;
  fallback?: 'left' | 'unknown-user' | 'timeout' | 'error';
}

// src/identities.ts
export function callerIdentity(
  interaction: ImageInteraction,
  avatars: Avatars,
  size: 128 | 256,
): Promise<Identity>;
export function resolveIdentities(
  source: IdentitySource,
  ids: readonly string[],
  opts: {
    concurrency: number;
    budgetMs: number;
    avatars: Avatars;
    shared: Map<string, Promise<Identity>>;
  },
): Promise<Map<string, Identity>>; // never rejects
export function defaultAvatarIndex(userId: string): number; // Number((BigInt(id) >> 22n) % 6n)
export function isDiscordError(err: unknown, code: number): boolean; // structural, no discord.js import

// src/avatars.ts
export interface Avatars {
  get(url: string, signal: AbortSignal): Promise<Buffer | null>;
} // LRU 64, 1 h expiry

// src/cooldown.ts
export class Cooldowns {
  check(key: string, seconds: number, nowMs: number): { ok: true } | { ok: false; until: number };
}

// src/images.ts
export function prepareImageCommand(
  interaction: ImageInteraction,
  ctx: ImageContext,
  deps: ImageDeps,
  kind: 'stats' | 'ranking',
): Promise<Settings | null>;
export function handleStats(
  interaction: ChatInputCommandInteraction,
  ctx: BotContext,
  deps: ImageDeps,
): Promise<void>;
export function handleRanking(
  interaction: ChatInputCommandInteraction,
  ctx: BotContext,
  deps: ImageDeps,
): Promise<void>;
export function withFallback(
  kind: 'stats' | 'ranking',
  reason: FallbackReason,
  interaction: ImageInteraction,
  logger: Logger,
  settings: Settings,
  rows: readonly RankingRow[],
  statsLine?: string,
): Promise<void>; // never rejects
```

`ImageInteraction` is a structural interface in `images.ts` covering what the handlers touch (`guildId`, `user`, `createdAt`, `appPermissions`, `attachmentSizeLimit`, `inCachedGuild()`, `member`, `guild`, `client.users.fetch`, `reply`, `deferReply`, `editReply`); the real `ChatInputCommandInteraction` satisfies it and tests build fakes of it. `IdentitySource` is either the cached guild (`guild.members.fetch` plus `client.users.fetch`) or the client alone (section 1.4). Member and guild types are `NonNullable<ChatInputCommandInteraction<'cached'>['member']>` and `ChatInputCommandInteraction<'cached'>['guild']`, from the type the SDK already re-exports. The model functions are listed in section 4.4.

### 2.6 Data inputs per asset

**Profile banner** (`StatsModel`):

| Field                      | Source                                                                                                                                                                                           |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `name`                     | After `interaction.inCachedGuild()`: `interaction.member.displayName` (nickname, then global name, then username), through the glyph filter. Otherwise `interaction.user.globalName ?? username` |
| `avatar`                   | PNG bytes of `member.displayAvatarURL({ extension: 'png', forceStatic: true, size: 256 })` (or `interaction.user.displayAvatarURL(...)` when the guild is not cached), or null                   |
| `position`                 | `standings(...)` entry of the caller, absent when not ranked                                                                                                                                     |
| `total`                    | `standings(...)` total, adjustments included; 0 when not ranked                                                                                                                                  |
| `checkins`                 | `count(*)` of the caller's check-ins in the season                                                                                                                                               |
| `checkinWord`, `pointWord` | `TREINO`/`TREINOS` by `checkins`; `pointLabelSingular`/`pointLabelPlural` by `Math.abs(total) === 1`, uppercased                                                                                 |
| `season`                   | `settings.season`                                                                                                                                                                                |
| `streak`                   | `streaks(days, today).current`                                                                                                                                                                   |
| `week`, `weekStart`        | `rollingWeek(days, today)`: 7 states, `start` = weekday of `today − 6` (0 = segunda)                                                                                                             |
| `achievements`             | `achievements(checkins, best)`: at most one target and one diamond in v1, earned only                                                                                                            |
| `theme`                    | `settings.imageTheme`                                                                                                                                                                            |

**Ranking table** (`RankingModel`):

| Field             | Source                                                                                                                   |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `rows`            | First `min(clamp(rankingSize, 1, 25), 10)` entries of `standings(...)`: `position`, `userId`, `total`, `checkins`, `you` |
| `identities`      | For each drawn row: name and avatar bytes (caller from the interaction, others resolved, section 5.2)                    |
| `more`            | `standings.length − rows.length`                                                                                         |
| `pointWord`       | `pointLabelPlural`, uppercased                                                                                           |
| `season`, `theme` | settings                                                                                                                 |
| `emptyText`       | `canvasText(settings.emptyRankingText)`                                                                                  |
| `callerPosition`  | Caller's position when ranked below the drawn rows, for the content line                                                 |

### 2.7 Output format and delivery

- PNG, RGBA (colour type 6), at canvas size (`fitTo: { mode: 'original' }`). Zoom 2 was measured at about 4 times the cost and 2.4 times the bytes; Discord shrinks the image anyway.
- Expected sizes: banner about 58 KB, ten-row ranking about 130 KB.
- File names: `stats.png`, `ranking.png`.
- Sent with the plain discord.js object shape, no SDK change and no `discord.js` import (`AttachmentBuilder` is not re-exported and not needed):

```ts
await interaction.editReply({
  content, // one line, pt-BR
  files: [{ attachment: png, name: 'ranking.png', description: alt }], // alt ≤ 1024 UTF-16 units
  allowedMentions: { parse: [] }, // pago invariant 12
});
```

- Not wrapped in an embed: an `attachment://` embed image has no alt text and is bounded by the embed width. How large Discord's client draws a bare attachment is **unverified**; check it on desktop and mobile in milestone P6.
- Uploaded attachment URLs are signed and expire. Nothing stores them; every call uploads fresh bytes.

### 2.8 Performance, memory and caching

Settings, all from the spike measurements:

| Setting                                       | Value                                                                                              | Why                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Satori `fonts`                                | `getFonts()`: the one module-level array                                                           | parsed-font cache hits; new Buffers grow RSS                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Satori `onStyleError`                         | throws in tests, logs `warn` in production                                                         | an invalid inline style otherwise fails the whole render or passes silently                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| resvg `font.loadSystemFonts`                  | `false`                                                                                            | text is already paths; true doubled the banner's raster time on the desktop; Alpine has no system fonts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| resvg `fitTo`                                 | `{ mode: 'original' }`                                                                             | canvas size is the design system's size                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| resvg call                                    | synchronous `new Resvg(svg, opts).render().asPng()`                                                | Without blur the main thread is blocked for at most about 160 ms per render at 0.5 CPU, far under the 1 s health rule. Measured in `node:26-alpine` at `--memory=256m --cpus=0.5`, 120 no-blur rankings: sync + `gc()` + `setImmediate` peaked at 127 MB; `renderAsync` + `gc()` at 210 MB (212 MB over 300), `renderAsync` without `gc()` at 219 MB, `renderAsync` with `UV_THREADPOOL_SIZE=2` at 162 MB and with `1` at 140 MB. Each libuv thread that has rendered keeps about 35 MB. A glibc rerun on the desktop agrees: 146 MB sync, 215 MB `renderAsync`, 158 MB `renderAsync` with one pool thread. If `renderAsync` is ever reintroduced, set `ENV UV_THREADPOOL_SIZE=1` in the Dockerfile and measure again |
| Blur                                          | none: no `filter`, no `boxShadow` with a blur radius                                               | blurs were about 90 % of raster time and the cause of the 256 MB OOM                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Inset shadows without blur (`inset 0 -4px 0`) | allowed                                                                                            | measured cheap                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Renders                                       | one at a time, through `queue.ts`                                                                  | bounds peak memory; the queue holds at most 8 waiting jobs, beyond that the job fails as a render failure (fallback)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| After each render                             | `globalThis.gc?.()`, then `await setImmediate()` (from `node:timers/promises`) before the next job | resvg's pixmaps are native memory V8 does not see, and their napi finalizers run only on a later event-loop turn. Without a GC, RSS grew to 1016 MB over 200 renders of a static SVG. Sync + `gc()` with no turn in between was OOM-killed at 256m (and reached 986 MB on the desktop). With both, flat                                                                                                                                                                                                                                                                                                                                                                                                               |
| Process flag                                  | `--expose-gc`                                                                                      | `gc` exists only with the flag; `?.()` keeps the code safe where it is absent (Vitest, CI's `discord-live.mjs` step, which runs the image with its own entry)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Worker threads                                | none                                                                                               | a second V8 heap and a second copy of Satori's WASM (about 100 MB) under 256 MB                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

`bots/pago/Dockerfile`: `CMD ["node", "--expose-gc", "dist/index.js"]`. `package.json` `start` gets the same flag. Compose has no command override, so the `CMD` applies.

**Startup self-render.** `onReady` calls `warmRenderer(ctx.logger)` from `src/render/warm.ts`. It renders a 96 × 96 element that uses all three fonts (a `0` in each), checks the PNG signature, and logs `info('renderer ready', { satoriMs, resvgMs, pngBytes })`. It is the first call to `getFonts()`, so it also reads the font files. It warms Satori's WASM (cold first render: 292 ms at 0.5 CPU). It is also the only point where CI exercises the musl binary, the fonts and the `files` list: the contract tests never send interactions, but `onReady` runs before `markRunning` even in contract-test mode (`sdks/typescript/src/bot.ts:381-382`). If it throws, `start()` fails and the process exits 1: a missing font or a broken native binary is unrecoverable (contract section 3 "Lifecycle"), CI's contract job fails, and in production the deploy's smoke check rolls the release back. `/pago` goes down with it in that case; that is accepted, because the alternative is a bot that fails every `/stats` silently.

**Caching** (D-49 (12)):

| What                                         | Cached               | How                                                                                                                                                                                                                                                       |
| -------------------------------------------- | -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rendered PNG                                 | no                   | `/ranking` changes on every `/pago`; a content-hash cache would rarely hit, a TTL would serve stale images. Two concurrent identical renders share one in-flight promise (section 6.3); nothing outlives it                                               |
| Fonts                                        | yes, for the process | one module-level array, read on first use                                                                                                                                                                                                                 |
| Avatar bytes                                 | yes                  | LRU of 64 entries keyed by the full avatar URL (the URL holds the avatar hash, so new art is a new key). Entries also expire after 1 hour, because whether guild-member avatar URLs are immutable is **unverified**. Default avatars live in the same LRU |
| Display names, totals, days, config, `today` | never                | fetched or read on every call; concurrent lookups of the same member share one in-flight request, dropped when it settles                                                                                                                                 |

### 2.9 Design system to Satori, component by component

`tokens.ts` transcribes `tokens.json` (not `tokens.css`, which lacks `rank-column`, `plate-width`, `figure-banner` and `row-count`). Its header comment records the design system's `lastChange.at` and the SHA-256 of `tokens.json`, `README.md`, `components/bundle.js` and `components/bundle.css` as read.

```ts
export type ThemeId = 'night' | 'day';
export interface ColorTokens {
  ground: string;
  surface: string;
  surfaceRaised: string;
  line: string;
  lineStrong: string;
  ink: string;
  inkMuted: string;
  pago: string;
  pagoInk: string;
  onPago: string;
  pagoSoft: string;
  pagoDeep: string;
  gold: string;
  goldDeep: string;
  silver: string;
  silverDeep: string;
  bronze: string;
  bronzeDeep: string;
  onMedal: string;
  shadowPanel: string;
} // the colour of `shadow-panel`: #000000b3 night, #1314173d day
export const THEMES: Record<ThemeId, ColorTokens>;
export const SPACE = { 1: 4, 2: 8, 3: 12, 4: 16, 6: 24, 8: 32, 12: 48 } as const;
export const RADIUS = { sm: 6, md: 12, lg: 20 } as const;
export const SIZE = {
  bannerWidth: 960,
  bannerHeight: 416,
  notch: 40,
  avatarBanner: 176,
  medalBanner: 72,
  streakCell: 64,
  achievementBanner: 96,
  figureHeadroom: 112,
  heroHeight: 208,
  rowHeight: 80,
  avatarRow: 56,
  medalRow: 56,
  rankColumn: 136,
  ringWidth: 8,
} as const;
export type Tier = 'bronze' | 'silver' | 'gold' | 'pago';
export function tierColors(t: ColorTokens, tier: Tier | 'locked'): { face: string; deep: string };
```

Colours are written inline from `THEMES[theme]`, never as hex literals in a component. No `<style>` element, no CSS variables, no `data-theme` cascade: those work in Satori 0.64.3 (verified), but inline token values keep components pure functions and tests simple. `TYPE` holds one style object per text style (section 2.11) with `fontFamily`, `fontSize`, `fontWeight`, `lineHeight` (in px, since Satori rounds line heights to whole pixels) and `letterSpacing`.

| Design-system part                     | Reference technique                                                                                                                                                                                                                                                                                                                                                                                   | Satori technique                                                                                                                                                                                                                                                                                                                 | Changed?                                                                                              |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Notch (banner, ranking card)           | `clip-path: polygon(0 0, calc(100% - 40px) 0, 100% 40px, 100% 100%, 0 100%)` plus `border-radius`                                                                                                                                                                                                                                                                                                     | Same polygon written in px for the known box: `polygon(0px 0px, 920px 0px, 960px 40px, 960px Hpx, 0px Hpx)`, plus `borderRadius: 20`                                                                                                                                                                                             | Yes: px, not `calc(%)`, which the Satori README says is unsupported there even though 0.64.3 draws it |
| Crosshair motif                        | inline SVG, `line` stroke 4                                                                                                                                                                                                                                                                                                                                                                           | inline `<svg>` 480 × 416 at top right: circles r110, r210, r310 at (420, 40), lines x = 420 and y = 40                                                                                                                                                                                                                           | No                                                                                                    |
| Ranking target                         | inline SVG 400 × 224 at (512, 136): `pago` slab rx 12, cuts in `ground` stroke 8: circles r56, r112, r168 at (216, 64), crosshair                                                                                                                                                                                                                                                                     | Same inline `<svg>`                                                                                                                                                                                                                                                                                                              | No                                                                                                    |
| Medal numeral, badge numeral           | SVG `<text>` with `dominant-baseline: central`                                                                                                                                                                                                                                                                                                                                                        | HTML text absolutely positioned over the SVG shape. SVG `<text>` is passed through to resvg, which looks for system fonts; there are none in Alpine                                                                                                                                                                              | Yes                                                                                                   |
| Medal (podium)                         | SVG rim r36 in `tier-deep`, face r29 in `tier`                                                                                                                                                                                                                                                                                                                                                        | Same shapes in `<svg>`; numeral `on-medal`, Saira 800 at `size × 40/72`                                                                                                                                                                                                                                                          | Numeral only                                                                                          |
| Chip (4th and below, banner)           | `#N`, height = min-width = size, font `round(size × 0.55)`, padding `0 0.3em`, radius 6, `surface-raised`, 4 px `ground` border, `ink`                                                                                                                                                                                                                                                                | Same as a div with `boxSizing: 'border-box'`                                                                                                                                                                                                                                                                                     | No                                                                                                    |
| Position numeral (rows, 4th and below) | `ink-muted`, Saira 800 40 px, `tabular-nums` (no effect, see Tabular numerals)                                                                                                                                                                                                                                                                                                                        | `Numeral` primitive, centred in the 56 px column                                                                                                                                                                                                                                                                                 | Yes, see digits                                                                                       |
| Avatar                                 | ring `max(3, round(size × 0.045))` in tier colour, `ground` gap `max(2, round(ring/2))`, picture                                                                                                                                                                                                                                                                                                      | Three nested divs, `borderRadius: '50%'`, `flexShrink: 0`, `boxSizing: 'border-box'`; picture is `<img src="data:image/png;base64,…" width height style={{ objectFit: 'cover', borderRadius: '50%' }}>`. Without bytes, the initial (first grapheme, uppercased) in Saira 800 at `round(size × 0.45)`, `pago-ink` on `pago-soft` | Yes: never a remote URL, never inside `<svg>`                                                         |
| Tabular numerals                       | `font-variant-numeric: tabular-nums`                                                                                                                                                                                                                                                                                                                                                                  | No effect: Saira Condensed has no `tnum` feature, so Chromium draws proportional digits, and so does `Numeral`, one text run per number right-aligned in its column (the earlier per-digit cells spaced the 1s out and were dropped)                                                                                             | Yes                                                                                                   |
| Number fit                             | none                                                                                                                                                                                                                                                                                                                                                                                                  | A number wider than its column is not shrunk; it runs past the column's right edge, as the bundle's text does                                                                                                                                                                                                                    | New                                                                                                   |
| Split flaps                            | one flap per character: width `round(0.62 × size)`, numeral `round(0.8 × size)`, radius `max(3, round(size/16))`, `::after` cut `max(2, round(size/40))` px in `ground`, lip `inset 0 -4px 0 line`, gap `max(3, round(size/28))`; `.` and `,` are `ink-muted` separators aligned to the bottom                                                                                                        | Same, with the cut as an absolutely positioned child div (`top: (size − cut)/2`) instead of `::after`; lip as an inset `boxShadow` with no blur; separator `height: size`, `lineHeight: 1`, `alignItems: 'flex-end'`                                                                                                             | Cut only                                                                                              |
| Stat                                   | flaps, cap (margin-top 4, 24 × 6 `pago` bar, gap 8, label `pago-ink`), optional secondary row (margin-top 8, padding-top 12, 2 px `line` top border, flaps `max(44, round(0.4 × size))`, gap 12, label `ink-muted`); `align: end` reverses cap and secondary                                                                                                                                          | Same. Banner flaps are 112 px with the secondary row, as the design system's `bundle.js` draws them. No size step-down: the flaps stay at 112 px whatever the number (the step-down of the earlier draft was removed)                                                                                                            | Matches `bundle.js` (D-50)                                                                            |
| StreakWeek                             | cells 64, gap 12, radius 6, Barlow 700 at 28; paid `pago` / `on-pago`; missed `surface-raised`, 3 px solid `line-strong`, `ink-muted`; pending transparent, 3 px dashed `pago`, `pago-ink`; letters `S T Q Q S S D` from `start`                                                                                                                                                                      | Same; `boxSizing: 'border-box'` so the border stays inside 64 px. Satori spaces dashes slightly differently from Chrome round corners (verified, cosmetic)                                                                                                                                                                       | No                                                                                                    |
| AchievementBadge                       | viewBox 256: body `surface-raised`, rim stroke 20 `tier-deep`, ring stroke 12 `tier`; target circle r100 + four ticks; diamond rect 52,52 152 × 152 rx 18 rotated 45° about (128, 128); shield path `M128 20 L222 52 V122 C222 178 184 218 128 240 C72 218 34 178 34 122 V52 Z`; numeral `badge-numeral` 112/92/76 px for ≤ 2, 3, 4 characters at y 130 (shield 122), `ink` (`ink-muted` when locked) | Shapes as inline `<svg>` scaled to 96; numeral overlaid as HTML text in `ink`, font scaled by `size/256`, centre offset `(130 − 128)/256 × size` (shield `−6/256 × size`), tuned by eye against the design-system preview                                                                                                        | Numeral only                                                                                          |
| Label                                  | Barlow 700, 28 px, line-height 32 px, 0.08em, uppercase, `ink-muted`, nowrap                                                                                                                                                                                                                                                                                                                          | Same; the uppercase is applied in TypeScript (`toLocaleUpperCase('pt-BR')`) so tests assert final strings                                                                                                                                                                                                                        | Uppercase moves to code                                                                               |
| Ranking panel                          | `surface`, radius 20, 4 px `pago` top border, `shadow-panel` (`0 -16px 40px`)                                                                                                                                                                                                                                                                                                                         | Same without the shadow; a 24 px strip above the panel, `linear-gradient(to top, <shadowPanel>, transparent)`                                                                                                                                                                                                                    | Yes (D-49 (21))                                                                                       |
| Figure and `shadow-figure`             | `filter: drop-shadow()` on `<img>`                                                                                                                                                                                                                                                                                                                                                                    | Not used. Figures (D-50): shadows baked offline into `shadow-512` and `shadow-352` PNGs by `figures:import`, `<img>` (never `<svg><image>`, which resvg drops), drawn by `primitives/Figure.ts`                                                                                                                                  | Shipped, D-50                                                                                         |
| Fonts                                  | `@import` of Google Fonts                                                                                                                                                                                                                                                                                                                                                                             | Ignored by Satori; fonts come from `getFonts()`                                                                                                                                                                                                                                                                                  | Yes                                                                                                   |
| Emoji medals                           | never on a canvas                                                                                                                                                                                                                                                                                                                                                                                     | Never; medals always drawn (D-49 (19))                                                                                                                                                                                                                                                                                           | No                                                                                                    |

The design system itself has two visual inconsistencies that touch v1. Both are raised with the design-system owner at the P4 re-read and followed as the live design system then says:

- The README says "no gradients" and "two shadows, only where a figure is", while `bundle.css` gives the ranking panel `shadow-panel` with no figure. This plan draws the gradient strip, as D-49 (21) says.
- The banner `Stat` at 112 px with its secondary row is about 231 px tall in a 176 px top row, so it overflows into the 48 px padding by about 27 px above and below (computed, **unverified** in a browser). Render it as specified and compare with the design-system preview.

**Behaviour rules of the design system that D-49 overrides.** These are behaviour, so D-49 wins; they are listed so that a later re-read does not bring them back:

- Delivery as "the embed image under a `/pago` reply" (README, first paragraph; `ProfileBanner/README.md` and `RankingTable/README.md`, first paragraph), and `ProfileBanner/README.md`'s "send the PNG as the embed `imageUrl`". `/stats` and `/ranking` send a bare attachment instead (D-49 (1) to (3)); `/pago` is unchanged.
- "The text ranking stays in the embed description; the image repeats it, it never replaces it" (`RankingTable/README.md`, "Use"), and "Discord gives embed images no alt text, so the reply text … already says the total and the position" (README, "What the images are for"). Here the alt text and the content line carry the text (D-49 (3)); the text ranking stays in `/pago` and in the E2 and E3 fallbacks.
- "the member who sent `/pago` picked out": here it is the member who sent `/ranking`.

Ask the design-system owner to update those "Use" lines at the P4 re-read. Until then, this list is authoritative.

### 2.10 Canvas geometry

**Banner, 960 × 416** (`ProfileBanner`, no figure; with one, see D-50):

- Root: `position: relative`, 960 × 416, `ground`, notch card, padding 48, column, `justifyContent: 'space-between'`, `overflow: hidden`.
- Motif: absolute, top 0, right 0, 480 × 416, behind everything.
- Top row, height 176, row, `alignItems: center`, gap 32:
  - who block 176 × 176: avatar 176 (ring 8, gap 4, picture 152); medal or chip 72 absolute at right −12, bottom −8, only when ranked;
  - id column, `flex: 1`, `minWidth: 0`, gap 12: name (`member-name`, ellipsis), `3º NO RANKING` (only when ranked), `TEMPORADA 4`;
  - `Stat`, end-aligned. The name column gets 624 px minus the Stat's width (about 409 px next to `128`).
- Bottom row, row, `alignItems: flex-end`, `space-between`, gap 24: week column (label `SEMANA · 5 DIAS SEGUIDOS`, gap 12, 7 cells: 7 × 64 + 6 × 12 = 520 px), then achievements (up to 3 × 96 + 2 × 12 = 312 px).

**Ranking, 960 × H** (`RankingTable`, no figure; with one, see D-50):

- Root: 960 × H, `position: relative`, no background: the top 112 px stay transparent.
- Card: absolute top 112, left 0, right 0, bottom 0, `ground`, radius 20, notch polygon in the card's own px (`960px 40px`, height `H − 112`).
- Target: absolute top 136, left 512, 400 × 224 (its bottom 40 px are under the panel).
- Title: absolute left 48, top 160, gap 8: `TEMPORADA 4` (label, `pago-ink`), `RANKING` (`ranking-title`, `ink`).
- Shadow strip: absolute left 24, right 24, top 296, height 24.
- Panel: absolute left 24, right 24, top 320, bottom 24; padding 24 top and bottom, 32 sides; column, gap 16; 4 px `pago` top border.
  - Header, height 32, `justifyContent: flex-end`, gap 24: `TREINOS` (136 px, right, `ink-muted`, only with rows, as bundle.js's `counts`), points word (136 px, right, `pago-ink`).
  - Body: column, margin `0 −16`. Rows 80 tall, padding `0 16`, gap 24, centred, radius 6, `boxShadow: inset 0 -2px 0 <line>` except the last; the caller's row `pago-soft`, no rule. Row: position column 56 (medal 56 or `Numeral` at 40 px `ink-muted`), avatar 56 (ring 3, gap 2, picture 46), who block (`flex: 1`, `minWidth: 0`, gap 16: name `row-name` with ellipsis, then `VOCÊ` label in `pago-ink`), check-ins 136 (`row-count`, `ink-muted`), total 136 (`row-total`, `ink`).
  - Empty: a block 64 + 32 × n px tall, n being the lines the empty text takes at the panel's inner width (greedy word wrap with `labelMetrics`, at most five); label centred, wrapping, `lineClamp: 5`. The canvas grows with it.
  - Footer: label centred, `E MAIS N PARTICIPANTES`; 16 gap + 32 line.

Height, in `components/RankingTable.ts` as `rankingHeight(body, footer)`:

```
H = 112 (headroom) + 208 (hero) + 4 (panel top edge) + 24 + 32 + 16 + body + footer + 24 + 24
  = 444 + body + footer
body   = 80 × rows, or 64 + 32 × n when empty (section 2.10)
footer = 48 when more > 0, else 0
```

Ten rows with the footer give 1292. The design system's formula (`RankingTable/README.md`, "Use") gives 1288: it leaves out the panel's 4 px top edge, which Satori lays out as part of the panel. The render test pins 1292 and checks that the bottom 24 px inset is intact. Raise the 4 px with the design-system owner at the P4 re-read.

### 2.11 Design-system conformance

What the components must hold to, category by category. P4's sample set is checked against this list item by item.

**Colour tokens.**

- Every colour comes from `THEMES[theme]`; no hex literal in a component or primitive.
- Every canvas is painted on `ground`. Text in `ink`, labels in `ink-muted`, the points label and red words in `pago-ink`. `pago` (`#ee0000`) is a fill or a ring, never text.
- `pago` red appears only where the design system places it: a paid day, the avatar ring outside the podium, the top achievement tier, the panel's top edge, the target slab, the `Stat` bar, the pending day's outline. Never on extra decoration, and never for an error, a miss or a warning: a missed day is `surface-raised` with `line-strong`.
- Text on a filled shape is `on-pago` on `pago` and `on-medal` on a medal face; never a literal white or black.
- A medal face always sits inside its `-deep` rim.
- `line` draws only the crosshair motif and the rules between ranking rows; anything with meaning (a missed day, a locked badge) uses `line-strong`.
- `shadowPanel` is used only by the gradient strip.

**Typography.** `TYPE` in `tokens.ts`, from `tokens.json` `type`. Display family Saira Condensed, text family Barlow. Line heights are converted to whole px.

| Style           | Family, weight | Size                                                             | Line height | Tracking | Used for                             |
| --------------- | -------------- | ---------------------------------------------------------------- | ----------- | -------- | ------------------------------------ |
| `total`         | Saira 800      | 0.8 × flap height (144 reference)                                | 0.85        | −0.01em  | Stat flap numerals                   |
| `badge-numeral` | Saira 800      | 112 / 92 / 76 on canvas 256, by characters; scaled by `size/256` | 0.9         | 0        | Achievement numerals                 |
| `member-name`   | Saira 700      | 64                                                               | 1           | 0        | Banner name, one line, ellipsis      |
| `ranking-title` | Saira 800      | 112                                                              | 0.9         | −0.01em  | `RANKING`                            |
| `row-name`      | Saira 700      | 40                                                               | 1           | 0        | Row names, one line, ellipsis        |
| `row-count`     | Saira 700      | 40                                                               | 1           | 0        | Check-ins column, `ink-muted`        |
| `row-total`     | Saira 800      | 48                                                               | 1           | 0        | Points column, `ink`                 |
| `position`      | Saira 800      | 40 (medal numerals at 72)                                        | 1           | 0        | Chip, row numerals, medal numerals   |
| `label`         | Barlow 700     | 28                                                               | 32 px       | 0.08em   | Every word on a canvas, uppercase    |
| `day-letter`    | Barlow 700     | 28                                                               | 1           | 0        | Weekday initials in the streak cells |

`doc-body` is never used on a canvas. `label` at 28 px is the smallest text any canvas carries.

**Iconography.** There is no icon set and no logo or wordmark on these images. Every mark is a shape drawn in SVG from the tokens: the medal disc, the three achievement shapes, the crosshair motif, the target slab, the notch. No emoji on a canvas (design-system README, "Iconography" and "Content fundamentals").

**Spacing.** `SPACE` keys and where they are used:

| Token      | px  | Use                                                                                                        |
| ---------- | --- | ---------------------------------------------------------------------------------------------------------- |
| `space-1`  | 4   | Gap between the banner avatar and its ring                                                                 |
| `space-2`  | 8   | Gap between a label and what it labels (title block, Stat cap)                                             |
| `space-3`  | 12  | Gap between streak cells, between badges, in the banner id column, week label to cells                     |
| `space-4`  | 16  | Panel column gap, row who-block gap, footer gap                                                            |
| `space-6`  | 24  | Gap between the name block and the total, row column gap, panel inset and vertical padding, bottom-row gap |
| `space-8`  | 32  | Gap between avatar and name; between the two banner rows; panel side padding                               |
| `space-12` | 48  | Banner padding on every side; ranking title inset                                                          |

Radii: `radius-sm` 6 for streak cells, the chip and ranking rows; `radius-lg` 20 for card corners (three; the fourth is the notch) and the panel; avatars and medals are circles.

**Component patterns.**

| Design-system component | In v1                 | How                                                                                                                                        |
| ----------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `ProfileBanner`         | Used, figure per D-50 | `components/ProfileBanner.ts`; delivery per D-49, not as an embed image                                                                    |
| `RankingTable`          | Used, figure per D-50 | `components/RankingTable.ts`; delivery per D-49                                                                                            |
| `RankMedal`             | Used                  | `primitives/Medal.ts`: disc for 1st to 3rd, chip from 4th on the banner                                                                    |
| `AchievementBadge`      | Used                  | `primitives/AchievementBadge.ts`, all three shapes                                                                                         |
| `StreakWeek`            | Used                  | `primitives/StreakWeek.ts`, rolling week (D-49 (16))                                                                                       |
| `Stat`                  | Used, adapted         | `primitives/Stat.ts`, flaps at 112 px only (section 2.9); the delta chip was removed from the design system on 2026-12-10 and is not built |
| `ProfileBadge`          | Not used              | No command needs a thumbnail                                                                                                               |
| `Cover`                 | Not used              | Design-system preview page                                                                                                                 |

**Badge design.**

- At most three badges on the banner, the highest tier reached per kind, order target, diamond, shield.
- Only earned badges are drawn on the banner. The locked style (`line-strong` ring, `ink-muted` numeral) is built and used only by `scripts/render-samples.mjs`; the design system reserves it for the dashboard and docs.
- Four tiers: bronze, silver (`PRATA`), gold (`OURO`), pago. Tier colours from `tierColors`; no fifth colour, no fourth shape.
- One numeral of at most four characters, colour `ink`, never a word; the value is the threshold reached (section 4.4). The shield's `T{season}` is the one short code.
- 96 px on the banner, drawn from the 256 viewBox.

## 3. Embed edge cases

The rendering scope is `/stats` and `/ranking`: their normal reply is an image and never an embed. Embeds remain in exactly these places (D-49 (2)), and nowhere else:

| #   | Where                                                                                                                                                                                        | Embed                                                                                                                                               | Content                             | Visibility  |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- | ----------- |
| E1  | `/pago`, every reply                                                                                                                                                                         | The operator-configured embed (`embed`, D-43), unchanged; `buildRankingEmbed`                                                                       | `countedMessage` or `repeatMessage` | Public      |
| E2  | `/stats`, `/ranking`: the render failed (Satori or resvg threw, queue full, element building threw)                                                                                          | `buildRankingEmbed(rows, season, settings, interaction.createdAt)`, the same embed `/pago` would show, with `rows` from this interaction's own read | pt-BR fallback line (section 6.5)   | As deferred |
| E3  | `/stats`, `/ranking`: the bot lacks Attach Files in the channel (`interaction.appPermissions`), or the PNG is larger than `interaction.attachmentSizeLimit`, or the image `editReply` failed | Same as E2                                                                                                                                          | pt-BR fallback line                 | As deferred |

Every E2 and E3 reply sets `allowedMentions: { parse: [] }`. That matters for `/stats`, whose fallback content starts with the caller's mention.

E2 and E3 always have rows: both fallbacks run only after the data read succeeded, and `rows` is passed to `withFallback` as a required argument. An empty `rows` therefore means an empty season, and `buildRankingEmbed` then shows `emptyRankingText` correctly.

What is not an embed:

- Guard replies (no guild, no database, `config.version` null) and the cooldown reply: ephemeral plain text, before the defer.
- A failure of the data read itself: plain text `O ranking está indisponível no momento.` via `editReply`, since there is no data to build an embed from.
- The image reply: a bare attachment, not an `attachment://` embed image.

E2 and E3 are fallbacks, not features: they keep a member from getting an English error or an endless "thinking…". They are logged at `warn` with a reason, so the operator can tell from logs how often they happen. When the fallback runs, the operator's embed customisation (title, colour, footer) applies to it as it does to `/pago`.

**Note, 2026-12-12 (D-53, pago 0.6.0).** The table above is the 0.5.0 design and stays as written. Since D-53, E1 is the `/pago` reply with `pagoEmbed` (`buildPagoEmbed`, `docs/16-pago-embed-plan.md`), not the configured `embed` with `countedMessage` or `repeatMessage`, and a repeated `/pago` gets private plain text. E2 and E3 use the frozen look of `buildRankingEmbed` (D-53), so they no longer read any embed configuration. The `{…}` strings in sections 4 and 5 are copy patterns of the image text, filled by the code; they are not the embed placeholders that D-53 removed.

## 4. /stats

### 4.1 Command definition

In `src/commands.ts`:

```ts
new SlashCommandBuilder()
  .setName('stats')
  .setDescription('Mostra o seu cartão da temporada: posição, treinos, semana e conquistas'),
```

No options, no `setDefaultMemberPermissions` (root rule 12, pago invariant 1). The SDK registers it per guild with a bulk overwrite on the next start (root rule 4); guild registration is instant. `test/pago.test.ts` changes from `toEqual(['pago'])` to `toEqual(['pago', 'stats', 'ranking'])`; its loop asserting no permissions and no options stays and now covers all three, and a new assertion checks every description is at most 100 characters.

### 4.2 Handler flow

`src/index.ts` maps `stats` to `handleStats(interaction, ctx, deps)` and nothing more (pago invariant 18). `handleStats` in `src/images.ts` calls `prepareImageCommand` for steps 1 to 6 and `runStats` for the rest; all three are unit-tested.

1. `guildId === null` → ephemeral `Use este comando dentro de um servidor.`, return.
2. `ctx.sql === null` → `logger.error`, ephemeral `O ranking está indisponível no momento.`, return.
3. `ctx.config.version === null` → `logger.warn`, ephemeral `O ranking está indisponível no momento.`, return (D-49 (15)).
4. `const settings = ctx.config.forGuild(guildId)`: read once, passed down (pago invariant 4). An in-memory read, so it is safe before the defer.
5. Cooldown: `cooldowns.check(`${guildId}:${userId}:stats`, settings.imageCooldownSeconds, Date.now())`. If waiting → ephemeral `Você pode usar /stats de novo <t:${unix}:R>.`, return. Otherwise the call is recorded now.
6. `await interaction.deferReply(settings.statsEphemeral ? { flags: MessageFlags.Ephemeral } : {})`.

Every reply in steps 1 to 5 is `reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } })`. From step 7 on, nothing rethrows, and every reply sets `allowedMentions: { parse: [] }`.

7. `today = dayKey(interaction.createdAt, settings.timezone, settings.dayStartHour)` (pago invariant 3).
8. Data stage, in its own `try`: `snapshot = await profileStore.loadStatsSnapshot(guildId, settings.season, userId)` (one read-only transaction, section 4.3), then `all = standings(snapshot.totals, settings.adjustments, settings.season)`. On error → `logger.error('image failed', { kind: 'stats', stage: 'data', err })`, `editReply` the plain text, return.
9. From here, one `try` whose `catch` is fallback E2 with `rows = all`.
10. Attach Files check: if `interaction.appPermissions` reports no `PermissionFlagsBits.AttachFiles` → fallback E3 (reason `no-attach-files`), return.
11. Caller identity (no member fetch): `callerIdentity(interaction, avatars, 256)`, which narrows with `interaction.inCachedGuild()` and falls back to `interaction.user` (section 1.4); name through the glyph filter; avatar bytes through `avatars.get(url, AbortSignal.timeout(1500))`.
12. `model = buildStatsModel({ standings: all, days: snapshot.days, today, userId, identity, settings })`.
13. `{ png } = await renderQueue.run(() => renderPng(ProfileBanner(model, THEMES[settings.imageTheme]), SIZE_BANNER))`.
14. If `png.length > interaction.attachmentSizeLimit` → fallback E3 (reason `too-large`), return.
15. `editReply({ content: statsContent(...), files: [{ attachment: png, name: 'stats.png', description: statsAlt(...) }], allowedMentions: { parse: [] } })`. If this call itself fails → one attempt at E3 (reason `send-failed`).
16. `logger.info('image sent', { kind: 'stats', … })` (section 6.6).
17. `catch` around 10 to 15 → fallback E2 (reason `render-error`), `logger.error('image failed', { kind, stage, err })`. The fallback's own `editReply` is in a `try` that only logs: the interaction may have expired.

`runStats` takes its dependencies as one object (`store`, `avatars`, `render`, `queue`, `now`), so `test/images.test.ts` drives every branch with fakes. `prepareImageCommand` takes the structural interaction, `ctx` and the `Cooldowns`, so the same file tests each guard reply, the cooldown reply and the defer flags.

### 4.3 Data retrieval

`src/store.ts` gains a read-only interface. `CheckinStore` and its two statements are unchanged, so `/pago` and its pin (`test/ranking.test.ts`, "on the manifest defaults looks the way it did before the settings existed") are untouched.

```ts
/** A member's season: points (sum), check-ins (count) and last check-in. Structurally a CheckinTotal. */
export interface SeasonTotal extends CheckinTotal {
  checkins: number;
}

/** What /stats and /ranking read. No write method: they cannot record a check-in (pago invariants 2, 9). */
export interface ProfileStore {
  loadSeasonTotals(guildId: string, season: number): Promise<SeasonTotal[]>;
  loadStatsSnapshot(
    guildId: string,
    season: number,
    userId: string,
  ): Promise<{ totals: SeasonTotal[]; days: string[] }>;
}

const READ_ONLY = 'isolation level repeatable read read only';
```

```sql
-- totals: every member of the season
select user_id, sum(points)::int as total, count(*)::int as checkins, max(created_at) as last_at
from checkins
where guild_id = ${guildId} and season = ${season}
group by user_id;

-- days: the caller's check-in days, as text, ascending
select to_char(day, 'YYYY-MM-DD') as day
from checkins
where guild_id = ${guildId} and season = ${season} and user_id = ${userId}
order by day;
```

- Both methods run inside `sql.begin(READ_ONLY, tx => …)`. Repeatable read gives `/stats` one snapshot, so a `/pago` committing between the two statements cannot put "today paid" next to a total without it. Read only makes Postgres reject any write with SQLSTATE 25006 (verified on PG16 with postgres.js 4.2.0).
- `day` is selected with `to_char`: a raw `date` comes back as a JS `Date` at UTC midnight (verified), which invites timezone bugs.
- No `order by` on the aggregate: `buildRanking` sorts (pago invariant 11).
- No migration and no index: the primary key `(guild_id, season, user_id, day)` covers both (`EXPLAIN` of the days query: Index Only Scan on `checkins_pkey`, verified). Expected sizes: about 15 members, at most 366 days per member per season.
- `count(*)::int` and `sum(points)::int` cannot overflow: at most 366 × 100 per member per season.
- `test/helpers.ts` `memoryStore()` implements `ProfileStore` with the same semantics (count, sorted day strings, guild and season filter).

### 4.4 Model

Pure functions in `src/profile.ts`, all from a scratch prototype that passed 29 tests on Node 26:

```ts
export type DayState = 'paid' | 'missed' | 'pending';
export function dayNumber(day: string): number; // Date.UTC(y, m-1, d) / 86_400_000; throws on a malformed key
export function addDays(day: string, n: number): string;
export function weekdayMon0(day: string): number; // 0 = segunda
export function streaks(days: readonly string[], today: string): { current: number; best: number };
export function rollingWeek(
  days: readonly string[],
  today: string,
): { start: number; days: DayState[] };
export interface Achievement {
  kind: 'checkins' | 'streak' | 'season';
  tier: Tier;
  value: number;
}
export function achievements(checkins: number, bestStreak: number): Achievement[];
export interface Standing extends RankedRow {
  checkins: number;
} // assignable to RankingRow, so it feeds buildRankingEmbed
export function standings(
  totals: readonly SeasonTotal[],
  adjustments: readonly Adjustment[],
  season: number,
): Standing[];
export interface StatsInput {
  standings: readonly Standing[];
  days: readonly string[];
  today: string;
  userId: string;
  identity: Identity;
  settings: Settings;
}
export function buildStatsModel(input: StatsInput): StatsModel;
export interface RankingInput {
  all: readonly Standing[];
  drawn: readonly Standing[];
  identities: ReadonlyMap<string, Identity>;
  userId: string;
  settings: Settings;
}
export function buildRankingModel(input: RankingInput): RankingModel;
export function drawnRows(all: readonly Standing[], rankingSize: number): Standing[]; // first min(clamp(rankingSize, 1, MAX_RANKING_LINES), 10)
```

`StatsModel` and `RankingModel` are the tables in section 2.6. `Identity` is declared here (section 2.5) and imported by `identities.ts`.

- `standings` is `rank(buildRanking(totals, adjustments, season))` with `checkins` looked up by `userId` (0 for adjustments-only members). Order and positions equal the text ranking by construction.
- **Current streak:** the run of consecutive days ending at the member's latest day L, if L ≥ yesterday; else 0. Today without a check-in is pending, so a streak ending yesterday is still alive. A day after `today` (possible after the operator moves the boundary west) counts as alive; history is never rewritten (pago invariant 4).
- **Best streak:** the longest run in the season. Raising `season` resets both.
- **Week:** days `today − 6 … today`; `start = weekdayMon0(today − 6)`; a day with a check-in is `paid`, today without one `pending`, any earlier day without one `missed` (D-49 (16)). Days before the member's first check-in are `missed` too.
- **Achievements:** at most one per kind, earned only, value = the threshold reached (the design-system preview's behaviour; it also keeps numerals at four characters or fewer):

  | Tier             | Target: check-ins ≥ | Diamond: best streak ≥ |
  | ---------------- | ------------------- | ---------------------- |
  | bronze           | 10                  | 7                      |
  | silver (`PRATA`) | 50                  | 14                     |
  | gold (`OURO`)    | 100                 | 30                     |
  | pago             | 250                 | 60                     |

  Counts are check-ins, not points, so `pointsPerCheckin` does not change who earns what.

### 4.5 Rendering

`components/ProfileBanner.ts` builds the 960 × 416 tree from `StatsModel` and the theme's tokens, as laid out in section 2.10. The `Stat` shows check-ins on 112 px flaps labelled `TREINO`/`TREINOS`, and the total on the secondary row labelled with the point word (D-50). Achievements are drawn in the order target, diamond.

### 4.6 Response

- **Content line** (text conventions, as `/pago`: `pointsLabel`, `String(total)`):
  - ranked: `<@id> · 3º no ranking da temporada 4 · 12 treinos`
  - not ranked: `<@id> ainda não está no ranking da temporada 4.`
- **Alt text**, built in `replies.ts`, clipped to 1024 UTF-16 code units (`string.length`), never splitting a surrogate pair, ending with `…` within the limit. Whether Discord counts code points or UTF-16 units is not verified (pago invariant 15), and UTF-16 is the stricter count:
  `Cartão de {name} na temporada {season}. {position}º no ranking, {total} {pointWord}, {checkins} treinos. Sequência atual: {streak} {dia|dias}. Semana: {segunda pago, terça sem treino, …, quinta pendente}. Conquistas: {100 treinos na temporada, ouro; 14 dias seguidos, prata}.`
  Day and state names follow the design system's accessible names (`segunda` … `domingo`; `pago`, `sem treino`, `pendente`). Clauses with nothing to say are left out.
- `allowedMentions: { parse: [] }`: the mention names the caller without pinging (pago invariant 12).

### 4.7 States

| State                | Banner                                                                         |
| -------------------- | ------------------------------------------------------------------------------ |
| Ranked, podium       | Medal disc 72 over the avatar; avatar ring in the tier colour; `1º NO RANKING` |
| Ranked, 4th or lower | `#N` chip; `pago` ring                                                         |
| Not ranked           | No medal, no position label, `pago` ring, total `0`                            |
| Today pending        | Last cell dashed `pago` outline, `pago-ink` letter                             |
| Streak 0             | Label `SEMANA` alone                                                           |
| No achievements      | Achievements area empty; the week stays left                                   |
| No avatar            | Default avatar, else initial on `pago-soft`                                    |
| `day` theme          | Same layout, `THEMES.day`                                                      |

## 5. /ranking

### 5.1 Command definition

```ts
new SlashCommandBuilder()
  .setName('ranking')
  .setDescription('Mostra o ranking da temporada em imagem'),
```

No options, no permission gate; covered by the same test as `/stats`.

### 5.2 Handler flow

`index.ts` maps `ranking` to `handleRanking`. Steps 1 to 4 are `prepareImageCommand`, as `/stats`. Then:

5. Cooldown key `${guildId}:${userId}:ranking`; reply `Você pode usar /ranking de novo <t:${unix}:R>.`
6. `deferReply` with `settings.rankingEphemeral`.
7. Data stage, in its own `try`, for this interaction alone: `totals = await profileStore.loadSeasonTotals(guildId, settings.season)` (read-only transaction), `all = standings(totals, settings.adjustments, settings.season)`, `drawn = drawnRows(all, settings.rankingSize)`. On error → `logger.error(… stage: 'data')`, plain text via `editReply`, return. Every `/ranking` reads its own totals: it is one small aggregate, and it guarantees the image includes every check-in committed before the command.
8. From here, one `try` whose `catch` is fallback E2 with `rows = all`.
9. Attach Files check → fallback E3 (`no-attach-files`).
10. Identities, through `resolveIdentities`, which never rejects:
    - The caller's own row, if drawn, comes from `callerIdentity(interaction, avatars, 128)`, never from REST.
    - Every other drawn row is looked up through the guild-wide in-flight map `memberLookups`, keyed `${guildId}:${userId}`. A lookup already running for that member is joined; otherwise one starts, and the entry is removed when it settles. Concurrency 4 per caller, and a 5 s budget per caller: a row not resolved within the budget is drawn as `MEMBRO` with the initial-letter avatar for that caller.
    - With `interaction.inCachedGuild()`: `interaction.guild.members.fetch({ user: id, force: true })` with a 2 s timeout. `force` goes to REST: the cache is never trusted, because without the `GuildMembers` intent it is never updated. Name `member.displayName`; avatar `member.displayAvatarURL({ extension: 'png', forceStatic: true, size: 128 })`.
    - On code 10007 (Unknown Member, matched with `isDiscordError(err, 10007)`): `interaction.client.users.fetch(id, { force: true })`, name `user.globalName ?? user.username`, avatar always the default avatar `embed/avatars/{defaultAvatarIndex(id)}.png` (D-49 (18)).
    - On code 10013 (Unknown User) or any failure there: name `EX-MEMBRO`, default avatar.
    - On a timeout or another error at the first step: `MEMBRO`, initial-letter avatar. The member cache is not read.
    - Without a cached guild (section 1.4): `client.users.fetch` for every row, `globalName ?? username`, the user avatar.
    - Every name goes through the glyph filter, with the username as its second choice and `MEMBRO` (`EX-MEMBRO` for a departed member) as its last.
    - Avatar bytes through the LRU, 1500 ms per fetch, concurrency 4.
      Gateway op 8 (`members.fetch({ user: [...] })`) is not used: whether it works without the `GuildMembers` intent is **unverified**, and REST per member is documented to need none. Up to 10 REST calls plus up to 10 CDN fetches per `/ranking` stay far below the 50 requests per second global limit; the per-route bucket is **unverified**, hence concurrency 4 and the shared lookups.
11. `model = buildRankingModel({ all, drawn, identities, userId, settings })`.
12. Render through the in-flight render map `rankingRenders`, keyed `${guildId}:${digest}`, where `digest` is the SHA-256 of the model serialised with each avatar replaced by its `avatarKey` (the source URL, or `initial`) plus the theme. A render already running for the same key is joined; otherwise `renderQueue.run(() => renderPng(RankingTable(model, THEMES[settings.imageTheme]), { width: 960, height: rankingHeight(...) }))` starts, and the entry is removed when it settles. Two callers share a render only when their images would be identical, which means the same data, configuration and `VOCÊ` row; nothing outlives the request.
13. Size check → fallback E3 (`too-large`).
14. `editReply({ content, files: [{ attachment: png, name: 'ranking.png', description: alt }], allowedMentions: { parse: [] } })`; if it fails, one attempt at E3 (`send-failed`).
15. Log; `catch` → fallback E2, as `/stats`.

### 5.3 Data retrieval, sorting, formatting

- One statement, `loadSeasonTotals` (section 4.3), inside a read-only transaction for uniformity, run by every `/ranking` for itself.
- Sorting and positions: only `buildRanking` and `rank` (pago invariants 10 and 11). The renderer never sorts.
- Check-ins are always drawn (D-50): the TREINOS column is always there and the banner always has treinos on its flaps.
- `you` is set on the caller's row only if it is among the drawn rows; at most one row.
- `more = all.length − drawn.length`. The image's `E MAIS N` counts from the drawn rows; the text ranking's `… e mais N` counts from `rankingSize`. The two numbers differ when `rankingSize` is above 10. That is intended (D-49 (5)).
- Numbers on the image: `formatNumber` (`1.234`, `−3`). In the content line and alt text: text conventions (`1234`, `-3`), as the text ranking. Same values, different formatting, intended.

### 5.4 Rendering

`components/RankingTable.ts` builds the 960 × H tree (section 2.10). Rows 1 to 3 carry medal discs at 56 and podium avatar rings; rows from 4th carry an `ink-muted` numeral and a `pago` ring. Ties share a medal. Medals are drawn whatever `showMedals` says (D-49 (19)). The header's points word is `pointLabelPlural` uppercased; the check-ins header is `TREINOS`.

### 5.5 Response

- **Content line:**
  - `Ranking da temporada 4.`
  - caller ranked below the drawn rows: `Ranking da temporada 4. Você está em 14º lugar.` (D-49 (6))
- **Alt text** (clipped as in section 4.6): `Ranking da temporada 4. 1º Ana, 12 treinos, 12 treinos. 1º Bruno, 12 treinos, 12 treinos. 3º Carla, 9 treinos, 9 treinos. … E mais 3 participantes.` Each entry reads `{position}º {name}, {total} {pointWord}, {checkins} {checkinWord}.` with the configured labels, as the code prints them (D-50). Empty season: `Ranking da temporada 4. {emptyRankingText}`.
- `allowedMentions: { parse: [] }`.

### 5.6 States

| State                                     | Image                                                                                                                            |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 10 members                           | That many rows, no footer                                                                                                        |
| More than the drawn rows                  | Footer `E MAIS N PARTICIPANTES` (`E MAIS 1 PARTICIPANTE` for one)                                                                |
| Empty season                              | Empty label in place of the rows, no footer                                                                                      |
| Caller in the drawn rows                  | That row `pago-soft`, no rule, `VOCÊ`                                                                                            |
| Caller below the drawn rows or not ranked | No tinted row                                                                                                                    |
| Ties on the podium                        | Two gold medals, no silver                                                                                                       |
| Departed member                           | `globalName ?? username` from the user fetch, or `EX-MEMBRO` when it fails; always the default avatar `(BigInt(id) >> 22n) % 6n` |
| Member lookup timed out                   | `MEMBRO`, initial-letter avatar                                                                                                  |
| `day` theme                               | Same layout, `THEMES.day`                                                                                                        |

## 6. Cross-cutting

### 6.1 Errors and fallbacks

| Stage                  | Failure                                                                                  | Member sees                                                        | Log                                                    |
| ---------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------ |
| Before defer           | no guild, no DB, no config, cooldown                                                     | Ephemeral plain text                                               | `error`/`warn` for DB and config, `debug` for cooldown |
| Data read              | Postgres error                                                                           | `O ranking está indisponível no momento.` (plain, via `editReply`) | `error('image failed', { kind, stage: 'data', err })`  |
| Identities             | one member or avatar fails or times out                                                  | Image with the fallback name or avatar for that row                | `warn('identity fallback', { kind, userId, reason })`  |
| Model or element build | exception                                                                                | E2                                                                 | `error(… stage: 'build')`                              |
| Render                 | Satori or resvg throws; queue full                                                       | E2                                                                 | `error(… stage: 'render')`                             |
| Send                   | no Attach Files; PNG too large                                                           | E3                                                                 | `warn('image fallback sent', { kind, reason })`        |
| Send                   | `editReply` with the image fails (for example 40005, request entity too large, or a 403) | One attempt at E3                                                  | `error(… stage: 'send')`                               |
| Fallback               | its own `editReply` fails                                                                | Nothing more can be done (token expired)                           | `error('fallback failed', { kind, err })`              |

Identity resolution has no failure row of its own: it never rejects, because every row falls back on its own.

`withFallback(kind, reason, interaction, logger, settings, rows, statsLine?)` in `src/images.ts` builds every fallback reply, so the two commands cannot drift. `rows` is required (section 3). Every `reply` and `editReply` that `withFallback`, the guards, the cooldown and the data-failure path send sets `allowedMentions: { parse: [] }`, and `test/images.test.ts` asserts it on E2, E3, the plain-text data failure and each guard. `withFallback` never rethrows, so the SDK's English public message never appears for these commands. Whether a deferred reply that is never edited shows a perpetual "thinking…" is **unverified**; the rule that every path ends in an `editReply` makes the question moot.

`/pago` is not touched. It has no error handling today: a failure after its public defer shows the SDK's English text publicly. Changing that is a change to `/pago`, outside D-49 (1), and is listed under "Out of scope and later".

Render failures do not alert. Alerts come from the control plane on crashes, crash loops and prolonged `degraded` health (D-15), and a bot-defined health check would be an SDK change (`HealthTracker.setCheck` is internal; root rule 7). Render failures appear in the logs, which the dashboard shows.

### 6.2 Real time: freshness, invalidation, regeneration

- Each invocation reads the database, reads the configuration once, resolves names and renders a new PNG (D-49 (23)). There is no PNG cache, so there is nothing to invalidate.
- A configuration change (theme, labels, season, adjustments, `rankingSize`) applies to the next invocation, because `forGuild` is read per interaction (pago invariant 4). No restart, no re-registration: none of the new fields affect command definitions. Each interaction's model is built from its own settings; a shared render is joined only when the whole model is equal, so one interaction's configuration never shapes another's image.
- A `/pago` that commits before a `/ranking` arrives is in that `/ranking`'s image: every `/ranking` reads totals itself, after its own defer. Two concurrent `/ranking` calls in the same guild share only member lookups, and a render when the images would be identical.
- A member lookup joined from another caller can be up to its 2 s timeout older than the command. That affects only a name or an avatar, never a total or a position.
- A posted image is never edited, and no message updates itself. The next `/ranking` is the refresh. A self-updating ranking message is out of scope (it would need a bot-owned channel message and channel permissions).
- `today` comes from `interaction.createdAt`, so a `/stats` sent one second before the day turns shows that day.

### 6.3 Cooldown, in-flight sharing, queue

- `src/cooldown.ts`: `class Cooldowns { check(key, seconds, nowMs): { ok: true } | { ok: false; until: number } }`. `seconds === 0` always passes. Expired entries are swept on each call; the map holds at most one entry per member and command. In memory only; a restart clears it.
- In-flight sharing (D-49 (13)), two maps in `src/images.ts`, both in memory and both emptied as their promises settle:
  - `memberLookups: Map<string, Promise<Identity>>` keyed `${guildId}:${userId}`: one REST lookup (plus the user fetch after 10007, plus the avatar fetch) per member at a time, shared by every concurrent `/ranking` in the guild. The promise never rejects. Each caller overlays its own row with the identity from its own interaction.
  - `rankingRenders: Map<string, Promise<RenderResult>>` keyed `${guildId}:${digest}` (section 5.2, step 12): concurrent callers whose models are equal share one render, for example two members outside the drawn rows calling at the same moment. Callers whose images differ (a different `VOCÊ` row, a different theme, a configuration push between them) render separately.
  - The data read is not shared: sharing it would let a joining caller miss a `/pago` it made just before, and would carry the first caller's configuration into the second's image.
- `src/render/queue.ts`: one job at a time, at most 8 waiting; after each job, success or failure, `globalThis.gc?.()` then `await setImmediate()` before the next job starts.

### 6.4 Code reuse between the two commands

| Shared                              | Where                                                                                                                                                         |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Guards, cooldown, visibility, defer | `prepareImageCommand(interaction, ctx, deps, kind)` in `src/images.ts`, returning settings or null; tested in `test/images.test.ts`                           |
| Read-only store                     | `ProfileStore`                                                                                                                                                |
| Standings and positions             | `standings()` over `buildRanking` and `rank`                                                                                                                  |
| Identity resolution, avatar LRU     | `identities.ts`, `avatars.ts` (`callerIdentity` is the same function both use)                                                                                |
| Glyph filter and copy               | `render/text.ts`, `render/format.ts`, `replies.ts`                                                                                                            |
| Render pipeline                     | `render.ts`, `queue.ts`, `fonts.ts`, `tokens.ts`                                                                                                              |
| Primitives                          | `Card`, `Avatar`, `Medal`, `Digits`, `Label`, `Panel` (and the banner-only `Motif`, `Stat`, `Flaps`, `StreakWeek`, `AchievementBadge`; ranking-only `Target`) |
| Fallbacks                           | `withFallback`                                                                                                                                                |

### 6.5 Copy and number formatting

Canvas words are labels: uppercase (`toLocaleUpperCase('pt-BR')`), letter-spaced, no full stops, one fact per label, two facts joined by `·` (design-system README, "Content fundamentals"). All of it lives in `render/format.ts` and `replies.ts`, where the tests assert final strings.

| Where             | Copy                                                                                                                                                                                                |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Banner            | `TEMPORADA 4`, `3º NO RANKING`, `SEMANA`, `SEMANA · 1 DIA SEGUIDO`, `SEMANA · 5 DIAS SEGUIDOS`, `TREINO`/`TREINOS`, point word                                                                      |
| Ranking           | `TEMPORADA 4`, `RANKING`, `TREINOS`, point word (plural), `VOCÊ`, `E MAIS 1 PARTICIPANTE`, `E MAIS 15 PARTICIPANTES`                                                                                |
| Names             | display name as Discord gives it (not uppercased); `MEMBRO`, `EX-MEMBRO` as fallbacks                                                                                                               |
| Empty ranking     | `canvasText(emptyRankingText)`: NFC, uncovered graphemes (emoji) stripped, trailing `.` removed, whitespace collapsed, uppercased; `Ninguém pagou o treino ainda.` → `NINGUÉM PAGOU O TREINO AINDA` |
| Guards            | `Use este comando dentro de um servidor.`; `O ranking está indisponível no momento.`; `Você pode usar /stats de novo <t:N:R>.`                                                                      |
| Fallback E2       | `Não consegui gerar a imagem agora. Segue o ranking em texto.`                                                                                                                                      |
| Fallback E3       | `Não consegui enviar a imagem aqui. Segue o ranking em texto.`                                                                                                                                      |
| `/stats` fallback | the `/stats` content line, a line break, then the E2 or E3 line; `allowedMentions: { parse: [] }` so the mention does not ping                                                                      |

Numbers on a canvas: `formatNumber(n)` truncates, groups thousands with `.`, and writes negatives with U+2212: `1.234`, `−3`, `1.234.567`. Not `Intl.NumberFormat('pt-BR')`, which writes a hyphen-minus. Positions: `3º` (U+00BA). In text (content lines, alt text, fallbacks) numbers stay as `/pago` writes them. All glyphs used (`−`, `º`, `·`, `Ê`, `Ç`, `…`, `#`, `.`) are in all three fonts (verified).

`render/text.ts`, the glyph filter (D-49 (11)):

1. NFC-normalise.
2. Split into graphemes with `Intl.Segmenter('pt-BR', { granularity: 'grapheme' })`.
3. Keep a grapheme only if every code point in it is in `COVERED` (the union of the three fonts' character maps, from `glyphs.generated.ts`). Satori falls back per glyph across loaded fonts, so the union is right.
4. Collapse runs of whitespace, trim.
5. Empty → repeat with the username → `MEMBRO`.

**Glyph generator.** `bots/pago/package.json` gets `"glyphs": "node scripts/glyph-coverage.mjs && prettier --write src/render/glyphs.generated.ts"`, the same pattern as `generate` for `config.generated.ts`, because `pnpm format:check` covers the file (ESLint ignores `*.generated.ts`, prettier does not). The script runs after `pnpm build`, imports `dist/render/cmap.js`, reads the TTFs, and writes covered ranges as `[start, end]` pairs and, per font, the widest digit advance and the `.` and `−` advances, all as fractions of the em. Because `text.ts` imports the generated module and the generator imports the build, the first commit carries a stub `glyphs.generated.ts` (empty ranges, zero advances) so that `pnpm build` passes; then the generator replaces it. `test/glyphs.test.ts` imports the committed module and compares its exported values with values recomputed from `assets/` through `src/render/cmap.ts`; it never compares file text, so prettier's formatting cannot fail it. Regenerate whenever a font file changes.

### 6.6 Logging

JSON through `ctx.logger` (already a child carrying `command`, `guildId`, `userId`, `interactionId`). Never display names, alt text, avatar URLs or message content (contract section 3).

| Event                 | Level | Fields                                                                                                                                                                                                                                  |
| --------------------- | ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `renderer ready`      | info  | `satoriMs`, `resvgMs`, `pngBytes`                                                                                                                                                                                                       |
| `image sent`          | info  | `kind` (`stats`/`ranking`), `rows`, `theme`, `ephemeral`, `readMs`, `resolveMs`, `satoriMs`, `resvgMs`, `queueMs`, `pngBytes`, `avatarsCached`, `avatarsFetched`, `avatarsFailed`, `identityFallbacks`, `lookupsJoined`, `renderJoined` |
| `image fallback sent` | warn  | `kind`, `reason` (`render-error`, `no-attach-files`, `too-large`, `send-failed`)                                                                                                                                                        |
| `image failed`        | error | `kind`, `stage` (`data`, `build`, `render`, `send`), `err`                                                                                                                                                                              |
| `identity fallback`   | warn  | `kind`, `userId` of the row, `reason` (`left`, `unknown-user`, `timeout`, `error`)                                                                                                                                                      |
| `guild not cached`    | warn  | `kind`                                                                                                                                                                                                                                  |
| `cooldown`            | debug | `kind`, `waitSeconds`                                                                                                                                                                                                                   |
| `style error`         | warn  | `kind`, the Satori message                                                                                                                                                                                                              |

These lines are what answers "is it fast enough on e2-small" without metrics (root rule 6, OD-12).

### 6.7 Configuration fields

Four new top-level properties in `bot.manifest.json`, all `x-scope: guild`, group `Images` (D-42: visual and rate settings are configuration):

| Field                  | Schema                                            | Default   | `x-ui`                                                               | Description (operator-facing)                                                                     |
| ---------------------- | ------------------------------------------------- | --------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `imageTheme`           | `"type": "string", "enum": ["night", "day"]`      | `"night"` | `{ "group": "Images", "order": 1 }`                                  | Colours of the /stats and /ranking images. Night suits Discord's dark theme, day its light theme. |
| `imageCooldownSeconds` | `"type": "integer", "minimum": 0, "maximum": 300` | `10`      | `{ "group": "Images", "order": 2, "help": "0 turns the wait off." }` | Seconds a member waits between two /stats, or two /ranking.                                       |
| `statsEphemeral`       | `"type": "boolean"`                               | `false`   | `{ "group": "Images", "order": 3 }`                                  | Show /stats only to the member who sent it.                                                       |
| `rankingEphemeral`     | `"type": "boolean"`                               | `false`   | `{ "group": "Images", "order": 4 }`                                  | Show /ranking only to the member who sent it.                                                     |

Existing descriptions updated, no constraint tightened (playbook `add-config-field.md` step 4):

- `emptyRankingText`: "Shown in the embed, and on the ranking image, while nobody has points in the current season."
- `showMedals`: "Show 🥇 🥈 🥉 in the text ranking for the first three positions instead of numbers. Images always draw medals."
- `pointLabelSingular`, `pointLabelPlural`: add "Also used, in capitals, on the /stats and /ranking images."
- `rankingSize`: add "The ranking image shows at most 10 of them."

All are rendered by existing widgets (`enum`, `boolean`, `integer`); no `x-ui` widget is added, so nothing changes in `platform/protocol`. `capabilities.guildOverrides` stays `true`. After the edit: `pnpm --filter @platform/bot-pago generate`, commit `src/config.generated.ts`, `pnpm exec vitest run platform/dashboard/src/schema-form/all-manifests.test.tsx -u`, review the snapshot diff (pago invariant 16). Tests per the playbook (step 3: the default, a live edit, inheritance for a guild-scoped field) go in `test/pago.test.ts` under "configuration as the SDK delivers it", where the existing live-edit and guild-override tests are; that `prepareImageCommand` reads them per interaction is tested in `test/images.test.ts`.

### 6.8 Tests

No golden PNGs: the repository tracks no binaries, and raster output may differ across platforms. All tests run without Docker or Discord.

| File                             | Covers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test/profile.test.ts`           | `dayNumber`, `addDays` (month, year, leap day), `weekdayMon0`; `streaks` table (empty; three in a row; today pending; broken yesterday; best is an earlier run; across the year end; unsorted with duplicates; latest day after today); `dayStartHour` 4 in São Paulo at 05:00Z and 07:00Z; Lisbon DST; `rollingWeek` (Thursday → `start` 4, seven cells, last pending); `achievements` thresholds per tier; `standings` equals `rank(buildRanking(...))` order with adjustments-only members at `checkins` 0; `buildStatsModel` for ranked, unranked, adjustments-only; `drawnRows` and `buildRankingModel` (13 members and `rankingSize` 25 → 10 drawn, `more` 3; `rankingSize` 3 → 3 drawn, `more` 10; caller below the cut → no `you`, `callerPosition` set; empty; check-ins always drawn)                                                                                                                                                                                                                                                                  |
| `test/format.test.ts`            | `formatNumber` (`0`, `1.234`, `−3`, `1.234.567`); `positionLabel`; week label for 0, 1, 5; footer singular and plural; uppercase of `você`; `canvasText` on the default `emptyRankingText`, on emoji, on a trailing full stop; `numeralSize`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `test/glyphs.test.ts`            | The committed module's exported coverage and advances equal those recomputed from `assets/` (values, not file text); filter keeps `ÁÃÕÇÑğı`, strips emoji, CJK, Cyrillic, `𝓗𝓾𝓰𝓸`; fallback to username, then `MEMBRO`; whitespace collapse                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `test/render.test.ts`            | Real fonts, real Satori and resvg (glibc prebuild on CI runners), through `renderSvg` and `rasterise(svg, { keepPixels: true })`. For the banner and for rankings of 0, 1, 3, 10 rows with and without footer, in both themes: PNG signature; IHDR width and height (960 × 416; 960 × `rankingHeight`, 1292 for ten rows and a footer); colour type 6; alpha (`pixels[(y * width + x) * 4 + 3]`) 0 at the notch corner and, for the ranking, across the headroom; `ground` inside the card; the 24 px bottom inset is not `surface`; the SVG contains no `<filter` and no `http`; `onStyleError` never called; no `fs` write or `mkdir` during a render (spied); an outline snapshot (`svgOutline(svg)`: element names and the attributes `x`, `y`, `width`, `height`, `fill`, `clip-path`, with path data and image data dropped) via `toMatchSnapshot()`                                                                                                                                                                                                       |
| `test/images.test.ts`            | `prepareImageCommand`: each guard replies ephemerally with plain text and `allowedMentions: { parse: [] }` before any defer; `config.version` null refuses; the cooldown reply is ephemeral with `<t:N:R>` and no defer; `deferReply` receives `MessageFlags.Ephemeral` exactly when `statsEphemeral`/`rankingEphemeral` is true, read from the guild's settings on that interaction. `runStats` and `runRanking` with fakes: success returns an attachment with alt ≤ 1024 UTF-16 units and the content line; render throws → E2 with `buildRankingEmbed` output built from the read's rows; no Attach Files → E3; PNG over the limit → E3; image send fails → one E3; data throws → plain text; every reply sets `allowedMentions: { parse: [] }`; the store sees no write (`memoryStore` row count unchanged, `/pago` still counts afterwards); two concurrent `runRanking` in one guild perform two reads, one REST lookup per member and one render when their models are equal; a `/pago` between two concurrent `/ranking` calls is in the second's image |
| `test/identities.test.ts`        | Member found; error with `code` 10007 → user fetch, `globalName ?? username`, default avatar; 10013 → `EX-MEMBRO`; timeout → `MEMBRO` (no cache read); guild not cached → user fetch; `isDiscordError` on plain objects; default avatar index from a snowflake above 2^53; concurrency never above 4; a joined lookup is fetched once; `resolveIdentities` never rejects                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `test/cooldown.test.ts`          | Key composition, 0 disables, expiry, `<t:N:R>` rounding up                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `test/pago.test.ts`              | Command names `['pago', 'stats', 'ranking']`, no permissions, no options, descriptions ≤ 100; the four new fields: defaults, a live edit and a guild override, under "configuration as the SDK delivers it"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `test/ranking.test.ts`           | Unchanged; its pins still pass, among them "on the manifest defaults looks the way it did before the settings existed"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `test/store.integration.test.ts` | With `TEST_DATABASE_URL`: `loadSeasonTotals` count against sum with `points > 1`; guild and season isolation; `loadStatsSnapshot` days sorted as `YYYY-MM-DD` strings for that member only; an insert inside the read-only transaction rejects with 25006; legacy 0001 check-ins appear as season 1 with count = total                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

### 6.9 Platform rules touched

| Rule                                         | How this plan keeps it                                                                        |
| -------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Root rule 1 (contract is the protocol)       | No protocol or SDK change                                                                     |
| Root rule 2 (runtime behaviour is config)    | Theme, visibility and cooldown are fields; no env var added                                   |
| Root rule 3 (no bot-specific dashboard code) | Existing widgets only; no preview (D-49 (14))                                                 |
| Root rule 4 (per guild)                      | SDK bulk overwrite per guild                                                                  |
| Root rule 5 (never delete bot data)          | Read-only commands; departed members stay listed                                              |
| Root rule 6 (observability)                  | Logs only                                                                                     |
| Root rule 7 (both SDKs)                      | Nothing in the SDK; no gap to record                                                          |
| Root rule 8 (bot folder files)               | `AGENTS.md` updated with real content                                                         |
| Root rule 9 (deploys via `ci.yml`)           | Each milestone merges to `main` and deploys through CI                                        |
| Root rule 10 (secrets)                       | No new secret; TTFs pass TruffleHog (check on the first commit with binaries, **unverified**) |
| Root rule 11 (contract test before done)     | In every milestone's verification                                                             |
| Root rule 12 (member commands only)          | No options, no gate, nothing that shows settings                                              |

## 7. Implementation plan

Six milestones, each one pull request that leaves `main` green and deployable. Every merge to `main` deploys (root rule 9), so P2 to P4 ship code that members cannot reach yet; that is deliberate, so memory and startup are measured in production before the commands exist.

**Orchestration.** As for previous milestone work: Haiku agents write code, each on a disjoint set of files listed under the milestone; Opus agents verify read-only and report findings with `file:line`; the main session integrates, resolves findings, runs the verification commands and opens the PR. No two agents edit the same file in one round. The signatures in section 2.5, "Module interfaces", are the contract between agents.

**Local Postgres** for the integration and contract checks (no Docker on the desktop; podman works):

```sh
podman run -d --rm --name pago-pg -e POSTGRES_PASSWORD=pw -p 5432:5432 docker.io/library/postgres:16
export TEST_DATABASE_URL=postgres://postgres:pw@127.0.0.1:5432/postgres
export CONTRACT_TEST_POSTGRES_ADMIN_URL=$TEST_DATABASE_URL
```

### P1. Decision and plan

- Files: `docs/09-decision-log.md` (D-49 row and entry, appendix A), `docs/10-open-decisions.md` (OD-21, OD-22, appendix B, and "Last updated" moved to the merge date), `docs/14-pago-images-plan.md` (this file), `docs/00-overview.md` (a row in the document map: `| [14-pago-images-plan.md](14-pago-images-plan.md) | pago /stats and /ranking images: plan and results. |`).
- Agents: none; the main session writes it.
- Done when: merged.
- Verify: `pnpm format:check`.

### P2. Rendering stack

- Before merging: record pago's baseline `docker stats --no-stream platform-pago-1` on the VM in the PR.
- Re-read the design system (tokens only) and record its `lastChange.at` and the file hashes in `tokens.ts`.
- Files:
  - Agent A: `bots/pago/package.json` (exact `satori` and `@resvg/resvg-js`, `files` + `assets`, `start` with `--expose-gc`, `glyphs` script with its `prettier --write`), `pnpm-lock.yaml`, `bots/pago/Dockerfile` (CMD), `.gitattributes`, `bots/pago/assets/fonts/**` (three TTFs, two `OFL.txt`, `README.md` with source commit and SHA-256), `eslint.config.js` (two `.mjs` scripts).
  - Agent B: `src/render/h.ts`, `tokens.ts`, `format.ts`, `cmap.ts`, `text.ts`, `scripts/glyph-coverage.mjs`, `src/render/glyphs.generated.ts` (a stub first, so the first build passes; then generated), `test/format.test.ts`, `test/glyphs.test.ts`.
  - Agent C (after A and B): `src/render/fonts.ts`, `render.ts`, `queue.ts`, `warm.ts`, `src/index.ts` (`onReady: (ctx) => warmRenderer(ctx.logger)` only), `test/render.test.ts` (warm element only: signature, size, alpha).
- Done when: the CI `image (pago)` job passes its contract run in Docker mode (the self-render runs in `onReady`, so a missing musl binary, font or `files` entry fails it); after deploy, pago runs with `--expose-gc` and its idle RSS is recorded next to the baseline.
- Verify: `pnpm install && pnpm check`; `pnpm --filter @platform/bot-pago build && pnpm --filter @platform/bot-pago glyphs && git diff --exit-code bots/pago/src/render/glyphs.generated.ts`; `pnpm contract-test bots/pago --local --postgres-admin-url "$CONTRACT_TEST_POSTGRES_ADMIN_URL"`; CI `image (pago)` green.

### P3. Read-only data and pure model

- Re-read the design system's tier table (`AchievementBadge`), `StreakWeek` and `Stat` semantics before writing `profile.ts`.
- Files:
  - Agent A: `src/store.ts` (`SeasonTotal`, `ProfileStore`, `createProfileStore`), `test/helpers.ts` (`memoryStore` implements both), `test/store.integration.test.ts`.
  - Agent B: `src/profile.ts` (including the `Identity` interface), `test/profile.test.ts`.
- Done when: unit and integration tests pass; `CheckinStore` and `runPago` are byte-identical to before (`git diff` shows no change in `pago.ts`, `ranking.ts`, and the `CheckinStore` half of `store.ts`).
- Verify: `pnpm --filter @platform/bot-pago test` with `TEST_DATABASE_URL` set; `pnpm check`.

### P4. Components

- Re-read the live design system in full (README, `tokens.json`, every component README, `bundle.js`, `bundle.css`, previews). Update `tokens.ts` and its recorded `lastChange.at` and hashes if anything changed. Raise with its owner:
  - visual: the 4 px panel edge in the height formula, the gradient strip against "no gradients", the `Stat` overflow, the empty block height, the empty headroom without a figure;
  - behaviour: the "Use" lines that D-49 overrides (section 2.9): delivery as an embed image under `/pago`, and "the text ranking stays in the embed description". `/stats` and `/ranking` send bare attachments with alt text and a content line instead (D-49 (2), (3)).
- Files:
  - Agent A: `primitives/Card.ts`, `Motif.ts`, `Target.ts`, `Avatar.ts`, `Medal.ts`, `Label.ts`, `Digits.ts`, `Panel.ts`.
  - Agent B: `primitives/Flaps.ts`, `Stat.ts`, `StreakWeek.ts`, `AchievementBadge.ts` (all three shapes).
  - Agent C (after A and B): `components/ProfileBanner.ts`, `components/RankingTable.ts` (with `rankingHeight`), `scripts/render-samples.mjs`, the rest of `test/render.test.ts` and its snapshot.
- Done when: render tests pass; `node bots/pago/scripts/render-samples.mjs <out-dir>` writes the banner (ranked podium, ranked 7th, unranked, pending today, three-badge case, shield sample, locked badges) and rankings (0, 3, 10 + footer, ties, caller tinted, departed) in both themes; the sample set is checked against section 2.11 item by item; the operator has compared them with the design-system previews and approved, or the differences are fixed.
- Verify: `pnpm --filter @platform/bot-pago test`; `pnpm check`; the sample PNGs, viewed side by side with the design-system previews.

### P5. Commands, configuration and fallbacks (release 0.5.0)

- Re-read the design system's "Content fundamentals" and the accessible names in `StreakWeek` and `AchievementBadge` before writing `replies.ts`.
- Files:
  - Agent A: `bot.manifest.json` (four fields, four descriptions, `version` 0.5.0), `package.json` (`version` 0.5.0), `src/config.generated.ts` (generated), `platform/dashboard/src/schema-form/__snapshots__/all-manifests.test.tsx.snap` (updated).
  - Agent B: `src/identities.ts`, `src/avatars.ts`, `src/cooldown.ts`, `test/identities.test.ts`, `test/cooldown.test.ts`.
  - Agent C: `src/replies.ts`, `src/images.ts` (with `prepareImageCommand`, `handleStats`, `handleRanking`), `test/images.test.ts`.
  - Main session (after A to C): `src/commands.ts`, `src/index.ts` (two one-line handlers), `test/pago.test.ts` (command names, the new fields' tests); `bots/pago/AGENTS.md` (what it does, Commands, Configuration, Data: "Member names are not stored; images resolve names and avatars from Discord at render time and keep none", Files, new invariants below); `bots/pago/README.md` (Commands, Configuration group Images, a short "Images" section).
- New pago invariants for `AGENTS.md`: 19. `/stats` and `/ranking` never write. They get a `ProfileStore`, which has no write method, and read inside a read-only transaction. 20. Images take order, positions and totals only from `buildRanking` and `rank`. The renderer never sorts. 21. No blur on a canvas: no `filter`, no `boxShadow` with a blur radius. Renders run one at a time through `render/queue.ts`, rasterised with resvg's synchronous call, followed by `gc()` and an `await setImmediate()`. Do not switch to `renderAsync` without `UV_THREADPOOL_SIZE=1` and a fresh memory measurement: each libuv thread that renders keeps about 35 MB. 22. No network at render time. Satori never receives a URL; every `<img>` is a `data:image/png` the bot fetched itself, with a timeout. No `loadAdditionalAsset`. 23. Fonts are read once into the array `getFonts()` returns; never pass new Buffers. After changing a font file, run `pnpm --filter @platform/bot-pago glyphs` and commit the result. 24. `satori` and `@resvg/resvg-js` are pinned exactly. Upgrade only with the outline snapshot diff reviewed and the samples compared. 25. Guards, cooldown and the visibility read come before `deferReply`, in `prepareImageCommand` (not in `index.ts`); after the defer, every path ends in `editReply`, nothing rethrows, and every reply sets `allowedMentions: { parse: [] }`. 26. The Pago Profile design system is the visual spec. Re-read it before any visual change and record its `lastChange.at` and the file hashes in `render/tokens.ts`. Its "Use" lines about embed delivery are overridden by D-49 (`docs/14-pago-images-plan.md` section 2.9). 27. pago sends embeds only in the cases E1 to E3 of `docs/14-pago-images-plan.md` section 3: `/pago`'s configured embed, and the render-failure, size-limit, send-failure and no-Attach-Files fallbacks of `/stats` and `/ranking`. Guards and the cooldown reply are ephemeral plain text, and the image reply is never an embed. 28. pago does not depend on `discord.js` directly. Discord errors are matched by their numeric `code`; member and guild types come from the SDK's `ChatInputCommandInteraction<'cached'>`, after `interaction.inCachedGuild()`.
- Manual check, against a test guild with a test application (a local run, `pnpm --filter @platform/bot-pago start` with the test application's token, against the podman Postgres): `/stats` and `/ranking` reply with an image, a content line and alt text; with `rankingEphemeral` true the reply is private; a second call within 10 s gets the cooldown text; with the Attach Files check temporarily patched to log only (not committed), a `/ranking` in a channel without Attach Files shows whether Discord accepts the attachment (P6 check 7). If no test application is at hand, these move to P6.
- Done when: all tests pass; `generate:check` clean; contract test passes with the database check; the manual check above passes, or is recorded as moved to P6.
- Verify: `pnpm check`; `pnpm generate:check`; `pnpm contract-test bots/pago --local --postgres-admin-url "$CONTRACT_TEST_POSTGRES_ADMIN_URL"`; CI `image (pago)` and `browser (playwright)` green.

### P6. Production verification

- No code unless a check fails.
- Memory with figures: the 150 MB peak was measured without figures. Re-measure RSS with imported figures; `figureArt` keeps the base64 of every figure and both shadows it has drawn, with no eviction, so decide whether to cap that cache. The verification bench showed about 10 MB more at peak with flat placeholder art.
- Checks in Hugo's server, after the 0.5.0 deploy:
  1. `/stats` and `/ranking` answer publicly with an image, a content line and alt text (check the alt text with a screen reader or the client's alt-text display).
  2. Images look right on desktop and mobile in both Discord themes, with `imageTheme` `night` and `day`. Record how large the client draws them (**unverified** until then).
  3. `statsEphemeral` and `rankingEphemeral` on: replies are private; off again: public; no restart.
  4. A second call within `imageCooldownSeconds` gets the ephemeral wait; `0` removes it.
  5. A `/pago` followed by `/ranking` shows the new total.
  6. A member who left still appears, as their user name or `EX-MEMBRO`, with a default avatar.
  7. Attach Files. The production pre-check sends E3 before any attachment is tried, so this cannot be observed in production. With a local build against a test application in which the pre-check only logs (`warn('attach files missing, trying anyway')`) and does not return, send `/ranking` in a channel where the bot lacks Attach Files. If the reply succeeds, drop the pre-check in a follow-up and rely on the send-failure path; if it fails with 50013, keep it. Done in P5's manual check when a test application was at hand.
  8. `docker stats --no-stream platform-pago-1` before, during and after a burst of five `/ranking` and five `/stats`. Peak under 200 MiB passes. Above that: switch to `@resvg/resvg-wasm` with `.free()`, or raise `mem_limit` to 384m in a compose PR; either is a new decision.
  9. From the logs: `satoriMs + resvgMs` per kind on e2-small. Ranking under 500 ms passes. e2-small sustained CPU is **unverified** until this check.
  10. The control plane showed pago `ok` throughout (health within 1 s, with the synchronous raster on the main thread).
- Record results in this file under a "Result" section, as `08-stage-1-plan.md` does. Nothing is ticked without evidence.

## Acceptance criteria

- [ ] `/stats` replies with a 960 × 416 PNG of the caller's season, a content line and pt-BR alt text, rendered from data read at the time of the command.
- [ ] `/ranking` replies with a 960 × H PNG listing `min(rankingSize, 10)` members in the same order and with the same totals and positions as `/pago`'s text ranking, with `E MAIS N PARTICIPANTES` when more exist and the caller's row picked out.
- [ ] Every `/ranking` image includes every check-in committed before the command was sent (each call reads totals itself).
- [ ] Neither command writes to the database (read-only transaction; test proves `/pago` still counts afterwards).
- [ ] `/pago`'s reply and error path are unchanged from 0.4.0 under default and customised configuration (existing pins pass; `pago.ts` untouched).
- [ ] Every embed sent by pago is one of E1 to E3 (section 3).
- [ ] Guards and cooldown are ephemeral plain text; visibility follows `statsEphemeral`/`rankingEphemeral`; both are tested in `test/images.test.ts`.
- [ ] Every reply from `/stats` and `/ranking`, fallbacks included, sets `allowedMentions: { parse: [] }`.
- [ ] No English text reaches a member from these commands; no path leaves a deferred reply unedited.
- [ ] `imageTheme` switches both images between night and day without a restart.
- [ ] No render uses blur; the SVG contains no `<filter`.
- [ ] No network request is made by Satori or resvg; names with unsupported glyphs fall back as specified.
- [ ] pago has no direct `discord.js` dependency and the SDK is unchanged.
- [ ] Contract test passes with the database check; CI `image (pago)` passes in Docker mode with the startup self-render.
- [ ] `pnpm check` and `pnpm generate:check` pass; dashboard snapshot updated.
- [ ] pago 0.5.0 in both `bot.manifest.json` and `package.json`; `AGENTS.md` and `README.md` updated; D-49, OD-21 and OD-22 recorded; `docs/00-overview.md` lists this plan.
- [ ] Production: peak RSS under 200 MiB in the burst test, ranking render under 500 ms on e2-small, health `ok` throughout.

## Risks

| Risk                                                                                            | Likelihood                      | Effect                                                                         | Mitigation                                                                                                                                                                                             |
| ----------------------------------------------------------------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| resvg native memory not reclaimed without GC                                                    | Measured                        | OOM kill under 256 MB, crash alert                                             | Synchronous resvg (not `renderAsync`, which keeps about 35 MB per pool thread), `--expose-gc`, `gc()` and an event-loop turn after each render, serial queue, burst test in P6; resvg-wasm as fallback |
| Satori behaviour changes between versions                                                       | Medium (12 releases in 7 weeks) | Layout drift                                                                   | Exact pin; px notch; outline snapshot; samples compared on upgrade                                                                                                                                     |
| @resvg/resvg-js effectively unmaintained                                                        | Medium                          | No fixes; Node ABI drift                                                       | N-API is ABI-stable (loads on Node 26.14 and 26.15); wasm build as an alternative                                                                                                                      |
| Attach Files needed for interaction replies                                                     | **Unverified**                  | Pre-check sends text where an image would have worked, or the reverse          | Pre-check plus the send-failure fallback; settled by the local check in P5 or P6 check 7                                                                                                               |
| e2-small sustained CPU slower than the 0.5 CPU spike                                            | **Unverified**                  | Slow replies; the synchronous raster blocks health answers for longer          | No blur, serial queue, timings logged, P6 checks 9 and 10; if health suffers, `renderAsync` with `UV_THREADPOOL_SIZE=1` (measured 140 MB)                                                              |
| Member REST route rate limit                                                                    | **Unverified** bucket           | Slow `/ranking`, fallback names                                                | Concurrency 4, 2 s timeouts, 5 s budget, cooldown, shared in-flight lookups                                                                                                                            |
| Guild avatar URL reused with new content                                                        | **Unverified**                  | Stale avatar for up to 1 hour                                                  | LRU entries expire after 1 hour                                                                                                                                                                        |
| Guild not in the client's cache                                                                 | Low under the `Guilds` intent   | Global names instead of nicknames                                              | `inCachedGuild()` fallback to user fetches; logged                                                                                                                                                     |
| Design system still changing                                                                    | Certain                         | Rework                                                                         | Re-read at P2 to P5; `tokens.ts` records `lastChange.at` and file hashes; visual differences follow the live design system                                                                             |
| Design system's "Use" lines contradict D-49                                                     | Known                           | A later change brings back embed delivery or the text ranking beside the image | Listed in section 2.9 and invariant 26; raised with the owner at P4                                                                                                                                    |
| Design-system inconsistencies (height formula, gradient strip, `Stat` overflow, empty headroom) | Known                           | Visual mismatch                                                                | Raised at P4; samples approved by the operator                                                                                                                                                         |
| TruffleHog flags font binaries                                                                  | **Unverified**                  | Pre-commit or CI blocked                                                       | Check on the P2 commit; the repository's TruffleHog config can skip binaries                                                                                                                           |
| Points word equal to the check-in word (the defaults)                                           | Fixed in the canvas             | Two identical headers                                                          | Images print `PONTO`/`PONTOS` (`imagePointWord`); alt text and replies keep the configured words                                                                                                       |
| Discord client draws the image small                                                            | **Unverified**                  | Hard to read on mobile                                                         | Canvas sizes are the design system's, sized for half-scale reading; P6 check 2                                                                                                                         |
| Self-render failure takes `/pago` down                                                          | Low                             | Bot crash-loops                                                                | CI contract run catches it before deploy; deploy smoke rolls back                                                                                                                                      |
| arm64-musl prebuild                                                                             | **Unverified**                  | Only if CI ever builds arm64                                                   | Not needed today (`linux/amd64`)                                                                                                                                                                       |

## Out of scope and later

| Item                                                              | Why later                                                                                                                                                   | What it needs                                                                                                                                                                                                                                                         |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Figures in the banner and the ranking hero (`showFigure`)         | Resolved by D-50: figures are operator-imported and committed; the operator holds the right to publish them (D-34)                                          | Operator ruling 2026-12-10; frozen append-only list, `FNV-1a(userId) % N`, pre-baked shadows, 960 × 528 banner                                                                                                                                                        |
| Season shield achievement (v1.1)                                  | Past podiums recomputed with current adjustments can drift (OD-22)                                                                                          | Operator ruling; `loadSeasonTotalsUpTo` (one aggregate grouped by season, `season <= current`), `pastPodiums`, best podium wins, latest season on a tie                                                                                                               |
| A banner option on `/pago` (`pagoReplyImage`)                     | D-49 (1) keeps `/pago` unchanged                                                                                                                            | A guild boolean defaulting off, so the defaults pin holds                                                                                                                                                                                                             |
| pt-BR error reply for `/pago`                                     | `/pago` shows the SDK's English "Something went wrong." publicly after a failure past its defer; changing it changes `/pago`, which D-49 (1) keeps as it is | Its own decision. Suggested text `Não consegui concluir o /pago agora. Tente de novo em instantes.`: the wrapper cannot tell a failed insert from a failed ranking read, and a retry is safe because the primary key makes it idempotent. Success path byte-identical |
| Control Center image preview                                      | D-45 passed over a render endpoint; rule 3                                                                                                                  | A protocol change in both SDKs, or a generic static `x-ui` sample image; a decision either way                                                                                                                                                                        |
| Self-updating ranking message                                     | D-49 (23)                                                                                                                                                   | A bot-owned channel message, channel permissions, a job                                                                                                                                                                                                               |
| `ProfileBadge` thumbnail                                          | No command needs it                                                                                                                                         | A use case                                                                                                                                                                                                                                                            |
| Content lines as config fields (`statsMessage`, `rankingMessage`) | Fixed copy is enough for v1, as the guard texts are today                                                                                                   | Fields with placeholders, if the operator wants to edit them                                                                                                                                                                                                          |
| Noto Sans subset for Cyrillic and Greek names                     | v1 strips them                                                                                                                                              | An OFL subset in `assets/fonts`, regenerated coverage                                                                                                                                                                                                                 |
| `checkinLabel` field                                              | Only matters with `pointsPerCheckin` > 1 and default labels                                                                                                 | A guild string field                                                                                                                                                                                                                                                  |
| A shared render package                                           | One consumer                                                                                                                                                | Move `src/render/` when a second bot needs it                                                                                                                                                                                                                         |

## Appendix A. D-49 draft

Row for the index table:

`| D-49 | pago renders /stats and /ranking as images with Satori and resvg; embeds remain for three cases. |`

Entry:

> ### D-49. pago renders /stats and /ranking as images; embeds remain for three cases
>
> **Decided 2026-12-10.** pago 0.5.0 adds two member commands with no options. `/stats` answers with a 960 × 416 PNG of the caller's season (the Pago Profile banner); `/ranking` with a 960 × H PNG of the season's ranking (the Pago Profile ranking table). Each image is rendered per invocation inside the bot: Satori 0.64.3 builds an SVG from an element tree written with a small `h()` factory in `bots/pago/src/render/` (no `.tsx`), and @resvg/resvg-js 2.6.2 rasterises it with its synchronous call; both pinned exactly. Fonts (Saira Condensed 700 and 800, Barlow 700, OFL) ship in the image and load once per process. No network at render time: names with glyphs outside the fonts are filtered by a codepoint set generated at dev time and committed, then fall back to the username, then `MEMBRO`; avatars are fetched by the bot as static PNGs with timeouts. No PNG cache; avatar bytes in a small LRU keyed by URL; names and totals are fetched fresh on every call. No blur anywhere (the panel shadow is a gradient strip); renders are serialised; Node runs with `--expose-gc` and calls `gc()` after each render; `mem_limit` stays 256m, and memory is measured with `docker stats` after deploy. Both commands are public unless the guild sets `statsEphemeral` or `rankingEphemeral`, and visibility is read before `deferReply`. `imageTheme` (`night` by default, or `day`) and `imageCooldownSeconds` (0 to 300, default 10) are guild fields. The cooldown is keyed `guild:user:command`, checked before the defer and answered ephemerally with `<t:…:R>`; concurrent `/ranking` calls in a guild share their in-flight member lookups and, when their images would be identical, one render, while each reads totals itself. Guard replies (no guild, no database, `config.version` null, cooldown) are ephemeral plain text; both commands refuse while `config.version` is null, as `/pago` does. The ranking image draws `min(rankingSize, 10)` rows and the footer `E MAIS N PARTICIPANTES`; `rankingSize` and its maximum are unchanged and still govern the text ranking; a caller below the drawn rows gets no extra row, and the content line gives their position. Departed members stay listed: `client.users.fetch` for `globalName ?? username` with the default avatar `(BigInt(id) >> 22n) % 6n`, then `EX-MEMBRO`. Medals are always drawn on images, whatever `showMedals` says. On a canvas, `emptyRankingText` is uppercased with emoji and the trailing full stop stripped, drawn as a wrapping label. The week strip is the rolling last seven days ending today; the streak label is the current streak, the diamond the best streak in the season. Achievements: all three shapes are built; target (check-ins) and diamond (best streak) are wired in v1; the shield is deferred to v1.1 (OD-22). Figures are out of v1 (OD-21); if they ever ship, it is behind a guild boolean `showFigure`, from a frozen, append-only ordered list picked by `FNV-1a(userId) % N`, with shadows pre-baked. Embeds remain only for `/pago`'s configured embed (D-43), and as the pt-BR fallback with `buildRankingEmbed`, sent with `editReply` and never a rethrow, when a render fails, the PNG exceeds the interaction's attachment limit, or the bot lacks Attach Files. Each image goes out as a bare attachment with pt-BR alt text of at most 1024 characters and one content line, `allowedMentions: { parse: [] }`. There is no Control Center image preview in v1. `/pago`'s reply and the embed colour default are unchanged; the operator may set `#ee0000` in the Control Center. Images are current at the time of the command and never edited afterwards; a self-updating ranking message is out of scope. Nothing changes in the protocol, the SDKs, the control plane or the dashboard code; `contractVersion` stays `1`. Plan: `docs/14-pago-images-plan.md`.
> **Considered:** sending the images as embed images under `/pago` (as the design system first described); keeping text-only replies; a content-hash PNG cache; a time-to-live cache; sharing one data read between concurrent `/ranking` calls; resvg's `renderAsync` on the libuv pool; `@resvg/resvg-wasm`; `sharp`; a worker thread; `.tsx` with `satori/jsx`; a render package or SDK feature; gateway op 8 for member lookups; network glyph fallback (Twemoji, Google Fonts); raising `mem_limit`; a Control Center preview endpoint.
> **Why:** The design system's banner and ranking cannot be expressed as embeds (ten avatars, aligned columns, drawn medals, brand fonts), and they are worth sending only if they are current, which means rendering on each call inside the bot. Dedicated commands leave `/pago`'s operator-authored embed (D-43) as it is. Without blur, a ranking renders in about 160 ms at 0.5 CPU and the process peaked near 150 MB under 256 MB in the spike with the synchronous raster; `renderAsync` kept about 35 MB per pool thread and peaked at 210 MB, and blurred shadows took over a second and ran out of memory. Reading totals per call keeps every image current; sharing member lookups bounds REST use. Pinning guards against a fast-moving Satori whose undocumented behaviour the layout touches. Plain attachments carry alt text, which embed images do not. REST member lookups need no privileged intent. Figure licensing and past-season podiums need the operator's ruling first.

## Appendix B. Open decision rows

| ID    | Decision                       | Recommendation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Decide before    |
| ----- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| OD-21 | pago figures on images         | Resolved by D-50 (2026-12-10). Kept here for the record.                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| OD-22 | pago season shield achievement | The shield needs each past season's final podium. Past totals would be recomputed with the current `adjustments` (max 100, prunable), and the 0.2.0 `adjustments` table is not read, so a past podium can change after the fact. Recommendation: accept that drift and document it, then wire the shield (one aggregate grouped by season, `season <= current`; best podium wins, latest season on a tie). Alternative: store final podiums when a season is raised, which needs a migration and a job. | Before pago v1.1 |
