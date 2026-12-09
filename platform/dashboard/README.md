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
  vite.config.ts            # dev proxy: /api, /auth, /dev, /healthz -> http://127.0.0.1:8080
  vitest.config.ts          # jsdom, setup file src/test/setup.ts
  playwright.config.ts
  Dockerfile                # build context = repository root; final image only holds /dist
  e2e/                      # Playwright specs
  src/
    main.tsx                # createRoot, BrowserRouter, <App/>
    App.tsx                 # auth gate + routes
    styles.css
    generated/api.ts        # openapi-typescript output. Never edit.
    api/
      types.ts              # named aliases over generated types (Bot, ConfigView, ...)
      client.ts             # one function per endpoint, ApiError, onUnauthorized
    hooks/
      usePolling.ts
      useAsyncAction.ts
    components/             # Layout, StatusBadge, Spinner, ErrorNote, ConfirmButton, TimeAgo
    schema-form/
      types.ts              # ConfigSchema, PropertySchema, FieldError
      SchemaForm.tsx        # the public component
      fields.tsx            # one field renderer per supported shape
      model.ts              # pure helpers: ordering, grouping, defaults, error lookup
      UnsupportedSchemaError.ts
      fixtures/cs2-tracker.schema.json
      SchemaForm.test.tsx
      all-manifests.test.tsx  # the snapshot test over every bots/*/bot.manifest.json
    pages/
      LoginPage.tsx
      BotsPage.tsx
      BotDetailPage.tsx
      ConfigPage.tsx
      LogsPage.tsx
      PlatformPage.tsx
    test/setup.ts
```

## Routes

| Path               | Page          | Data                                                                             |
| ------------------ | ------------- | -------------------------------------------------------------------------------- |
| `/`                | BotsPage      | `GET /api/v1/bots`, polled every 5 s.                                            |
| `/bots/:id`        | BotDetailPage | `GET /bots/:id` (5 s), `/health` (30 s), `/guilds`, `/events`.                   |
| `/bots/:id/config` | ConfigPage    | `GET /bots/:id/config`, `/guilds`, `/config/revisions`; PUT/DELETE/POST restore. |
| `/bots/:id/logs`   | LogsPage      | `EventSource('/api/v1/bots/:id/logs/stream?tail=500')`.                          |
| `/platform`        | PlatformPage  | `GET /platform/status` (10 s), `/platform/events`, `POST /platform/alerts/test`. |

Auth gate (`App.tsx`): on mount call `GET /api/v1/me`. While loading show a spinner. On 401 render `LoginPage`, whose only action is a link to `/auth/login` (a full page navigation, not fetch). Any later 401 from any call flips the app back to `LoginPage` through `onUnauthorized`. Logout is `POST /auth/logout` followed by `window.location.assign('/')`.

## API client contract (`src/api/client.ts`)

- Every function returns the parsed JSON typed with the aliases in `src/api/types.ts`; no `any`.
- Non-2xx throws `ApiError` with `status: number`, `message: string` (the body's `error`), and `details: FieldError[]` (the body's `details`, empty when absent).
- `credentials: 'same-origin'` on every call; JSON bodies send `content-type: application/json`.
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
logStreamUrl(id: string, tail?: number): string
getPlatformStatus(): Promise<PlatformStatus>
sendTestAlert(): Promise<boolean>                                                    // resolves to `sent`
getPlatformEvents(limit?: number): Promise<PlatformEvent[]>
onUnauthorized(listener: () => void): () => void
```

`src/api/types.ts` exports `Me`, `Bot`, `HealthSample`, `Guild`, `PlatformEvent`, `ConfigView`, `Revision`, `PlatformStatus`, all derived from `src/generated/api.ts`, plus `FieldError` re-exported from the schema-form types.

## Shared components and hooks

```ts
// components/
Layout(props: { user: Me; onLogout: () => void; children: ReactNode })       // header: title, nav (Bots "/", Platform "/platform"), username, Logout
Badge(props: { tone: 'good' | 'warn' | 'bad' | 'neutral'; title?: string; children: ReactNode })
StatusBadge(props: { value: string })    // tone by value: ok, running -> good; degraded, starting, stopping, stale -> warn;
                                         // unreachable, crash_looping -> bad; anything else -> neutral. Text is the value with "_" -> " ".
Spinner(props: { label?: string })       // role="status"
ErrorNote(props: { error: unknown })     // role="alert"; renders nothing for null/undefined; ApiError and Error show .message
ConfirmButton(props: { confirm: string; onConfirm: () => void; disabled?: boolean; className?: string; children: ReactNode })  // window.confirm
TimeAgo(props: { iso: string | null })   // "just now", "12 s ago", "3 min ago", "2 h ago", "4 d ago"; title = the ISO string; "never" for null

// hooks/
usePolling<T>(load: () => Promise<T>, intervalMs: number, deps: readonly unknown[]):
  { data: T | undefined; error: unknown; loading: boolean; refresh: () => Promise<void> }
  // loads at once and every intervalMs; keeps the last data when a later load fails; ignores results after unmount or deps change

useAsyncAction<A extends unknown[]>(action: (...args: A) => Promise<void>):
  { run: (...args: A) => Promise<void>; pending: boolean; error: unknown; clearError: () => void }
  // run never rejects; the failure lands in `error`
```

CSS class names available from `src/styles.css`: `page`, `page-header`, `card`, `table`, `badge badge-good|warn|bad|neutral`, `btn`, `btn-primary`, `btn-danger`, `btn-small`, `tabs`, `tab`, `tab-active`, `field`, `field-help`, `field-error`, `muted`, `mono`, `row`, `stack`, `log-view`, `log-line`, `log-debug|info|warn|error`, `health-strip`, `health-cell`, `notice`, `notice-warn`, `notice-error`.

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
3. **Order and groups.** Properties are grouped by `x-ui.group` (no group = a first, untitled group), groups in order of first appearance, fields inside a group by `x-ui.order` ascending then declaration order. Each group is a `<fieldset>` with a `<legend>`.
4. **Labels and help.** Label is the property name turned from camelCase to words ("announceChannelId" -> "Announce channel id"). `description` and `x-ui.help` render as help text under the field. `x-restartRequired: true` renders a "restart required" badge. Every input has an associated `<label>` (use `htmlFor`/`id` built from the JSON pointer) so tests can find fields with `getByLabelText`. Ids are scoped per form instance (`useId`), because several forms over one schema are mounted together.
5. **Global mode extras.** Each top-level field has a "Reset to default" button, enabled when the value differs from `default`; it sets the field to a deep copy of the default.
6. **Guild mode extras.** Each field has an "Override for this server" checkbox. Unchecked: the key is absent from `value`, the control shows `inherited[name]` and is disabled. Checking it copies `inherited[name]` (or the schema default) into `value`; unchecking deletes the key.
7. **Supported shapes** (exactly the subset `platform/protocol/config-schema.rules.json` allows):

   | Schema                                               | Control                                                                                     |
   | ---------------------------------------------------- | ------------------------------------------------------------------------------------------- |
   | `enum`                                               | `<select>`                                                                                  |
   | `type: "boolean"`                                    | checkbox                                                                                    |
   | `type: "string"`                                     | text input; `x-ui.widget: "textarea"` -> `<textarea>`; `"color"` -> `<input type="color">`  |
   | `type: "string"` with widget `channel`, `role`       | text input for the Discord id, `inputMode="numeric"`, `data-widget="channel"` or `"role"`   |
   | `type: "string"` with widget `duration`, or `format` | text input, `data-widget`/`data-format` attribute, placeholder naming the format            |
   | `type: "integer"` / `"number"`                       | `<input type="number">` with `min`, `max`, `step` from `minimum`, `maximum`, integer -> 1   |
   | `type: [T, "null"]`                                  | the control for `T` plus a "none" checkbox; checked means the value is `null`               |
   | `type: "object"` with `properties`                   | nested `<fieldset>`, recursive                                                              |
   | `type: "array"` of primitives or objects             | list of items, each with "Remove", "Up", "Down"; an "Add" button appending the item default |
   | `type: "object"` with widget `embed`                 | the embed builder, see [Embed widget](#embed-widget)                                        |

   String `minLength`/`maxLength`/`pattern` map to the matching HTML attributes. Array `minItems`/`maxItems` disable Remove/Add at the bounds. A new array item is: the item schema's `default`, else for an object the object built from its properties' defaults (missing default: `""` for string, `0` for number, `false` for boolean, `null` if the type allows null), else the same primitive fallbacks.

8. **No raw JSON fallback.** Any other shape throws `UnsupportedSchemaError` (message names the JSON pointer and the reason) during render. There is no generic JSON textarea and no element with a `data-fallback` attribute may ever be rendered. `all-manifests.test.tsx` renders every `bots/*/bot.manifest.json` in both modes plus `fixtures/cs2-tracker.schema.json`, asserts nothing throws and nothing has `data-fallback`, and snapshots the markup. A bot whose schema the dashboard cannot render fails CI.
9. **Errors.** A `FieldError` whose `path` equals a field's pointer renders under that field with `role="alert"`. Errors with an empty path or a path that matches no field render in a summary block at the top of the form.

### Embed widget

`x-ui.widget: "embed"` on an object property turns it into a Discord embed builder with a live preview, modelled on the discordutils.com Embed Builder (without its "send to Discord" part). The widget is generic: any bot may declare it, and nothing in it knows about a particular bot. The shape it accepts is `widgets.embed` in `platform/protocol/config-schema.rules.json`; the dashboard keeps its own copy of that table in `src/schema-form/embed/shape.ts`, and a test fails if the two drift.

**Shape check.** `assertRenderable` throws `UnsupportedSchemaError` when an `embed` property is not `type: "object"` with `additionalProperties: false`, declares a key outside the table, or declares a key with another type (`author`/`footer` objects and `fields` items are checked key by key the same way). Any subset of the keys is valid; undeclared keys are simply not shown. `x-ui.previewValues` and `x-ui.previewMessages` are ignored on any other widget.

**Files.** `src/schema-form/embed/`: `shape.ts` (the table and the shape check), `EmbedField.tsx` (the editor and the layout), `EmbedControls.tsx` (the text, colour and checkbox controls with their counters and errors), `EmbedJson.tsx` (Discord JSON: Copy and Import), `EmbedPreview.tsx`, `EmbedDocumentContext.ts` (the effective top-level document the preview reads its message from), `markdown.tsx` (Discord markdown to React nodes), `discordJson.ts` (pure: to and from Discord JSON, `safeUrl`, code-point count, placeholder fill), each with colocated tests. `fields.tsx` dispatches to `EmbedField` when the widget is `embed`, inside the same frame as any object field, before the generic object branch.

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
- The hex input accepts `#rrggbb` only; anything else is not written and shows "Use #rrggbb" until fixed. A longer draft stays in the box.
- A new field item is `{ name: "", value: "", inline: false }` restricted to the declared item keys.
- `disabled` (guild mode, not overridden) disables every control except "Copy JSON".

**Preview** ("Preview in Discord", `role="region"`, `aria-label="Embed preview"`). A dark, Discord-like message, always dark whatever the dashboard theme:

- A round avatar with the letter B, the name "Bot", an "APP" badge and "Today at HH:MM" (current local time).
- Message content above the embed when `x-ui.previewMessages` is set: a `<select>` labelled "Message above the embed" with "None" plus one option per listed property (its label from `labelFor`); the default is the first listed property. The text is that property's current value in the form being edited (in guild mode the override when present, else the inherited value), so the preview follows edits to those fields live. SchemaForm provides the effective top-level document through a context (`EmbedDocumentContext`) for this.
- The embed: a 4 px left bar in `color`, the author line, the title (linked and blue when `url` is set), the description, the fields grid, the image (full width, below fields), the thumbnail (80 px, top right), and the footer.
- Author line: shown only when the author name is non-empty, as Discord does. Without a name, an author icon or link shows nothing (the icon is 24 px round, the name is linked when `url` is set).
- Footer: shown only when the footer text is non-empty; the icon (20 px round) shows only with text. With the timestamp on, the footer reads "text • Today at HH:MM", or just "Today at HH:MM" when there is no text.
- Fields grid: a field with `inline` sits next to the previous inline fields, up to three per row; a non-inline field takes its own row. This is how Discord lays them out.
- Placeholder fill: every `{name}` whose name is a key of `x-ui.previewValues` is replaced by its sample in every previewed text (embed and message); other braces stay as written. Same rule as pago's `fillTemplate`: own keys only. The preview fills every key everywhere; where each placeholder actually works is in the bot's own help (the field's `help`). Under the preview, when `x-ui.previewValues` has keys, a muted line says so: "Placeholders are filled with sample values: {a}, {b}. Where each one works is in the field's help.", listing the keys in declared order.
- Markdown (`markdown.tsx`), rendered to React elements, never HTML strings: `**bold**`, `*italic*` and `_italic_`, `__underline__`, `~~strike~~`, `||spoiler||` (hidden until clicked), `` `code` ``, fenced code blocks, `> ` quotes, `# `, `## `, `### ` headings and `-# ` subtext at line start, `- `/`* ` list items, `[text](https://…)` masked links and bare `https://` links (`target="_blank" rel="noreferrer"`), `<@id>`/`<@!id>` as a "@user" chip, `<@&id>` as "@role", `<#id>` as "#channel", `<t:unix>`/`<t:unix:style>` as a formatted local date, and `\` escapes. Headings, lists and quotes are rendered in the description and field values; title, author and footer render inline markup only, as Discord does. Anything not recognised is plain text.
- An empty embed (nothing to show) renders a muted "The embed is empty".
- Images load straight from the URLs typed; a broken one is hidden (`onError`).

**Character counter.** Under the preview: "N / 6000 characters across the embed", summing title, description, field names and values, footer text and author name after the placeholder fill, counted in code points (`codePoints` in `discordJson.ts`). Over 6000 it gains a `notice-warn` with "Discord rejects embeds over 6000 characters." It is a warning, not a save block; the bot's own tests are what guarantee the limit (see the rules file note).

**Discord JSON.**

- A read-only `<textarea>` labelled "Discord JSON" shows `{ "embeds": [ embed ] }` in Discord's format, pretty-printed: `color` as an integer, `author.icon_url`, `thumbnail: { url }`, `image: { url }`, `footer.icon_url`, `timestamp` as the current ISO time when on, `fields` as `{ name, value, inline }`. Empty strings, empty objects and an empty `fields` array are left out. `author` is left out when its name is empty, and `footer` when its text is empty, even if a link, icon or timestamp is set: Discord shows neither without it (the top-level `timestamp` key stays). A field without a name or a value is left out too, since Discord rejects it. Placeholders stay unfilled: this is the template the bot fills.
- "Copy JSON" writes it with `navigator.clipboard.writeText`; the button reads "Copied" for 2 s, or the textarea is selected when the clipboard is unavailable.
- "Import JSON" opens a `<textarea>` labelled "Paste Discord JSON" with "Apply" and "Cancel". It accepts a webhook body (`{ "content"?, "embeds": [ … ] }`, first embed used) or a bare embed object. Apply maps Discord keys back to the declared keys (integer colour to `#rrggbb`), replaces the whole embed value (keys missing in the JSON become `""`, `false` or `[]`), and calls `onChange` once. Keys the schema does not declare, `content`, further embeds and unknown keys are listed in a notice "Not imported: …". Invalid JSON, or JSON that is neither shape, shows "That is not Discord embed JSON." and changes nothing. Values longer than the schema allows are imported as they are; the counters show them in red and the server rejects the save with field errors.
- These textareas are part of the widget, not a raw-JSON fallback: they never carry `data-fallback` and never edit anything but the embed.
- Deviations from the rules above, as built: the Discord JSON panel closes after a successful Apply (the notice stays); the colour hint "Use #rrggbb" also shows while the hex draft is empty; the embed's textareas carry `data-widget="textarea"` like every other textarea (the snapshot test requires it); a server error whose path is the Fields list or an author/footer group (`/embed/fields`, `/embed/author`) renders under that group, not in the summary; and the snapshot test pins the clock so "Today at HH:MM" does not change the markup.

Known gap: the `channel` and `role` widgets are id inputs, because the bot protocol's `/v1/guilds` carries no channel or role lists. Tracked as OD-14 in `docs/10-open-decisions.md`.

## Page behaviour

**BotsPage.** A table: name (link to detail) and id, version, state badge, health badge with "x s ago", config delivery ("defaults", "v3 applied", "v4 pending" while the push is in flight, or "stale" in a warning colour with `lastError` as a title when the push failed), guild count, intents (privileged ones `GuildMembers`, `GuildPresences`, `MessageContent` get a badge), and Start / Stop / Restart buttons. Stop and Restart ask for confirmation. Buttons are disabled while a request for that bot is in flight and when the action makes no sense (Start while running, Stop while stopped, anything while `unprovisioned`). An `unprovisioned` bot shows the hint `docker compose run --rm control-plane provision <id>`.

**BotDetailPage.** Header with the same badges and actions, links to Config and Logs. Sections: Health (last 24 h as a row of small coloured cells, one per sample, newest right, with a legend; plus the latest raw checks), Guilds (name and id; note when unavailable), Manifest (pretty-printed JSON in `<pre>`), Recent events (time, kind, payload summary).

**ConfigPage.** Tabs: "Global", then one tab per guild (live guilds from `/guilds` merged with the guild ids that have stored overrides; a stored override for a guild the bot is not in shows the id), then "History". Every tab panel stays mounted (inactive ones are hidden) so unsaved edits survive switching tabs; a tab with unsaved edits is marked "(unsaved)". Global tab: SchemaForm in global mode, Save (disabled when unchanged), Discard. Guild tab: SchemaForm in guild mode with `inherited` = the global values; Save sends `PUT .../guilds/:guildId`, or `DELETE` when the override document is empty; "Remove all overrides" deletes. When the bot has no guild-scoped field (`capabilities.guildOverrides` false) there are no guild tabs. If guilds are unavailable and none are stored, a small form adds a tab by guild id. A status line always shows "stored vN · bot runs vM" and a warning with `delivery.lastError` when the push failed (`stale` with an error), or "applying…" while a push is in flight. After a successful save, refetch the config and show "Saved as vN". On a 400, pass `ApiError.details` to SchemaForm as `errors`. If any edited field has `x-restartRequired`, show "Restart required for some changes" with a Restart button. History tab: revisions table (version, scope: Global, or the guild's name when known, else its id; changed by, when) with "Restore" per row (confirm), which calls restore and refetches. If the stored configuration changes while a tab has unsaved edits, untouched fields follow the server, edited fields are kept, and a notice says so.

**LogsPage.** Connects on mount, reconnects on error with a 2 s delay, shows connection state. Keeps the last 2000 lines in memory. Each line is parsed as JSON when possible: show `ts` (time only), `level` (coloured), `msg`, and the remaining fields as dimmed `key=value`; non-JSON lines render raw. Controls: level filter (all, debug, info, warn, error: minimum level), text search over the raw line, Pause/Resume (paused buffers silently), Clear, Download (the buffer as a `.log` file via a Blob), and "Follow" auto-scroll that turns off when the user scrolls up. Lines with no parsed level (non-JSON output such as a stack trace) always pass the level filter.

**PlatformPage.** Version, started at, Postgres ok, Docker ok with server version and running containers, bot count, alert webhook configured yes/no, the allowlist (read only), a "Send test alert" button showing whether it was sent, and recent platform events.

## Conventions

- TypeScript strict; the repository ESLint config applies (`strictTypeChecked`): no non-null assertions, no `any`, no floating promises (use `void` or `await`), explicit return types on exported functions.
- Components are named exports, one main component per file. No default exports except where a tool requires one.
- No `dangerouslySetInnerHTML`. Log lines and manifest values are untrusted text.
- Accessibility: buttons are `<button type="button">`, inputs have labels, status is not conveyed by colour alone (badges carry text).
- Tests query by role and label, not by class name.

## Develop

```sh
pnpm dev:stack                              # real control plane + real hello bot, fake Docker, in-memory store, on :8080
pnpm --filter @platform/dashboard dev       # Vite on :5173, proxies to :8080; open http://localhost:5173/dev/login first
pnpm --filter @platform/dashboard test
pnpm --filter @platform/dashboard generate  # after editing dashboard.openapi.yaml
pnpm --filter @platform/dashboard e2e       # Playwright against dev:stack (CI runs this)
```
