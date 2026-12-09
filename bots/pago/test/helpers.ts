import { ConfigStore, loadManifest } from '@platform/sdk';
import type { BotConfig } from '../src/config.generated.js';
import type { CheckinStore } from '../src/store.js';

/** The SDK's config store over this bot's real manifest, starting on its defaults. */
export async function manifestConfig(): Promise<ConfigStore<BotConfig>> {
  const manifest = await loadManifest(new URL('../bot.manifest.json', import.meta.url));
  return new ConfigStore<BotConfig>(manifest.configSchema);
}

interface Checkin {
  guildId: string;
  season: number;
  userId: string;
  day: string;
  points: number;
  at: Date;
}

/** Same semantics as the SQL store: one check-in per guild, season, member and day. */
export function memoryStore(): CheckinStore {
  const checkins: Checkin[] = [];
  // Stands in for created_at: each check-in is a second after the one before.
  let clock = Date.parse('2026-12-01T00:00:00Z');
  return {
    recordCheckin(guildId, season, userId, day, points) {
      const taken = checkins.some(
        (row) =>
          row.guildId === guildId &&
          row.season === season &&
          row.userId === userId &&
          row.day === day,
      );
      if (taken) return Promise.resolve(false);
      clock += 1000;
      checkins.push({ guildId, season, userId, day, points, at: new Date(clock) });
      return Promise.resolve(true);
    },

    loadTotals(guildId, season) {
      const members = new Map<string, { total: number; lastAt: Date }>();
      for (const row of checkins) {
        if (row.guildId !== guildId || row.season !== season) continue;
        const member = members.get(row.userId) ?? { total: 0, lastAt: row.at };
        member.total += row.points;
        if (row.at > member.lastAt) member.lastAt = row.at;
        members.set(row.userId, member);
      }
      return Promise.resolve([...members].map(([userId, member]) => ({ userId, ...member })));
    },
  };
}
