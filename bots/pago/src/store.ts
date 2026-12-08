/** The bot's tables: `checkins`, `seasons` and `adjustments`. Every query is keyed by guild. */
import type { Sql } from '@platform/sdk';
import type { RankingRow } from './ranking.js';

export interface Ranking {
  /** The guild's current season. 1 until the first `/pago-admin nova-temporada`. */
  season: number;
  /** Totals per member in that season, best first. */
  rows: RankingRow[];
}

export interface SeasonSummary {
  season: number;
  current: boolean;
  /** Null for season 1, which has no recorded start. */
  startedAt: Date | null;
  members: number;
  checkins: number;
  adjustments: number;
}

export interface DeletedRows {
  /** The guild's current season when the delete ran. */
  season: number;
  checkins: number;
  adjustments: number;
  /** Rows removed from `seasons`: earlier seasons' start records. Always 0 when deleting the current season. */
  seasons: number;
}

export interface Adjustment {
  guildId: string;
  userId: string;
  /** Positive adds, negative takes away. Never zero. */
  points: number;
  reason: string;
  createdBy: string;
}

export interface CheckinStore {
  /**
   * Records a check-in worth `points` in the current season. False when this
   * member already has one for `day` in that season.
   */
  recordCheckin(guildId: string, userId: string, day: string, points: number): Promise<boolean>;
  /** Check-ins plus adjustments per member. Ties go to whoever reached the total earlier. */
  loadRanking(guildId: string): Promise<Ranking>;
  /** Starts the next season and returns its number. Nothing is deleted. */
  startSeason(guildId: string, startedBy: string): Promise<number>;
  /** Adds or removes points for one member in the current season. */
  addAdjustment(adjustment: Adjustment): Promise<void>;
  /** Removes the member's check-in for `day` in the current season. False when there was none. */
  undoCheckin(guildId: string, userId: string, day: string): Promise<boolean>;
  /** Every season that has rows, plus the current one, newest first. */
  listSeasons(guildId: string): Promise<SeasonSummary[]>;
  /** Deletes the current season's check-ins and adjustments. The season number stays. */
  deleteCurrentSeason(guildId: string): Promise<DeletedRows>;
  /** Deletes every season before the current one. */
  deleteOlderSeasons(guildId: string): Promise<DeletedRows>;
}

interface SeasonRow {
  season: number;
}

export function createCheckinStore(sql: Sql): CheckinStore {
  /** Season 1 is implicit: a guild has rows in `seasons` only from its second season on. */
  async function currentSeason(guildId: string): Promise<number> {
    const rows = await sql<SeasonRow[]>`
      select coalesce(max(season), 1)::int as season
      from seasons
      where guild_id = ${guildId}`;
    return rows[0]?.season ?? 1;
  }

  return {
    async recordCheckin(guildId, userId, day, points) {
      // A single statement: two /pago from the same member racing each other
      // cannot both insert, the primary key lets exactly one through.
      const inserted = await sql`
        insert into checkins (guild_id, season, user_id, day, points)
        select ${guildId}, coalesce(max(season), 1), ${userId}, ${day}::date, ${points}
        from seasons
        where guild_id = ${guildId}
        on conflict do nothing
        returning user_id`;
      return inserted.length > 0;
    },

    async loadRanking(guildId) {
      const season = await currentSeason(guildId);
      // A member whose adjustments cancel out and who never checked in is not
      // a participant: a correction made to the wrong member leaves no trace here.
      const rows = await sql<{ user_id: string; total: number }[]>`
        select user_id, sum(points)::int as total
        from (
          select user_id, points, created_at, true as checkin
          from checkins
          where guild_id = ${guildId} and season = ${season}
          union all
          select user_id, points, created_at, false
          from adjustments
          where guild_id = ${guildId} and season = ${season}
        ) entries
        group by user_id
        having bool_or(checkin) or sum(points) <> 0
        order by total desc, max(created_at) asc, user_id asc`;
      return { season, rows: rows.map((row) => ({ userId: row.user_id, total: row.total })) };
    },

    async startSeason(guildId, startedBy) {
      const inserted = await sql<{ season: number }[]>`
        insert into seasons (guild_id, season, started_by)
        select ${guildId}, coalesce(max(season), 1) + 1, ${startedBy}
        from seasons
        where guild_id = ${guildId}
        on conflict do nothing
        returning season`;
      // No row back means another administrator started the same season at the
      // same moment. That season is the current one either way.
      return inserted[0]?.season ?? (await currentSeason(guildId));
    },

    async addAdjustment({ guildId, userId, points, reason, createdBy }) {
      await sql`
        insert into adjustments (guild_id, season, user_id, points, reason, created_by)
        select ${guildId}, coalesce(max(season), 1), ${userId}, ${points}, ${reason}, ${createdBy}
        from seasons
        where guild_id = ${guildId}`;
    },

    async undoCheckin(guildId, userId, day) {
      const deleted = await sql`
        delete from checkins
        where guild_id = ${guildId}
          and user_id = ${userId}
          and day = ${day}::date
          and season = (select coalesce(max(season), 1) from seasons where guild_id = ${guildId})
        returning user_id`;
      return deleted.length > 0;
    },

    async listSeasons(guildId) {
      const current = await currentSeason(guildId);
      const rows = await sql<
        {
          season: number;
          started_at: Date | null;
          members: number;
          checkins: number;
          adjustments: number;
        }[]
      >`
        with entries as (
          select season, user_id, true as checkin from checkins where guild_id = ${guildId}
          union all
          select season, user_id, false from adjustments where guild_id = ${guildId}
        ),
        numbers as (
          select season from entries
          union
          select season from seasons where guild_id = ${guildId}
          union
          select ${current}::int
        )
        select
          numbers.season,
          seasons.started_at,
          count(distinct entries.user_id)::int as members,
          (count(*) filter (where entries.checkin))::int as checkins,
          (count(*) filter (where not entries.checkin))::int as adjustments
        from numbers
        left join seasons on seasons.guild_id = ${guildId} and seasons.season = numbers.season
        left join entries on entries.season = numbers.season
        group by numbers.season, seasons.started_at
        order by numbers.season desc`;
      return rows.map((row) => ({
        season: row.season,
        current: row.season === current,
        startedAt: row.started_at,
        members: row.members,
        checkins: row.checkins,
        adjustments: row.adjustments,
      }));
    },

    async deleteCurrentSeason(guildId) {
      // One transaction, so a ranking never shows the check-ins gone and the
      // adjustments still there.
      return sql.begin(async (tx) => {
        // The same query as currentSeason, on the transaction's own connection.
        const current = await tx<SeasonRow[]>`
          select coalesce(max(season), 1)::int as season
          from seasons
          where guild_id = ${guildId}`;
        const season = current[0]?.season ?? 1;
        const checkins = await tx`
          delete from checkins where guild_id = ${guildId} and season = ${season}`;
        const adjustments = await tx`
          delete from adjustments where guild_id = ${guildId} and season = ${season}`;
        return { season, checkins: checkins.count, adjustments: adjustments.count, seasons: 0 };
      });
    },

    async deleteOlderSeasons(guildId) {
      return sql.begin(async (tx) => {
        // The same query as currentSeason, on the transaction's own connection.
        const current = await tx<SeasonRow[]>`
          select coalesce(max(season), 1)::int as season
          from seasons
          where guild_id = ${guildId}`;
        const season = current[0]?.season ?? 1;
        const checkins = await tx`
          delete from checkins where guild_id = ${guildId} and season < ${season}`;
        const adjustments = await tx`
          delete from adjustments where guild_id = ${guildId} and season < ${season}`;
        // The current season's row stays: it is what makes this season the current one.
        const seasons = await tx`
          delete from seasons where guild_id = ${guildId} and season < ${season}`;
        return {
          season,
          checkins: checkins.count,
          adjustments: adjustments.count,
          seasons: seasons.count,
        };
      });
    },
  };
}
