import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createLogger, Database } from '@platform/sdk';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCheckinStore, type CheckinStore } from '../src/store.js';

/**
 * Runs only when TEST_DATABASE_URL is set (CI provides Postgres). The URL is
 * an admin connection; the suite creates a throwaway role and schema the way
 * provisioning does, applies this bot's real migrations, and drops both after.
 */
const ADMIN_URL = process.env['TEST_DATABASE_URL'];
const MIGRATIONS = fileURLToPath(new URL('../migrations', import.meta.url));

describe.skipIf(!ADMIN_URL)('checkin store against Postgres', () => {
  const hex = randomBytes(6).toString('hex');
  const schema = `pago_it_${hex}`;
  const role = `pago_it_role_${hex}`;
  const logger = createLogger({
    botId: 'pago',
    write: () => undefined,
  });
  let admin: Database | undefined;
  let db: Database | undefined;
  let store: CheckinStore;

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
    store = createCheckinStore(db.sql);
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

  it('applies the migration once and keeps data across a second start', async () => {
    expect(await store.recordCheckin('g-migrate', 'u1', '2026-12-01')).toBe(true);
    expect(await db?.migrate(MIGRATIONS)).toEqual([]);
    expect(await store.loadRanking('g-migrate')).toEqual([{ userId: 'u1', total: 1 }]);
  });

  it('lets one check-in through per member per day, even when two race', async () => {
    const attempts = await Promise.all([
      store.recordCheckin('g-race', 'u1', '2026-12-08'),
      store.recordCheckin('g-race', 'u1', '2026-12-08'),
      store.recordCheckin('g-race', 'u1', '2026-12-08'),
    ]);
    expect(attempts.filter(Boolean)).toHaveLength(1);
    expect(await store.recordCheckin('g-race', 'u1', '2026-12-09')).toBe(true);
    expect(await store.loadRanking('g-race')).toEqual([{ userId: 'u1', total: 2 }]);
  });

  it('orders by total, breaks ties by who got there first, and keeps guilds apart', async () => {
    await store.recordCheckin('g-rank', 'early', '2026-12-01');
    await store.recordCheckin('g-rank', 'top', '2026-12-01');
    await store.recordCheckin('g-rank', 'top', '2026-12-02');
    await store.recordCheckin('g-rank', 'late', '2026-12-02');
    await store.recordCheckin('g-elsewhere', 'stranger', '2026-12-02');
    expect(await store.loadRanking('g-rank')).toEqual([
      { userId: 'top', total: 2 },
      { userId: 'early', total: 1 },
      { userId: 'late', total: 1 },
    ]);
  });
});
