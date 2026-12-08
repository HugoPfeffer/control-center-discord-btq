# Migrations

`platform-bot` keeps no data, so this folder has no migration files. It has no tables on purpose: see D-40 before adding one. If it ever needs a table, add `0001_description.sql` here; the SDK applies files matching `NNNN_name.sql` in order at startup and records them in `_migrations` inside the `bot_platform_bot` schema. Key per-guild rows by `guild_id`.
