import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createLogger, Database } from '@platform/sdk';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPgStore, type ActivityStore } from '../src/store.js';
import { activityStoreContract } from './helpers.js';

/**
 * Runs only when TEST_DATABASE_URL is set (CI provides Postgres). The URL is
 * an admin connection; the suite creates a throwaway role and schema the way
 * provisioning does, applies bebu's real migrations, and drops both after.
 * Same shape as pago's store.integration.test.ts.
 */
const ADMIN_URL = process.env['TEST_DATABASE_URL'];
const MIGRATIONS = fileURLToPath(new URL('../migrations', import.meta.url));

describe.skipIf(!ADMIN_URL)('activity store against Postgres', () => {
  const hex = randomBytes(6).toString('hex');
  const schema = `bebu_it_${hex}`;
  const role = `bebu_it_role_${hex}`;
  const logger = createLogger({ botId: 'bebu', write: () => undefined });
  let admin: Database | undefined;
  let db: Database | undefined;
  let store: ActivityStore;

  beforeAll(async () => {
    const url = new URL(ADMIN_URL ?? '');
    const password = randomBytes(18).toString('hex');
    admin = Database.open(url.toString(), logger);
    await admin.sql.unsafe(`create role "${role}" login password '${password}'`); // trufflehog:ignore
    await admin.sql.unsafe(`create schema "${schema}"`);
    await admin.sql.unsafe(`grant usage, create on schema "${schema}" to "${role}"`);
    await admin.sql.unsafe(`alter role "${role}" set search_path = "${schema}"`);
    url.username = role;
    url.password = password;
    db = Database.open(url.toString(), logger);
    await db.migrate(MIGRATIONS);
    store = createPgStore(db.sql);
  });

  afterAll(async () => {
    await db?.close().catch(() => undefined);
    if (admin) {
      await admin.sql.unsafe(`drop schema if exists "${schema}" cascade`).catch(() => undefined);
      await admin.sql.unsafe(`drop owned by "${role}"`).catch(() => undefined);
      await admin.sql.unsafe(`drop role if exists "${role}"`).catch(() => undefined);
      await admin.close().catch(() => undefined);
    }
  });

  activityStoreContract('postgres', () => Promise.resolve(store));

  it('applies the migrations once and keeps data across a second start', async () => {
    await store.addMessage('g-migrate', 'u1', '2026-12-03');
    expect(await db?.migrate(MIGRATIONS)).toEqual([]);
    const rows = await store.loadGuildActivity('g-migrate', {
      today: '2026-12-31',
      monthFrom: '2026-12-01',
      monthTo: '2026-12-30',
    });
    expect(rows).toEqual([
      {
        userId: 'u1',
        voiceTotal: 0,
        messagesTotal: 1,
        voiceMonth: 0,
        messagesMonth: 1,
      },
    ]);
  });

  it('counts every message when many arrive at once', async () => {
    await Promise.all(
      Array.from({ length: 25 }, () => store.addMessage('g-race', 'u1', '2026-12-03')),
    );
    const rows = await store.loadGuildActivity('g-race', {
      today: '2026-12-31',
      monthFrom: '2026-12-01',
      monthTo: '2026-12-30',
    });
    expect(rows[0]?.messagesTotal).toBe(25);
  });

  it('keeps one session per member when two opens race', async () => {
    // Both calls carry the same instant, so whichever insert wins, the row is the same.
    const at = new Date('2026-12-03T10:00:00Z');
    await Promise.all([
      store.openSession('g-open-race', 'u1', at),
      store.openSession('g-open-race', 'u1', at),
    ]);
    expect(await store.listSessions('g-open-race')).toEqual([
      { guildId: 'g-open-race', userId: 'u1', countedUntil: at },
    ]);
  });
});
