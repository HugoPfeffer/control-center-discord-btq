#!/usr/bin/env node
/**
 * control-plane serve                          run the service (default)
 * control-plane migrate                        apply platform migrations and exit
 * control-plane provision <id> [--rotate-token] create schema, role, token, env file
 * control-plane session create --user <discordId> [--username <name>]
 *                                              mint a dashboard session; prints the cookie
 */
import { Sessions, SESSION_COOKIE } from './auth/sessions.js';
import { provision } from './bots/provision.js';
import { PgStore } from './db/pg.js';
import { readEnv } from './env.js';
import { createLogger } from './logger.js';
import { serve } from './server.js';

function usage(): never {
  process.stderr.write(
    [
      'usage:',
      '  control-plane serve',
      '  control-plane migrate',
      '  control-plane provision <id> [--rotate-token]',
      '  control-plane session create --user <discordId> [--username <name>]',
      '',
    ].join('\n'),
  );
  process.exit(2);
}

async function main(argv: string[]): Promise<number> {
  const [command = 'serve', ...rest] = argv;
  const env = readEnv();
  const logger = createLogger({
    level: env.logLevel,
    redact: [
      env.databaseUrl,
      env.sessionSecret,
      env.discordOAuth?.clientSecret ?? '',
      env.alertWebhookUrl ?? '',
    ],
  });

  switch (command) {
    case 'serve':
      await serve(env, logger);
      return -1; // keeps running
    case 'migrate': {
      const store = PgStore.open(env.databaseUrl, logger);
      const applied = await store.migrate();
      process.stdout.write(`${String(applied.length)} migration(s) applied\n`);
      await store.close();
      return 0;
    }
    case 'provision': {
      const id = rest.find((a) => !a.startsWith('-'));
      if (!id) usage();
      const store = PgStore.open(env.databaseUrl, logger);
      await store.migrate();
      try {
        const result = await provision({
          id,
          store,
          logger,
          platformDatabaseUrl: env.databaseUrl,
          envDir: env.envDir,
          rotate: rest.includes('--rotate-token'),
        });
        process.stdout.write(
          `${result.created ? 'provisioned' : result.rotated ? 'rotated' : 'already provisioned'} ${result.id}: role ${result.role}, env ${result.envFile}\n`,
        );
        if (result.created) {
          process.stdout.write(
            `next: add DISCORD_TOKEN and DISCORD_APPLICATION_ID to ${result.envFile}, then: docker compose up -d ${result.id}\n`,
          );
        }
      } finally {
        await store.close();
      }
      return 0;
    }
    case 'session': {
      if (rest[0] !== 'create') usage();
      const userIdx = rest.indexOf('--user');
      const user = userIdx >= 0 ? rest[userIdx + 1] : undefined;
      if (!user) usage();
      const nameIdx = rest.indexOf('--username');
      const username = (nameIdx >= 0 ? rest[nameIdx + 1] : undefined) ?? 'operator';
      if (!env.adminDiscordIds.has(user)) {
        process.stderr.write(`refusing: ${user} is not in PLATFORM_ADMIN_DISCORD_IDS\n`);
        return 1;
      }
      const store = PgStore.open(env.databaseUrl, logger);
      await store.migrate();
      try {
        const session = await new Sessions(store).create({ id: user, username });
        await store.insertEvent(null, 'session.minted', { discordUserId: user, via: 'cli' });
        process.stdout.write(`${SESSION_COOKIE}=${session.id}\n`);
      } finally {
        await store.close();
      }
      return 0;
    }
    default:
      usage();
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    if (code >= 0) process.exit(code);
  },
  (err: unknown) => {
    process.stderr.write(`control-plane: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  },
);
