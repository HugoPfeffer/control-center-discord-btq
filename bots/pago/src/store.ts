/** The `checkins` table. Every query is keyed by guild and season. */
import type { Sql } from '@platform/sdk';
import type { CareerDay, MemberRow, PointRow } from './points.js';

export interface PricedCheckin {
  points: number;
  multiplier: number;
  atRisk: number;
  restMask: number;
}

export interface CheckinStore {
  /**
   * Records a check-in in `season`, stored with the values it was priced at.
   * False when this member already has one for `day` in that season.
   */
  recordCheckin(
    guildId: string,
    season: number,
    userId: string,
    day: string,
    priced: PricedCheckin,
  ): Promise<boolean>;
  /** One member's stored check-ins in `season`, to price their next one. */
  loadMemberRows(guildId: string, season: number, userId: string): Promise<PointRow[]>;
  /** Every member's stored check-ins in `season`, to compute the totals. */
  loadSeasonRows(guildId: string, season: number): Promise<MemberRow[]>;
  /** One member's distinct check-in days across all seasons, for the career badges (D-52). */
  loadCareerDays(guildId: string, userId: string): Promise<CareerDay[]>;
}

/** A row as Postgres returns it, with the casts applied in the queries below. */
interface CheckinRow {
  day: string;
  points: number;
  multiplier: number;
  at_risk: number;
  rest_mask: number;
  created_at: Date;
}

interface CareerRow {
  day: string;
  rest_mask: number;
}

function careerDay(row: CareerRow): CareerDay {
  return { day: row.day, restMask: row.rest_mask };
}

function pointRow(row: CheckinRow): PointRow {
  return {
    day: row.day,
    points: row.points,
    multiplier: row.multiplier,
    atRisk: row.at_risk,
    restMask: row.rest_mask,
    createdAt: row.created_at,
  };
}

export function createCheckinStore(sql: Sql): CheckinStore {
  return {
    async recordCheckin(guildId, season, userId, day, priced) {
      // A single statement: two /pago from the same member racing each other
      // cannot both insert, the primary key lets exactly one through.
      const inserted = await sql`
        insert into checkins (guild_id, season, user_id, day, points, multiplier, at_risk, rest_mask)
        values (${guildId}, ${season}, ${userId}, ${day}::date, ${priced.points}, ${priced.multiplier}, ${priced.atRisk}, ${priced.restMask})
        on conflict do nothing
        returning user_id`;
      return inserted.length > 0;
    },

    async loadMemberRows(guildId, season, userId) {
      // to_char: a raw date comes back as a JS Date at UTC midnight, which invites timezone bugs.
      const rows = await sql<CheckinRow[]>`
        select to_char(day, 'YYYY-MM-DD') as day, points::int as points, multiplier::int as multiplier,
               at_risk::int as at_risk, rest_mask::int as rest_mask, created_at
        from checkins
        where guild_id = ${guildId} and season = ${season} and user_id = ${userId}
        order by day`;
      return rows.map(pointRow);
    },

    async loadSeasonRows(guildId, season) {
      // No order by: the fold sorts what it needs (pago invariant 11).
      const rows = await sql<(CheckinRow & { user_id: string })[]>`
        select user_id, to_char(day, 'YYYY-MM-DD') as day, points::int as points, multiplier::int as multiplier,
               at_risk::int as at_risk, rest_mask::int as rest_mask, created_at
        from checkins
        where guild_id = ${guildId} and season = ${season}`;
      return rows.map((row) => ({ ...pointRow(row), userId: row.user_id }));
    },

    async loadCareerDays(guildId, userId) {
      // No season filter: the career badges count every season (D-52). The strongest mask wins per day.
      const rows = await sql<CareerRow[]>`
        select to_char(day, 'YYYY-MM-DD') as day, max(rest_mask)::int as rest_mask
        from checkins
        where guild_id = ${guildId} and user_id = ${userId}
        group by day
        order by day`;
      return rows.map(careerDay);
    },
  };
}

/**
 * A member's season totals. Nothing in the store produces this any more (the
 * totals come from memberTotals in points.ts). It stays only so the type import
 * in profile.ts still compiles until the /stats step moves that module.
 */
export interface SeasonTotal {
  userId: string;
  total: number;
  checkins: number;
  lastAt: Date;
}

/** What /stats and /ranking read. No write method: they cannot record a check-in (pago invariants 2, 9). */
export interface ProfileStore {
  /** Every member's stored check-ins in `season`, read in one read-only transaction. */
  loadSeasonRows(guildId: string, season: number): Promise<MemberRow[]>;
  /**
   * The season's rows of every member (for the standings) and the caller's
   * career days, read in one read-only transaction.
   */
  loadStatsSnapshot(
    guildId: string,
    season: number,
    userId: string,
  ): Promise<{ rows: MemberRow[]; career: CareerDay[] }>;
}

/**
 * Repeatable read gives both statements one snapshot, so a /pago committing
 * between them cannot leave "paid today" next to a total without it. Read only
 * makes Postgres reject any write made inside the transaction.
 */
export const READ_ONLY = 'isolation level repeatable read read only';

export function createProfileStore(sql: Sql): ProfileStore {
  return {
    async loadSeasonRows(guildId, season) {
      return sql.begin(READ_ONLY, async (tx) => {
        const rows = await tx<(CheckinRow & { user_id: string })[]>`
          select user_id, to_char(day, 'YYYY-MM-DD') as day, points::int as points, multiplier::int as multiplier,
                 at_risk::int as at_risk, rest_mask::int as rest_mask, created_at
          from checkins
          where guild_id = ${guildId} and season = ${season}`;
        return rows.map((row) => ({ ...pointRow(row), userId: row.user_id }));
      });
    },

    async loadStatsSnapshot(guildId, season, userId) {
      return sql.begin(READ_ONLY, async (tx) => {
        const rows = await tx<(CheckinRow & { user_id: string })[]>`
          select user_id, to_char(day, 'YYYY-MM-DD') as day, points::int as points, multiplier::int as multiplier,
                 at_risk::int as at_risk, rest_mask::int as rest_mask, created_at
          from checkins
          where guild_id = ${guildId} and season = ${season}`;
        // Same query as CheckinStore.loadCareerDays, inside this snapshot.
        const careerRows = await tx<CareerRow[]>`
          select to_char(day, 'YYYY-MM-DD') as day, max(rest_mask)::int as rest_mask
          from checkins
          where guild_id = ${guildId} and user_id = ${userId}
          group by day
          order by day`;
        return {
          rows: rows.map((row) => ({ ...pointRow(row), userId: row.user_id })),
          career: careerRows.map(careerDay),
        };
      });
    },
  };
}
