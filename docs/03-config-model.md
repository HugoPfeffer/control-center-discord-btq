# Configuration model

Last updated 2026-12-07.

## Principles

1. **Schema first.** A bot declares its configuration as JSON Schema in its manifest. The dashboard renders the form from it, the control plane validates against it, the SDK types the accessor from it. One source.
2. **Dynamic.** Changes made in the dashboard reach the running bot without a restart, unless a field explicitly says otherwise.
3. **Two tiers.** Every field has a global value. Fields marked guild-scoped may additionally have a per-guild override.
4. **Versioned.** Every change creates a revision. The bot reports which revision it runs. Drift is visible.
5. **No secrets.** Config is for behaviour, not credentials. Tokens, keys and passwords live in the bot's env file.

## Schema format

JSON Schema 2020-12 with three platform extensions:

| Keyword             | Where                                 | Meaning                                                                                                                                                                                                                                                                  |
| ------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `x-scope`           | every top-level property, required    | `"global"` or `"guild"`. Guild fields have a global value used as the default and may be overridden per guild.                                                                                                                                                           |
| `x-restartRequired` | any property, optional, default false | The dashboard warns that saving this field requires a restart, and offers to restart. The SDK still receives the push and must not crash on it.                                                                                                                          |
| `x-ui`              | any property, optional                | Hints for the form renderer: `{ "widget": "textarea" \| "color" \| "channel" \| "role" \| "duration", "order": n, "group": "Section name", "help": "..." }`. `channel` and `role` render Discord pickers populated from `/v1/guilds` data when editing a guild override. |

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

The TypeScript SDK generates the accessor's type from the schema at build time, so `config.global.mapPol` is a compile error. The Python SDK will do the same with a generated TypedDict or Pydantic model.

## Live reload protocol

1. Dashboard saves. Control plane validates. On failure, `400` with the JSON Schema error path and nothing is stored.
2. Control plane writes a new revision and increments `version`.
3. Control plane `POST /v1/config` to the bot with the full effective payload. Full, not a diff. Diffs invite drift.
4. The SDK validates the payload against the bot's own schema a second time, swaps the in-memory config atomically, fires `onConfigChange(previous, next)` for bot code, re-registers slash commands if the bot's command builder depends on config, and replies `{ "appliedVersion": 12 }`.
5. Control plane records `applied_version = 12`. The dashboard shows a green check.
6. If the push fails or times out after 5 s, the control plane retries 3 times with backoff, then marks the bot `config stale` and alerts. The next health poll reporting `configVersion < 12` keeps it stale. On restart the bot fetches version 12 and the state clears.

Fields marked `x-restartRequired` go through the same path. The SDK stores the new value, the bot keeps using the old one until restart, and the dashboard shows "restart pending" until health reports an uptime lower than the age of the revision.

## What config is not for

- Secrets. Env file.
- Per-user state, leaderboards, cycle counters. That is bot data in the bot's schema.
- Anything the bot writes. Config flows one way, from dashboard to bot. A bot that needs to persist operator-visible state writes it to its own tables and, if it must be visible, exposes it through its own slash commands.
