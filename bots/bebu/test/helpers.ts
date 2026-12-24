/**
 * Test doubles for bebu's activity code: a memory store with the same
 * semantics as the Postgres store, the store contract both suites run, and
 * Discord-ish fakes (voice states, guilds, clients, messages) that carry only
 * the fields the code reads. Nothing here talks to Discord or Postgres.
 */
import { describe, expect, it } from 'vitest';
import type { BotConfig } from '../src/config.generated.js';
import { foldSeconds, type ActivityStore, type SessionRow } from '../src/store.js';
import type { MuteFlags } from '../src/tracker.js';
import type { ActivityTotals, FechandoRun, PeriodWindow } from '../src/types.js';
import type { BotContext, Client, Message, Sql, VoiceState } from '@platform/sdk';

// ---------------------------------------------------------------- memory store

interface DayRow {
  voice: number;
  muted: number;
  messages: number;
}

const emptyRun = (): FechandoRun => ({
  lastScheduledDate: null,
  lastRunAt: null,
  lastOutcome: null,
  lastClip: null,
});

/** An in-memory ActivityStore with the same semantics as createPgStore. */
export function memoryActivityStore(): ActivityStore {
  const days = new Map<string, Map<string, DayRow>>(); // guild:user -> day -> counts
  const sessions = new Map<string, SessionRow>(); // guild:user -> session
  const runs = new Map<string, FechandoRun>(); // guild -> last Fechando Bar state
  const key = (guildId: string, userId: string): string => `${guildId}\u0000${userId}`;

  const dayRow = (guildId: string, userId: string, day: string): DayRow => {
    const k = key(guildId, userId);
    let byDay = days.get(k);
    if (!byDay) {
      byDay = new Map();
      days.set(k, byDay);
    }
    let row = byDay.get(day);
    if (!row) {
      row = { voice: 0, muted: 0, messages: 0 };
      byDay.set(day, row);
    }
    return row;
  };

  const fold = (session: SessionRow, to: Date, timeZone: string, notBefore?: Date): void => {
    for (const { day, seconds } of foldSeconds(session.countedUntil, to, timeZone, notBefore)) {
      const row = dayRow(session.guildId, session.userId, day);
      if (session.muted) row.muted += seconds;
      else row.voice += seconds;
    }
  };

  return {
    addMessage(guildId, userId, day) {
      dayRow(guildId, userId, day).messages += 1;
      return Promise.resolve();
    },

    setVoice(guildId, userId, state, at, timeZone, notBefore) {
      const k = key(guildId, userId);
      const session = sessions.get(k);
      if (session) fold(session, at, timeZone, notBefore);
      if (state === 'none') {
        sessions.delete(k);
      } else {
        const countedUntil = new Date(Math.max(at.getTime(), session?.countedUntil.getTime() ?? 0));
        sessions.set(k, { guildId, userId, countedUntil, muted: state === 'muted' });
      }
      return Promise.resolve();
    },

    foldSession(guildId, userId, at, timeZone, notBefore) {
      const session = sessions.get(key(guildId, userId));
      if (!session) return Promise.resolve();
      if (at.getTime() <= session.countedUntil.getTime()) return Promise.resolve();
      fold(session, at, timeZone, notBefore);
      session.countedUntil = new Date(at);
      return Promise.resolve();
    },

    dropStaleSessions(guildId) {
      for (const [k, session] of [...sessions]) {
        if (guildId === undefined || session.guildId === guildId) sessions.delete(k);
      }
      return Promise.resolve();
    },

    listSessions(guildId) {
      const out = [...sessions.values()]
        .filter((s) => guildId === undefined || s.guildId === guildId)
        .map((s) => ({ ...s, countedUntil: new Date(s.countedUntil) }));
      out.sort((a, b) =>
        a.guildId === b.guildId
          ? a.userId.localeCompare(b.userId)
          : a.guildId.localeCompare(b.guildId),
      );
      return Promise.resolve(out);
    },

    claimScheduledRun(guildId, localDate) {
      const run = runs.get(guildId) ?? emptyRun();
      if (run.lastScheduledDate === localDate) return Promise.resolve(false);
      runs.set(guildId, { ...run, lastScheduledDate: localDate });
      return Promise.resolve(true);
    },

    recordOutcome(guildId, record) {
      const run = runs.get(guildId) ?? emptyRun();
      runs.set(guildId, {
        ...run,
        lastRunAt: new Date(record.at),
        lastOutcome: record.outcome,
        lastClip: record.clipName,
      });
      return Promise.resolve();
    },

    readFechandoRun(guildId) {
      const run = runs.get(guildId);
      return Promise.resolve(
        run ? { ...run, lastRunAt: run.lastRunAt && new Date(run.lastRunAt) } : undefined,
      );
    },

    loadGuildActivity(guildId, window: PeriodWindow) {
      const out: ActivityTotals[] = [];
      for (const [k, byDay] of days) {
        const [g, userId] = k.split('\u0000') as [string, string];
        if (g !== guildId || byDay.size === 0) continue;
        const total = {
          voiceTotal: 0,
          messagesTotal: 0,
          voiceMonth: 0,
          messagesMonth: 0,
          mutedTotal: 0,
          mutedMonth: 0,
        };
        for (const [day, row] of byDay) {
          total.voiceTotal += row.voice;
          total.messagesTotal += row.messages;
          total.mutedTotal += row.muted;
          if (day >= window.monthFrom && day <= window.monthTo) {
            total.voiceMonth += row.voice;
            total.messagesMonth += row.messages;
            total.mutedMonth += row.muted;
          }
        }
        const firstDay = [...byDay.keys()].sort()[0] ?? '';
        out.push({ userId, ...total, firstDay });
      }
      out.sort((a, b) => (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0));
      return Promise.resolve(out);
    },
  };
}

// ------------------------------------------------------------ store contract

const TZ = 'America/Sao_Paulo'; // UTC-3, no DST since 2019.

const win = (monthFrom: string, monthTo: string): PeriodWindow => ({
  today: '2026-12-31',
  monthFrom,
  monthTo,
});

const at = (iso: string): Date => new Date(iso);

const totalsOf = (rows: ActivityTotals[], userId: string): ActivityTotals | undefined =>
  rows.find((r) => r.userId === userId);

/**
 * The store behaviour every ActivityStore must have. The memory suite and the
 * Postgres integration suite both run it, so the two stay in step. Each
 * scenario uses its own guild ids, so one shared database can serve them all.
 */
export function activityStoreContract(
  label: string,
  makeStore: () => Promise<ActivityStore>,
): void {
  describe(`${label}: activity store contract`, () => {
    it('opens a session, and opening it again counts up to there and keeps it open', async () => {
      const store = await makeStore();
      await store.setVoice('c-open', 'u1', 'active', at('2026-12-02T02:30:00Z'), TZ);
      await store.setVoice('c-open', 'u1', 'active', at('2026-12-02T02:45:00Z'), TZ);
      expect(await store.listSessions('c-open')).toEqual([
        { guildId: 'c-open', userId: 'u1', countedUntil: at('2026-12-02T02:45:00Z'), muted: false },
      ]);
      const rows = await store.loadGuildActivity('c-open', win('2026-12-01', '2026-12-31'));
      expect(totalsOf(rows, 'u1')).toMatchObject({ voiceTotal: 900, mutedTotal: 0 });
    });

    it('folds a session that crosses midnight in the guild timezone, then deletes it', async () => {
      const store = await makeStore();
      // 02:30Z is 23:30 on 1 Dec in São Paulo; 03:30Z is 00:30 on 2 Dec.
      await store.setVoice('c-close', 'u1', 'active', at('2026-12-02T02:30:00Z'), TZ);
      await store.setVoice('c-close', 'u1', 'none', at('2026-12-02T03:30:00Z'), TZ);
      const rows = await store.loadGuildActivity('c-close', win('2026-12-01', '2026-12-02'));
      expect(totalsOf(rows, 'u1')).toMatchObject({
        voiceTotal: 3600,
        voiceMonth: 3600,
      });
      const onlyDec2 = await store.loadGuildActivity('c-close', win('2026-12-02', '2026-12-02'));
      expect(totalsOf(onlyDec2, 'u1')).toMatchObject({ voiceTotal: 3600, voiceMonth: 1800 });
      expect(await store.listSessions('c-close')).toEqual([]);
    });

    it('does nothing when closing a session that is not open', async () => {
      const store = await makeStore();
      await store.setVoice('c-none', 'ghost', 'none', at('2026-12-02T03:30:00Z'), TZ);
      expect(await store.loadGuildActivity('c-none', win('2026-12-01', '2026-12-31'))).toEqual([]);
    });

    it('folds the delta on each fold and keeps the session open', async () => {
      const store = await makeStore();
      await store.setVoice('c-fold', 'u1', 'active', at('2026-12-03T10:00:00Z'), TZ);
      await store.foldSession('c-fold', 'u1', at('2026-12-03T10:01:00Z'), TZ);
      await store.foldSession('c-fold', 'u1', at('2026-12-03T10:03:00Z'), TZ);
      const rows = await store.loadGuildActivity('c-fold', win('2026-12-01', '2026-12-31'));
      expect(totalsOf(rows, 'u1')?.voiceTotal).toBe(180);
      expect(await store.listSessions('c-fold')).toEqual([
        { guildId: 'c-fold', userId: 'u1', countedUntil: at('2026-12-03T10:03:00Z'), muted: false },
      ]);
    });

    it('never counts twice on clock skew: a fold to an earlier instant changes nothing', async () => {
      const store = await makeStore();
      await store.setVoice('c-skew', 'u1', 'active', at('2026-12-03T10:00:00Z'), TZ);
      await store.foldSession('c-skew', 'u1', at('2026-12-03T10:03:00Z'), TZ);
      await store.foldSession('c-skew', 'u1', at('2026-12-03T10:02:00Z'), TZ);
      const rows = await store.loadGuildActivity('c-skew', win('2026-12-01', '2026-12-31'));
      expect(totalsOf(rows, 'u1')?.voiceTotal).toBe(180);
      expect((await store.listSessions('c-skew'))[0]?.countedUntil).toEqual(
        at('2026-12-03T10:03:00Z'),
      );
      await store.setVoice('c-skew', 'u1', 'none', at('2026-12-03T10:02:00Z'), TZ);
      const after = await store.loadGuildActivity('c-skew', win('2026-12-01', '2026-12-31'));
      expect(totalsOf(after, 'u1')?.voiceTotal).toBe(180);
    });

    it('never folds time before notBefore, on a fold or a close', async () => {
      const store = await makeStore();
      const boot = at('2026-12-03T11:00:00Z');
      await store.setVoice('c-floor', 'u1', 'active', at('2026-12-03T08:00:00Z'), TZ);
      await store.foldSession('c-floor', 'u1', at('2026-12-03T11:01:00Z'), TZ, boot);
      expect((await store.listSessions('c-floor'))[0]?.countedUntil).toEqual(
        at('2026-12-03T11:01:00Z'),
      );
      await store.setVoice('c-floor', 'u1', 'none', at('2026-12-03T11:02:00Z'), TZ, boot);
      await store.setVoice('c-floor', 'u2', 'active', at('2026-12-03T08:00:00Z'), TZ);
      await store.setVoice('c-floor', 'u2', 'none', boot, TZ, boot);
      const rows = await store.loadGuildActivity('c-floor', win('2026-12-01', '2026-12-31'));
      expect(totalsOf(rows, 'u1')?.voiceTotal).toBe(120);
      expect(totalsOf(rows, 'u2')).toBeUndefined();
      expect(await store.listSessions('c-floor')).toEqual([]);
    });

    it('does nothing when folding a session that is not open', async () => {
      const store = await makeStore();
      await store.foldSession('c-nofold', 'ghost', at('2026-12-03T10:00:00Z'), TZ);
      expect(await store.loadGuildActivity('c-nofold', win('2026-12-01', '2026-12-31'))).toEqual(
        [],
      );
      expect(await store.listSessions('c-nofold')).toEqual([]);
    });

    it('counts messages per member per day and sums them in the totals', async () => {
      const store = await makeStore();
      await store.addMessage('c-msg', 'u1', '2026-12-03');
      await store.addMessage('c-msg', 'u1', '2026-12-03');
      await store.addMessage('c-msg', 'u1', '2026-12-04');
      await store.addMessage('c-msg', 'u2', '2026-12-03');
      const rows = await store.loadGuildActivity('c-msg', win('2026-12-04', '2026-12-04'));
      expect(totalsOf(rows, 'u1')).toEqual({
        userId: 'u1',
        voiceTotal: 0,
        messagesTotal: 3,
        voiceMonth: 0,
        messagesMonth: 1,
        mutedTotal: 0,
        mutedMonth: 0,
        firstDay: '2026-12-03',
      });
      expect(totalsOf(rows, 'u2')).toMatchObject({ messagesTotal: 1, messagesMonth: 0 });
    });

    it('counts all days in the totals and only the window in the month figures', async () => {
      const store = await makeStore();
      // 12:00Z to 12:10Z on 1 Nov in São Paulo: ten minutes, outside December's window.
      await store.setVoice('c-window', 'u5', 'active', at('2026-11-01T12:00:00Z'), TZ);
      await store.setVoice('c-window', 'u5', 'none', at('2026-11-01T12:10:00Z'), TZ);
      await store.addMessage('c-window', 'u5', '2026-11-01');
      await store.addMessage('c-window', 'u5', '2026-12-01');
      const rows = await store.loadGuildActivity('c-window', win('2026-12-01', '2026-12-30'));
      expect(totalsOf(rows, 'u5')).toEqual({
        userId: 'u5',
        voiceTotal: 600,
        messagesTotal: 2,
        voiceMonth: 0,
        messagesMonth: 1,
        mutedTotal: 0,
        mutedMonth: 0,
        firstDay: '2026-11-01',
      });
    });

    it('switches between voice and muted time, each second in exactly one of the two', async () => {
      const store = await makeStore();
      const window = win('2026-12-01', '2026-12-31');
      await store.setVoice('c-mute', 'u1', 'active', at('2026-12-03T10:00:00Z'), TZ);
      await store.setVoice('c-mute', 'u1', 'muted', at('2026-12-03T10:05:00Z'), TZ);
      expect(await store.listSessions('c-mute')).toEqual([
        { guildId: 'c-mute', userId: 'u1', countedUntil: at('2026-12-03T10:05:00Z'), muted: true },
      ]);
      await store.foldSession('c-mute', 'u1', at('2026-12-03T10:06:00Z'), TZ);
      expect((await store.listSessions('c-mute'))[0]?.muted).toBe(true);
      await store.setVoice('c-mute', 'u1', 'active', at('2026-12-03T10:15:00Z'), TZ);
      await store.setVoice('c-mute', 'u1', 'none', at('2026-12-03T10:16:00Z'), TZ);
      expect(totalsOf(await store.loadGuildActivity('c-mute', window), 'u1')).toMatchObject({
        voiceTotal: 360,
        voiceMonth: 360,
        mutedTotal: 600,
        mutedMonth: 600,
      });
      expect(await store.listSessions('c-mute')).toEqual([]);
    });

    it('splits muted time at midnight and keeps it out of the month outside the window', async () => {
      const store = await makeStore();
      await store.setVoice('c-mute-day', 'u1', 'muted', at('2026-12-02T02:30:00Z'), TZ);
      await store.setVoice('c-mute-day', 'u1', 'none', at('2026-12-02T03:30:00Z'), TZ);
      const rows = await store.loadGuildActivity('c-mute-day', win('2026-12-02', '2026-12-02'));
      expect(totalsOf(rows, 'u1')).toMatchObject({
        voiceTotal: 0,
        mutedTotal: 3600,
        mutedMonth: 1800,
        firstDay: '2026-12-01',
      });
    });

    it('loses nothing to rounding when a member toggles mute many times a second', async () => {
      const store = await makeStore();
      const start = at('2026-12-03T10:00:00Z').getTime();
      await store.setVoice('c-toggle', 'u1', 'active', new Date(start), TZ);
      for (let i = 1; i <= 100; i += 1) {
        const state = i % 2 === 1 ? 'muted' : 'active';
        await store.setVoice('c-toggle', 'u1', state, new Date(start + i * 330), TZ);
      }
      await store.setVoice('c-toggle', 'u1', 'none', new Date(start + 40_000), TZ);
      const row = totalsOf(
        await store.loadGuildActivity('c-toggle', win('2026-12-01', '2026-12-31')),
        'u1',
      );
      expect((row?.voiceTotal ?? 0) + (row?.mutedTotal ?? 0)).toBe(40);
      expect(row?.mutedTotal).toBeGreaterThan(0);
    });

    it('records a switch at the same or an earlier instant without counting anything twice', async () => {
      const store = await makeStore();
      await store.setVoice('c-mute-skew', 'u1', 'active', at('2026-12-03T10:00:00Z'), TZ);
      await store.setVoice('c-mute-skew', 'u1', 'muted', at('2026-12-03T10:00:00Z'), TZ);
      expect((await store.listSessions('c-mute-skew'))[0]?.muted).toBe(true);
      await store.setVoice('c-mute-skew', 'u1', 'active', at('2026-12-03T09:59:00Z'), TZ);
      expect(await store.listSessions('c-mute-skew')).toEqual([
        {
          guildId: 'c-mute-skew',
          userId: 'u1',
          countedUntil: at('2026-12-03T10:00:00Z'),
          muted: false,
        },
      ]);
      await store.setVoice('c-mute-skew', 'u1', 'none', at('2026-12-03T10:01:00Z'), TZ);
      const rows = await store.loadGuildActivity('c-mute-skew', win('2026-12-01', '2026-12-31'));
      expect(totalsOf(rows, 'u1')).toMatchObject({ voiceTotal: 60, mutedTotal: 0 });
    });

    it('returns only the members of the guild that have a row', async () => {
      const store = await makeStore();
      await store.addMessage('c-scope-a', 'u1', '2026-12-03');
      await store.addMessage('c-scope-b', 'u2', '2026-12-03');
      const rows = await store.loadGuildActivity('c-scope-a', win('2026-12-01', '2026-12-31'));
      expect(rows.map((r) => r.userId)).toEqual(['u1']);
      expect(
        await store.loadGuildActivity('c-scope-empty', win('2026-12-01', '2026-12-31')),
      ).toEqual([]);
    });

    it('lists sessions per guild and drops a guild without folding them', async () => {
      const store = await makeStore();
      await store.setVoice('c-drop-a', 'u1', 'active', at('2026-12-03T10:00:00Z'), TZ);
      await store.setVoice('c-drop-b', 'u1', 'active', at('2026-12-03T10:00:00Z'), TZ);
      expect((await store.listSessions('c-drop-a')).map((s) => s.userId)).toEqual(['u1']);
      await store.dropStaleSessions('c-drop-a');
      expect(await store.listSessions('c-drop-a')).toEqual([]);
      expect((await store.listSessions('c-drop-b')).map((s) => s.userId)).toEqual(['u1']);
      expect(await store.loadGuildActivity('c-drop-a', win('2026-12-01', '2026-12-31'))).toEqual(
        [],
      );
    });

    it('drops every session when no guild is given', async () => {
      const store = await makeStore();
      await store.setVoice('c-drop-all', 'u1', 'active', at('2026-12-03T10:00:00Z'), TZ);
      await store.dropStaleSessions();
      expect(await store.listSessions('c-drop-all')).toEqual([]);
      expect(await store.listSessions()).toEqual([]);
    });

    it('claims a scheduled date once per guild, and a new date again', async () => {
      const store = await makeStore();
      expect(await store.claimScheduledRun('f-claim', '2026-12-03')).toBe(true);
      expect(await store.claimScheduledRun('f-claim', '2026-12-03')).toBe(false);
      expect(await store.claimScheduledRun('f-claim', '2026-12-04')).toBe(true);
      expect(await store.claimScheduledRun('f-claim-other', '2026-12-04')).toBe(true);
      expect(await store.readFechandoRun('f-claim')).toMatchObject({
        lastScheduledDate: '2026-12-04',
      });
    });

    it('records the outcome and keeps the claimed date', async () => {
      const store = await makeStore();
      await store.claimScheduledRun('f-outcome', '2026-12-03');
      await store.recordOutcome('f-outcome', {
        at: at('2026-12-03T05:00:00Z'),
        outcome: 'played',
        clipName: 'fechando-porta',
      });
      expect(await store.readFechandoRun('f-outcome')).toEqual({
        lastScheduledDate: '2026-12-03',
        lastRunAt: at('2026-12-03T05:00:00Z'),
        lastOutcome: 'played',
        lastClip: 'fechando-porta',
      });
      expect(await store.claimScheduledRun('f-outcome', '2026-12-03')).toBe(false);
    });

    it('a test outcome claims nothing, and the last outcome wins', async () => {
      const store = await makeStore();
      await store.recordOutcome('f-test', {
        at: at('2026-12-03T12:00:00Z'),
        outcome: 'skipped_no_watched_in_voice',
        clipName: null,
      });
      await store.recordOutcome('f-test', {
        at: at('2026-12-03T12:05:00Z'),
        outcome: 'stopped_cap',
        clipName: 'fechando-porta',
      });
      expect(await store.claimScheduledRun('f-test', '2026-12-03')).toBe(true);
      expect(await store.readFechandoRun('f-test')).toEqual({
        lastScheduledDate: '2026-12-03',
        lastRunAt: at('2026-12-03T12:05:00Z'),
        lastOutcome: 'stopped_cap',
        lastClip: 'fechando-porta',
      });
    });

    it('stores a missing clip name as null and reads an unknown guild as undefined', async () => {
      const store = await makeStore();
      await store.recordOutcome('f-null', {
        at: at('2026-12-03T12:00:00Z'),
        outcome: 'skipped_no_audio',
        clipName: null,
      });
      expect(await store.readFechandoRun('f-null')).toMatchObject({
        lastOutcome: 'skipped_no_audio',
        lastClip: null,
        lastScheduledDate: null,
      });
      expect(await store.readFechandoRun('f-unknown')).toBeUndefined();
    });
  });
}

// ------------------------------------------------------------- Discord fakes

export interface FakeMember {
  user: { id: string; bot: boolean };
}

export interface FakeVoiceState {
  id: string;
  channelId: string | null;
  member: FakeMember | null;
  guild: FakeGuild;
  selfMute: boolean | null;
  selfDeaf: boolean | null;
  serverMute: boolean | null;
  serverDeaf: boolean | null;
}

/** What a move sets besides the channel. The flags default to false: not muted. */
export interface MoveOptions extends MuteFlags {
  bot?: boolean;
}

export interface FakeGuild {
  id: string;
  afkChannelId: string | null;
  voiceStates: { cache: Map<string, FakeVoiceState> };
}

/**
 * A small Discord world: guilds with voice-state caches, a client that is
 * ready or not, and helpers that move members between channels the way a
 * voiceStateUpdate event does (the old state is returned as `before`).
 */
export interface FakeWorld {
  client: Client & { ready: boolean };
  guilds: Map<string, FakeGuild>;
  addGuild(id: string, afkChannelId?: string | null): FakeGuild;
  /** Sets a member's voice state; null leaves the channel. Returns the old and new states. */
  move(
    guildId: string,
    userId: string,
    channelId: string | null,
    opts?: MoveOptions,
  ): { before: VoiceState; after: VoiceState };
}

export function fakeWorld(): FakeWorld {
  const guilds = new Map<string, FakeGuild>();
  const world = {
    ready: false,
    isReady(): boolean {
      return world.ready;
    },
    user: { id: 'bebu-self' },
    guilds: { cache: guilds },
  };
  const addGuild = (id: string, afkChannelId: string | null = null): FakeGuild => {
    const guild: FakeGuild = { id, afkChannelId, voiceStates: { cache: new Map() } };
    guilds.set(id, guild);
    return guild;
  };
  const move: FakeWorld['move'] = (guildId, userId, channelId, opts = {}) => {
    const guild = guilds.get(guildId);
    if (!guild) throw new Error(`no guild ${guildId}`);
    const old = guild.voiceStates.cache.get(userId);
    const before: FakeVoiceState = old
      ? { ...old }
      : {
          // discord.js builds an empty state for a member it did not know: every flag is null.
          id: userId,
          channelId: null,
          member: null,
          guild,
          selfMute: null,
          selfDeaf: null,
          serverMute: null,
          serverDeaf: null,
        };
    const member: FakeMember = { user: { id: userId, bot: opts.bot ?? false } };
    const after: FakeVoiceState = {
      id: userId,
      channelId,
      member,
      guild,
      selfMute: opts.selfMute ?? false,
      selfDeaf: opts.selfDeaf ?? false,
      serverMute: opts.serverMute ?? false,
      serverDeaf: opts.serverDeaf ?? false,
    };
    if (channelId === null) guild.voiceStates.cache.delete(userId);
    else guild.voiceStates.cache.set(userId, after);
    return {
      before: before as unknown as VoiceState,
      after: after as unknown as VoiceState,
    };
  };
  return {
    client: world as unknown as FakeWorld['client'],
    guilds,
    addGuild,
    move,
  };
}

export interface FakeMessageInit {
  guildId: string | null;
  authorId: string;
  bot?: boolean;
  webhookId?: string | null;
  system?: boolean;
  selfId?: string;
  content?: string;
}

/** A Message with the fields the activity code reads. The content is carried but never read. */
export function fakeMessage(init: FakeMessageInit): Message {
  const message = {
    guildId: init.guildId,
    webhookId: init.webhookId ?? null,
    system: init.system ?? false,
    content: init.content ?? '',
    author: { id: init.authorId, bot: init.bot ?? false },
    client: { user: { id: init.selfId ?? 'bebu-self' } },
    inGuild(): boolean {
      return init.guildId !== null;
    },
  };
  return message as unknown as Message;
}

export interface FakeLog {
  level: 'debug' | 'info' | 'warn' | 'error';
  msg: string;
  fields?: Record<string, unknown>;
}

export interface FakeContext {
  ctx: BotContext<BotConfig>;
  logs: FakeLog[];
}

/**
 * A BotContext with a recording logger, per-guild timezones and an optional
 * database handle. Only the database handle's presence is meaningful here:
 * the store factory a test passes ignores it.
 */
export function fakeContext(
  opts: { database?: boolean; timezones?: Record<string, BotConfig['timezone']> } = {},
): FakeContext {
  const logs: FakeLog[] = [];
  const write =
    (level: FakeLog['level']) =>
    (msg: string, fields?: Record<string, unknown>): void => {
      logs.push({ level, msg, ...(fields ? { fields } : {}) });
    };
  const logger = {
    debug: write('debug'),
    info: write('info'),
    warn: write('warn'),
    error: write('error'),
    child() {
      return logger;
    },
  };
  const ctx = {
    botId: 'bebu',
    logger,
    config: {
      forGuild: (guildId: string | null | undefined) => ({
        timezone: (guildId ? opts.timezones?.[guildId] : undefined) ?? 'America/Sao_Paulo',
      }),
    },
    sql: opts.database ? ({} as unknown as Sql) : null,
    manifest: {},
  };
  return { ctx: ctx as unknown as BotContext<BotConfig>, logs };
}

/** A clock the tests move by hand. */
export function fakeClock(startIso: string): { now: () => Date; set: (iso: string) => void } {
  let current = new Date(startIso);
  return {
    now: () => new Date(current),
    set(iso: string) {
      current = new Date(iso);
    },
  };
}
