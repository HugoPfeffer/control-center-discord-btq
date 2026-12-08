import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SchemaForm } from './SchemaForm';
import { defaultFor } from './model';
import type { ConfigSchema } from './types';

interface Target {
  id: string;
  schema: ConfigSchema;
}

type Doc = Record<string, unknown>;

const fixturePath = join(
  dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'cs2-tracker.schema.json',
);
const botsDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'bots');
const demoManifest = join(botsDir, '..', 'tools', 'dev-stack', 'demo-bot', 'bot.manifest.json');

function loadTargets(): Target[] {
  const targets: Target[] = [];
  if (existsSync(botsDir)) {
    for (const entry of readdirSync(botsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) {
        continue;
      }
      const manifest = join(botsDir, entry.name, 'bot.manifest.json');
      if (!existsSync(manifest)) {
        continue;
      }
      const parsed = JSON.parse(readFileSync(manifest, 'utf8')) as { configSchema: ConfigSchema };
      targets.push({ id: entry.name, schema: parsed.configSchema });
    }
  }
  if (targets.length === 0) {
    throw new Error('no bots/<id>/bot.manifest.json found');
  }
  // The dev stack's demo bot is a real manifest too, with every widget in use.
  if (existsSync(demoManifest)) {
    const parsed = JSON.parse(readFileSync(demoManifest, 'utf8')) as { configSchema: ConfigSchema };
    targets.push({ id: 'demo-tracker', schema: parsed.configSchema });
  }
  const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as ConfigSchema;
  targets.push({ id: 'cs2-tracker', schema: fixture });
  return targets;
}

/** Each top-level property's default. Guild mode keeps only the guild-scoped ones. */
function documentFor(schema: ConfigSchema, mode: 'global' | 'guild'): Doc {
  const doc: Doc = {};
  for (const [name, prop] of Object.entries(schema.properties ?? {})) {
    if (mode === 'global' || prop['x-scope'] === 'guild') {
      doc[name] = defaultFor(prop);
    }
  }
  return doc;
}

const targets = loadTargets();

describe('every bot config schema renders', () => {
  for (const target of targets) {
    for (const mode of ['global', 'guild'] as const) {
      it(`${target.id} in ${mode} mode`, () => {
        const { container } = render(
          <SchemaForm
            schema={target.schema}
            mode={mode}
            value={documentFor(target.schema, mode)}
            inherited={documentFor(target.schema, 'global')}
            onChange={() => undefined}
          />,
        );
        expect(container.querySelector('[data-fallback]')).toBeNull();
        expect(container.querySelector('textarea[data-json]')).toBeNull();
        expect(container.innerHTML).toMatchSnapshot(`${target.id}-${mode}`);
      });
    }
  }
});
