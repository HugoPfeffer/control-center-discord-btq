# Create a TypeScript bot

1. From an installed workspace, run `pnpm new-bot my-bot`. Substitute your id throughout. The optional `--lang ts` selects the TypeScript template. The command creates the package, adds both Compose entries, links the workspace dependency, and records the config form snapshots. Review the generated files together.
2. For a local preview, start the existing platform stack as described in [deploy/README.md](../../deploy/README.md). In `deploy/`, run `docker compose -f compose.yaml -f compose.dev.yaml up -d --build my-bot`. Open **Bots** in the dashboard. The new container appears as **Unprovisioned**. The local override supports running the starter offline before it has a Discord application.
3. To enable configuration and health on the local stack, run the following from `deploy/`. Provisioning creates the bot’s role, schema and protocol token. Run the local provisioning CLI as your own UID and GID so Compose can read the new mode-0600 env file. Recreating the container loads its new environment.

   ```sh
   export COMPOSE_FILE=compose.yaml:compose.dev.yaml
   docker compose run --rm --user "$(id -u):$(id -g)" control-plane provision my-bot
   docker compose up -d --force-recreate --no-deps my-bot
   ```

4. Create a separate application in the Discord Developer Portal. Copy the application ID and bot token into the local `deploy/env/my-bot.env` written by provisioning. Keep the database and protocol values already there. Invite the application to a server you administer with the `bot` and `applications.commands` scopes. The starter uses the Guilds intent and needs no privileged intents. Recreate the bot again to load its credentials. For the VM, follow [operations](../06-operations.md) with the production Compose file and VM-local env directory.
5. Check health in the dashboard, change the guild’s `greeting`, and run `/hello` in that server. Record the bot’s purpose, commands, config scope, tables and invariants in its README and `AGENTS.md`. Keep `CLAUDE.md` as the single import.
6. Run `pnpm check`, `pnpm generate:check` and `pnpm contract-test bots/my-bot`. Use `--local` for a development pass without Docker. Give the bot folder and results to the read-only [contract reviewer](../../.claude/agents/contract-reviewer.md) for the behavioural review.
