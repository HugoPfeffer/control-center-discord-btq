/**
 * The onConfigChange wiring for test runs (R1), driven through a real ConfigStore with bebu's
 * manifest schema. The store applies the startup document before the listener exists, as
 * src/bot.ts does (apply at startup, onChange registered after), so "startup never fires" is
 * pinned to the SDK ordering the bot relies on.
 */
import { describe, expect, it } from 'vitest';
import { ConfigStore, loadManifest, type ConfigPayload } from '@platform/sdk';
import type { BotConfig } from '../src/config.generated.js';
import { startTestRuns, type RunRequest } from '../src/fechando/routine.js';

const MANIFEST_URL = new URL('../bot.manifest.json', import.meta.url);
const G1 = '100000000000000001';
const NOW = new Date('2026-12-03T12:00:00Z');

function payload(version: number, testRun: number): ConfigPayload {
  return { version, global: {}, guilds: { [G1]: { fechandoBarTestRun: testRun } } };
}

/** A store on bebu's schema, with the startup document applied before any listener exists. */
async function startedStore(startupRun: number): Promise<ConfigStore<BotConfig>> {
  const manifest = await loadManifest(MANIFEST_URL);
  const store = new ConfigStore<BotConfig>(manifest.configSchema);
  await push(store, payload(5, startupRun));
  return store;
}

async function push(store: ConfigStore<BotConfig>, body: ConfigPayload): Promise<void> {
  const result = store.validate(body);
  if (!result.ok) throw new Error(`fixture invalid: ${JSON.stringify(result.reasons)}`);
  await store.apply(result.payload);
}

/** Registers the bot's handler the way src/index.ts does, and records the runs it starts. */
function listen(store: ConfigStore<BotConfig>): [string, RunRequest][] {
  const starts: [string, RunRequest][] = [];
  store.onChange((previous, next) => {
    startTestRuns(previous, next, [G1], {
      timezone: () => 'America/Sao_Paulo',
      now: () => NOW,
      start: (guildId, request) => {
        starts.push([guildId, request]);
      },
    });
  });
  return starts;
}

describe('test-run wiring through the config store (R1)', () => {
  it('startup never fires, even when the startup value differs from the default', async () => {
    const store = await startedStore(5);
    const starts = listen(store);
    expect(starts).toEqual([]);
  });

  it('a later push with the same value never fires, and a higher version alone does not either', async () => {
    const store = await startedStore(5);
    const starts = listen(store);
    await push(store, payload(6, 5));
    await push(store, payload(7, 5));
    expect(starts).toEqual([]);
  });

  it('a degraded startup (schema defaults) does not fire on the first live push, only on the next change', async () => {
    const manifest = await loadManifest(MANIFEST_URL);
    const store = new ConfigStore<BotConfig>(manifest.configSchema);
    const starts = listen(store);
    await push(store, payload(9, 5));
    expect(starts).toEqual([]);
    await push(store, payload(10, 6));
    expect(starts).toEqual([[G1, { mode: 'test', date: '2026-12-03' }]]);
  });

  it('a changed value fires once for that guild, on the date it is in the guild timezone', async () => {
    const store = await startedStore(5);
    const starts = listen(store);
    await push(store, payload(8, 6));
    expect(starts).toEqual([[G1, { mode: 'test', date: '2026-12-03' }]]);
  });
});
