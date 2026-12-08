// CI feeds this script to Node in a tested bot image, from /app.
const { DISCORD_TOKEN: token, DISCORD_APPLICATION_ID: applicationId } = process.env;
if (!token || !applicationId) {
  throw new Error('Set both the token secret and application ID variable for this bot.');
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

console.log('Discord application and server membership verified.');
