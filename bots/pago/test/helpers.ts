import { readFile } from 'node:fs/promises';
import { ConfigStore, loadManifest } from '@platform/sdk';
import type { BotConfig } from '../src/config.generated.js';
import type { CheckinStore, ProfileStore, SeasonTotal } from '../src/store.js';

/** The SDK's config store over this bot's real manifest, starting on its defaults. */
export async function manifestConfig(): Promise<ConfigStore<BotConfig>> {
  const manifest = await loadManifest(new URL('../bot.manifest.json', import.meta.url));
  return new ConfigStore<BotConfig>(manifest.configSchema);
}

/** The manifest file as written, for the `x-ui` keys and limits the SDK does not type. */
export interface ManifestFile {
  version: string;
  configSchema: {
    properties: Record<string, SchemaNode>;
  };
}

export interface SchemaNode {
  type?: string;
  maxLength?: number;
  maxItems?: number;
  maximum?: number;
  default?: unknown;
  properties?: Record<string, SchemaNode>;
  items?: SchemaNode;
  'x-ui'?: {
    previewValues?: Record<string, string | { when: string; true: string; false: string }>;
    previewMessages?: string[];
  };
}

export async function manifestFile(): Promise<ManifestFile> {
  const text = await readFile(new URL('../bot.manifest.json', import.meta.url), 'utf8');
  return JSON.parse(text) as ManifestFile;
}

interface Checkin {
  guildId: string;
  season: number;
  userId: string;
  day: string;
  points: number;
  at: Date;
}

/** Both halves of the SQL store over one set of rows, for tests that do not need Postgres. */
export type MemoryStore = CheckinStore & ProfileStore;

/** Same semantics as the SQL store: one check-in per guild, season, member and day. */
export function memoryStore(): MemoryStore {
  const checkins: Checkin[] = [];
  // Stands in for created_at: each check-in is a second after the one before.
  let clock = Date.parse('2026-12-01T00:00:00Z');
  const seasonTotals = (guildId: string, season: number): SeasonTotal[] => {
    const members = new Map<string, SeasonTotal>();
    for (const row of checkins) {
      if (row.guildId !== guildId || row.season !== season) continue;
      const member = members.get(row.userId) ?? {
        userId: row.userId,
        total: 0,
        checkins: 0,
        lastAt: row.at,
      };
      member.total += row.points;
      member.checkins += 1;
      if (row.at > member.lastAt) member.lastAt = row.at;
      members.set(row.userId, member);
    }
    return [...members.values()];
  };
  return {
    loadSeasonTotals(guildId, season) {
      return Promise.resolve(seasonTotals(guildId, season));
    },

    loadStatsSnapshot(guildId, season, userId) {
      const days = checkins
        .filter((row) => row.guildId === guildId && row.season === season && row.userId === userId)
        .map((row) => row.day)
        .sort();
      return Promise.resolve({ totals: seasonTotals(guildId, season), days });
    },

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
