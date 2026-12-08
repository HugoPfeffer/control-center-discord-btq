# TypeScript bot template

`pnpm new-bot <id>` copies `bot-typescript/` into `bots/<id>/`. The source template is a workspace package with the reference bot’s greeting command and test. In generated files, `starter-id` becomes the bot id, `bot_starter_id` becomes its Postgres schema, and `@platform/template-typescript` becomes its package name. The adjacent Compose fragments and environment example supply the deployment wiring.

Follow the [new bot playbook](../docs/playbooks/new-bot.md) to preview or provision the result.
