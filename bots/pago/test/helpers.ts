import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Resvg } from '@resvg/resvg-js';
import { ConfigStore, loadManifest } from '@platform/sdk';
import type { BotConfig } from '../src/config.generated.js';
import type { FigureArt } from '../src/render/figure-pick.js';
import type { CheckinStore, ProfileStore, SeasonTotal } from '../src/store.js';

export interface PlaceholderColours {
  head?: string;
  torso?: string;
  band?: string;
}

/**
 * An original placeholder figure as a 512 × 384 transparent PNG: a circle head
 * and a rounded torso in flat greys with a coloured band, cropped at the bottom
 * edge. Not any real or fictional character, and not operator artwork (D-50).
 */
export function placeholderFigurePng({
  head = '#9a9a9a',
  torso = '#5c5c62',
  band = '#2b59c3',
}: PlaceholderColours = {}): Buffer {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="384" viewBox="0 0 512 384"><circle cx="290" cy="34" r="26" fill="${head}"/><path d="M180 384 L180 150 Q180 92 240 86 L340 86 Q400 92 400 150 L400 384 Z" fill="${torso}"/><rect x="180" y="200" width="220" height="24" fill="${band}"/></svg>`;
  return new Resvg(svg, { fitTo: { mode: 'original' }, font: { loadSystemFonts: false } })
    .render()
    .asPng();
}

const IMPORT_SCRIPT = fileURLToPath(new URL('../scripts/import-figures.mjs', import.meta.url));
const runFile = promisify(execFile);

/**
 * The art of a placeholder: the PNG plus the two shadows the operator's import
 * script bakes. The shadows come from running that script on a temp folder, so
 * the tests draw what the real import produces.
 */
export async function placeholderArt(colours?: PlaceholderColours): Promise<FigureArt> {
  const dir = mkdtempSync(join(tmpdir(), 'pago-art-'));
  try {
    const figures = join(dir, 'figures');
    const inputs = join(dir, 'inputs');
    const figure = join(inputs, 'placeholder.png');
    mkdirSync(figures, { recursive: true });
    mkdirSync(inputs, { recursive: true });
    writeFileSync(join(figures, 'index.json'), '{ "figures": [] }\n');
    writeFileSync(figure, placeholderFigurePng(colours));
    await runFile(process.execPath, [IMPORT_SCRIPT, '--figures-dir', figures, figure]);
    const uri = (path: string): string =>
      `data:image/png;base64,${readFileSync(path).toString('base64')}`;
    return {
      figure: uri(join(figures, 'placeholder.png')),
      shadow512: uri(join(figures, 'shadow-512', 'placeholder.png')),
      shadow352: uri(join(figures, 'shadow-352', 'placeholder.png')),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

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
