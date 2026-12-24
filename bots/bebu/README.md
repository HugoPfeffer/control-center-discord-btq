# bebu

bebu counts the time each member spends in voice channels and the messages each member sends, per server and per day. Time spent muted or deafened, by the member or by a moderator, is counted apart: it does not rank, and the leaderboard shows it in its own "Tempo mutado" section. It never reads or stores message content. Two commands draw the numbers with the Botequeiros design: `/btq-leaderboard` shows the server's ranking, and `/btq-profile` shows one member's card (your own, or the one you name in `membro`). `/btq-help` explains what is counted. Every reply is in Brazilian Portuguese.

## Commands

| Command            | Reply                                                                                                     |
| ------------------ | --------------------------------------------------------------------------------------------------------- |
| `/btq-leaderboard` | Public. The ranking and the muted time as an image (`ranking.png`), or a text embed when the image fails. |
| `/btq-profile`     | Public. The card of the member in `membro` (or yours), as `perfil.png`, or a text embed.                  |
| `/btq-help`        | Private. What bebu counts, the three commands and the Control Center link when set.                       |

A member waits `cooldownSeconds` between two uses of the same image command. The commands are registered per server and carry no permission gate.

## Fechando Bar

Once a day, at `fechandoBarTime` in the server's timezone, bebu looks for members from `fechandoBarWatched` in a voice channel. If it finds one, it joins the channel with the most of them, plays one clip from the clip library, and leaves. It never plays with no watched member in voice, and it plays one channel per run.

- **Clips.** Upload each clip in the Control Center (mp3, ogg or wav up to 10 MiB). The control plane converts it once to Ogg Opus and stores only that. Each clip may have weekday and week-of-month rules, and a disabled clip is never played. With `fechandoBarSelection` set to `scheduled`, a clip whose rules match the day is preferred; otherwise a random enabled clip plays.
- **Test run.** Change `fechandoBarTestRun` to any other number and save. The clip plays now in that server, whatever the switch says and whether today already ran. Startup never plays it.
- **Permissions.** bebu needs View Channel, Connect and Speak in the voice channel. It also needs Move Members to join a full channel (Discord counts bots toward a channel's user limit). Stage channels and the AFK channel are never used.
- **Outcome.** Each run writes one `fechando bar run` log line and the last outcome to `bot_bebu.fechando_bar_runs`. The dashboard does not show it yet.

The drop has no slash command. The operator sets it up in the Control Center, and nothing about it is visible to members.

## Configuration

Edit these in the Control Center. They are not commands.

| Field                  | Scope  | Default             | What                                                                                                                          |
| ---------------------- | ------ | ------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `rankBy`               | server | `voiceTotal`        | The number the ranking orders by: total voice time (muted time left out), total messages, or either for the last 30 days.     |
| `cooldownSeconds`      | server | `10`                | Seconds between two uses of the same image command by one member. `0` turns the wait off.                                     |
| `timezone`             | server | `America/Sao_Paulo` | The timezone days are counted in, and the timezone of the Fechando Bar time. Changing it moves the day boundary from then on. |
| `controlCenterUrl`     | global | empty               | The address `/btq-help` shows. Empty shows no link.                                                                           |
| `fechandoBarEnabled`   | server | `false`             | Play a clip every day at the time below.                                                                                      |
| `fechandoBarTime`      | server | `02:00`             | The local time of the daily clip, as `HH:MM`.                                                                                 |
| `fechandoBarWatched`   | server | empty               | Discord user ids (Developer Mode, right click, Copy User ID), up to 50. An empty list never plays.                            |
| `fechandoBarTestRun`   | server | `0`                 | Change the number and save to play now in that server.                                                                        |
| `fechandoBarSelection` | global | `random`            | `random`, or `scheduled`: prefer the clips whose rules match the day.                                                         |
| `fechandoBarClips`     | global | empty               | Up to 30 clips: a name, enabled, the uploaded audio, weekdays and weeks of the month.                                         |

## Operator setup

The bot needs its own Discord application, and the platform needs its token and id.

1. Create a Discord application called `bebu-bot` in the developer portal. No privileged intent is needed; the bot asks for `Guilds`, `GuildVoiceStates` and `GuildMessages` only.
2. Add the bot token as the GitHub secret `BEBU_DISCORD_TOKEN`, and the application id as the GitHub variable `BEBU_DISCORD_APPLICATION_ID`. The deploy writes them to the VM for this bot only.
3. Deploy through `ci.yml` on `main`, as for every bot. The first publish creates the image package `bebu` on GHCR; make that package public once, so the VM can pull it anonymously (D-34).
4. Invite the bot to each server with the `bot` and `applications.commands` scopes. Commands appear in the servers it joins.
5. For the Fechando Bar, give bebu View Channel, Connect and Speak in the voice channels where the drop should play, and Move Members if a full channel should count.

The database schema is `bot_bebu`, created by the migrations at startup. See [`migrations/README.md`](migrations/README.md).

## Development

```sh
pnpm --filter @platform/bot-bebu build
pnpm --filter @platform/bot-bebu test
pnpm contract-test bots/bebu
```

[`AGENTS.md`](AGENTS.md) has the invariants, the file map and the render samples command.
