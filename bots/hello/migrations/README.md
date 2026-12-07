# Migrations

`hello` keeps no data, so this folder has no migration files yet. When it needs a table, add `0001_description.sql` here; the SDK applies files matching `NNNN_name.sql` in order at startup and records them in `_migrations` inside the `bot_hello` schema. Key per-guild rows by `guild_id`.
