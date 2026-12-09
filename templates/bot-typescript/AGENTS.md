# starter-id

## Commands and configuration

`/hello` replies with the member’s display name and the guild’s `greeting`. Read the greeting through `ctx.config.forGuild(interaction.guildId)` on every interaction so dashboard edits apply immediately. Keep formatting in `src/greet.ts` and its examples in `test/greet.test.ts`.

## Data and lifecycle

The starter uses the Guilds intent and keeps no tables or scheduled jobs. The SDK registers commands and handles shutdown. Run `pnpm contract-test bots/starter-id` after changes.

## When extending this bot

- [ ] Describe its purpose and commands here and in the README. Commands are for members; anything for the operator (a setting, a reset, a correction) is a config field, never a command.
- [ ] Record each config field’s scope, any tables and their guild keys, and any bot-specific secrets by variable name.
- [ ] Capture the bot-specific invariants a future maintainer needs to preserve.
