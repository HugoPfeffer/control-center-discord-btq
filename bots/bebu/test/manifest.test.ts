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

interface AudioField {
  type: string;
  pattern: string;
  'x-ui': { widget: string };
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

  it('declares the four activity fields, the Control Center address and the six Fechando Bar fields', async () => {
    const keys = Object.keys((await manifestFile()).configSchema.properties).sort();
    expect(keys).toEqual([
      'controlCenterUrl',
      'cooldownSeconds',
      'fechandoBarClips',
      'fechandoBarEnabled',
      'fechandoBarSelection',
      'fechandoBarTestRun',
      'fechandoBarTime',
      'fechandoBarWatched',
      'rankBy',
      'timezone',
    ]);
  });

  it('puts every Fechando Bar field in the Fechando Bar group, and no other field there', async () => {
    const properties = (await manifestFile()).configSchema.properties as Record<
      string,
      { 'x-ui'?: { group?: string } }
    >;
    for (const [key, field] of Object.entries(properties)) {
      const group = field['x-ui']?.group;
      if (key.startsWith('fechandoBar')) expect(group, key).toBe('Fechando Bar');
      else expect(group, key).not.toBe('Fechando Bar');
    }
  });

  it('takes the clip audio only through the audio widget and the Ogg URL pattern', async () => {
    const properties = (await manifestFile()).configSchema.properties as {
      fechandoBarClips: { items: { properties: { audio: AudioField } } };
    };
    const audio = properties.fechandoBarClips.items.properties.audio;
    expect(audio.type).toBe('string');
    expect(audio['x-ui'].widget).toBe('audio');
    expect(audio.pattern).toBe('^(https?://[^/\\s]+)?/media/[0-9a-f]{64}\\.ogg$');
  });

  it('is version 0.2.0, the same in the manifest and package.json', async () => {
    const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as {
      version: string;
    };
    expect((await manifestFile()).version).toBe('0.2.0');
    expect(pkg.version).toBe('0.2.0');
  });

  it('matches the commands the bot registers', () => {
    const names = buildCommands().map((command) => command.toJSON().name);
    expect(names).toEqual(['btq-leaderboard', 'btq-profile', 'btq-help']);
  });
});
