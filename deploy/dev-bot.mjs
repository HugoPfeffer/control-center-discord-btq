// Preloaded only by the local Compose override. An unprovisioned bot can be
// discovered by label while its SDK waits for configuration on schema defaults.
import { randomUUID } from 'node:crypto';

if (!process.env.PLATFORM_BOT_TOKEN) process.env.PLATFORM_BOT_TOKEN = randomUUID();
if (!process.env.DISCORD_TOKEN) {
  process.env.DISCORD_TOKEN = 'contract-test';
  process.env.DISCORD_APPLICATION_ID = '0';
}
