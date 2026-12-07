# Protocol

The bot contract as machine-readable files. Written in milestone M1. Planned files:

- `manifest.schema.json`: JSON Schema for `bot.manifest.json`.
- `bot.openapi.yaml`: the endpoints every bot serves.
- `control-plane.openapi.yaml`: the dashboard API and the one bot-facing endpoint.
- `config-schema.rules.json`: constraints on a bot's `configSchema` beyond plain JSON Schema.

Changing anything here follows `docs/playbooks/change-protocol.md`.
