# Bots

One folder per bot, named by the manifest `id`. `hello` is the reference bot (M1); `platform-bot` (Control Center, `/help`) is the platform's own bot (M4, D-19, D-40). Create new ones with `pnpm new-bot <id>` (M5).

Every folder follows `docs/02-bot-contract.md` section 4 and is checked by `pnpm contract-test bots/<id>`.
