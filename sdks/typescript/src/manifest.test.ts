import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sampleManifest } from './fixtures.test-helper.js';
import { loadManifest, ManifestError, validateManifestObject } from './manifest.js';

describe('validateManifestObject', () => {
  it('accepts a valid manifest', () => {
    expect(validateManifestObject(sampleManifest()).id).toBe('sample');
  });

  it('rejects bad ids, unknown intents and extra keys with readable paths', () => {
    const bad = {
      ...sampleManifest(),
      id: '-Bad',
      discord: { intents: ['Everything'], installScope: 'private' },
      extra: true,
    };
    try {
      validateManifestObject(bad);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ManifestError);
      const problems = (err as ManifestError).problems.join('\n');
      expect(problems).toContain('/id');
      expect(problems).toContain('/discord/intents/0');
      expect(problems).toMatch(/extra/);
    }
  });

  it('requires x-scope on every top-level config property', () => {
    const manifest = sampleManifest();
    const { 'x-scope': _scope, ...noScope } = manifest.configSchema.properties['greeting'] ?? {};
    manifest.configSchema = {
      ...manifest.configSchema,
      properties: { ...manifest.configSchema.properties, greeting: noScope },
    };
    expect(() => validateManifestObject(manifest)).toThrow(/x-scope/);
  });

  it('requires capabilities.guildOverrides to agree with the schema', () => {
    const manifest = sampleManifest({ capabilities: { scheduler: false, guildOverrides: false } });
    expect(() => validateManifestObject(manifest)).toThrow(/guildOverrides/);
  });

  it('rejects a contractVersion other than 1 and a non-private install scope', () => {
    expect(() => validateManifestObject({ ...sampleManifest(), contractVersion: '2' })).toThrow(
      ManifestError,
    );
    expect(() =>
      validateManifestObject({
        ...sampleManifest(),
        discord: { intents: ['Guilds'], installScope: 'public' },
      }),
    ).toThrow(ManifestError);
  });
});

describe('loadManifest', () => {
  it('reads and validates a file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'manifest-'));
    const path = join(dir, 'bot.manifest.json');
    await writeFile(path, JSON.stringify(sampleManifest()));
    expect((await loadManifest(path)).name).toBe('Sample');
    await writeFile(path, '{not json');
    await expect(loadManifest(path)).rejects.toThrow(/not valid JSON/);
    await expect(loadManifest(join(dir, 'missing.json'))).rejects.toThrow(/Cannot read/);
  });
});
