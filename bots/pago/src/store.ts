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
