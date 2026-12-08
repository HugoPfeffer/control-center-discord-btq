import { randomBytes } from 'node:crypto';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLogger, Database } from '@platform/sdk';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCheckinStore, type CheckinStore } from '../src/store.js';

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

  const ranking = async (guildId: string) => (await store.loadRanking(guildId)).rows;
  const adjust = (guildId: string, userId: string, points: number) =>
    store.addAdjustment({ guildId, userId, points, reason: 'test', createdBy: 'boss' });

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
    expect(await store.loadRanking('g-legacy')).toEqual({
      season: 1,
      rows: [{ userId: 'veteran', total: 2 }],
    });
    // The old days still block a repeat, and new days still count.
    expect(await store.recordCheckin('g-legacy', 'veteran', '2026-12-02', 1)).toBe(false);
    expect(await store.recordCheckin('g-legacy', 'veteran', '2026-12-03', 1)).toBe(true);
  });

  it('applies the migrations once and keeps data across a second start', async () => {
    expect(await store.recordCheckin('g-migrate', 'u1', '2026-12-01', 1)).toBe(true);
    expect(await db?.migrate(MIGRATIONS)).toEqual([]);
    expect(await ranking('g-migrate')).toEqual([{ userId: 'u1', total: 1 }]);
  });

  it('lets one check-in through per member per day, even when two race', async () => {
    const attempts = await Promise.all([
      store.recordCheckin('g-race', 'u1', '2026-12-08', 1),
      store.recordCheckin('g-race', 'u1', '2026-12-08', 1),
      store.recordCheckin('g-race', 'u1', '2026-12-08', 1),
    ]);
    expect(attempts.filter(Boolean)).toHaveLength(1);
    expect(await store.recordCheckin('g-race', 'u1', '2026-12-09', 1)).toBe(true);
    expect(await ranking('g-race')).toEqual([{ userId: 'u1', total: 2 }]);
  });

  it('orders by total, breaks ties by who got there first, and keeps guilds apart', async () => {
    await store.recordCheckin('g-rank', 'early', '2026-12-01', 1);
    await store.recordCheckin('g-rank', 'top', '2026-12-01', 1);
    await store.recordCheckin('g-rank', 'top', '2026-12-02', 1);
    await store.recordCheckin('g-rank', 'late', '2026-12-02', 1);
    await store.recordCheckin('g-elsewhere', 'stranger', '2026-12-02', 1);
    expect(await ranking('g-rank')).toEqual([
      { userId: 'top', total: 2 },
      { userId: 'early', total: 1 },
      { userId: 'late', total: 1 },
    ]);
  });

  it('breaks a tie by when each member reached the total, not when they started', async () => {
    await store.recordCheckin('g-tie', 'started-first', '2026-12-01', 1);
    await store.recordCheckin('g-tie', 'finished-first', '2026-12-01', 1);
    await store.recordCheckin('g-tie', 'finished-first', '2026-12-02', 1);
    await store.recordCheckin('g-tie', 'started-first', '2026-12-02', 1);
    await store.recordCheckin('g-tie', 'by-adjustment', '2026-12-01', 1);
    await adjust('g-tie', 'by-adjustment', 1);
    expect(await ranking('g-tie')).toEqual([
      { userId: 'finished-first', total: 2 },
      { userId: 'started-first', total: 2 },
      { userId: 'by-adjustment', total: 2 },
    ]);
  });

  it('stores the points a check-in was worth and sums them', async () => {
    await store.recordCheckin('g-points', 'u1', '2026-12-01', 3);
    await store.recordCheckin('g-points', 'u1', '2026-12-02', 1);
    await store.recordCheckin('g-points', 'u2', '2026-12-01', 2);
    expect(await ranking('g-points')).toEqual([
      { userId: 'u1', total: 4 },
      { userId: 'u2', total: 2 },
    ]);
    await expect(store.recordCheckin('g-points', 'u3', '2026-12-01', 0)).rejects.toThrow();
  });

  it('adds adjustments to the total and hides a member they cancel out for', async () => {
    await store.recordCheckin('g-adjust', 'u1', '2026-12-01', 1);
    await store.recordCheckin('g-adjust', 'u2', '2026-12-01', 1);
    await adjust('g-adjust', 'u2', 2);
    await adjust('g-adjust', 'u1', -1);
    await adjust('g-adjust', 'bonus-only', 5);
    await adjust('g-adjust', 'mistake', 4);
    await adjust('g-adjust', 'mistake', -4);
    expect(await ranking('g-adjust')).toEqual([
      { userId: 'bonus-only', total: 5 },
      { userId: 'u2', total: 3 },
      // Checked in, so still a participant at zero.
      { userId: 'u1', total: 0 },
    ]);
    await expect(adjust('g-adjust', 'u1', 0)).rejects.toThrow();
  });

  it('undoes one check-in and lets that day count again', async () => {
    await store.recordCheckin('g-undo', 'u1', '2026-12-01', 1);
    await store.recordCheckin('g-undo', 'u1', '2026-12-02', 1);
    await store.recordCheckin('g-undo', 'u2', '2026-12-02', 1);
    expect(await store.undoCheckin('g-undo', 'u1', '2026-12-02')).toBe(true);
    expect(await store.undoCheckin('g-undo', 'u1', '2026-12-02')).toBe(false);
    expect(await ranking('g-undo')).toEqual([
      { userId: 'u1', total: 1 },
      { userId: 'u2', total: 1 },
    ]);
    expect(await store.recordCheckin('g-undo', 'u1', '2026-12-02', 1)).toBe(true);
  });

  it('starts seasons that restart the ranking and keep the old rows', async () => {
    await store.recordCheckin('g-season', 'u1', '2026-12-01', 1);
    await adjust('g-season', 'u1', 1);
    expect(await store.startSeason('g-season', 'boss')).toBe(2);
    expect(await store.loadRanking('g-season')).toEqual({ season: 2, rows: [] });
    // Same day, new season: it counts again.
    expect(await store.recordCheckin('g-season', 'u1', '2026-12-01', 1)).toBe(true);
    expect(await store.recordCheckin('g-season', 'u1', '2026-12-01', 1)).toBe(false);
    // Undo reaches the current season only.
    expect(await store.undoCheckin('g-season', 'u1', '2026-12-01')).toBe(true);
    expect(await store.startSeason('g-season', 'boss')).toBe(3);

    const seasons = await store.listSeasons('g-season');
    expect(
      seasons.map(({ startedAt, ...rest }) => ({ ...rest, started: startedAt !== null })),
    ).toEqual([
      { season: 3, current: true, started: true, members: 0, checkins: 0, adjustments: 0 },
      { season: 2, current: false, started: true, members: 0, checkins: 0, adjustments: 0 },
      { season: 1, current: false, started: false, members: 1, checkins: 1, adjustments: 1 },
    ]);
    expect(await store.loadRanking('g-other-season')).toEqual({ season: 1, rows: [] });
  });

  it('survives two administrators starting a season at the same moment', async () => {
    const started = await Promise.all([
      store.startSeason('g-season-race', 'a'),
      store.startSeason('g-season-race', 'b'),
    ]);
    // Either they collided on season 2 and both got it, or one ran after the
    // other and got season 3. Neither call fails and no number is skipped.
    expect([
      [2, 2],
      [2, 3],
      [3, 2],
    ]).toContainEqual(started);
    expect((await store.loadRanking('g-season-race')).season).toBe(Math.max(...started));
  });

  it('deletes the current season and nothing else', async () => {
    await store.recordCheckin('g-delete', 'old', '2026-12-01', 1);
    await store.startSeason('g-delete', 'boss');
    await store.recordCheckin('g-delete', 'u1', '2026-12-02', 1);
    await store.recordCheckin('g-delete', 'u2', '2026-12-02', 1);
    await adjust('g-delete', 'u1', 1);
    await store.recordCheckin('g-delete-neighbour', 'u1', '2026-12-02', 1);

    expect(await store.deleteCurrentSeason('g-delete')).toEqual({
      season: 2,
      checkins: 2,
      adjustments: 1,
      seasons: 0,
    });
    expect(await store.loadRanking('g-delete')).toEqual({ season: 2, rows: [] });
    expect(await store.deleteCurrentSeason('g-delete')).toEqual({
      season: 2,
      checkins: 0,
      adjustments: 0,
      seasons: 0,
    });
    const seasons = await store.listSeasons('g-delete');
    expect(seasons.map((season) => [season.season, season.checkins])).toEqual([
      [2, 0],
      [1, 1],
    ]);
    expect(await ranking('g-delete-neighbour')).toEqual([{ userId: 'u1', total: 1 }]);
  });

  it('deletes the seasons before the current one and nothing else', async () => {
    await store.recordCheckin('g-prune', 'old', '2026-12-01', 1);
    await adjust('g-prune', 'old', 2);
    await store.startSeason('g-prune', 'boss');
    await store.recordCheckin('g-prune', 'older', '2026-12-02', 1);
    await store.startSeason('g-prune', 'boss');
    await store.recordCheckin('g-prune', 'u1', '2026-12-03', 1);
    await store.recordCheckin('g-prune-neighbour', 'u1', '2026-12-01', 1);

    expect(await store.deleteOlderSeasons('g-prune')).toEqual({
      season: 3,
      checkins: 2,
      adjustments: 1,
      seasons: 1,
    });
    expect(await store.loadRanking('g-prune')).toEqual({
      season: 3,
      rows: [{ userId: 'u1', total: 1 }],
    });
    expect((await store.listSeasons('g-prune')).map((season) => season.season)).toEqual([3]);
    expect(await store.deleteOlderSeasons('g-prune')).toEqual({
      season: 3,
      checkins: 0,
      adjustments: 0,
      seasons: 0,
    });
    expect(await ranking('g-prune-neighbour')).toEqual([{ userId: 'u1', total: 1 }]);
  });
});
