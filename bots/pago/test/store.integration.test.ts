import { randomBytes } from 'node:crypto';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLogger, Database } from '@platform/sdk';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildRanking } from '../src/ranking.js';
import {
  createCheckinStore,
  createProfileStore,
  READ_ONLY,
  type CheckinStore,
  type ProfileStore,
} from '../src/store.js';

/**
 * Runs only when TEST_DATABASE_URL is set (CI provides Postgres). The URL is
 * an admin connection; the suite creates a throwaway role and schema the way
 * provisioning does, applies this bot's real migrations, and drops both after.
 *
 * The migrations are applied the way a deployed database gets them: the first
 * one alone, a check-in written by the first release, then the rest.
 */
const ADMIN_URL = process.env['TEST_DATABASE_URL'];
const MIGRATIONS = fileURLToPath(new URL('../migrations', import.meta.url));
const FIRST_MIGRATION = '0001_checkins.sql';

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
  let firstReleaseDir: string | undefined;
  let appliedLater: string[] = [];
  let store: CheckinStore;
  let profiles: ProfileStore;

  /** Totals as the bot ranks them, without adjustments. */
  const ranking = async (guildId: string, season = 1) =>
    buildRanking(await store.loadTotals(guildId, season), [], season);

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

    firstReleaseDir = await mkdtemp(join(tmpdir(), 'pago-migrations-'));
    await copyFile(join(MIGRATIONS, FIRST_MIGRATION), join(firstReleaseDir, FIRST_MIGRATION));
    await db.migrate(firstReleaseDir);
    await db.sql`
      insert into checkins (guild_id, user_id, day)
      values ('g-legacy', 'veteran', '2026-12-01'), ('g-legacy', 'veteran', '2026-12-02')`;
    appliedLater = await db.migrate(MIGRATIONS);
    store = createCheckinStore(db.sql);
    profiles = createProfileStore(db.sql);
  });

  afterAll(async () => {
    if (firstReleaseDir) await rm(firstReleaseDir, { recursive: true, force: true });
    await db?.close().catch(() => undefined);
    if (admin) {
      await admin.sql.unsafe(`drop schema if exists "${schema}" cascade`).catch(() => undefined);
      await admin.sql.unsafe(`drop owned by "${role}"`).catch(() => undefined);
      await admin.sql.unsafe(`drop role if exists "${role}"`).catch(() => undefined);
      await admin.close().catch(() => undefined);
    }
  });

  it('upgrades a database from the first release without losing its check-ins', async () => {
    expect(appliedLater).toEqual(['0002_seasons_and_adjustments.sql']);
    // Check-ins from before seasons existed are season 1, one point each.
    expect(await ranking('g-legacy')).toEqual([{ userId: 'veteran', total: 2 }]);
    // The old days still block a repeat, and new days still count.
    expect(await store.recordCheckin('g-legacy', 1, 'veteran', '2026-12-02', 1)).toBe(false);
    expect(await store.recordCheckin('g-legacy', 1, 'veteran', '2026-12-03', 1)).toBe(true);
  });

  it('applies the migrations once and keeps data across a second start', async () => {
    expect(await store.recordCheckin('g-migrate', 1, 'u1', '2026-12-01', 1)).toBe(true);
    expect(await db?.migrate(MIGRATIONS)).toEqual([]);
    expect(await ranking('g-migrate')).toEqual([{ userId: 'u1', total: 1 }]);
  });

  it('lets one check-in through per member per day, even when two race', async () => {
    const attempts = await Promise.all([
      store.recordCheckin('g-race', 1, 'u1', '2026-12-08', 1),
      store.recordCheckin('g-race', 1, 'u1', '2026-12-08', 1),
      store.recordCheckin('g-race', 1, 'u1', '2026-12-08', 1),
    ]);
    expect(attempts.filter(Boolean)).toHaveLength(1);
    expect(await store.recordCheckin('g-race', 1, 'u1', '2026-12-09', 1)).toBe(true);
    expect(await ranking('g-race')).toEqual([{ userId: 'u1', total: 2 }]);
  });

  it('reports when each member last checked in, so ties go to who got there first', async () => {
    await store.recordCheckin('g-tie', 1, 'started-first', '2026-12-01', 1);
    await store.recordCheckin('g-tie', 1, 'finished-first', '2026-12-01', 1);
    await store.recordCheckin('g-tie', 1, 'finished-first', '2026-12-02', 1);
    await store.recordCheckin('g-tie', 1, 'started-first', '2026-12-02', 1);
    await store.recordCheckin('g-tie', 1, 'top', '2026-12-01', 3);
    await store.recordCheckin('g-elsewhere', 1, 'stranger', '2026-12-02', 1);

    const totals = await store.loadTotals('g-tie', 1);
    expect(totals.map((row) => row.userId)).toEqual(['finished-first', 'started-first', 'top']);
    expect(totals.every((row) => row.lastAt instanceof Date)).toBe(true);
    expect(await ranking('g-tie')).toEqual([
      { userId: 'top', total: 3 },
      { userId: 'finished-first', total: 2 },
      { userId: 'started-first', total: 2 },
    ]);
  });

  it('stores the points a check-in was worth and sums them', async () => {
    await store.recordCheckin('g-points', 1, 'u1', '2026-12-01', 3);
    await store.recordCheckin('g-points', 1, 'u1', '2026-12-02', 1);
    await store.recordCheckin('g-points', 1, 'u2', '2026-12-01', 2);
    expect(await ranking('g-points')).toEqual([
      { userId: 'u1', total: 4 },
      { userId: 'u2', total: 2 },
    ]);
    await expect(store.recordCheckin('g-points', 1, 'u3', '2026-12-01', 0)).rejects.toThrow();
  });

  it('keeps seasons apart: a new one starts empty and the old one is still there', async () => {
    await store.recordCheckin('g-season', 1, 'u1', '2026-12-01', 1);
    await store.recordCheckin('g-season', 1, 'u2', '2026-12-01', 1);
    expect(await ranking('g-season', 2)).toEqual([]);
    // Same member, same day, next season: it counts again, once.
    expect(await store.recordCheckin('g-season', 2, 'u1', '2026-12-01', 1)).toBe(true);
    expect(await store.recordCheckin('g-season', 2, 'u1', '2026-12-01', 1)).toBe(false);
    expect(await ranking('g-season', 2)).toEqual([{ userId: 'u1', total: 1 }]);
    expect((await ranking('g-season', 1)).map((row) => row.userId)).toEqual(['u1', 'u2']);
  });
  it('counts check-ins and sums points separately when a check-in is worth more than one', async () => {
    await store.recordCheckin('g-counts', 1, 'u1', '2026-12-01', 3);
    await store.recordCheckin('g-counts', 1, 'u1', '2026-12-02', 1);
    await store.recordCheckin('g-counts', 1, 'u2', '2026-12-01', 2);
    const totals = await profiles.loadSeasonTotals('g-counts', 1);
    // No order is promised (buildRanking sorts), so compare sorted.
    const plain = totals
      .map(({ userId, total, checkins }) => ({ userId, total, checkins }))
      .sort((a, b) => a.userId.localeCompare(b.userId));
    expect(plain).toEqual([
      { userId: 'u1', total: 4, checkins: 2 },
      { userId: 'u2', total: 2, checkins: 1 },
    ]);
    expect(totals.every((row) => row.lastAt instanceof Date)).toBe(true);
  });

  it('isolates guilds and seasons in the season totals', async () => {
    await store.recordCheckin('g-iso-a', 1, 'u1', '2026-12-01', 2);
    await store.recordCheckin('g-iso-b', 1, 'u1', '2026-12-01', 5);
    await store.recordCheckin('g-iso-a', 2, 'u1', '2026-12-01', 7);
    const a1 = await profiles.loadSeasonTotals('g-iso-a', 1);
    expect(a1.map(({ userId, total, checkins }) => ({ userId, total, checkins }))).toEqual([
      { userId: 'u1', total: 2, checkins: 1 },
    ]);
    const b1 = await profiles.loadSeasonTotals('g-iso-b', 1);
    expect(b1.map((row) => row.total)).toEqual([5]);
    const a2 = await profiles.loadSeasonTotals('g-iso-a', 2);
    expect(a2.map((row) => row.total)).toEqual([7]);
    expect(await profiles.loadSeasonTotals('g-iso-a', 3)).toEqual([]);
  });

  it('returns the caller day strings in ascending order, and only the caller', async () => {
    await store.recordCheckin('g-days', 1, 'u1', '2026-12-09', 1);
    await store.recordCheckin('g-days', 1, 'u2', '2026-12-01', 4);
    await store.recordCheckin('g-days', 1, 'u1', '2026-01-31', 1);
    await store.recordCheckin('g-days', 1, 'u1', '2026-12-02', 1);
    const snapshot = await profiles.loadStatsSnapshot('g-days', 1, 'u1');
    expect(snapshot.days).toEqual(['2026-01-31', '2026-12-02', '2026-12-09']);
    expect(snapshot.days.every((day) => /^\d{4}-\d{2}-\d{2}$/.test(day))).toBe(true);
    expect(snapshot.totals.map((row) => row.userId).sort()).toEqual(['u1', 'u2']);
    const stranger = await profiles.loadStatsSnapshot('g-days', 1, 'nobody');
    expect(stranger.days).toEqual([]);
  });

  it('rejects any write inside the read-only transaction with SQLSTATE 25006', async () => {
    await expect(
      db?.sql.begin(
        READ_ONLY,
        (tx) => tx`
        insert into checkins (guild_id, season, user_id, day, points)
        values ('g-readonly', 1, 'u1', '2026-12-01', 1)`,
      ),
    ).rejects.toMatchObject({ code: '25006' });
    expect(await profiles.loadSeasonTotals('g-readonly', 1)).toEqual([]);
  });

  it('shows the first release check-ins as season 1, with count equal to total', async () => {
    const legacy = await profiles.loadSeasonTotals('g-legacy', 1);
    expect(legacy.map(({ userId, total, checkins }) => ({ userId, total, checkins }))).toEqual([
      { userId: 'veteran', total: 3, checkins: 3 },
    ]);
    expect(await profiles.loadSeasonTotals('g-legacy', 2)).toEqual([]);
  });
});
