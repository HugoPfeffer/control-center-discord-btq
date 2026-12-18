import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { loadManifest } from '@platform/sdk';
import { buildCommands } from '../src/commands.js';

const MANIFEST_URL = new URL('../bot.manifest.json', import.meta.url);

interface ManifestFile {
  version: string;
  discord: { intents: string[] };
  configSchema: { properties: Record<string, unknown> };
}

async function manifestFile(): Promise<ManifestFile> {
  return JSON.parse(await readFile(MANIFEST_URL, 'utf8')) as ManifestFile;
}

describe('bebu manifest', () => {
  it('loads through the SDK', async () => {
    const manifest = await loadManifest(MANIFEST_URL);
    expect(manifest.id).toBe('bebu');
  });

  it('asks for exactly the three non-privileged intents', async () => {
    const { discord } = await manifestFile();
    expect([...discord.intents].sort()).toEqual(['GuildMessages', 'GuildVoiceStates', 'Guilds']);
    expect(discord.intents).not.toContain('MessageContent');
    expect(discord.intents).not.toContain('GuildMembers');
    expect(discord.intents).not.toContain('GuildPresences');
  });

  it('declares the four configuration fields and the Control Center address', async () => {
    const keys = Object.keys((await manifestFile()).configSchema.properties).sort();
    expect(keys).toEqual(['controlCenterUrl', 'cooldownSeconds', 'rankBy', 'timezone']);
  });

  it('matches the commands the bot registers', () => {
    const names = buildCommands().map((command) => command.toJSON().name);
    expect(names).toEqual(['btq-leaderboard', 'btq-profile', 'btq-help']);
  });
});
