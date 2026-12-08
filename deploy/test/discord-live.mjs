// CI feeds this script to Node in the tested platform-bot image, from /app.
import { createLogger, DiscordRuntime, loadManifest } from '@platform/sdk';

const { DISCORD_TOKEN: token, DISCORD_APPLICATION_ID: applicationId } = process.env;
if (!token || !applicationId) {
  throw new Error('Set the PLATFORM_BOT_DISCORD_TOKEN secret and DISCORD_APPLICATION_ID variable.');
}
if (!/^[A-Za-z0-9._-]+$/.test(token) || !/^\d+$/.test(applicationId)) {
  throw new Error('Check the bot token and numeric application ID in GitHub Actions settings.');
}

async function getDiscord(path) {
  const response = await fetch(`https://discord.com/api/v10${path}`, {
    headers: { Authorization: `Bot ${token}` },
    signal: AbortSignal.timeout(10_000),
    redirect: 'error',
  });
  if (!response.ok) throw new Error(`Discord ${path} returned HTTP ${response.status}`);
  return response.json();
}

const app = await getDiscord('/applications/@me');
if (app.id !== applicationId) throw new Error('The token belongs to a different application.');
const guilds = await getDiscord('/users/@me/guilds?limit=1');
if (!Array.isArray(guilds) || !guilds.length) throw new Error('The bot has no server membership.');

// Once deployed, the VM checks the running bot's gateway. Before then, connect
// the SDK briefly without registering commands or subscribing to interactions.
if (process.env.CHECK_GATEWAY === 'true') {
  const manifest = await loadManifest('./bot.manifest.json');
  const runtime = new DiscordRuntime({
    token,
    applicationId,
    intents: manifest.discord.intents,
    logger: createLogger({ botId: manifest.id, level: 'warn', redact: [token] }),
    offline: false,
  });
  try {
    await runtime.connect();
    if (!runtime.connected || !runtime.guilds().length) {
      throw new Error('Gateway did not report a connected bot with a server.');
    }
  } finally {
    await runtime.destroy();
  }
}
console.log('Discord verification passed.');
