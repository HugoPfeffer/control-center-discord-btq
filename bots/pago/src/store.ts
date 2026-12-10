/** The `checkins` table. Every query is keyed by guild and season. */
import type { Sql } from '@platform/sdk';
import type { CheckinTotal } from './ranking.js';

export interface CheckinStore {
  /**
   * Records a check-in worth `points` in `season`. False when this member
   * already has one for `day` in that season.
   */
  recordCheckin(
    guildId: string,
    season: number,
    userId: string,
    day: string,
    points: number,
  ): Promise<boolean>;
  /** Each member's check-in points in `season`, and when they last checked in. */
  loadTotals(guildId: string, season: number): Promise<CheckinTotal[]>;
}

export function createCheckinStore(sql: Sql): CheckinStore {
  return {
    async recordCheckin(guildId, season, userId, day, points) {
      // A single statement: two /pago from the same member racing each other
      // cannot both insert, the primary key lets exactly one through.
      const inserted = await sql`
        insert into checkins (guild_id, season, user_id, day, points)
        values (${guildId}, ${season}, ${userId}, ${day}::date, ${points})
        on conflict do nothing
        returning user_id`;
      return inserted.length > 0;
    },

    async loadTotals(guildId, season) {
      const rows = await sql<{ user_id: string; total: number; last_at: Date }[]>`
        select user_id, sum(points)::int as total, max(created_at) as last_at
        from checkins
        where guild_id = ${guildId} and season = ${season}
        group by user_id
        order by user_id`;
      return rows.map((row) => ({ userId: row.user_id, total: row.total, lastAt: row.last_at }));
    },
  };
}

/** A member's season: points (sum), check-ins (count) and last check-in. Structurally a CheckinTotal. */
export interface SeasonTotal extends CheckinTotal {
  checkins: number;
}

/** What /stats and /ranking read. No write method: they cannot record a check-in (pago invariants 2, 9). */
export interface ProfileStore {
  loadSeasonTotals(guildId: string, season: number): Promise<SeasonTotal[]>;
  loadStatsSnapshot(
    guildId: string,
    season: number,
    userId: string,
  ): Promise<{ totals: SeasonTotal[]; days: string[] }>;
}

/**
 * Repeatable read gives both statements one snapshot, so a /pago committing
 * between them cannot leave "paid today" next to a total without it. Read only
 * makes Postgres reject any write made inside the transaction.
 */
export const READ_ONLY = 'isolation level repeatable read read only';

export function createProfileStore(sql: Sql): ProfileStore {
  return {
    async loadSeasonTotals(guildId, season) {
      return sql.begin(READ_ONLY, async (tx) => {
        // No order by: buildRanking sorts, and the renderer never does (pago invariant 11).
        const rows = await tx<
          { user_id: string; total: number; checkins: number; last_at: Date }[]
        >`
          select user_id, sum(points)::int as total, count(*)::int as checkins, max(created_at) as last_at
          from checkins
          where guild_id = ${guildId} and season = ${season}
          group by user_id`;
        return rows.map((row) => ({
          userId: row.user_id,
          total: row.total,
          checkins: row.checkins,
          lastAt: row.last_at,
        }));
      });
    },

    async loadStatsSnapshot(guildId, season, userId) {
      return sql.begin(READ_ONLY, async (tx) => {
        const totalRows = await tx<
          { user_id: string; total: number; checkins: number; last_at: Date }[]
        >`
          select user_id, sum(points)::int as total, count(*)::int as checkins, max(created_at) as last_at
          from checkins
          where guild_id = ${guildId} and season = ${season}
          group by user_id`;
        // to_char: a raw date comes back as a JS Date at UTC midnight, which invites timezone bugs.
        const dayRows = await tx<{ day: string }[]>`
          select to_char(day, 'YYYY-MM-DD') as day
          from checkins
          where guild_id = ${guildId} and season = ${season} and user_id = ${userId}
          order by day`;
        return {
          totals: totalRows.map((row) => ({
            userId: row.user_id,
            total: row.total,
            checkins: row.checkins,
            lastAt: row.last_at,
          })),
          days: dayRows.map((row) => row.day),
        };
      });
    },
  };
}
