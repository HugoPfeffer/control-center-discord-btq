# Change the bot protocol

1. Identify the wire or behavioural change in [the contract](../02-bot-contract.md). Confirm the existing protocol cannot express it and describe the effect on deployed bot and control-plane versions.
2. Update the canonical OpenAPI or JSON Schema files in `platform/protocol/`, bump `contractVersion`, and update the contract document. Record the compatibility and rollout decision in [the decision log](../09-decision-log.md).
3. Update the control plane, SDKs, bot manifests and templates affected by the new version in the same PR. While the Python SDK is deferred, record its specific gap in [open decisions](../10-open-decisions.md). Regenerate and commit the derived types with `pnpm generate`.
4. Extend the language-neutral contract suite to assert the changed wire behaviour. Run `pnpm check`, `pnpm generate:check`, and the contract suite for each bot image, including one generated from the updated template.
