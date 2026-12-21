# Configuration model

Last updated 2026-12-10.

## Principles

1. **Schema first.** A bot declares its configuration as JSON Schema in its manifest. The dashboard renders the form from it, the control plane validates against it, the SDK types the accessor from it. One source.
2. **Dynamic.** Changes made in the dashboard reach the running bot without a restart, unless a field explicitly says otherwise.
3. **Two tiers.** Every field has a global value. Fields marked guild-scoped may additionally have a per-guild override.
4. **Versioned.** Every change creates a revision. The bot reports which revision it runs. Drift is visible.
5. **No secrets.** Config is for behaviour, not credentials. Tokens, keys and passwords live in the bot's env file.
6. **The only way in.** The Control Center is where a bot is configured and managed. Members' commands use configuration; no slash command shows or changes a bot's settings, and bots have no operator commands (D-42).

## Schema format

JSON Schema 2020-12 with three platform extensions:

| Keyword             | Where                                 | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `x-scope`           | every top-level property, required    | `"global"` or `"guild"`. Guild fields have a global value used as the default and may be overridden per guild.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `x-restartRequired` | any property, optional, default false | The dashboard warns that saving this field requires a restart, and offers to restart. The SDK still receives the push and must not crash on it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `x-ui`              | any property, optional                | Hints for the form renderer: `{ "widget": "textarea" \| "color" \| "channel" \| "role" \| "duration" \| "embed" \| "audio", "order": n, "group": "Section name", "help": "..." }`. `channel` and `role` render a text input for the Discord id (numeric keyboard, `data-widget`); real pickers are open decision OD-14. `embed` goes on an object of the Discord embed shape in `widgets.embed` of `config-schema.rules.json` and renders an embed builder with a live preview; with it, `previewValues` (placeholder name to sample text, or to `{ "when": "<boolean property>", "true": "…", "false": "…" }` picked by that top-level boolean, with `{field}` in the chosen text filled from the current value of a top-level string or number property; D-45) and `previewMessages` (top-level string fields shown as the message above the embed) feed the preview. The embed's four image fields (author `iconUrl`, `thumbnailUrl`, `imageUrl`, footer `iconUrl`) also take an uploaded file: the control plane stores it and the dashboard puts its public `/media` URL in the field, so the value is still an http(s) URL and the bot sees no difference (D-48). See "Embed widget" in `platform/dashboard/README.md`. `audio` goes on a string property whose pattern is `audioPattern` (or its optional form) in `widgets.audio` of `config-schema.rules.json`. It renders an upload button, a preview player and the duration. The upload is converted to Ogg Opus by the control plane and the field holds its `/media/<sha256>.ogg` URL. Bots read the clip with the SDK's `ctx.media.fetch` (D-57, D-58). Top-level groups are collapsible: the first is open, the others closed, and a group with a validation error opens itself (`platform/dashboard/README.md`, "Order and groups"). |

Constraints enforced by the contract test:

- Top level is `type: object` with `additionalProperties: false`.
- Every top-level property has `x-scope`.
- Every property has a `default`, or is inside an array item schema. A bot must be startable on defaults alone.
- No property name matches `/(token|secret|password|apikey|api_key|credential)/i` and no property has `format: password`.
- Nesting depth of objects is at most 3. Arrays of objects are allowed, which is what the map pool needs.

Example, taken from the CS2 tracker:

```jsonc
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "mapPool": {
      "x-scope": "global",
      "x-ui": { "group": "Maps", "order": 1 },
      "type": "array",
      "minItems": 1,
      "maxItems": 25, // 25 is Discord's choice limit
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["slug", "name", "thumbUrl"],
        "properties": {
          "slug": { "type": "string", "pattern": "^[a-z0-9_]+$" },
          "name": { "type": "string" },
          "thumbUrl": { "type": "string", "format": "uri" },
        },
      },
      "default": [{ "slug": "mirage", "name": "Mirage", "thumbUrl": "https://..." }],
    },
    "timezone": {
      "x-scope": "guild",
      "type": "string",
      "default": "UTC",
      "x-ui": { "help": "IANA zone used for day boundaries in the training tracker." },
    },
    "announceChannelId": {
      "x-scope": "guild",
      "type": ["string", "null"],
      "default": null,
      "x-ui": { "widget": "channel" },
    },
  },
}
```

## Storage and resolution

The control plane stores, per bot:

- one global document, validated against the full schema;
- zero or more guild documents, each validated against the subset of the schema whose properties have `x-scope: guild`;
- a revision history of all of the above.

Effective config for a guild is computed as: schema defaults, then global values, then that guild's overrides, field by field at the top level. There is no deep merge; a guild override replaces the whole top-level value.

The schema is the one in the manifest the running bot serves. The control plane reads it once per container start, so a deploy that changes a bot's schema changes the form and the validation with it. Stored documents can then be older than the schema: a field the schema no longer declares, or no longer scopes to guilds, is left out of the payload and of what the dashboard shows, and disappears from the stored document at the next save.

The payload pushed to the bot and fetched at startup:

```json
{
  "version": 12,
  "global": { "mapPool": [...], "timezone": "UTC", "announceChannelId": null },
  "guilds": {
    "1234567890": { "timezone": "America/Sao_Paulo" }
  }
}
```

`version` is a single monotonic counter per bot covering global and all guild documents. The SDK merges per guild on access:

```ts
const tz = config.forGuild(guildId).timezone; // "America/Sao_Paulo" for 1234567890, "UTC" elsewhere
const pool = config.global.mapPool;
```

The TypeScript SDK generates the accessor's type from the schema when `pnpm generate` runs, so `config.global.mapPol` is a compile error. The Python SDK will do the same with a generated TypedDict or Pydantic model.

## Live reload protocol

1. Dashboard saves. Control plane validates. On failure, `400` with the JSON Schema error path and nothing is stored.
2. Control plane writes a new revision and increments `version`.
3. Control plane `POST /v1/config` to the bot with the full effective payload. Full, not a diff. Diffs invite drift.
4. The SDK validates the payload against the bot's own schema a second time, swaps the in-memory config atomically, fires `onConfigChange(previous, next)` for bot code, re-registers slash commands if the bot's command builder depends on config, and replies `{ "appliedVersion": 12 }`.
5. Control plane records `applied_version = 12`. The dashboard shows a green check.
6. If the push fails or times out after 5 s, the control plane retries 3 times with backoff, then marks the bot `config stale` and alerts. The next health poll reporting `configVersion < 12` keeps it stale. On restart the bot fetches version 12, but that does not clear the state: `appliedVersion` moves only when a push is acknowledged. The row stays "Config not applied" until the operator presses "Send again" (`POST /bots/:id/config/push`, D-44), which pushes the stored configuration and records `config.applied` or `config.failed`.

Fields marked `x-restartRequired` go through the same path. The SDK stores the new value and returns it through the accessor, so a bot that cannot apply the field live must read it only at startup. After a save that changes such a field, the configuration page shows "Restart required for some of the saved changes" with a Restart button. This hint is client-side draft state: it is set only by a save made in the current page session, cleared when Restart is pressed from the hint, and lost on reload. It is not derived from health.

## What config is not for

- Secrets. Env file.
- State the bot produces: per-user state, leaderboards, cycle counters. That is bot data in the bot's schema.
- Anything the bot writes. Config flows one way, from dashboard to bot. A bot that needs to persist state writes it to its own tables, and members see it through the bot's own commands.

## Operator actions are config

An operator never manages a bot from Discord (D-42). What would have been an admin command becomes a field the operator edits, stated as the result wanted, not as a button pressed:

| The operator wants to                   | Field shape                                                                | Example in `bots/pago`                            |
| --------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------- |
| Reset something, and be able to go back | A number the bot keys its data by. Raising it starts fresh; old rows stay. | `season`: check-ins are stored per season.        |
| Correct what the bot recorded           | A list of entries the bot adds on top of its own data.                     | `adjustments`: member id, points, season, reason. |
| Turn behaviour on, off or sideways      | An ordinary boolean, enum or number.                                       | `showMedals`, `dayStartHour`.                     |

The list is operator input, not bot state: the bot reads it and never writes it, every edit is a revision that can be restored, and the control plane validates it against the schema. Make such fields guild-scoped when the data they act on is per guild.

Two things this model does not give, both accepted: an action cannot ask "are you sure", and it cannot delete. Deleting a bot's data stays a manual, documented database step. If a bot ever needs an operator action that has no declarative form, that is OD-15, not a reason to add a command.
