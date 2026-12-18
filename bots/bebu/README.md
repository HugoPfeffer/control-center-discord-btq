# bebu

bebu counts the time each member spends in voice channels and the messages each member sends, per server and per day. It never reads or stores message content. Two commands draw the numbers with the Botequeiros design: `/btq-leaderboard` shows the server's ranking, and `/btq-profile` shows one member's card (your own, or the one you name in `membro`). `/btq-help` explains what is counted. Every reply is in Brazilian Portuguese.

## Commands

| Command            | Reply                                                                                    |
| ------------------ | ---------------------------------------------------------------------------------------- |
| `/btq-leaderboard` | Public. The ranking as an image (`ranking.png`), or a text embed when the image fails.   |
| `/btq-profile`     | Public. The card of the member in `membro` (or yours), as `perfil.png`, or a text embed. |
| `/btq-help`        | Private. What bebu counts, the three commands and the Control Center link when set.      |

A member waits `cooldownSeconds` between two uses of the same image command. The commands are registered per server and carry no permission gate.

## Configuration

Edit these in the Control Center. They are not commands.

| Field              | Scope  | Default             | What                                                                                                |
| ------------------ | ------ | ------------------- | --------------------------------------------------------------------------------------------------- |
| `rankBy`           | server | `voiceTotal`        | The number the ranking orders by: total voice time, total messages, or either for the last 30 days. |
| `cooldownSeconds`  | server | `10`                | Seconds between two uses of the same image command by one member. `0` turns the wait off.           |
| `timezone`         | server | `America/Sao_Paulo` | The timezone days are counted in. Changing it moves the day boundary from then on.                  |
| `controlCenterUrl` | global | empty               | The address `/btq-help` shows. Empty shows no link.                                                 |

## Operator setup

The bot needs its own Discord application, and the platform needs its token and id.

1. Create a Discord application called `bebu-bot` in the developer portal. No privileged intent is needed; the bot asks for `Guilds`, `GuildVoiceStates` and `GuildMessages` only.
2. Add the bot token as the GitHub secret `BEBU_DISCORD_TOKEN`, and the application id as the GitHub variable `BEBU_DISCORD_APPLICATION_ID`. The deploy writes them to the VM for this bot only.
3. Deploy through `ci.yml` on `main`, as for every bot. The first publish creates the image package `bebu` on GHCR; make that package public once, so the VM can pull it anonymously (D-34).
4. Invite the bot to each server with the `bot` and `applications.commands` scopes. Commands appear in the servers it joins.

The database schema is `bot_bebu`, created by the migrations at startup. See [`migrations/README.md`](migrations/README.md).

## Development

```sh
pnpm --filter @platform/bot-bebu build
pnpm --filter @platform/bot-bebu test
pnpm contract-test bots/bebu
```

[`AGENTS.md`](AGENTS.md) has the invariants, the file map and the render samples command.
