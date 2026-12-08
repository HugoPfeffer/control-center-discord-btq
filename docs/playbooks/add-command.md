# Add a slash command

1. Read the bot’s `AGENTS.md` and existing command definitions. Add a `SlashCommandBuilder` in `defineBot({ commands })` and an async entry under the same command name in `handlers`. For an admin-only command, use `.setDefaultMemberPermissions(PermissionFlagsBits.Administrator)` on the builder. Both exports come from `@platform/sdk`.
2. Read configuration through the handler context. Keep response formatting and state transitions testable without Discord. For shared state, key reads and writes by guild and account for concurrent interactions.
3. Test the handler’s behaviour and document the command and permissions in the bot README. Run its unit tests and `pnpm contract-test bots/<id>`. With the application connected, verify the command appears in the intended guild and responds with the expected visibility. The SDK handles registration on startup, guild join and command-definition changes.
