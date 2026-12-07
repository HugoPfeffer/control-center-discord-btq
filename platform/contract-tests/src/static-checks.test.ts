import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ProtocolValidators } from './openapi.js';
import { CheckContext } from './report.js';
import { checkConfigSchemaRules, checkFolderShape, checkManifest } from './static-checks.js';

const validators = new ProtocolValidators();

function goodManifest(id = 'sample'): Record<string, unknown> {
  return {
    contractVersion: '1',
    id,
    name: 'Sample',
    description: 'Fixture',
    version: '0.1.0',
    runtime: { language: 'typescript', sdkVersion: '0.1.0' },
    discord: { intents: ['Guilds', 'MessageContent'], installScope: 'private' },
    configSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        greeting: { 'x-scope': 'guild', type: 'string', default: 'Hello' },
      },
    },
    capabilities: { scheduler: false, guildOverrides: true },
  };
}

function botFolder(
  id: string,
  manifest: unknown,
  dockerfile = `FROM scratch\nLABEL platform.bot.id="${id}"\n`,
): string {
  const root = mkdtempSync(join(tmpdir(), 'ct-'));
  const dir = join(root, id);
  mkdirSync(dir);
  for (const d of ['src', 'migrations', 'test']) mkdirSync(join(dir, d));
  writeFileSync(join(dir, 'bot.manifest.json'), JSON.stringify(manifest));
  writeFileSync(join(dir, 'Dockerfile'), dockerfile);
  writeFileSync(join(dir, 'README.md'), '# sample\n');
  writeFileSync(join(dir, 'AGENTS.md'), 'x'.repeat(300));
  writeFileSync(join(dir, 'CLAUDE.md'), '@AGENTS.md\n');
  return dir;
}

describe('checkManifest', () => {
  it('passes a good folder and warns about privileged intents', () => {
    const ctx = new CheckContext();
    const loaded = checkManifest(botFolder('sample', goodManifest()), validators, ctx);
    expect(ctx.failures).toEqual([]);
    expect(loaded?.id).toBe('sample');
    expect(ctx.warnings.join()).toContain('MessageContent');
  });

  it('fails on folder mismatch, missing label and inconsistent guildOverrides', () => {
    const ctx = new CheckContext();
    const manifest = goodManifest('other');
    (manifest['capabilities'] as { guildOverrides: boolean }).guildOverrides = false;
    checkManifest(botFolder('sample', manifest, 'FROM scratch\n'), validators, ctx);
    expect(ctx.failures.join('\n')).toMatch(/does not match folder/);
    expect(ctx.failures.join('\n')).toMatch(/LABEL platform\.bot\.id/);
    expect(ctx.failures.join('\n')).toMatch(/guildOverrides/);
  });

  it('reports invalid JSON and schema violations', () => {
    const dir = botFolder('sample', goodManifest());
    writeFileSync(join(dir, 'bot.manifest.json'), '{oops');
    const ctx = new CheckContext();
    expect(checkManifest(dir, validators, ctx)).toBeNull();
    expect(ctx.failures[0]).toMatch(/not valid JSON/);

    const ctx2 = new CheckContext();
    checkManifest(
      botFolder('sample', { ...goodManifest(), contractVersion: '9' }),
      validators,
      ctx2,
    );
    expect(ctx2.failures.join('\n')).toMatch(/contractVersion/);
  });
});

describe('checkConfigSchemaRules', () => {
  function violations(schema: Record<string, unknown>): string[] {
    const ctx = new CheckContext();
    checkConfigSchemaRules(schema, ctx);
    return ctx.failures;
  }

  it('accepts the documented example shape', () => {
    expect(
      violations({
        type: 'object',
        additionalProperties: false,
        properties: {
          mapPool: {
            'x-scope': 'global',
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['slug'],
              properties: { slug: { type: 'string' }, thumbUrl: { type: 'string', format: 'uri' } },
            },
            default: [],
          },
          announceChannelId: {
            'x-scope': 'guild',
            type: ['string', 'null'],
            default: null,
            'x-ui': { widget: 'channel' },
          },
        },
      }),
    ).toEqual([]);
  });

  it('rejects secrets, missing scope or default, bad widgets and deep nesting', () => {
    const out = violations({
      type: 'object',
      additionalProperties: true,
      properties: {
        apiKey: { 'x-scope': 'global', type: 'string', default: '' },
        pin: { 'x-scope': 'global', type: 'string', format: 'password', default: '' },
        noScope: { type: 'string', default: '' },
        noDefault: { 'x-scope': 'global', type: 'string' },
        ui: { 'x-scope': 'global', type: 'string', default: '', 'x-ui': { widget: 'slider' } },
        deep: {
          'x-scope': 'global',
          type: 'object',
          default: {},
          properties: {
            a: {
              type: 'object',
              default: {},
              properties: {
                b: {
                  type: 'object',
                  default: {},
                  properties: {
                    c: {
                      type: 'object',
                      default: {},
                      properties: { d: { type: 'string', default: '' } },
                    },
                  },
                },
              },
            },
          },
        },
      },
    }).join('\n');
    expect(out).toMatch(/additionalProperties must be false/);
    expect(out).toMatch(/apiKey looks like a secret/);
    expect(out).toMatch(/format "password"/);
    expect(out).toMatch(/noScope must have x-scope/);
    expect(out).toMatch(/noDefault must have a default/);
    expect(out).toMatch(/widget must be one of/);
    expect(out).toMatch(/deeper than 3 levels/);
  });

  it('rejects schemas that do not compile', () => {
    expect(
      violations({
        type: 'object',
        additionalProperties: false,
        properties: { a: { 'x-scope': 'global', type: 'strin', default: '' } },
      }).join('\n'),
    ).toMatch(/does not compile/);
  });
});

describe('checkFolderShape', () => {
  it('requires every file and folder and an import-only CLAUDE.md', () => {
    const dir = botFolder('sample', goodManifest());
    const ok = new CheckContext();
    checkFolderShape(dir, ok);
    expect(ok.failures).toEqual([]);

    writeFileSync(join(dir, 'CLAUDE.md'), '@AGENTS.md\n\nAlso read this.\n');
    writeFileSync(join(dir, 'AGENTS.md'), 'short');
    const bad = new CheckContext();
    checkFolderShape(dir, bad);
    expect(bad.failures.join('\n')).toMatch(/CLAUDE\.md must contain only/);
    expect(bad.failures.join('\n')).toMatch(/AGENTS\.md must have real content/);

    const empty = new CheckContext();
    checkFolderShape(mkdtempSync(join(tmpdir(), 'empty-')), empty);
    expect(empty.failures).toHaveLength(8);
  });
});
