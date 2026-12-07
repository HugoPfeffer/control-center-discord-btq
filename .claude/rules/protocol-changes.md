---
paths:
  - 'platform/protocol/**'
---

# Protocol changes

`platform/protocol` is the bot contract. Do not edit it casually.

- Read `docs/playbooks/change-protocol.md` first.
- Bump `contractVersion` in `manifest.schema.json`.
- Update the TypeScript SDK, the Python SDK (or record the gap in `docs/10-open-decisions.md`) and `platform/contract-tests` in the same pull request.
- Append an entry to `docs/09-decision-log.md` saying what changed and why.
