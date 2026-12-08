# Add a bot migration

1. Read the bot’s current migrations and [data model](../04-data-model.md). Create the next `migrations/NNNN_description.sql`, using lowercase letters, numbers, underscores or hyphens in the description. Add changes to a new numbered file so deployed databases can advance from their recorded versions.
2. Use the bot role’s default schema. Include `guild_id` in keys for per-server data. For read-modify-write rows, include `updated_at` and make the update conditional on the version the handler read.
3. Use a provisioned development database to start the bot twice. The SDK applies each pending file in a transaction at startup and records its name in `_migrations`. Verify a second start preserves both the data and the migration history.
4. Document the tables and concurrency assumptions in the bot’s `AGENTS.md`. Run its tests and `pnpm contract-test bots/<id> --postgres-admin-url "$TEST_POSTGRES_ADMIN_URL"` against a disposable Postgres instance to exercise schema isolation and migration recording.
