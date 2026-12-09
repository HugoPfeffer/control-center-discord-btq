# Protocol

The bot contract as machine-readable files. Contract version `1`. This folder contains no code; it is a workspace package (`@platform/protocol`) only so the SDKs and the contract tests can import the files by name.

| File                         | What                                                                                                       | Who reads it                                                                                                     |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `manifest.schema.json`       | JSON Schema 2020-12 for `bots/<id>/bot.manifest.json`.                                                     | TypeScript SDK at startup, control plane (generated types), contract tests.                                      |
| `config-schema.rules.json`   | Constraints on a manifest's `configSchema` beyond JSON Schema: `x-scope`, defaults, secret names, nesting. | Contract tests (static checks). The dashboard's embed widget mirrors `widgets.embed`, and a test fails on drift. |
| `bot.openapi.yaml`           | The five endpoints every bot serves. The TypeScript SDK generates its protocol types from this file.       | SDKs (type generation), contract tests (response shapes).                                                        |
| `control-plane.openapi.yaml` | The one endpoint the control plane serves to bots.                                                         | Control plane (serves it). No generator reads it; the SDK's platform client is hand-written (D-47).              |

Changing anything here is a contract change and follows `docs/playbooks/change-protocol.md`: bump `contractVersion`, update both SDKs and the contract tests in the same pull request, append to `docs/09-decision-log.md`.
