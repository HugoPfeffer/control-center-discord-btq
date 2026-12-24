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
        mutedTotal: 0,
        mutedMonth: 0,
        firstDay: '2026-12-03',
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
      store.setVoice('g-open-race', 'u1', 'active', at, 'UTC'),
      store.setVoice('g-open-race', 'u1', 'active', at, 'UTC'),
    ]);
    expect(await store.listSessions('g-open-race')).toEqual([
      { guildId: 'g-open-race', userId: 'u1', countedUntil: at, muted: false },
    ]);
  });

  // A failed deploy brings the previous image back on this schema (docs/13). These are the
  // statements of bebu 0.2.0: they must keep working, and its totals must still be there.
  it('still runs the statements of the previous release after 0003', async () => {
    if (!db) throw new Error('no database');
    const { sql } = db;
    const upsert = (seconds: number) => sql`
      insert into activity_days (guild_id, user_id, day, voice_seconds)
      values ('g-old', 'u1', '2026-12-03'::date, ${seconds})
      on conflict (guild_id, user_id, day)
      do update set voice_seconds = activity_days.voice_seconds + excluded.voice_seconds`;
    await upsert(60);
    await upsert(30);
    await sql`
      insert into voice_sessions (guild_id, user_id, started_at, counted_until)
      values ('g-old', 'u1', now(), now())
      on conflict (guild_id, user_id) do nothing`;
    const [old] = await sql<{ voice_seconds: number }[]>`
      select voice_seconds from activity_days where guild_id = 'g-old'`;
    expect(old?.voice_seconds).toBe(90);
    // The archive is not part of the new counts.
    expect(
      await store.loadGuildActivity('g-old', {
        today: '2026-12-31',
        monthFrom: '2026-12-01',
        monthTo: '2026-12-30',
      }),
    ).toEqual([]);
    expect((await store.listSessions('g-old'))[0]?.muted).toBe(false);
  });
});
