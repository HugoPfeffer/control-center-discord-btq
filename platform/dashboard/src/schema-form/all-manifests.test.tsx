import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SchemaForm } from './SchemaForm';
import { defaultFor } from './model';
import type { ConfigSchema, SchemaFormProps } from './types';

interface Target {
  id: string;
  schema: ConfigSchema;
}

type Doc = Record<string, unknown>;

/** global: the full document. guild-overridden: some overrides. guild-inherited: none. */
const VARIANTS = ['global', 'guild-overridden', 'guild-inherited'] as const;
type Variant = (typeof VARIANTS)[number];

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

function formPropsFor(
  schema: ConfigSchema,
  variant: Variant,
): Pick<SchemaFormProps, 'mode' | 'value' | 'inherited'> {
  const globals = documentFor(schema, 'global');
  switch (variant) {
    case 'global':
      return { mode: 'global', value: globals };
    case 'guild-overridden':
      return { mode: 'guild', value: documentFor(schema, 'guild'), inherited: globals };
    case 'guild-inherited':
      return { mode: 'guild', value: {}, inherited: globals };
  }
}

const targets = loadTargets();

describe('every bot config schema renders', () => {
  // The embed preview shows "Today at HH:MM"; pin the clock so the snapshot does not change by the minute.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 0, 1, 9, 41));
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  for (const target of targets) {
    for (const variant of VARIANTS) {
      it(`${target.id} in ${variant}`, () => {
        const { container } = render(
          <SchemaForm
            schema={target.schema}
            onChange={() => undefined}
            {...formPropsFor(target.schema, variant)}
          />,
        );
        expect(container.querySelector('[data-fallback]')).toBeNull();
        for (const textarea of container.querySelectorAll('textarea')) {
          expect(textarea).toHaveAttribute('data-widget', 'textarea');
        }
        // React's useId prefix is a counter shared by every render in the file, so it shifts when
        // a bot is added. Normalize it: the snapshot is about the markup, not the counter.
        const markup = container.innerHTML.replace(/_r_[0-9a-z]+_/g, '_r_');
        expect(markup).toMatchSnapshot(`${target.id}-${variant}`);
      });
    }
  }
});
