import { ConfigStore, loadManifest } from '@platform/sdk';
import type { BotConfig } from '../src/config.generated.js';
import type { CheckinStore } from '../src/store.js';

/** The SDK's config store over this bot's real manifest, starting on its defaults. */
export async function manifestConfig(): Promise<ConfigStore<BotConfig>> {
  const manifest = await loadManifest(new URL('../bot.manifest.json', import.meta.url));
  return new ConfigStore<BotConfig>(manifest.configSchema);
}

interface Entry {
  season: number;
  userId: string;
  points: number;
  /** Set on check-ins, absent on adjustments. */
  day?: string;
  /** Stands in for created_at. */
  order: number;
}

interface GuildState {
  season: number;
  started: Map<number, Date>;
  entries: Entry[];
}

/**
 * Same semantics as the SQL store: one check-in per guild, season, member and
 * day; totals are check-ins plus adjustments; ties go to whoever got there first.
 */
export function memoryStore(): CheckinStore {
  const guilds = new Map<string, GuildState>();
  let clock = 0;
  const guild = (guildId: string): GuildState => {
    const state = guilds.get(guildId) ?? {
      season: 1,
      started: new Map<number, Date>(),
      entries: [],
    };
    guilds.set(guildId, state);
    return state;
  };
  const drop = (state: GuildState, gone: (entry: Entry) => boolean) => {
    const removed = state.entries.filter(gone);
    state.entries = state.entries.filter((entry) => !gone(entry));
    return {
      season: state.season,
      checkins: removed.filter((entry) => entry.day !== undefined).length,
      adjustments: removed.filter((entry) => entry.day === undefined).length,
      seasons: 0,
    };
  };

  return {
    recordCheckin(guildId, userId, day, points) {
      const state = guild(guildId);
      const taken = state.entries.some(
        (entry) => entry.season === state.season && entry.userId === userId && entry.day === day,
      );
      if (taken) return Promise.resolve(false);
      state.entries.push({ season: state.season, userId, points, day, order: clock++ });
      return Promise.resolve(true);
    },

    loadRanking(guildId) {
      const state = guild(guildId);
      const members = new Map<string, { total: number; last: number; checkedIn: boolean }>();
      for (const entry of state.entries) {
        if (entry.season !== state.season) continue;
        const member = members.get(entry.userId) ?? { total: 0, last: 0, checkedIn: false };
        member.total += entry.points;
        member.last = Math.max(member.last, entry.order);
        member.checkedIn ||= entry.day !== undefined;
        members.set(entry.userId, member);
      }
      const rows = [...members]
        .filter(([, member]) => member.checkedIn || member.total !== 0)
        .sort(
          ([idA, a], [idB, b]) => b.total - a.total || a.last - b.last || idA.localeCompare(idB),
        )
        .map(([userId, member]) => ({ userId, total: member.total }));
      return Promise.resolve({ season: state.season, rows });
    },

    startSeason(guildId) {
      const state = guild(guildId);
      state.season += 1;
      state.started.set(state.season, new Date('2026-12-08T12:00:00Z'));
      return Promise.resolve(state.season);
    },

    addAdjustment({ guildId, userId, points }) {
      const state = guild(guildId);
      state.entries.push({ season: state.season, userId, points, order: clock++ });
      return Promise.resolve();
    },

    undoCheckin(guildId, userId, day) {
      const state = guild(guildId);
      const removed = drop(
        state,
        (entry) => entry.season === state.season && entry.userId === userId && entry.day === day,
      );
      return Promise.resolve(removed.checkins > 0);
    },

    listSeasons(guildId) {
      const state = guild(guildId);
      const numbers = new Set([
        state.season,
        ...state.started.keys(),
        ...state.entries.map((entry) => entry.season),
      ]);
      const summaries = [...numbers]
        .sort((a, b) => b - a)
        .map((season) => {
          const entries = state.entries.filter((entry) => entry.season === season);
          return {
            season,
            current: season === state.season,
            startedAt: state.started.get(season) ?? null,
            members: new Set(entries.map((entry) => entry.userId)).size,
            checkins: entries.filter((entry) => entry.day !== undefined).length,
            adjustments: entries.filter((entry) => entry.day === undefined).length,
          };
        });
      return Promise.resolve(summaries);
    },

    deleteCurrentSeason(guildId) {
      const state = guild(guildId);
      return Promise.resolve(drop(state, (entry) => entry.season === state.season));
    },

    deleteOlderSeasons(guildId) {
      const state = guild(guildId);
      const older = [...state.started.keys()].filter((season) => season < state.season);
      for (const season of older) state.started.delete(season);
      const removed = drop(state, (entry) => entry.season < state.season);
      return Promise.resolve({ ...removed, seasons: older.length });
    },
  };
}
