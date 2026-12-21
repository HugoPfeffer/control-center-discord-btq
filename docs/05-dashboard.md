# Dashboard

Last updated 2026-12-10.

## Access

In production the dashboard is served at `https://<reserved-external-ip>/` through Caddy. Register the exact redirect URI `https://<reserved-external-ip>/auth/callback` with Discord. Every API route requires a session. The static SPA is public and shows a login gate until `/api/v1/me` succeeds. Uploaded embed images under `/media` are public too, because Discord fetches them without a cookie (D-48).

**Login:** Discord OAuth2 authorization code flow with the `identify` scope only. The control plane exchanges the code, reads the user ID, and compares it to `PLATFORM_ADMIN_DISCORD_IDS`, a comma-separated allowlist in the control plane env file. Anyone not on the list gets a 403 page and an event row. Sessions are opaque random IDs in an `HttpOnly; SameSite=Lax` cookie (`Secure` when the public URL is https), stored in `platform.sessions`, 7-day expiry. Each login issues a new session ID. The allowlist is checked at login and again on every API request, so removing an ID and restarting the control plane ends that user's sessions.

The OAuth application used for login is the platform bot's Discord application. No separate app to manage.

Google IAP was considered and dropped for stage 1. It needs a global HTTPS load balancer and a domain, and adds a monthly cost before the platform does anything.

## Pages

| Page          | Shows                                                                                                                                                                                                                                     | Actions                                                                                                   |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Overview      | Title "Overview". Needs attention (problems first: crashes, unreachable bots, failed config pushes with "Send again"), Fleet today (every bot: name, version, state, health, config status, guild count), Last 24 hours (health summary). | Start, stop, restart per bot; Send again for a failed config push.                                        |
| Bot detail    | Header with name, id, version, state and health badges. Overview: health history for 24 h, gateway latency (`discord.latencyMs`), guilds, manifest, recent events. No Configuration tab for an unprovisioned bot.                         | Same as above, plus the Configuration and Logs tabs.                                                      |
| Configuration | A form generated from the bot's schema. Tabs: Global, then one per guild for guild-scoped fields. Shows which version is stored and which the bot applied; a failed push offers "Send again".                                             | Save, revert a field to default, view revision history, restore a revision, send the configuration again. |
| Logs          | Live tail from the container with level filter and text search over the buffered lines. Buffer is the last 2,000 lines, client side.                                                                                                      | Pause, clear, download the buffer.                                                                        |
| Platform      | Control plane version, startup time, Postgres status, Docker info, whether an alert webhook is configured, the allowlist (read only, it is env), and the platform event log.                                                              | Send test alert.                                                                                          |

There is no page for adding a bot. Bots are added through the repository and compose. The dashboard discovers them.

## Form rendering

The form is generated from JSON Schema with the `x-ui` hints described in [03-config-model.md](03-config-model.md). The renderer is the dashboard's own (`platform/dashboard/src/schema-form/`, decision D-38): it supports exactly the subset the config-schema rules allow, including arrays of objects and nullable fields, and throws on anything else. The dashboard must never contain bot-specific code. The contract test for the dashboard is a snapshot test that renders every bot's schema in the repository and fails if any field falls back to a raw JSON editor.

The embed widget's four image fields (author icon, thumbnail, image, footer icon) take a pasted URL or an uploaded file. An upload goes to `POST /api/v1/media`, and the field gets the public `/media` URL it returns, so the stored value is still a URL (D-48).

An `audio` field (D-58) takes an uploaded mp3, ogg or wav file of up to 10 MiB and 5 minutes. The control plane converts it to Ogg Opus with even loudness and the field gets the `/media/<sha256>.ogg` URL. The field shows a preview player and the duration. Conversion takes a few seconds; the field shows the server's message if the file is refused (D-57).

Discord-aware widgets (`channel`, `role`) are text inputs for the id in stage 1. Real pickers need channel and role lists from the bot, which the protocol does not carry yet; see OD-14.

## API

The dashboard is the only client. The API is JSON over HTTP under `/api`, versioned by path. Shapes are defined as OpenAPI in `platform/control-plane/openapi/dashboard.openapi.yaml`, and the TypeScript client is generated from it. It is deliberately not in `platform/protocol`: the dashboard API changes with the dashboard, the protocol changes with the bot contract (D-37).

```
POST   /auth/login                 -> redirect to Discord
GET    /auth/callback
POST   /auth/logout
GET    /api/v1/me

GET    /api/v1/bots
GET    /api/v1/bots/:id
POST   /api/v1/bots/:id/start
POST   /api/v1/bots/:id/stop
POST   /api/v1/bots/:id/restart
GET    /api/v1/bots/:id/health?since=
GET    /api/v1/bots/:id/guilds
GET    /api/v1/bots/:id/events

GET    /api/v1/bots/:id/config                 -> { schema, global, guilds, version, delivery }
PUT    /api/v1/bots/:id/config/global
PUT    /api/v1/bots/:id/config/guilds/:guildId
DELETE /api/v1/bots/:id/config/guilds/:guildId
GET    /api/v1/bots/:id/config/revisions
POST   /api/v1/bots/:id/config/revisions/:version/restore
POST   /api/v1/bots/:id/config/push              -> 202 { version }, re-sends the stored configuration (D-44); records config.resent, then config.applied or config.failed (a stopped container records config.failed)

GET    /api/v1/bots/:id/logs/stream            -> server-sent events, one log line per event

GET    /api/v1/platform/status
POST   /api/v1/platform/alerts/test
GET    /api/v1/platform/events
GET    /api/v1/health/summary?hours=&bucketMinutes=  -> { from, bucketMinutes, bots: [{ id, buckets }] } (D-44)

POST   /api/v1/media                -> 201 { id, url, contentType, size, durationSeconds? }, raw body: PNG, JPEG, GIF or WebP up to 5 MiB (D-48), or mp3, ogg or wav up to 10 MiB, stored as Ogg Opus (D-57); 413 too large, 415 another type, 422 unconvertible or over 5 minutes, 503 converter unavailable
GET    /media/:sha256.:ext          -> the image or clip, public, no session; 404 once deleted (D-48)
```

For `curl` without a browser, `docker compose run --rm control-plane session create --user <discordId>` prints a session cookie for an allowlisted user; the operator already has database access over SSH, so this adds no new trust.

Every mutating call writes a row in `platform.events` with the acting user.

## Non-goals for the dashboard

No mobile layout, no dark-mode polish beyond what the component library gives for free, no user management, no multi-tenant anything. It is a tool for one person on a laptop.
