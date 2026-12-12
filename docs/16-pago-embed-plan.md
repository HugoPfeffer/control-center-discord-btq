# 16. pago: native `/pago` embed and a decluttered Control Center page

Status: implemented 2026-12-12 (uncommitted), decision D-53. Shared contract for every agent working on this change. Scope is `/pago` plus generic, front-end-only dashboard changes. `/ranking` and `/stats` behaviour must not change (see section 5).

## 1. Decisions taken by the operator

1. `/pago` replies with one operator-designed embed and nothing else: no text above it, no ranking list. Members see the ranking with `/ranking`.
2. The embed uses only Discord-native markup, which Discord itself renders. The bot substitutes nothing: no `{user}`, `{total}`, `{season}` or `{ranking}`, and no template code. The operator types `<@USER_ID>`, `<t:UNIX:R>` and so on literally.
3. Default embed text is `Pagou o treino!` in the description. Discord already prints "**Name** used /pago" above every slash command reply, which names the member natively.
4. A repeated `/pago` on the same day gets a fixed, private (ephemeral) pt-BR text, not configurable: `Você já pagou o treino hoje. Só um /pago por dia conta.`
5. The text fallback of `/stats` and `/ranking` (render error, size limit, send failure, no Attach Files; E2 and E3 of `docs/14-pago-images-plan.md` section 3) keeps today's default look, frozen in code: colour `#2ecc71`, title `🏆 Ranking de treinos`, description = the ranking lines (or `emptyRankingText`), footer `Só um /pago por dia conta para o ranking.`, no other keys. It no longer reads any embed configuration. Under the 0.5.0 defaults its output is byte-for-byte what it was.
6. Work builds on `main`. `feat/pago-points` will rebase onto it later.

## 1a. Merged with the points work (PR #28, D-51 and D-52), 2026-12-12

This branch was rebased onto `main` after PR #28 merged. The operator chose to keep the points feedback as fixed text:

- The seven message templates from D-51/D-52 (`countedMessage`, `repeatMessage`, `progressMessage`, `capMessage`, `achievementMessage`, `penaltyMessage`, `restMessage`) are removed with their placeholders, as are `embed` and `fillTemplate`.
- A counted `/pago` sends fixed pt-BR lines as message content above `pagoEmbed`, built in `ranking.ts` `buildReplyContent(facts, labels)` with template literals: `✅ **+{gained}** · {N treino(s) seguido(s)} · x{multiplier}. Você agora tem **{total with label}** no ranking.`; then `Próximo: x{m} no {n}º treino seguido.` when a next step exists, else `Multiplicador máximo (x{m}).` when the multiplier is above 1; then `🏅 Nova conquista: {badge}!` per badge reached. Content is clipped to 2000 UTF-16 units.
- The private follow-up after a counted `/pago` is `buildPrivateContent({ lost, streakLost })`: `🔁 Nova sequência começando. A de {N treino(s) seguido(s)} terminou (-{lost}).` when `lost > 0`, else `''` (not sent). There is no rest notice any more.
- A repeat is `REPEAT_TEXT`, private, as in 1.4; `runPago` returns before computing badges or totals.
- Version 0.7.0. The streak fields (`streakSteps`, `streakPenalty`, `restWeekdays`, `pausedDays`) join `Shared by all commands`, after `pointsPerCheckin`. The point labels move there too, right after `pointsPerCheckin`, because `/pago`'s points line now uses them; `/ranking and /stats` keeps `imageTheme`, `showFigure`, `imageCooldownSeconds`, `statsEphemeral`, `rankingEphemeral`, `rankingSize`, `emptyRankingText`, `showMedals`.

## 2. Bot changes (`bots/pago`, version 0.6.0)

### 2.1 Manifest

- Remove `embed`, `countedMessage`, `repeatMessage`.
- Add `pagoEmbed` (guild scope, `x-ui.widget: "embed"`): the same embed shape, caps and `required` lists as the old `embed` (colour, title, url, description, author, thumbnailUrl, imageUrl, fields, footer, timestamp), except that `description` has the pattern `^$|^[\s\S]*\S[\s\S]*$` (empty, or not only whitespace), not the `{ranking}` one. No `previewValues`, no `previewMessages`. Default:
  `{ "color": "#2ecc71", "title": "", "url": "", "description": "Pagou o treino!", "author": { "name": "", "url": "", "iconUrl": "" }, "thumbnailUrl": "", "imageUrl": "", "fields": [], "footer": { "text": "", "iconUrl": "" }, "timestamp": false }`.
  A new key name, not `embed`, so a stored 0.5.0 embed holding `{ranking}` is never sent literally: the control plane leaves undeclared keys out of every push, and they leave the stored document at its next save (as with D-43).
- Every other key keeps its name, type, limits and default.

### 2.2 Code

- New pure module `src/pago-embed.ts`: `buildPagoEmbed(embed, now)` turns the stored `pagoEmbed` into a Discord API embed. Copies text as written (no substitution of any kind), omits empty keys (no title, link, author without name, footer without text, fields, pictures, timestamp unless on), sends a link only when `new URL()` parses it with `http:`/`https:` and a host (reuse `httpUrl` from `ranking.ts`, exported), colour via `embedColorValue`. A missing key reads as empty and a missing colour as `#2ecc71`. If the result would be empty (Discord refuses an empty embed), the description is `Pagou o treino!`.
- `runPago` records the check-in and returns either `{ counted: true, day, season, embed }` or `{ counted: false, day, season, content: REPEAT_TEXT }`. It no longer loads totals.
- `index.ts`: defer publicly as now (invariant 13). Counted: `editReply({ embeds: [embed], allowedMentions: { parse: [] } })`. Repeat: `deleteReply()`, then `followUp({ content, flags: Ephemeral, allowedMentions: { parse: [] } })`; a failure is logged, never rethrown.
- `ranking.ts`: `buildRankingEmbed(rows, season, settings, now)` keeps its signature and `RankingEmbed` type so `images.ts` does not change; it builds the frozen look of 1.5. `EmbedSettings` drops `embed`. Delete `fillTemplate`, `buildReplyContent`, `ReplySettings`, `ReplyFacts` and the loose-embed reading. `CheckinStore.loadTotals` goes if nothing but `/pago` used it.
- No `{…}` placeholder handling remains anywhere in `bots/pago/src`.

## 3. Control Center page for pago

### 3.1 Groups (manifest `x-ui.group` and `x-ui.order` only; property order sets group order)

| Group                    | Fields, in order                                                                                                                                                                    |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/pago`                  | `pagoEmbed`                                                                                                                                                                         |
| `/ranking and /stats`    | `imageTheme`, `showFigure`, `imageCooldownSeconds`, `statsEphemeral`, `rankingEphemeral`, `rankingSize`, `pointLabelSingular`, `pointLabelPlural`, `emptyRankingText`, `showMedals` |
| `Shared by all commands` | `timezone`, `dayStartHour`, `pointsPerCheckin`, `season`, `adjustments`                                                                                                             |

Why each lands where it does: after 0.6.0 `/pago` reads only `pagoEmbed` and the shared data fields. The labels, `rankingSize`, `emptyRankingText` and `showMedals` feed only the images and their text fallback. `timezone` and `dayStartHour` set the day for `/pago` and the week and streak of `/stats`; `pointsPerCheckin` prices check-ins every command reads; `season` and `adjustments` govern all three. Descriptions that say a field affects `/pago`'s reply are corrected; nothing else in a field changes.

### 3.2 Collapsible groups (generic, `platform/dashboard`, every bot)

- Each top-level group stays a `<fieldset>` named by its title (role `group`), with a disclosure button in its legend (`aria-expanded`, `aria-controls`) showing the title and how many settings it holds.
- The first group starts open, the others closed. A group that holds a validation error (client or server) opens itself.
- A closed group keeps its fields mounted but hidden (`hidden`), so drafts inside it (the embed builder's JSON panel, unsaved values) survive collapsing.
- Global and guild mode behave the same. Values, saving, defaults and overrides do not change.

### 3.3 Discord formatting reference (generic, inside the embed builder)

A short, closed-by-default "Discord formatting" disclosure in the embed builder lists the native markup verified in section 4, one line each, with where it renders. Static content in the dashboard, not manifest data, since Discord's markup is the same for every bot. The preview shows each item the way Discord does, and leaves raw what Discord leaves raw.

## 4. Verified native markup

Syntax from Discord's message formatting reference (docs.discord.com/developers/reference#message-formatting). Placement in embeds from the discord.js guide ("Mentions of any kind in embeds will only render correctly within embed descriptions and field values"; "Mentions in embeds will not trigger a notification") and Discord support community reports; each item was checked by a second, independent pass. Only these go in the dashboard list:

| Syntax                         | One line for the list                                                                                                                                             |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<@USER_ID>`                   | Mentions a member. Never notifies them inside an embed.                                                                                                           |
| `<@&ROLE_ID>`                  | Mentions a role, in the role's colour. Never notifies.                                                                                                            |
| `<#CHANNEL_ID>`                | Links a channel.                                                                                                                                                  |
| `<t:UNIX>` or `<t:UNIX:STYLE>` | A date shown in each reader's own timezone. UNIX is in seconds.                                                                                                   |
| styles `t T d D f F s S R`     | 16:20 · 16:20:30 · 20/04/2021 · 20 April 2021 · default f: 20 April 2021 16:20 · F: with weekday · s: 20/04/2021 16:20 · S: with seconds · R: "4 years ago", live |
| `<:NAME:ID>`, `<a:NAME:ID>`    | A custom emoji of the server, static or animated.                                                                                                                 |

All of these render only in the description and in field values. In the title, author, field names and footer Discord shows the raw text. Unicode emoji work everywhere. IDs come from Discord's Developer Mode (right-click, Copy ID).

Left out because no source covers them inside embeds: slash command mentions `</NAME:ID>`, guild navigation `<id:customize>` and the like, game profiles `<@$ID>`, `@everyone`/`@here` (never ping from an embed), spoilers, headers, lists, subtext.

Preview rules that follow (the preview must show what Discord shows):

- Description and field values: markdown, masked links, mentions (`@user`, `@role`, `#channel` chips), timestamps for all nine styles (add `s`: short date and short time; `S`: short date and medium time), and custom emoji as `<img>` from `https://cdn.discordapp.com/emojis/ID.png` (`.gif` when animated), alt `:NAME:`, emoji-sized.
- Title and field names: emphasis markdown only (bold, italic, underline, strike); mentions, timestamps, links and custom emoji stay raw text.
- Author name and footer text: plain text, nothing rendered.

## 5. Out of bounds

- No change to `images.ts`, `profile.ts`, `replies.ts`, `identities.ts`, `avatars.ts`, `cooldown.ts`, `store.ts`'s `ProfileStore`, `render/`, `commands.ts` (except the `/pago` description line, which stops promising a ranking), or the `/stats` and `/ranking` outputs, guards, cooldowns or tests' expectations.
- No protocol change: `config-schema.rules.json`, `x-ui` keys, `contractVersion` stay. The dashboard's generic `previewValues` support stays (other bots use it).
- No commits, no installs, no pushes by agents.
