# Migrations

The bot's numbered SQL migrations, applied to its own schema `bot_bebu` at startup. Add the next numbered file here when the bot needs persistent data, and keep this list current.

| File                    | What                                                                                                                    |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `0001_activity.sql`     | `activity_days` (per member, per guild and per day: voice seconds and messages) and `voice_sessions` (open voice time). |
| `0002_fechando_bar.sql` | `fechando_bar_runs` (per guild: the last scheduled date claimed, and the last outcome and clip of a Fechando Bar run).  |

See [Add a migration](../../../docs/playbooks/add-migration.md).
