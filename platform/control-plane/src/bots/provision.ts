/**
 * `control-plane provision <id>` (D-27). Creates the bot's schema and role,
 * generates the protocol token, stores the bot row and writes DATABASE_URL and
 * PLATFORM_BOT_TOKEN into <envDir>/<id>.env. The only host-filesystem write in
 * the control plane. Running it twice is a no-op unless rotate is requested.
 */
import { randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Store } from '../db/types.js';
import type { Logger } from '../logger.js';

export interface ProvisionOptions {
  id: string;
  store: Store;
  logger: Logger;
  /** The control plane's own database URL; host, port and database are reused for the bot. */
  platformDatabaseUrl: string;
  envDir: string;
  rotate?: boolean;
}

export interface ProvisionResult {
  id: string;
  role: string;
  schema: string;
  envFile: string;
  created: boolean;
  rotated: boolean;
}

const BOT_ID = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

export function roleFor(id: string): string {
  return `bot_${id.replaceAll('-', '_')}`;
}

export function botDatabaseUrl(platformUrl: string, role: string, password: string): string {
  const url = new URL(platformUrl);
  url.username = role;
  url.password = password;
  return url.toString();
}

/** Replaces or appends KEY=value lines, keeping everything else in the file. */
export function upsertEnvLines(existing: string, values: Record<string, string>): string {
  const lines = existing.length > 0 ? existing.replace(/\n$/, '').split('\n') : [];
  const seen = new Set<string>();
  const out = lines.map((line) => {
    const key = /^([A-Z0-9_]+)=/.exec(line)?.[1];
    const replacement = key === undefined ? undefined : values[key];
    if (key !== undefined && replacement !== undefined) {
      seen.add(key);
      return `${key}=${replacement}`;
    }
    return line;
  });
  for (const [k, v] of Object.entries(values)) if (!seen.has(k)) out.push(`${k}=${v}`);
  return out.join('\n') + '\n';
}

/** True when the env file already holds both values the bot reads from it. */
function hasCredentials(text: string): boolean {
  return /^DATABASE_URL=\S/m.test(text) && /^PLATFORM_BOT_TOKEN=\S/m.test(text);
}

export async function provision(o: ProvisionOptions): Promise<ProvisionResult> {
  if (!BOT_ID.test(o.id) || o.id.length < 2 || o.id.length > 32) {
    throw new Error(`invalid bot id "${o.id}": [a-z0-9-]{2,32}, no leading or trailing hyphen`);
  }
  const role = roleFor(o.id);
  const schema = role;
  const existing = await o.store.getBot(o.id);
  const roleExists = await o.store.botRoleExists(role);
  const envFile = join(o.envDir, `${o.id}.env`);

  if (existing && roleExists && !o.rotate) {
    // The role password exists only in the env file. Without credentials there, a no-op
    // would leave the bot unprovisioned for good, so say what to do instead.
    const saved = await readFile(envFile, 'utf8').catch(() => '');
    if (!hasCredentials(saved)) {
      throw new Error(
        `${envFile} has no DATABASE_URL or PLATFORM_BOT_TOKEN, and the generated password was never kept elsewhere; rerun with --rotate-token to issue new ones`,
      );
    }
    o.logger.info('already provisioned, nothing to do', { botId: o.id });
    return { id: o.id, role, schema, envFile, created: false, rotated: false };
  }

  const password = randomBytes(24).toString('base64url');
  const token = randomBytes(32).toString('hex');

  if (!roleExists) {
    await o.store.createBotRole(role, schema, password);
    o.logger.info('database role and schema created', { botId: o.id, role });
  } else {
    await o.store.setBotRolePassword(role, password);
    o.logger.info('database role password rotated', { botId: o.id, role });
  }

  if (!existing) {
    await o.store.insertBot({ id: o.id, name: o.id, protocolToken: token, state: 'unknown' });
  } else {
    await o.store.updateBot(o.id, { protocolToken: token });
  }
  await o.store.insertEvent(o.id, existing ? 'bot.token_rotated' : 'bot.provisioned');

  await mkdir(o.envDir, { recursive: true, mode: 0o700 });
  const current = await readFile(envFile, 'utf8').catch(() => '');
  const header =
    current.length > 0
      ? current
      : [
          `# ${o.id}: written by \`control-plane provision ${o.id}\`. Fill in the Discord values by hand.`,
          'DISCORD_TOKEN=',
          'DISCORD_APPLICATION_ID=',
          '',
        ].join('\n');
  await writeFile(
    envFile,
    upsertEnvLines(header, {
      DATABASE_URL: botDatabaseUrl(o.platformDatabaseUrl, role, password),
      PLATFORM_BOT_TOKEN: token,
    }),
    { mode: 0o600 },
  );
  await chmod(envFile, 0o600);
  o.logger.info('env file written', { botId: o.id, envFile });
  return { id: o.id, role, schema, envFile, created: !existing, rotated: Boolean(existing) };
}
