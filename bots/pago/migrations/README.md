# Migrations

The SDK applies files matching `NNNN_name.sql` in order at startup and records them in `_migrations` inside the `bot_pago` schema. Add changes as a new numbered file; never edit one that has shipped. See [Add a migration](../../../docs/playbooks/add-migration.md).

| File                | What                                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------- |
| `0001_checkins.sql` | `checkins (guild_id, user_id, day, created_at)`, primary key on the first three. Insert-only log. |
