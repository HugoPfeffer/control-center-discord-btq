# Dashboard

React + Vite single page app, title "Control Center". It talks only to the control plane's dashboard API (`platform/control-plane/openapi/dashboard.openapi.yaml`) and contains **no bot-specific code, ever**: a bot's configuration UI is generated from the `configSchema` in its manifest. This file is the architecture and the component contracts; keep it current when either changes.

## Stack

| Concern   | Choice                                                                                                                                      |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| UI        | React 19, function components, hooks. No UI component library, no CSS framework: one `src/styles.css` with CSS variables, light and dark.   |
| Routing   | `react-router-dom` 7, `BrowserRouter`. Caddy (production) and Vite (dev) fall back to `index.html`.                                         |
| Data      | `fetch` through `src/api/client.ts`. Types generated from the OpenAPI file by `openapi-typescript` into `src/generated/api.ts` (committed). |
| Forms     | A hand-written renderer, `src/schema-form/`, over the config-schema subset. No form library (decision D-38).                                |
| Live data | `usePolling` for lists and status; `EventSource` for the log stream.                                                                        |
| Tests     | Vitest + jsdom + Testing Library. Colocated `*.test.tsx`. Playwright for the browser flow, in `e2e/`, run in CI against `tools/dev-stack`.  |

## Layout

```
platform/dashboard/
  index.html
  vite.config.ts            # dev proxy: /api, /auth, /dev, /healthz, /media -> http://127.0.0.1:8080
  vitest.config.ts          # jsdom, setup file src/test/setup.ts
  playwright.config.ts
  Dockerfile                # build context = repository root; final image only holds /dist
  e2e/                      # Playwright specs
  src/
    main.tsx                # createRoot, BrowserRouter, <App/>
    App.tsx                 # auth gate and routes
    styles.css
    generated/api.ts        # openapi-typescript output. Never edit.
    api/
      types.ts              # named aliases over generated types (Bot, ConfigView, Guild, ...)
      client.ts             # one function per endpoint, ApiError, onUnauthorized
    hooks/
      usePolling.ts
      useAsyncAction.ts
    components/             # Layout, Card, Tile, PageHeader, BotHeader, BotActions, HealthStrip, LatencyChart,
                            # InlineConfirm, Announcer, Badge.tsx (Badge, StatusBadge), Icon, Spinner, ErrorNote,
                            # TimeAgo, tones.ts (botTone), botLock.ts, testFixtures.ts (makeBot for tests)
    schema-form/
      types.ts              # ConfigSchema, PropertySchema, FieldError
      SchemaForm.tsx        # the public component
      fields.tsx            # one field renderer per supported shape
      model.ts              # pure helpers: ordering, grouping, defaults, error lookup
      idScope.ts            # the per-instance id prefix that every control's id starts with
      UnsupportedSchemaError.ts
      embed/                # the embed widget, see "Embed widget"
      MediaUpload.tsx       # the shared upload button and picker for images and audio (D-48, D-57)
      AudioControl.tsx      # the audio widget: URL, upload, preview and duration, see "Audio widget"
      fixtures/cs2-tracker.schema.json
      SchemaForm.test.tsx
      all-manifests.test.tsx  # snapshot test over every bot manifest, see rule 8
    pages/
      LoginPage.tsx
      BotsPage.tsx            # Overview; rows of the "Needs attention" card come from problems.ts
      BotDetailPage.tsx
      ConfigPage.tsx          # the scope tabs and the guild list; renders the three tabs below
      ConfigGlobalTab.tsx
      ConfigGuildTab.tsx
      ConfigHistoryTab.tsx
      ConfigSaveBar.tsx       # the sticky save bar of a form panel
      configDraft.ts          # useConfigDraft: the draft, its baseline and the three-way rebase
      LogsPage.tsx
      logFormat.ts            # parses and caps log lines, filters them, reads stream events
      PlatformPage.tsx
      problems.ts             # the Overview "Needs attention" rows, a pure function
      botFormat.ts            # delivery labels, health ok share, summarizePayload, pluralize
    test/setup.ts
```

## Routes

| Path               | Page          | Data                                                                                        |
| ------------------ | ------------- | ------------------------------------------------------------------------------------------- |
| `/`                | BotsPage      | `GET /api/v1/bots` (5 s), `GET /api/v1/health/summary` (60 s).                              |
| `/bots/:id`        | BotDetailPage | `GET /bots/:id` (5 s), `/health` (30 s), `/health/summary` (60 s), `/guilds`, `/events`.    |
| `/bots/:id/config` | ConfigPage    | `GET /bots/:id/config`, `/guilds`, `/config/revisions`; PUT/DELETE/POST restore, POST push. |
| `/bots/:id/logs`   | LogsPage      | `EventSource('/api/v1/bots/:id/logs/stream?tail=500')`.                                     |
| `/platform`        | PlatformPage  | `GET /platform/status` (10 s), `/platform/events`, `POST /platform/alerts/test`.            |

Auth gate (`App.tsx`): on mount call `GET /api/v1/me`. While loading show a spinner. On 401 render `LoginPage`, whose only action is a link to `/auth/login` (a full page navigation, not fetch). Any later 401 from any call flips the app back to `LoginPage` through `onUnauthorized`. Logout is `POST /auth/logout` followed by `window.location.assign('/')`.

## API client contract (`src/api/client.ts`)

- Every function returns the parsed JSON typed with the aliases in `src/api/types.ts`; no `any`.
- Non-2xx throws `ApiError` with `status: number`, `message: string` (the body's `error`), and `details: FieldError[]` (the body's `details`, empty when absent).
- `credentials: 'same-origin'` on every call; JSON bodies send `content-type: application/json`. A `Blob` body (only `uploadMedia`) is sent raw, not as multipart, with `content-type` set to its own type when that is `image/png`, `image/jpeg`, `image/gif` or `image/webp`, else `application/octet-stream`; the server reads the type from the bytes (D-48).
- `MEDIA_TYPES` (those four image types), `MEDIA_MAX_BYTES` (5242880, 5 MiB) and `isMediaType(type)` are exported for the embed widget's image check. The audio limit (`AUDIO_MAX_BYTES`, 10 MiB) lives with the audio widget. Only `uploadMedia` and `fetchMedia` touch `/media`.
- `onUnauthorized(listener): () => void` registers a listener called on any 401.
- `GET /bots/:id/guilds` answers 503 with `{ error, guilds: [] }` when the bot is down: `getGuilds` returns `{ guilds: [], unavailable: true }` in that case instead of throwing.

### Client functions

```ts
getMe(): Promise<Me>
logout(): Promise<void>
listBots(): Promise<Bot[]>
getBot(id: string): Promise<Bot>
startBot(id: string): Promise<Bot>
stopBot(id: string): Promise<Bot>
restartBot(id: string): Promise<Bot>
getHealth(id: string, since?: string): Promise<HealthSample[]>
getGuilds(id: string): Promise<{ guilds: Guild[]; unavailable: boolean }>
getBotEvents(id: string, limit?: number): Promise<PlatformEvent[]>
getConfig(id: string): Promise<ConfigView>
putGlobalConfig(id: string, document: Record<string, unknown>): Promise<number>      // resolves to the new version
putGuildConfig(id: string, guildId: string, document: Record<string, unknown>): Promise<number>
deleteGuildConfig(id: string, guildId: string): Promise<number>
listRevisions(id: string): Promise<Revision[]>
restoreRevision(id: string, version: number): Promise<number>
resendConfig(id: string): Promise<number>                                            // POST .../config/push, D-44
getHealthSummary(hours?: number, bucketMinutes?: number): Promise<HealthSummary>     // defaults 24, 15
logStreamUrl(id: string, tail?: number): string
getPlatformStatus(): Promise<PlatformStatus>
sendTestAlert(): Promise<boolean>                                                    // resolves to `sent`
getPlatformEvents(limit?: number): Promise<PlatformEvent[]>
uploadMedia(file: Blob): Promise<StoredMedia>                                        // POST /api/v1/media, raw body, D-48, D-57
fetchMedia(path: string, signal?: AbortSignal): Promise<Blob>                        // GET a same-origin /media/... path, for the audio preview (D-58)
onUnauthorized(listener: () => void): () => void
```

`src/api/types.ts` exports `Me`, `Bot`, `Version`, `MediaUpload`, `StoredMedia` (an alias of the generated `MediaUpload`, the answer of `POST /api/v1/media`: an image type or `audio/ogg`, with `durationSeconds` for audio), `HealthSample`, `HealthSummary`, `HealthBucket`, `Guild`, `PlatformEvent`, `ConfigView`, `Revision`, `PlatformStatus`, all derived from `src/generated/api.ts`, plus `FieldError` re-exported from the schema-form types.

## Shared components and hooks

```ts
// components/
Layout(props: { user: Me; bots: Bot[] | undefined; onLogout: () => void; children: ReactNode })
  // the shell: sidebar (brand, Overview, a "Bots" section with one link per bot and its status dot, a "System" section
  // with Platform, then the user and Sign out at the bottom) and <main>. Polls nothing itself; App passes the bot list.
  // Each bot link has a dot coloured by botTone() plus visually hidden text naming the state (".sr").
  // At 860 px and below the sidebar becomes a sticky top bar whose links scroll sideways.
PageHeader(props: { title: string; sub?: ReactNode; crumb?: ReactNode; right?: ReactNode })   // h1 (32 px), sub line
Card(props: { title: string; sub?: ReactNode; right?: ReactNode; span?: 1 | 2 | 3; keep?: boolean; className?: string; children })
  // <section class="card"> with a card-head (h2 + sub, right slot); span maps to the grid classes span2/span3
Tile(props: { icon: IconName; tone: Tone; value: ReactNode; label: string; note?: ReactNode })
  // stat tile: icon tinted by tone, large value, label, small note in the tone colour (muted tone -> muted note)
Icon(props: { name: IconName; className?: string })   // inline SVG, aria-hidden; icons: grid, bot, server, power, users,
                                                      // refresh, bell, activity, signal, check, alert, logout
Badge(props: { tone: Tone; title?: string; children })         // Tone = 'good' | 'warn' | 'bad' | 'neutral'
StatusBadge(props: { value: string })                          // tone table below; text is the value with "_" -> " "
HealthStrip(props: { buckets: HealthBucket[]; label: string; compact?: boolean })
  // role="img", aria-label = `${label} health, last 24 hours: ${stripWords(buckets)}`; one cell per bucket,
  // flex 1 1 0 / min-width 0, classes health-ok|degraded|starting|stopping|unreachable|none; compact = 28 px tall
stripWords(buckets: HealthBucket[]): string   // "97% ok · 1 degraded · 2 starting · 1 unreachable"; "No samples yet"
                                              // ok % is of buckets with data; starting and stopping count as "starting"
HealthLegend()                                // ok, degraded or starting, unreachable, no data
LatencyChart(props: { samples: HealthSample[]; label: string })
  // SVG area chart of payload.discord.latencyMs over time (samples without a number are gaps), y axis from 0 to a
  // rounded max with 3 gridlines and labels in ms, x axis with 4 time labels; sized by a ResizeObserver on its box;
  // role="img" with an aria-label giving latest, median and max. "No latency reported" when there are no numbers.
InlineConfirm(props: { question: string; confirmLabel: string; danger?: boolean; onConfirm; onCancel })
  // the in-page confirmation that replaces window.confirm: a row with the question, a confirm button that takes
  // focus when it appears, and Cancel; Escape cancels. Focus returns to the button that opened it.
BotActions(props: { bot: Bot; where: string; onChanged: () => void })
  // Start / Stop / Restart. Stop and Restart open InlineConfirm in place ("Stop hello?"); Start does not.
  // Disabled while a request for that bot is in flight and when it makes no sense (Start while running, Stop while
  // stopped, anything while unprovisioned). Each button's aria-label names the bot ("Restart hello"). Announces the outcome.
Announcer / useAnnounce(): (text: string) => void
  // one visually hidden role="status" aria-live="polite" region mounted once by App, outside the routed content,
  // so saves, restarts and test alerts are read out even though the page re-renders
Spinner(props: { label?: string })       // role="status"; shows "Loading" when no label is given
ErrorNote(props: { error: unknown })     // role="alert"; renders nothing for null or undefined; an Error (ApiError included)
                                         // shows its message, a string shows itself, anything else "Unexpected error"
TimeAgo(props: { iso: string | null })   // "just now" under 10 s, then "N s ago", "N min ago", "N h ago", "N d ago"; the title is
                                         // the ISO string; "never" for null
```

Every confirmation is `InlineConfirm`; the dashboard never calls `window.confirm`. `BotActions` lives in `components/`, not `pages/`.

StatusBadge tones (`components/Badge.tsx`): `good` for `ok` and `running`; `warn` for `degraded`, `starting`, `stopping` and `stale`; `bad` for `unreachable` and `crash_looping`; every other value is `neutral`.

Tones and colour: `botTone(bot)` is the single source for a bot's colour. `bad`: state `crash_looping`, or running with health `unreachable`. `warn`: `unprovisioned`, `unknown`, health `degraded`, or a config push that failed (`config.stale && config.lastError`). `neutral`: `stopped`, `starting`/`stopping`, or no health yet. `good`: running, health ok, config applied. Colour carries status only: mint (`--mint`) is also the accent for the active nav item, focus rings and primary buttons, but no decorative series colours exist. Status is never colour alone; every dot, cell and tile has words next to it or in its accessible name.

### Hooks

```ts
usePolling<T>(load: () => Promise<T>, intervalMs: number, deps: readonly unknown[]):
  { data: T | undefined; error: unknown; loading: boolean; refresh: () => Promise<void> }
  // Loads at once and every intervalMs. A failed load sets `error` and keeps the last `data`; a successful load
  // clears `error`. Only the most recently started load may write state, so a slow poll cannot overwrite a newer
  // refresh(). A change in `deps` drops `data` and starts a new cycle. Results that arrive after unmount or after
  // a deps change are ignored. refresh() runs one load now and restarts the interval.
useAsyncAction<A extends unknown[]>(action: (...args: A) => Promise<void>):
  { run: (...args: A) => Promise<void>; pending: boolean; error: unknown; clearError: () => void }
  // run sets pending and clears the error, runs the action, and records a thrown error in `error`. run never rejects.
```

CSS class names from `src/styles.css`: `shell`, `side`, `main`, `grid`, `span2`, `span3`, `keep`, `fill`, `card`, `card-head`, `tiles`, `tile`, `table`, `badge badge-good|warn|bad|neutral`, `btn`, `btn-primary`, `btn-danger`, `btn-small`, `pill-tabs`, `scope-tabs`, `tab`, `tab-active`, `field`, `field-help`, `field-error`, `muted`, `small`, `mono`, `row`, `stack`, `log-view`, `log-line`, `log-debug|info|warn|error`, `health-strip`, `health-cell`, `strips`, `issues`, `issue`, `cmd`, `savebar`, `notice`, `notice-warn`, `notice-error`, `sr`.

## Visual design

The approved prototype is the reference for every measure here; port its values, not its markup. Night-mode analytics style: charcoal ground, raised rounded cards, one mint accent, amber and red for status only.

- **Tokens** (`:root`, light first, dark under `prefers-color-scheme: dark` unless `data-theme="light"`, and under `data-theme="dark"`):

  | Token         | Light     | Dark      | Use                                                    |
  | ------------- | --------- | --------- | ------------------------------------------------------ |
  | `--bg`        | `#eceef3` | `#1a1c24` | page                                                   |
  | `--side`      | `#ffffff` | `#1f2129` | sidebar                                                |
  | `--surface`   | `#ffffff` | `#252731` | cards                                                  |
  | `--surface-2` | `#f3f5f8` | `#1d1f27` | tiles, inputs, issue rows                              |
  | `--border`    | `#e1e4eb` | `#2d303b` | hairlines                                              |
  | `--text`      | `#151821` | `#f3f4f7` | ink                                                    |
  | `--muted`     | `#5b6272` | `#9a9fad` | secondary text                                         |
  | `--mint`      | `#0f6e5d` | `#a6e8dc` | accent text and lines, "ok"                            |
  | `--mint-fill` | `#2a9682` | `#a6e8dc` | filled marks: strip cells, chart area, active nav pill |
  | `--mint-soft` | `#dcf3ed` | `#2b3b3b` | ok badge ground                                        |
  | `--amber`     | `#8a5200` | `#f7b149` | warn                                                   |
  | `--red`       | `#b3261e` | `#ff8a80` | bad                                                    |
  | `--track`     | `#e6e9ef` | `#30333e` | empty strip cells, chart gridlines                     |

  Badge and notice grounds mix the tone colour into the surface (`color-mix(in srgb, var(--amber) 16%, var(--surface))`), as the prototype does. Values not listed (log view, Discord preview colours) keep what `styles.css` has today.

  Radius 18 px on cards, 12 px on tiles and issue rows, 8 px on buttons and inputs, 999 px on badges. Card padding 22 px. Font: `Inter, ui-sans-serif, system-ui, sans-serif` (no web font is loaded; Inter is used when installed). Sizes: h1 32 px/1.1 weight 700, card h2 17 px weight 650, body 14 px, small 12.5 px, tile value 22 px weight 700.

- **Shell**: sidebar 236 px wide, full height, brand at the top (logo square in mint and "Control Center"), nav items 44 px tall with 12 px radius; the active one is a mint-fill pill with `--on-mint` text, and its status dot gets a 2 px ring in the sidebar colour so it stays visible. Main column max 1240 px, padding 28 px (16 px on phones).
- **Grid**: 3 columns from 1101 px, 2 columns from 701 px, 1 column below. `span2`/`span3` span 2/3; at 1100 px and below `span2.keep`, `span3` and `fill` take the full row. 20 px gaps.
- **Focus**: 2 px mint outline, 2 px offset; scope tabs use `outline-offset: -2px` so the ring is not clipped. `html { scroll-padding-bottom: 96px }` so the sticky save bar never hides a focused field; on phones also `scroll-padding-top: 64px` for the sticky top bar.
- **Phones (700 px and below)**: small buttons get `padding: 9px 13px` (44 px targets); strips stack name, bar, words.

## Page behaviour

Every page starts with `PageHeader`; bot pages put a crumb ("Overview / <name>") above the title and a header row (`BotHeader`: name, state and health badges, pill tabs Overview / Configuration / Logs with `aria-current="page"` on the active one; an unprovisioned bot has no configuration, so it gets no Configuration tab, and `BotActions`).

**BotsPage (Overview).** Title "Overview", sub "Every bot on this VM at a glance". In order:

1. **Needs attention** (`Card span 2 keep`). `problems(bots)` in `src/pages/problems.ts`, a pure function with its own tests, returns one row per problem, worst first (severity 3 bad, 2 warn, 1 notice, 0 in progress). For each bot, from its state:
   - `unprovisioned` (2, warn, "Not provisioned"): "It has no database schema or platform token yet. On the VM, provision it, then recreate its container:" and a `<code class="cmd">` block with two lines, `docker compose run --rm control-plane provision <id>` and `docker compose up -d --force-recreate --no-deps <id>`; fix "Copy commands" (clipboard, "Copied" for 2 s, or "Select and copy it by hand").
   - `crash_looping` (3, bad, "Crash looping"): "The container kept exiting, so the platform stopped it. The logs show why."; fix link "Open logs".
   - `unknown` (2, warn, "State unknown"): "Docker did not report a state for its container."; fix "Open logs".
   - `stopped` (0, neutral, "Stopped"): "Offline until someone starts it."; fix "Start".
   - `running` with health `unreachable` (3, bad, "Unreachable"): "The health endpoint has not answered for about N min; last checked X ago."; fix "Restart" (InlineConfirm in this row).
   - `running` with health `degraded` (2, warn, "Degraded"): "Health has reported degraded for about N min; last checked X ago."; fix "Open logs".
   - `running` with health `starting`/`stopping` (0, neutral, "Starting"): "Waiting for its first healthy check."; no fix.
   - `running` with no health (1, neutral, "No health data"): "No health check has come back yet."; fix "Open logs".
   - Independently of the above: `config.stale && config.lastError` (2, warn, "Config not applied"): "It runs vA; vS was refused: `<lastError>`."; fix "Send again" (calls `resendConfig`, then refreshes; announces "Sent v{S} to <name> again.") plus a link "Open config". `config.stale` without an error (0, neutral, "Applying config"): "vS is on its way to the bot."
   - "For about N min" comes from the bot's buckets in the health summary: the start of the current run of the same status, counted back from the newest bucket ("for about 45 min", "for about 3 h", "for over 24 h" when the whole window has it). Left out when there is no summary yet.
   - The card's sub is "N problems, worst first" (severity above 0), or "Nothing broken; in progress below" when only severity 0 rows exist. With no rows at all it shows a check icon and "All bots healthy" / "Every bot is running, answering health checks and on its latest configuration."
   - Each row: icon (alert, or power for neutral) in the tone colour, the bot name linking to its page, a Badge with the tag, the text, the fix at the right (stacked under the text at 700 px and below). Each fix has an `aria-label` naming the bot.
2. **Fleet today** (`Card`, class `fill`, sub "This VM, right now"): four `Tile`s in a 2 by 2 grid. "Bots running" `running / total` (good when all run, warn otherwise; note "N not provisioned", "N not running" or "all of them"); "Guild installs" (sum of `guildCount`; neutral; note "across N bots"); "Config not applied" (count of stale bots; warn when any, else neutral; note "N push failed" or "all applied"); "Health checks ok" (the ok share of all buckets with data in the summary, "97%"; good at 99 % and above, warn below, bad below 90 %; note "last 24 h").
3. **Bots** (`Card span 3`, sub "Open a bot for its health, configuration and logs"): a table with columns #, Bot (name linking to its page; below it `id · version · N guilds` and "Intents: …" with privileged intents as badges), Health, 24 h (a compact `HealthStrip`, then the latest status badge and "97% ok · checked 12 s ago"), State (StatusBadge), Config (delivery text: "defaults", "v3 applied", "v4 pending", or a warn badge "v4 not applied" with `lastError` as its title), Actions (`BotActions where="table"`). Wrapped in a horizontal scroller below 900 px.
4. **Last 24 hours** (`Card span 3`, sub "Worst health status per 15 minutes, newest on the right"): a grid with one row per bot: name link, `HealthStrip compact`, and `stripWords` in a third column, so every strip has the same width and the same time axis. At 1100 px and below the words move under the strip; at 700 px and below name, strip and words stack. `HealthLegend` under it.

**BotDetailPage.** Crumb, title (bot name), sub (description or "No description in the manifest"), `BotHeader`. Then:

- Four tiles: State (StatusBadge value, note "up for 3 h" from `container.startedAt`, or "since …"), Health (latest status in its tone with "checked x ago" only while running; otherwise a neutral "not checked" with "the bot is not running"), Gateway latency (latest `payload.discord.latencyMs` "142 ms", neutral, note "median 24 h: N ms"), Guilds (`guildCount`, note "from the bot" or "unavailable").
- **Health** (`Card span 2 keep`, sub "Worst status per 15 minutes over the last 24 h, newest on the right"): `HealthStrip` (not compact) from the summary, `stripWords` under it, `HealthLegend`, and a `<details>` "Latest checks" with the last 10 raw samples (time, status, config version).
- **Gateway latency** (`Card`, sub "From the health checks, last 24 h"): `LatencyChart`.
- **Guilds** (`Card`): name and id per guild, or the note when unavailable.
- **Manifest** (`Card span 2`): a `<details>` "Show the manifest" around the pretty-printed JSON.
- **Recent events** (`Card span 3`): the events table (time, kind badge, summary). Event tone by outcome: `crash_loop`, and `container.die` whose payload has `deliberate: false`, are bad; `config.failed` and `login.denied` are warn; everything else neutral.

**ConfigPage.** Crumb, title, `BotHeader` with Configuration active. One card "Configuration":

- Card sub: the status line "stored vN · bot runs vM", or "applying…" while a push is in flight. When the push failed (`delivery.stale && delivery.lastError`) a `notice-warn` under it: "The bot did not apply vN: <lastError>" with a "Send again" button (`resendConfig`, then refetch; announce the result).
- Scope selector: a row labelled "Editing" then underline tabs (`scope-tabs`, `role="tablist"` with `aria-label="Configuration scope"`): Global, one per guild, History.
  - Every tab panel stays mounted; inactive panels are hidden, so unsaved edits survive switching tabs.
  - A tab with unsaved edits reads "<name> (unsaved)". History is named by its revisions, and a guild tab by the guild's name when it is known, else by its id.
  - Guild tabs exist only when `capabilities.guildOverrides` is true. Their list is the union of: the guilds of the last successful `/guilds` answer, the guilds that have stored overrides, the guilds added by id in this session, and the guilds with unsaved edits. A `/guilds` answer marked `unavailable` (503, the bot is down or restarting) keeps the previous guild list, so a live tab and its unsaved edits survive it. A successful answer replaces the list.
  - The "Add server by id" form appears only when overrides are supported and there are no live and no stored guilds. Ids are 15 to 22 digits.
- Each form panel ends with a sticky **save bar** (`savebar`, sticky at `bottom: calc(12px + env(safe-area-inset-bottom, 0px))`, raised shadow; class `dirty` adds a mint border while there are unsaved edits): at the left a status text with `id` and `tabIndex={-1}`: "N fields changed" (top-level keys whose value differs from the saved one), a failed save's "Not saved: N fields need attention." in red while those errors remain, "Saved as vN" in mint after a save, otherwise a muted "No unsaved changes"; at the right Discard and Save (Save disabled when nothing changed). After Save or Discard, focus moves to the status text and the outcome is announced. After a failed save focus moves to the first field with an error. Editing a field removes that field's server error, and when none remain the failed-save message goes too.
- Restart required: shown only after a save that changed an `x-restartRequired` field, as a `notice-warn` above the save bar: "Restart required for some of the saved changes." with `BotActions where="restart"` (so Restart confirms like everywhere else).
- Guild tab: "Remove all overrides" asks with `InlineConfirm`; when the tab has unsaved edits the question adds "Unsaved changes here will be lost."
- History tab: the revisions table; "Restore" asks with `InlineConfirm` ("Restore v5?"). When that scope's tab has unsaved edits the question adds "Your unsaved changes to <scope> stay on top of the restored version." A restore keeps those edits: the restored values show in every field the operator did not edit, and the edited fields keep the operator's values. The restore itself is not discarded, and nothing is saved until Save is pressed.
- 400 details go to SchemaForm as `errors`. When the stored configuration changes while a tab has unsaved edits, untouched fields follow the server, edited fields keep the operator's values, and a notice says so.

**LogsPage.** Crumb, title, `BotHeader` with Logs active, then a `Card span 3` "Live output" whose right slot is the connection badge. The bot is polled every 5 s for the header and for its state.

- **Stream.** `EventSource` on `logStreamUrl(id, 500)`. The server replays the tail on every connection. The view holds at most 2000 lines; the oldest are dropped.
- **Connection badge.** `connecting` (neutral), `connected` (good), `reconnecting` (warn), `ended` (neutral). A server `event: error` message is shown in a `role="alert"` line; a plain transport failure shows none.
- **Reconnect.** After an error the stream reopens after 2 s. Each failed attempt doubles the delay, up to 30 s; an open stream resets it.
- **Stopped bot.** When the bot's state is not `running`, the stream is opened once to show its last output. When it closes, the badge reads `ended` and a note says "The bot is not running. Showing its last output; the stream reopens when it starts." Nothing reconnects until the polled state becomes `running`, and then the stream reopens. A bot with no container answers 409, which shows as `ended` with the server's message.
- **Replay.** Each open replaces the view with the replay (cleared when not paused). While paused, the replay is held and replaces the held lines on Resume instead of being appended; the "N new lines" count shows what is held.
- **Controls.** Minimum level (All (debug), Info, Warn, Error; lines with no parsed level always pass). Search over the raw line, case-insensitive. Pause/Resume (paused lines are held, not dropped). Clear empties the view and the held lines. Download saves the buffer (with held lines) as a `.log` file. Follow scrolls to the newest line; it turns off when the user scrolls more than 20 px above the bottom and turns on again at the bottom.
- **Lines.** JSON lines show time (time only), level, message and the remaining fields as dimmed `key=value`; other lines show raw, and stderr is marked. The view is `role="log"` named "Bot logs".

**PlatformPage.** Title "Platform", sub "The control plane and the VM it runs on". Four tiles: Control plane (version, note "started x ago"), Postgres (ok / down in tone), Docker (ok / down, note "server vX · N containers"), Alerts ("webhook set" good / "no webhook" warn). Cards: Operators (the allowlist ids, read only), Alerts ("Send test alert" with its result, announced), Bots (each bot with its status dot and words, linking to it), Recent events (same table and tones as the bot page).

## SchemaForm contract (`src/schema-form/`)

```ts
export interface FieldError {
  path: string;
  message: string;
} // path is a JSON pointer into the document, e.g. "/mapPool/0/slug"

export interface SchemaFormProps {
  schema: ConfigSchema; // the bot's configSchema, verbatim from GET /bots/:id/config
  mode: 'global' | 'guild';
  value: Record<string, unknown>; // global: the full document. guild: the override document (only overridden keys)
  inherited?: Record<string, unknown>; // guild mode: effective global values, shown read-only for fields not overridden
  errors?: FieldError[]; // server-side validation details from a 400
  disabled?: boolean;
  onChange: (next: Record<string, unknown>) => void; // always a new object; never mutate value
}
```

Rules:

1. **Controlled.** SchemaForm holds no document state. Every edit calls `onChange` with a new document.
2. **Which fields.** Global mode renders every top-level property. Guild mode renders only properties with `x-scope: "guild"`.
3. **Order and groups.** Properties are grouped by `x-ui.group` (no group = a first, untitled group), groups in order of first appearance, fields inside a group by `x-ui.order` ascending then declaration order. Each group is a `<fieldset>` with a `<legend>`. The legend holds a disclosure button (`aria-expanded`, `aria-controls`) with the group title and, as its description, the number of settings ("3 settings"). The first group starts open, the others closed; a group that holds a validation error (client or server) opens itself when the error appears, and the user can still close it. A closed group's body stays mounted but `hidden`, so unsaved values and drafts inside it survive collapsing. Collapsing changes no value.
4. **Labels and help.** Label is the property's JSON Schema `title` when it has a non-empty one, else the property name turned from camelCase to words ("announceChannelId" -> "Announce channel id"). `description` and `x-ui.help` render as help text under the field. `x-restartRequired: true` renders a "restart required" badge. Every input has an associated `<label>` (use `htmlFor`/`id` built from the JSON pointer) so tests can find fields with `getByLabelText`. Ids are scoped per form instance (`useId`), because several forms over one schema are mounted together.
5. **Global mode extras.** Each top-level field has a "Reset to default" button, enabled when the value differs from `default`; it sets the field to a deep copy of the default.
6. **Guild mode extras.** Each field has an "Override for this server" checkbox. Unchecked: the key is absent from `value`, the control shows `inherited[name]` and is disabled. Checking it copies `inherited[name]` (or the schema default) into `value`; unchecking deletes the key.
7. **Supported shapes** (exactly the subset `platform/protocol/config-schema.rules.json` allows):

   | Schema                                               | Control                                                                                      |
   | ---------------------------------------------------- | -------------------------------------------------------------------------------------------- |
   | `enum`                                               | `<select>`                                                                                   |
   | `type: "boolean"`                                    | checkbox                                                                                     |
   | `type: "string"`                                     | text input; `x-ui.widget: "textarea"` -> `<textarea>`; `"color"` -> `<input type="color">`   |
   | `type: "string"` with widget `channel`, `role`       | text input for the Discord id, `inputMode="numeric"`, `data-widget="channel"` or `"role"`    |
   | `type: "string"` with widget `audio` (not nullable)  | read-only URL, upload button, preview player and duration, see [Audio widget](#audio-widget) |
   | `type: "string"` with widget `duration`, or `format` | text input, `data-widget`/`data-format` attribute, placeholder naming the format             |
   | `type: "integer"` / `"number"`                       | `<input type="number">` with `min`, `max`, `step` from `minimum`, `maximum`, integer -> 1    |
   | `type: [T, "null"]`                                  | the control for `T` plus a "none" checkbox; checked means the value is `null`                |
   | `type: "object"` with `properties`                   | nested `<fieldset>`, recursive                                                               |
   | `type: "array"` of primitives or objects             | list of items, each with "Remove", "Up", "Down"; an "Add" button appending the item default  |
   | `type: "object"` with widget `embed`                 | the embed builder, see [Embed widget](#embed-widget)                                         |

   String `minLength`/`maxLength`/`pattern` map to the matching HTML attributes. Array `minItems`/`maxItems` disable Remove/Add at the bounds. A new array item is: the item schema's `default`, else for an object the object built from its properties' defaults (missing default: `""` for string, `0` for number, `false` for boolean, `null` if the type allows null), else the same primitive fallbacks.

8. **No raw JSON fallback.** Any other shape throws `UnsupportedSchemaError` (message names the JSON pointer and the reason) during render. There is no generic JSON textarea and no element with a `data-fallback` attribute may ever be rendered. `all-manifests.test.tsx` renders every `bots/*/bot.manifest.json`, the dev-stack demo bot's manifest (`tools/dev-stack/demo-bot/bot.manifest.json`) and `fixtures/cs2-tracker.schema.json`, in both modes, asserts nothing throws and nothing has `data-fallback`, and snapshots the markup. A bot whose schema the dashboard cannot render fails CI.
9. **Errors.** A `FieldError` whose `path` equals a field's pointer renders under that field with `role="alert"`. Errors with an empty path or a path that matches no field render in a summary block at the top of the form.

### Audio widget

`x-ui.widget: "audio"` on a non-nullable `type: "string"` property (any depth, array items included) stores the URL of an audio clip the Control Center converted (D-57, D-58). `assertRenderable` throws `UnsupportedSchemaError` for an audio widget on any other shape (an integer, an enum, a nullable string). The pattern is the bot's to declare: `audioPattern`, or `optionalAudioPattern` (`^$|` plus the same body) when the empty string means "no clip". The contract tests check the pattern, not the dashboard.

**Control.** `AudioControl.tsx`, one `div.field` with the label, the restart badge and the header actions, then:

- A read-only `<input type="text">` with the field's id, so the label, help and errors attach to it. It shows the stored URL, or nothing.
- The upload button, from the shared `MediaUpload` component: a `btn-small` button "Upload audio" whose accessible name is "Upload audio for <label>", and a hidden `<input type="file">` labelled "Audio file for <label>" with `accept=".mp3,.mpeg,.ogg,.oga,.opus,.wav,audio/*"`. The input is cleared after each choice.
- A preview, on demand. Nothing is fetched when the form renders: a "Load preview" button (accessible name "Load preview of <label>") starts it, so a library of many clips downloads none until the operator plays one. The button comes back when the value changes. The preview is fetched only for a stored clip: a URL whose path is `/media/<sha256>.ogg` (the `isPreviewable` check). Any other value shows "Preview unavailable." and fetches nothing. The fetch is a Blob with `fetchMedia`, played from an object URL, because `/media` has no Range support. It asks for the URL's path on the dashboard's own origin (`/media/<sha256>.ogg`), not the stored host: in development the stored host is `127.0.0.1:8080` and the dashboard runs on Vite's port, and the dashboard proxies `/media`. The object URL is revoked when the value changes or the control unmounts; a fetch that lands after unmount creates none. While the fetch runs the preview says "Loading preview…"; if it fails, or the player cannot decode the bytes (its `error` event), the preview says "Preview unavailable." (not an alert, since the stored value is still valid).
- The duration, "Duration: m:ss" (rounded to the second), once known: from the upload's `durationSeconds` when the upload has just answered, else from the preview's `loadedmetadata` for a value stored earlier. It is kept only for the URL it came from.

**Upload.** The shared `MediaUpload` component is the one place that POSTs a raw file to `POST /api/v1/media`; the image controls in the embed use it too, with the same behaviour as before.

- The client check is loose on purpose: a file counts as audio when its name ends in `.mp3`, `.mpeg`, `.ogg`, `.oga`, `.opus` or `.wav`, or its type starts with `audio/`. The type alone is not used, since `.mpeg` files arrive as `video/mpeg`. A file that fails it shows "Choose an MP3, OGG, Opus or WAV audio file."; one over 10 MiB (10,485,760 bytes) shows "The audio is larger than 10 MiB."; neither is sent.
- Otherwise the file goes as the raw body with `content-type: application/octet-stream` (its type is not one the API knows by name); the server reads the bytes. While it works the button is disabled with `aria-busy` and a `role="status"` "Converting…" shows next to it.
- On success the returned `url` is written through `onChange` as if it had been typed, so the draft is dirty and Save stores it. The write uses the latest `onChange` and is dropped when the control has unmounted or become disabled meanwhile.
- The server's `error` text is shown under the button with `role="alert"` for 413 (too large), 415 (not audio), 422 (a clip the converter refuses, such as one over five minutes) and 503 (the converter is not available). Anything else shows "The upload failed. Try again.". The field keeps its value on any error, and the next choice clears the error.
- The button, the file input and the read-only input are disabled whenever the control is (guild mode, not overridden).

**Shape.** Any nesting works: `SchemaField` recurses into array items and objects, so an audio field inside an array of objects renders one control per item. The shapes the bebu schema uses, an array of objects with enum-string and integer arrays, and a string with a pattern, render without an error; `src/schema-form/fixtures/audio-shapes.schema.json` and `AudioControl.test.tsx` pin that.

**Array items keep their uploads.** Each array item has a stable React key (`ItemKeys` in `fields.tsx`), not its index. Remove and Up/Down move the key with the item, so an upload still converting in one item lands in that item after an earlier item is removed or moved, and a removed item's late answer is dropped with its unmounted control. Keys follow the item count: a value replaced from outside keeps the keys of the positions it still has, and new positions get new keys. Only Remove, Up and Down move keys.

**Tests.** `AudioControl.test.tsx` covers the client check, the duration format, the upload (success, "Converting…", each refusal status, the generic failure), the preview on demand (no fetch before "Load preview", no fetch for a value that is not a stored clip, "Preview unavailable." when the player errors), the preview's object URL (created once, revoked on change and on unmount, and not created after unmount), the duration from the preview, the nested array case, and the array items that keep an upload when an earlier item is removed or moved. `model.test.ts` covers the shape rules. `e2e/dashboard.spec.ts` uploads `platform/control-plane/src/media/fixtures/sine-1s-opus.ogg` into the demo bot's `introAudio` field and sees the duration. The dev stack converts with a local ffmpeg when one is on PATH, and otherwise passes Ogg Opus through, so the fixture works either way.

### Embed widget

`x-ui.widget: "embed"` on an object property turns it into a Discord embed builder with a live preview, modelled on the discordutils.com Embed Builder (without its "send to Discord" part). The widget is generic: any bot may declare it, and nothing in it knows about a particular bot. The shape it accepts is `widgets.embed` in `platform/protocol/config-schema.rules.json`; the dashboard keeps its own copy of that table in `src/schema-form/embed/shape.ts`, and a test fails if the two drift.

**Shape check.** `assertRenderable` throws `UnsupportedSchemaError` when an `embed` property is not `type: "object"` with `additionalProperties: false`, declares a key outside the table, or declares a key with another type (`author`/`footer` objects and `fields` items are checked key by key the same way). Any subset of the keys is valid; undeclared keys are simply not shown. `x-ui.previewValues` and `x-ui.previewMessages` are ignored on any other widget.

**Files.** `src/schema-form/embed/`: `shape.ts` (the table and the shape check), `EmbedField.tsx` (the editor and the layout), `EmbedControls.tsx` (the text, colour and checkbox controls with their counters and errors, and the image upload button), `EmbedJson.tsx` (Discord JSON: Copy and Import), `EmbedPreview.tsx`, `EmbedDocumentContext.ts` (the effective top-level document the preview reads its message from), `markdown.tsx` (Discord markdown to React nodes, in three modes: full, emphasis and plain), `discordFormatting.ts` (the static list of Discord markup shown under the builder), `discordJson.ts` (pure: to and from Discord JSON, `safeUrl`, code-point count, placeholder fill), each with colocated tests. `fields.tsx` dispatches to `EmbedField` when the widget is `embed`, inside the same frame as any object field, before the generic object branch.

**Layout.** One field, the same frame as any other top-level field (label, help, badges, the reset or override action). Inside, two columns: the editor on the left and the preview on the right (CSS class `embed-builder`, `align-items: start`). The preview column (`embed-preview-column`) is `position: sticky; top: 1rem` from 900 px up, so it stays in view while the long editor scrolls. Below 900 px it is one column and the preview comes first, above the editor (`order: -1` on the preview column).

**Editor.** Three `<fieldset>`s, each rendered only when it has at least one declared key:

| Section                   | Controls (label text)                                                                                                                                                        |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Content"                 | Colour (`<input type="color">` plus a hex text input labelled "Colour hex"), Title, Title link, Description (`<textarea>` with 6 rows, label "Description (markdown works)") |
| "Fields"                  | Per field: "Field N name", "Field N value" (`<textarea>` with 3 rows), "Field N inline" checkbox, buttons Up, Down, Remove. An "Add field" button, disabled at `maxItems`    |
| "Author, images & footer" | Author name, Author link, Author icon URL, Thumbnail URL, Image URL, Footer, Footer icon URL, and the checkbox "Add the current time to the footer" (the `timestamp` key)    |

- Every control's `id` is built with `fieldId` from its JSON pointer (`/embed/author/name`, `/embed/fields/0/value`), so server errors land under it exactly like any other field (rule 9); `collectPointers` already walks the nested keys.
- Every string control shows a counter "n / maxLength" next to its label. The counter counts Unicode code points, as the server's `maxLength` does (`Array.from(s).length`, not `.length`), so `🏆 Ranking de treinos` counts 20. No HTML `maxLength` attribute is set on any embed text control, the hex colour box included: the attribute counts UTF-16 units and would stop typing an emoji at half the limit. A value over the limit shows the counter in red (`embed-count-over`), and the server's errors show under the control.
- A URL control (Title link, Author link, Author icon URL, Thumbnail URL, Image URL, Footer icon URL) with a non-empty value the preview cannot use shows, under the control, a `role="status"` warning with class `field-error`: "Not a valid http(s) URL; the bot leaves it out." A value is unusable when `safeUrl` rejects it: not parsable by `new URL()`, or not http or https. The control is linked to the warning with `aria-describedby` and marked `aria-invalid`.
- Image upload (D-48). The shared `MediaUpload` component (see [Audio widget](#audio-widget) for the audio twin). The four image controls (Author icon URL, Thumbnail URL, Image URL, Footer icon URL), and not the two links (Title link, Author link), have a `btn-small` button under the input whose visible text is "Upload image" and whose accessible name is "Upload image for <label>" (the rest in a visually hidden `.sr` span). It opens a hidden `<input type="file" accept="image/png,image/jpeg,image/gif,image/webp">` labelled "Image file for <label>"; the input is cleared after each choice, so the same file can be chosen again. The input keeps its label, value and URL warning as before, and a URL can still be typed or pasted.
  - A file whose type is not one of those four shows "Choose a PNG, JPEG, GIF or WebP image." and one over 5 MiB (5,242,880 bytes) shows "The image is larger than 5 MiB."; neither is sent. The limits come from `MEDIA_TYPES` and `MEDIA_MAX_BYTES` in the API client.
  - Otherwise `uploadMedia` sends it. Meanwhile the button is disabled with `aria-busy` and a `role="status"` "Uploading…" shows next to it. On success the returned `url` is written through the control's `onChange`, exactly as if it had been typed: the draft is dirty, the preview loads it and Save stores it. The write uses the latest `onChange`, so edits made elsewhere in the form during the upload are kept; it is dropped when the control has unmounted or become disabled meanwhile.
  - An error (the client check, the server's `error` message on a 413 or 415, or "The upload failed. Try again." for anything else: a network error, a 5xx or a proxy's answer) shows under the button with `role="alert"` and class `field-error`, and the button is linked to it with `aria-describedby`. The next choice clears it. The field keeps its value on any error.
  - The button and the file input are disabled whenever the control is (guild mode, not overridden). The stored value is the image's public URL, so nothing else in the form, the preview or the Discord JSON knows about uploads. An uploaded image that no saved configuration references is deleted by the control plane within 24 hours, and one that a save replaces is deleted at once (D-48).
- The hex input accepts `#rrggbb` only; anything else is not written and shows "Use #rrggbb" until fixed. A longer draft stays in the box.
- A new field item is `{ name: "", value: "", inline: false }` restricted to the declared item keys.
- `disabled` (guild mode, not overridden) disables every control except "Copy JSON".

**Preview** ("Preview in Discord", `role="region"`, `aria-label="Embed preview"`). A dark, Discord-like message, always dark whatever the dashboard theme:

- A round avatar with the letter B, the name "Bot", an "APP" badge and "Today at HH:MM" (current local time).
- Message content above the embed when `x-ui.previewMessages` is set: a `<select>` labelled "Message above the embed" with "None" plus one option per listed property (its label from `labelFor`); the default is the first listed property. The text is that property's current value in the form being edited (in guild mode the override when present, else the inherited value), so the preview follows edits to those fields live. SchemaForm provides the effective top-level document through a context (`EmbedDocumentContext`) for this.
- The embed: a 4 px left bar in `color`, the author line, the title (linked and blue when `url` is set), the description, the fields grid, the image (full width, below fields), the thumbnail (80 px, top right), and the footer.
- Per-part rendering follows Discord (docs/16-pago-embed-plan.md, section 4). The description, field values and the message above the embed take full markup: bold, italic, underline, strike, spoilers, code, masked and bare links, mention chips (`@user`, `@role`, `#channel`), timestamps in all nine styles (`t T d D f F s S R`) and custom emoji as images (`md-emoji`, from the Discord CDN, `.gif` when animated). The title and field names take emphasis only; mentions, timestamps, links and emoji stay raw text. The author name and the footer text are plain text.
- Discord formatting reference: under the editor, a closed "Discord formatting" disclosure lists the native markup each embed can use (mentions, channels, timestamps and their styles, custom emoji), one line each, and the note that these render only in descriptions and field values. It is static dashboard text, the same for every bot.
- Author line: shown only when the author name is non-empty, as Discord does. Without a name, an author icon or link shows nothing (the icon is 24 px round, the name is linked when `url` is set).
- Footer: shown only when the footer text is non-empty; the icon (20 px round) shows only with text. With the timestamp on, the footer reads "text • Today at HH:MM", or just "Today at HH:MM" when there is no text.
- Fields grid: a field with `inline` sits next to the previous inline fields, up to three per row; a non-inline field takes its own row. This is how Discord lays them out.
- Placeholder fill: every `{name}` whose name is a key of `x-ui.previewValues` is replaced by its sample in every previewed text (embed and message); other braces stay as written. A sample is a string, or `{ when, true, false }` (D-45): the preview takes `true` or `false` by the current value of the top-level boolean `when`, then fills `{field}` inside it with the current value of that top-level string or number property (other braces stay). The character counter counts the filled text. Same rule as pago's `fillTemplate`: own keys only. The preview fills every key everywhere; where each placeholder actually works is in the bot's own help (the field's `help`). Under the preview, when `x-ui.previewValues` has keys, a muted line says so: "Placeholders are filled with sample values: {a}, {b}. Where each one works is in the field's help.", listing the keys in declared order.
- Markdown (`markdown.tsx`), rendered to React elements, never HTML strings: `**bold**`, `*italic*` and `_italic_`, `__underline__`, `~~strike~~`, `||spoiler||` (hidden until clicked), `` `code` ``, fenced code blocks, `> ` quotes, `# `, `## `, `### ` headings and `-# ` subtext at line start, `- `/`* ` list items, `[text](https://…)` masked links and bare `https://` links (`target="_blank" rel="noreferrer"`), `<@id>`/`<@!id>` as a "@user" chip, `<@&id>` as "@role", `<#id>` as "#channel", `<t:unix>`/`<t:unix:style>` as a formatted local date, and `\` escapes. Headings, lists and quotes are rendered in the description and field values; title, author and footer render inline markup only, as Discord does. Anything not recognised is plain text.
- An empty embed (nothing to show) renders a muted "The embed is empty".
- Images load straight from the URLs typed or uploaded; a broken one is hidden (`onError`). An uploaded image's URL is the control plane's `PUBLIC_URL` plus `/media/<sha256>.<ext>`; the dashboard sets no Content-Security-Policy, so the preview can load it from any origin.

**Character counter.** Under the preview: "N / 6000 characters across the embed", summing title, description, field names and values, footer text and author name after the placeholder fill, counted in code points (`codePoints` in `discordJson.ts`). Over 6000 it gains a `notice-warn` with "Discord rejects embeds over 6000 characters." It is a warning, not a save block; the bot's own tests are what guarantee the limit (see the rules file note).

**Discord JSON.**

- A read-only `<textarea>` labelled "Discord JSON" shows `{ "embeds": [ embed ] }` in Discord's format, pretty-printed: `color` as an integer, `author.icon_url`, `thumbnail: { url }`, `image: { url }`, `footer.icon_url`, `timestamp` as the current ISO time when on, `fields` as `{ name, value, inline }`. Empty strings, empty objects and an empty `fields` array are left out. `author` is left out when its name is empty, and `footer` when its text is empty, even if a link, icon or timestamp is set: Discord shows neither without it (the top-level `timestamp` key stays). A field without a name or a value is left out too, since Discord rejects it. Placeholders stay unfilled: this is the template the bot fills.
- "Copy JSON" writes it with `navigator.clipboard.writeText`; the button reads "Copied" for 2 s, or the textarea is selected when the clipboard is unavailable.
- "Import JSON" opens a `<textarea>` labelled "Paste Discord JSON" with "Apply" and "Cancel". It accepts a webhook body (`{ "content"?, "embeds": [ … ] }`, first embed used) or a bare embed object. Apply maps Discord keys back to the declared keys (integer colour to `#rrggbb`), replaces the whole embed value (keys missing in the JSON become `""`, `false` or `[]`), and calls `onChange` once. Keys the schema does not declare, `content`, further embeds and unknown keys are listed in a notice "Not imported: …". Invalid JSON, or JSON that is neither shape, shows "That is not Discord embed JSON." and changes nothing. Values longer than the schema allows are imported as they are; the counters show them in red and the server rejects the save with field errors.
- These textareas are part of the widget, not a raw-JSON fallback: they never carry `data-fallback` and never edit anything but the embed.
- Deviations from the rules above, as built: the Discord JSON panel closes after a successful Apply (the notice stays); the colour hint "Use #rrggbb" also shows while the hex draft is empty; the embed's textareas carry `data-widget="textarea"` like every other textarea (the snapshot test requires it); a server error whose path is the Fields list or an author/footer group (`/embed/fields`, `/embed/author`) renders under that group, not in the summary; and the snapshot test pins the clock so "Today at HH:MM" does not change the markup.

Known gap: the `channel` and `role` widgets are id inputs, because the bot protocol's `/v1/guilds` carries no channel or role lists. Tracked as OD-14 in `docs/10-open-decisions.md`.

## Conventions

- TypeScript strict; the repository ESLint config applies (`strictTypeChecked`): no non-null assertions, no `any`, no floating promises (use `void` or `await`), explicit return types on exported functions.
- Components are named exports, one main component per file. No default exports except where a tool requires one.
- No `dangerouslySetInnerHTML`. Log lines and manifest values are untrusted text.
- Accessibility: buttons are `<button type="button">`, inputs have labels, status is not conveyed by colour alone (badges carry text). No `window.confirm`: confirmations are `InlineConfirm`. Outcomes of actions are announced through `useAnnounce`.
- Tests query by role and label, not by class name.

## Develop

```sh
pnpm dev:stack                              # real control plane + real hello bot, fake Docker, in-memory store, on :8080
pnpm --filter @platform/dashboard dev       # Vite on :5173, proxies to :8080 (/media too); open http://localhost:5173/dev/login first
pnpm --filter @platform/dashboard test
pnpm --filter @platform/dashboard generate  # after editing dashboard.openapi.yaml
pnpm --filter @platform/dashboard e2e       # Playwright against dev:stack (CI runs this)
```
