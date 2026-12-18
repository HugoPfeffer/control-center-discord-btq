/**
 * Activity storage (docs/17-bebu-plan.md, "Data Model"). Counts and durations
 * only: keyed by guild, user and day. Every write is an atomic upsert or one
 * transaction, so no row is read, changed and written back by the bot.
 */
import type { Sql } from '@platform/sdk';
import type { ActivityReader, ActivityTotals, PeriodWindow } from './types.js';
import { splitByDay } from './period.js';

export interface SessionRow {
  guildId: string;
  userId: string;
  countedUntil: Date;
}

export interface ActivityStore extends ActivityReader {
  /** One counted message for the member on `day` (YYYY-MM-DD in the guild's timezone). */
  addMessage(guildId: string, userId: string, day: string): Promise<void>;
  /** Opens a session at `at`. Does nothing if one is already open. */
  openSession(guildId: string, userId: string, at: Date): Promise<void>;
  /**
   * Folds counted_until → `at` into activity_days and deletes the session. No-op without one.
   * With `notBefore`, time before it is never folded (the process's start: downtime is unknown).
   */
  closeSession(
    guildId: string,
    userId: string,
    at: Date,
    timeZone: string,
    notBefore?: Date,
  ): Promise<void>;
  /**
   * Folds counted_until → `at` and moves counted_until to `at`; the session stays open.
   * No-op without one. `notBefore` as for closeSession.
   */
  foldSession(
    guildId: string,
    userId: string,
    at: Date,
    timeZone: string,
    notBefore?: Date,
  ): Promise<void>;
  /** Deletes open sessions without folding them. Used at startup, when the downtime is unknown. */
  dropStaleSessions(guildId?: string): Promise<void>;
  /** Open sessions, for one guild or all of them. */
  listSessions(guildId?: string): Promise<SessionRow[]>;
}

/** A session row as Postgres returns it, with `counted_until` as a timestamp. */
interface SessionDbRow {
  guild_id: string;
  user_id: string;
  counted_until: Date | string;
}

/** Totals as the aggregate query returns them; sums come back as floats so they stay numbers. */
interface TotalsRow {
  user_id: string;
  voice_total: number;
  messages_total: number;
  voice_month: number;
  messages_month: number;
}

function sessionRow(row: SessionDbRow): SessionRow {
  return {
    guildId: row.guild_id,
    userId: row.user_id,
    countedUntil: new Date(row.counted_until),
  };
}

/**
 * Voice seconds of [max(countedUntil, notBefore), at) per day; nothing when `at` is not after
 * that start (clock skew, or a session last folded before the process started).
 */
export function foldSeconds(
  countedUntil: Date,
  at: Date,
  timeZone: string,
  notBefore?: Date,
): { day: string; seconds: number }[] {
  const start =
    notBefore && notBefore.getTime() > countedUntil.getTime() ? notBefore : countedUntil;
  if (at.getTime() <= start.getTime()) return [];
  return splitByDay(start, at, timeZone);
}

export function createPgStore(sql: Sql): ActivityStore {
  return {
    async addMessage(guildId, userId, day) {
      await sql`
        insert into activity_days (guild_id, user_id, day, messages)
        values (${guildId}, ${userId}, ${day}::date, 1)
        on conflict (guild_id, user_id, day)
        do update set messages = activity_days.messages + excluded.messages`;
    },

    async openSession(guildId, userId, at) {
      const iso = at.toISOString();
      await sql`
        insert into voice_sessions (guild_id, user_id, started_at, counted_until)
        values (${guildId}, ${userId}, ${iso}::timestamptz, ${iso}::timestamptz)
        on conflict (guild_id, user_id) do nothing`;
    },

    async closeSession(guildId, userId, at, timeZone, notBefore) {
      await sql.begin(async (tx) => {
        const rows = await tx<SessionDbRow[]>`
          select guild_id, user_id, counted_until from voice_sessions
          where guild_id = ${guildId} and user_id = ${userId}
          for update`;
        const row = rows[0];
        if (!row) return;
        for (const { day, seconds } of foldSeconds(
          new Date(row.counted_until),
          at,
          timeZone,
          notBefore,
        )) {
          await tx`
            insert into activity_days (guild_id, user_id, day, voice_seconds)
            values (${guildId}, ${userId}, ${day}::date, ${seconds})
            on conflict (guild_id, user_id, day)
            do update set voice_seconds = activity_days.voice_seconds + excluded.voice_seconds`;
        }
        await tx`delete from voice_sessions where guild_id = ${guildId} and user_id = ${userId}`;
      });
    },

    async foldSession(guildId, userId, at, timeZone, notBefore) {
      await sql.begin(async (tx) => {
        const rows = await tx<SessionDbRow[]>`
          select guild_id, user_id, counted_until from voice_sessions
          where guild_id = ${guildId} and user_id = ${userId}
          for update`;
        const row = rows[0];
        if (!row) return;
        const countedUntil = new Date(row.counted_until);
        // Clock skew: never move counted_until backwards, or the next fold would count twice.
        if (at.getTime() <= countedUntil.getTime()) return;
        for (const { day, seconds } of foldSeconds(countedUntil, at, timeZone, notBefore)) {
          await tx`
            insert into activity_days (guild_id, user_id, day, voice_seconds)
            values (${guildId}, ${userId}, ${day}::date, ${seconds})
            on conflict (guild_id, user_id, day)
            do update set voice_seconds = activity_days.voice_seconds + excluded.voice_seconds`;
        }
        const iso = at.toISOString();
        await tx`
          update voice_sessions set counted_until = ${iso}::timestamptz
          where guild_id = ${guildId} and user_id = ${userId}`;
      });
    },

    async dropStaleSessions(guildId) {
      if (guildId === undefined) {
        await sql`delete from voice_sessions`;
      } else {
        await sql`delete from voice_sessions where guild_id = ${guildId}`;
      }
    },

    async listSessions(guildId) {
      const rows =
        guildId === undefined
          ? await sql<SessionDbRow[]>`
              select guild_id, user_id, counted_until from voice_sessions
              order by guild_id, user_id`
          : await sql<SessionDbRow[]>`
              select guild_id, user_id, counted_until from voice_sessions
              where guild_id = ${guildId}
              order by user_id`;
      return rows.map(sessionRow);
    },

    async loadGuildActivity(guildId, window: PeriodWindow): Promise<ActivityTotals[]> {
      // One aggregate over the guild. Only users with at least one row come back.
      const rows = await sql<TotalsRow[]>`
        select user_id,
               sum(voice_seconds)::float8 as voice_total,
               sum(messages)::float8 as messages_total,
               coalesce(sum(voice_seconds) filter (
                 where day between ${window.monthFrom}::date and ${window.monthTo}::date
               ), 0)::float8 as voice_month,
               coalesce(sum(messages) filter (
                 where day between ${window.monthFrom}::date and ${window.monthTo}::date
               ), 0)::float8 as messages_month
        from activity_days
        where guild_id = ${guildId}
        group by user_id
        order by user_id`;
      return rows.map((row) => ({
        userId: row.user_id,
        voiceTotal: row.voice_total,
        messagesTotal: row.messages_total,
        voiceMonth: row.voice_month,
        messagesMonth: row.messages_month,
      }));
    },
  };
}
