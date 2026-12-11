import { randomBytes } from 'node:crypto';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLogger, Database } from '@platform/sdk';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { memberTotals, type MemberTotal } from '../src/points.js';
import { buildRanking } from '../src/ranking.js';
import {
  createCheckinStore,
  createProfileStore,
  READ_ONLY,
  type CheckinStore,
  type PricedCheckin,
  type ProfileStore,
} from '../src/store.js';

/** The check-in the pre-0.6.0 code wrote: one point, no multiplier, no folga, no penalty. */
const flat = (points: number): PricedCheckin => ({
  points,
  multiplier: 1,
  atRisk: 0,
  restMask: 0,
});

/** A day after every test day, so no gap in a test is pending. */
const TODAY = '2027-01-01';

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

  /** Each member's fold over the season, as /pago and the images compute it. */
  const members = async (guildId: string, season = 1): Promise<MemberTotal[]> =>
    memberTotals({
      rows: await profiles.loadSeasonRows(guildId, season),
      adjustments: [],
      season,
      today: TODAY,
      pausedDays: new Set(),
    });

  /** Totals as the bot ranks them, without adjustments. */
  const ranking = async (guildId: string, season = 1) =>
    // Only the order and totals matter here; buildRanking also carries check-ins for positions.
    buildRanking(await members(guildId, season)).map(({ userId, total }) => ({ userId, total }));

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
    expect(appliedLater).toEqual(['0002_seasons_and_adjustments.sql', '0003_streak_points.sql']);
    // Check-ins from before seasons existed are season 1, one point each.
    expect(await ranking('g-legacy')).toEqual([{ userId: 'veteran', total: 2 }]);
    // Migration 0003 reads them as x1 with no penalty and no folga, so they cost nothing.
    expect(await store.loadMemberRows('g-legacy', 1, 'veteran')).toEqual([
      expect.objectContaining({
        day: '2026-12-01',
        points: 1,
        multiplier: 1,
        atRisk: 0,
        restMask: 0,
      }),
      expect.objectContaining({
        day: '2026-12-02',
        points: 1,
        multiplier: 1,
        atRisk: 0,
        restMask: 0,
      }),
    ]);
    // The old days still block a repeat, and new days still count.
    expect(await store.recordCheckin('g-legacy', 1, 'veteran', '2026-12-02', flat(1))).toBe(false);
    expect(await store.recordCheckin('g-legacy', 1, 'veteran', '2026-12-03', flat(1))).toBe(true);
  });

  it('applies the migrations once and keeps data across a second start', async () => {
    expect(await store.recordCheckin('g-migrate', 1, 'u1', '2026-12-01', flat(1))).toBe(true);
    expect(await db?.migrate(MIGRATIONS)).toEqual([]);
    expect(await ranking('g-migrate')).toEqual([{ userId: 'u1', total: 1 }]);
  });

  it('lets one check-in through per member per day, even when two race', async () => {
    const attempts = await Promise.all([
      store.recordCheckin('g-race', 1, 'u1', '2026-12-08', flat(1)),
      store.recordCheckin('g-race', 1, 'u1', '2026-12-08', flat(1)),
      store.recordCheckin('g-race', 1, 'u1', '2026-12-08', flat(1)),
    ]);
    expect(attempts.filter(Boolean)).toHaveLength(1);
    expect(await store.recordCheckin('g-race', 1, 'u1', '2026-12-09', flat(1))).toBe(true);
    expect(await ranking('g-race')).toEqual([{ userId: 'u1', total: 2 }]);
  });

  it('reports when each member last checked in, so ties go to who got there first', async () => {
    await store.recordCheckin('g-tie', 1, 'started-first', '2026-12-01', flat(1));
    await store.recordCheckin('g-tie', 1, 'finished-first', '2026-12-01', flat(1));
    await store.recordCheckin('g-tie', 1, 'finished-first', '2026-12-02', flat(1));
    await store.recordCheckin('g-tie', 1, 'started-first', '2026-12-02', flat(1));
    await store.recordCheckin('g-tie', 1, 'top', '2026-12-01', flat(3));
    await store.recordCheckin('g-elsewhere', 1, 'stranger', '2026-12-02', flat(1));

    const totals = await members('g-tie');
    expect(totals.map((row) => row.userId)).toEqual(['finished-first', 'started-first', 'top']);
    expect(totals.every((row) => row.lastAt instanceof Date)).toBe(true);
    expect(await ranking('g-tie')).toEqual([
      { userId: 'top', total: 3 },
      { userId: 'finished-first', total: 2 },
      { userId: 'started-first', total: 2 },
    ]);
  });

  it('stores the points a check-in was worth and sums them', async () => {
    await store.recordCheckin('g-points', 1, 'u1', '2026-12-01', flat(3));
    await store.recordCheckin('g-points', 1, 'u1', '2026-12-02', flat(1));
    await store.recordCheckin('g-points', 1, 'u2', '2026-12-01', flat(2));
    expect(await ranking('g-points')).toEqual([
      { userId: 'u1', total: 4 },
      { userId: 'u2', total: 2 },
    ]);
    await expect(store.recordCheckin('g-points', 1, 'u3', '2026-12-01', flat(0))).rejects.toThrow();
  });

  it('keeps seasons apart: a new one starts empty and the old one is still there', async () => {
    await store.recordCheckin('g-season', 1, 'u1', '2026-12-01', flat(1));
    await store.recordCheckin('g-season', 1, 'u2', '2026-12-01', flat(1));
    expect(await ranking('g-season', 2)).toEqual([]);
    // Same member, same day, next season: it counts again, once.
    expect(await store.recordCheckin('g-season', 2, 'u1', '2026-12-01', flat(1))).toBe(true);
    expect(await store.recordCheckin('g-season', 2, 'u1', '2026-12-01', flat(1))).toBe(false);
    expect(await ranking('g-season', 2)).toEqual([{ userId: 'u1', total: 1 }]);
    expect((await ranking('g-season', 1)).map((row) => row.userId)).toEqual(['u1', 'u2']);
  });
  it('counts check-ins and sums points separately when a check-in is worth more than one', async () => {
    await store.recordCheckin('g-counts', 1, 'u1', '2026-12-01', flat(3));
    await store.recordCheckin('g-counts', 1, 'u1', '2026-12-02', flat(1));
    await store.recordCheckin('g-counts', 1, 'u2', '2026-12-01', flat(2));
    const totals = await members('g-counts');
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

  it('stores the streak columns of a check-in and reads them back', async () => {
    const priced = { points: 3, multiplier: 2, atRisk: 2, restMask: 96 };
    expect(await store.recordCheckin('g-new', 1, 'u1', '2026-12-01', priced)).toBe(true);
    const rows = await store.loadMemberRows('g-new', 1, 'u1');
    expect(rows.map(({ createdAt: _createdAt, ...row }) => row)).toEqual([
      { day: '2026-12-01', points: 3, multiplier: 2, atRisk: 2, restMask: 96 },
    ]);
    expect(rows[0]?.createdAt).toBeInstanceOf(Date);
  });

  it('rejects a penalty larger than the check-in it belongs to', async () => {
    await expect(
      store.recordCheckin('g-risk', 1, 'u1', '2026-12-01', {
        points: 1,
        multiplier: 1,
        atRisk: 2,
        restMask: 0,
      }),
    ).rejects.toThrow();
  });

  it('isolates guilds and seasons in the season totals', async () => {
    await store.recordCheckin('g-iso-a', 1, 'u1', '2026-12-01', flat(2));
    await store.recordCheckin('g-iso-b', 1, 'u1', '2026-12-01', flat(5));
    await store.recordCheckin('g-iso-a', 2, 'u1', '2026-12-01', flat(7));
    const a1 = await members('g-iso-a', 1);
    expect(a1.map(({ userId, total, checkins }) => ({ userId, total, checkins }))).toEqual([
      { userId: 'u1', total: 2, checkins: 1 },
    ]);
    const b1 = await members('g-iso-b', 1);
    expect(b1.map((row) => row.total)).toEqual([5]);
    const a2 = await members('g-iso-a', 2);
    expect(a2.map((row) => row.total)).toEqual([7]);
    expect(await members('g-iso-a', 3)).toEqual([]);
  });

  it('returns the caller day strings in ascending order, and only the caller', async () => {
    await store.recordCheckin('g-days', 1, 'u1', '2026-12-09', flat(1));
    await store.recordCheckin('g-days', 1, 'u2', '2026-12-01', flat(4));
    await store.recordCheckin('g-days', 1, 'u1', '2026-01-31', flat(1));
    await store.recordCheckin('g-days', 1, 'u1', '2026-12-02', flat(1));
    const snapshot = await profiles.loadStatsSnapshot('g-days', 1, 'u1');
    expect(snapshot.career.map((row) => row.day)).toEqual([
      '2026-01-31',
      '2026-12-02',
      '2026-12-09',
    ]);
    expect(snapshot.career.every((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.day))).toBe(true);
    expect(new Set(snapshot.rows.map((row) => row.userId))).toEqual(new Set(['u1', 'u2']));
    const stranger = await profiles.loadStatsSnapshot('g-days', 1, 'nobody');
    expect(stranger.career).toEqual([]);
  });

  it('counts a day kept in two seasons once in the career, with the strongest mask', async () => {
    // Season 1 and season 2 both have Tue 2026-12-01; season 2 stored the weekend folga (96), season 1 none.
    await store.recordCheckin('g-career', 1, 'u1', '2026-12-01', { ...flat(1), restMask: 0 });
    await store.recordCheckin('g-career', 2, 'u1', '2026-12-01', { ...flat(1), restMask: 96 });
    await store.recordCheckin('g-career', 2, 'u1', '2026-12-02', { ...flat(1), restMask: 0 });
    await store.recordCheckin('g-career', 1, 'u1', '2026-12-03', { ...flat(1), restMask: 127 });
    await store.recordCheckin('g-career', 1, 'u1', '2026-12-04', { ...flat(1), restMask: 0 });
    await store.recordCheckin('g-career', 1, 'u2', '2026-12-01', { ...flat(1), restMask: 127 });
    const career = await store.loadCareerDays('g-career', 'u1');
    expect(career).toEqual([
      { day: '2026-12-01', restMask: 96 },
      { day: '2026-12-02', restMask: 0 },
      { day: '2026-12-03', restMask: 127 },
      { day: '2026-12-04', restMask: 0 },
    ]);
    const snapshot = await profiles.loadStatsSnapshot('g-career', 2, 'u1');
    expect(snapshot.career).toEqual(career);
    expect(snapshot.rows.map((row) => row.day).sort()).toEqual(['2026-12-01', '2026-12-02']);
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
    expect(await profiles.loadSeasonRows('g-readonly', 1)).toEqual([]);
  });

  it('shows the first release check-ins as season 1, with count equal to total', async () => {
    const legacy = await members('g-legacy', 1);
    expect(legacy.map(({ userId, total, checkins }) => ({ userId, total, checkins }))).toEqual([
      { userId: 'veteran', total: 3, checkins: 3 },
    ]);
    expect(await members('g-legacy', 2)).toEqual([]);
  });
});
