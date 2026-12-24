/**
 * Activity storage (docs/17-bebu-plan.md, "Data Model"). Counts and durations
 * only: keyed by guild, user and day. Every write is an atomic upsert or one
 * transaction, so no row is read, changed and written back by the bot.
 */
import type { Sql } from '@platform/sdk';
import type {
  ActivityReader,
  ActivityTotals,
  FechandoOutcome,
  FechandoRun,
  PeriodWindow,
} from './types.js';
import { splitByDay } from './period.js';
import type { VoiceClass } from './tracker.js';

export interface SessionRow {
  guildId: string;
  userId: string;
  countedUntil: Date;
  /** The session is counting muted time, not voice time (D-61). */
  muted: boolean;
}

export interface ActivityStore extends ActivityReader {
  /** One counted message for the member on `day` (YYYY-MM-DD in the guild's timezone). */
  addMessage(guildId: string, userId: string, day: string): Promise<void>;
  /**
   * Records what the member is from `at` on. An open session is first folded (counted_until → `at`)
   * into the time it was counting; then it counts `state`, or is deleted for `none`. Without a
   * session, `active` and `muted` open one at `at`, and `none` does nothing. Safe to repeat.
   * With `notBefore`, time before it is never folded (the process's start: downtime is unknown).
   */
  setVoice(
    guildId: string,
    userId: string,
    state: VoiceClass,
    at: Date,
    timeZone: string,
    notBefore?: Date,
  ): Promise<void>;
  /**
   * Folds counted_until → `at` into the time the session is counting; the session stays open as it
   * is. No-op without one. `notBefore` as for setVoice.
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
  /**
   * Claims the scheduled run for `localDate` in one guild. True when this caller
   * owns it (the date was not claimed yet); false when it already ran. Claimed
   * before the routine starts, so a crash mid-play never replays that date.
   */
  claimScheduledRun(guildId: string, localDate: string): Promise<boolean>;
  /**
   * Records how the last Fechando Bar run of the guild ended. Keeps the claimed
   * date as it is: a test run records its outcome without claiming anything.
   */
  recordOutcome(
    guildId: string,
    record: { at: Date; outcome: FechandoOutcome; clipName: string | null },
  ): Promise<void>;
  /** The Fechando Bar state of one guild, or undefined when it never ran. */
  readFechandoRun(guildId: string): Promise<FechandoRun | undefined>;
}

/** A session row as Postgres returns it, with `counted_until` as a timestamp. */
interface SessionDbRow {
  guild_id: string;
  user_id: string;
  counted_until: Date | string;
  muted: boolean;
}

/** A fechando_bar_runs row. last_scheduled_date is cast to text in SQL, so no Date stands for a day. */
interface FechandoDbRow {
  last_scheduled_date: string | null;
  last_run_at: Date | string | null;
  last_outcome: FechandoOutcome | null;
  last_clip: string | null;
}

/** Totals as the aggregate query returns them; sums come back as floats so they stay numbers. */
interface TotalsRow {
  user_id: string;
  voice_total: number;
  messages_total: number;
  voice_month: number;
  messages_month: number;
  muted_total: number;
  muted_month: number;
  first_day: string;
}

function fechandoRun(row: FechandoDbRow): FechandoRun {
  return {
    lastScheduledDate: row.last_scheduled_date,
    lastRunAt: row.last_run_at === null ? null : new Date(row.last_run_at),
    lastOutcome: row.last_outcome,
    lastClip: row.last_clip,
  };
}

function sessionRow(row: SessionDbRow): SessionRow {
  return {
    guildId: row.guild_id,
    userId: row.user_id,
    countedUntil: new Date(row.counted_until),
    muted: row.muted,
  };
}

/**
 * Seconds of [max(countedUntil, notBefore), at) per day; nothing when `at` is not after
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

/** The connection `sql.begin` hands to a transaction. */
type Tx = Parameters<Parameters<Sql['begin']>[1]>[0];

/** Adds the session's time up to `at` to the day rows, as voice or as muted time. */
async function foldInto(
  tx: Tx,
  session: SessionRow,
  at: Date,
  timeZone: string,
  notBefore?: Date,
): Promise<void> {
  const { guildId, userId, countedUntil, muted } = session;
  for (const { day, seconds } of foldSeconds(countedUntil, at, timeZone, notBefore)) {
    await tx`
      insert into member_days (guild_id, user_id, day, voice_seconds, muted_seconds)
      values (${guildId}, ${userId}, ${day}::date, ${muted ? 0 : seconds}, ${muted ? seconds : 0})
      on conflict (guild_id, user_id, day)
      do update set voice_seconds = member_days.voice_seconds + excluded.voice_seconds,
                    muted_seconds = member_days.muted_seconds + excluded.muted_seconds`;
  }
}

/** The member's open session, locked until the transaction ends. */
async function lockSession(
  tx: Tx,
  guildId: string,
  userId: string,
): Promise<SessionRow | undefined> {
  const rows = await tx<SessionDbRow[]>`
    select guild_id, user_id, counted_until, muted from voice_sessions
    where guild_id = ${guildId} and user_id = ${userId}
    for update`;
  return rows[0] && sessionRow(rows[0]);
}

export function createPgStore(sql: Sql): ActivityStore {
  return {
    async addMessage(guildId, userId, day) {
      await sql`
        insert into member_days (guild_id, user_id, day, messages)
        values (${guildId}, ${userId}, ${day}::date, 1)
        on conflict (guild_id, user_id, day)
        do update set messages = member_days.messages + excluded.messages`;
    },

    async setVoice(guildId, userId, state, at, timeZone, notBefore) {
      const iso = at.toISOString();
      const muted = state === 'muted';
      await sql.begin(async (tx) => {
        const session = await lockSession(tx, guildId, userId);
        if (session) await foldInto(tx, session, at, timeZone, notBefore);
        if (state === 'none') {
          if (session) {
            await tx`delete from voice_sessions where guild_id = ${guildId} and user_id = ${userId}`;
          }
          return;
        }
        // greatest(): on clock skew counted_until never moves back, or the next fold would count
        // twice. The new state is recorded even then.
        await tx`
          insert into voice_sessions (guild_id, user_id, started_at, counted_until, muted)
          values (${guildId}, ${userId}, ${iso}::timestamptz, ${iso}::timestamptz, ${muted})
          on conflict (guild_id, user_id)
          do update set counted_until = greatest(voice_sessions.counted_until, excluded.counted_until),
                        muted = excluded.muted`;
      });
    },

    async foldSession(guildId, userId, at, timeZone, notBefore) {
      await sql.begin(async (tx) => {
        const session = await lockSession(tx, guildId, userId);
        // Clock skew: never move counted_until backwards, or the next fold would count twice.
        if (!session || at.getTime() <= session.countedUntil.getTime()) return;
        await foldInto(tx, session, at, timeZone, notBefore);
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
              select guild_id, user_id, counted_until, muted from voice_sessions
              order by guild_id, user_id`
          : await sql<SessionDbRow[]>`
              select guild_id, user_id, counted_until, muted from voice_sessions
              where guild_id = ${guildId}
              order by user_id`;
      return rows.map(sessionRow);
    },

    async claimScheduledRun(guildId, localDate) {
      // One row back means this statement changed the date, so this caller claimed it.
      const rows = await sql<{ claimed: number }[]>`
        insert into fechando_bar_runs (guild_id, last_scheduled_date, updated_at)
        values (${guildId}, ${localDate}::date, now())
        on conflict (guild_id)
        do update set last_scheduled_date = excluded.last_scheduled_date, updated_at = now()
        where fechando_bar_runs.last_scheduled_date is distinct from excluded.last_scheduled_date
        returning 1 as claimed`;
      return rows.length === 1;
    },

    async recordOutcome(guildId, record) {
      const iso = record.at.toISOString();
      await sql`
        insert into fechando_bar_runs (guild_id, last_run_at, last_outcome, last_clip, updated_at)
        values (${guildId}, ${iso}::timestamptz, ${record.outcome}, ${record.clipName}, now())
        on conflict (guild_id)
        do update set last_run_at = excluded.last_run_at,
                      last_outcome = excluded.last_outcome,
                      last_clip = excluded.last_clip,
                      updated_at = now()`;
    },

    async readFechandoRun(guildId) {
      const rows = await sql<FechandoDbRow[]>`
        select to_char(last_scheduled_date, 'YYYY-MM-DD') as last_scheduled_date,
               last_run_at, last_outcome, last_clip
        from fechando_bar_runs where guild_id = ${guildId}`;
      const row = rows[0];
      return row ? fechandoRun(row) : undefined;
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
               ), 0)::float8 as messages_month,
               sum(muted_seconds)::float8 as muted_total,
               coalesce(sum(muted_seconds) filter (
                 where day between ${window.monthFrom}::date and ${window.monthTo}::date
               ), 0)::float8 as muted_month,
               to_char(min(day), 'YYYY-MM-DD') as first_day
        from member_days
        where guild_id = ${guildId}
        group by user_id
        order by user_id`;
      return rows.map((row) => ({
        userId: row.user_id,
        voiceTotal: row.voice_total,
        messagesTotal: row.messages_total,
        voiceMonth: row.voice_month,
        messagesMonth: row.messages_month,
        mutedTotal: row.muted_total,
        mutedMonth: row.muted_month,
        firstDay: row.first_day,
      }));
    },
  };
}
