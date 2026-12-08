/** The `checkins` table. Every query is keyed by guild. */
import type { Sql } from '@platform/sdk';
import type { RankingRow } from './ranking.js';

export interface CheckinStore {
  /** Records today's check-in. False when this member already has one for `day` in this guild. */
  recordCheckin(guildId: string, userId: string, day: string): Promise<boolean>;
  /** Totals per member, best first. Ties go to whoever reached the total earlier. */
  loadRanking(guildId: string): Promise<RankingRow[]>;
}

export function createCheckinStore(sql: Sql): CheckinStore {
  return {
    async recordCheckin(guildId, userId, day) {
      // A single statement: two /pago from the same member racing each other
      // cannot both insert, the primary key lets exactly one through.
      const inserted = await sql`
        insert into checkins (guild_id, user_id, day)
        values (${guildId}, ${userId}, ${day}::date)
        on conflict do nothing
        returning user_id`;
      return inserted.length > 0;
    },

    async loadRanking(guildId) {
      const rows = await sql<{ user_id: string; total: number }[]>`
        select user_id, count(*)::int as total
        from checkins
        where guild_id = ${guildId}
        group by user_id
        order by total desc, max(created_at) asc, user_id asc`;
      return rows.map((row) => ({ userId: row.user_id, total: row.total }));
    },
  };
}
