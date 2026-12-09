# Migrations

The SDK applies files matching `NNNN_name.sql` in order at startup and records them in `_migrations` inside the `bot_pago` schema. Add changes as a new numbered file; never edit one that has shipped. See [Add a migration](../../../docs/playbooks/add-migration.md).

| File                               | What                                                                                                                                                                                      |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0001_checkins.sql`                | `checkins (guild_id, user_id, day, created_at)`, primary key on the first three.                                                                                                          |
| `0002_seasons_and_adjustments.sql` | Adds `season` and `points` to `checkins` (existing rows become season 1, one point) and moves its primary key to `(guild_id, season, user_id, day)`. Creates `seasons` and `adjustments`. |

The `seasons` and `adjustments` tables served the `/pago-admin` command of release 0.2.0. Since 0.3.0 the season and the adjustments are configuration and the bot uses neither table. They stay so that anything recorded with that command can still be read and carried over by hand; dropping them is a new migration, written when the operator says so.
