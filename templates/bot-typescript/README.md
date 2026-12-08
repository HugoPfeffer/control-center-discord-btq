# starter-id

`/hello` replies with the server’s greeting and the member’s display name. The guild-scoped `greeting` field defaults to `Hello` and can be changed live in the dashboard.

The starter uses the platform environment variables and needs no additional secrets. Follow the [new bot playbook](../../docs/playbooks/new-bot.md) to provision it and connect its own Discord application.

## Development

```sh
pnpm --filter @platform/template-typescript... build
pnpm --filter @platform/template-typescript test
pnpm contract-test bots/starter-id
```
