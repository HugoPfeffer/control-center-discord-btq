import { describe, expect, it, vi } from 'vitest';
import { ConfigStore } from './config.js';
import { sampleSchema } from './fixtures.test-helper.js';

interface Sample {
  greeting: string;
  mapPool: { slug: string; name: string; thumbUrl?: string }[];
  announceChannelId: string | null;
  mode: 'quiet' | 'loud';
}

const GUILD = '123456789012345678';

function validPayload(version = 1) {
  return {
    version,
    global: {
      greeting: 'Hi',
      mapPool: [{ slug: 'inferno', name: 'Inferno' }],
      announceChannelId: null,
      mode: 'loud',
    },
    guilds: { [GUILD]: { greeting: 'Oi' } },
  };
}

describe('ConfigStore', () => {
  it('starts on schema defaults with a null version', () => {
    const store = new ConfigStore<Sample>(sampleSchema);
    expect(store.version).toBeNull();
    expect(store.global).toEqual({
      greeting: 'Hello',
      mapPool: [{ slug: 'mirage', name: 'Mirage' }],
      announceChannelId: null,
      mode: 'quiet',
    });
    expect(store.forGuild(GUILD)).toEqual(store.global);
    expect(store.forGuild(null)).toBe(store.global);
  });

  it('accepts a valid payload and resolves guild overrides at the top level', async () => {
    const store = new ConfigStore<Sample>(sampleSchema);
    const result = store.validate(validPayload());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    await store.apply(result.payload);
    expect(store.version).toBe(1);
    expect(store.global.greeting).toBe('Hi');
    expect(store.forGuild(GUILD).greeting).toBe('Oi');
    expect(store.forGuild(GUILD).mode).toBe('loud');
    expect(store.forGuild('999999999999999999').greeting).toBe('Hi');
  });

  it('fills missing global values with defaults', () => {
    const store = new ConfigStore<Sample>(sampleSchema);
    const result = store.validate({ version: 1, global: { greeting: 'Yo' }, guilds: {} });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.payload.global).toMatchObject({ greeting: 'Yo', mode: 'quiet' });
  });

  it('rejects with JSON pointers and leaves state unchanged', () => {
    const store = new ConfigStore<Sample>(sampleSchema);
    const result = store.validate({
      version: 1,
      global: { greeting: '', mapPool: [], mode: 'medium', extra: 1 },
      guilds: { [GUILD]: { mapPool: [] }, notASnowflake: {} },
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const paths = result.reasons.map((r) => r.path);
    expect(paths).toContain('/global/greeting');
    expect(paths).toContain('/global/mapPool');
    expect(paths).toContain('/global/mode');
    expect(paths).toContain('/global');
    expect(paths).toContain(`/guilds/${GUILD}`);
    expect(paths).toContain('/guilds/notASnowflake');
    expect(store.version).toBeNull();
  });

  it('rejects malformed envelopes', () => {
    const store = new ConfigStore<Sample>(sampleSchema);
    expect(store.validate(null).ok).toBe(false);
    expect(store.validate([]).ok).toBe(false);
    expect(store.validate({ version: 0, global: {}, guilds: {} }).ok).toBe(false);
    expect(store.validate({ version: 1, global: [], guilds: {} }).ok).toBe(false);
    expect(store.validate({ version: 1, global: {}, guilds: null }).ok).toBe(false);
    expect(store.validate({ version: 1, global: {}, guilds: {}, bogus: 1 }).ok).toBe(false);
  });

  it('rejects a version older than the applied one but accepts the same version', async () => {
    const store = new ConfigStore<Sample>(sampleSchema);
    const v5 = store.validate(validPayload(5));
    if (!v5.ok) throw new Error('fixture invalid');
    await store.apply(v5.payload);
    expect(store.validate(validPayload(4)).ok).toBe(false);
    expect(store.validate(validPayload(5)).ok).toBe(true);
    expect(store.validate(validPayload(6)).ok).toBe(true);
  });

  it('notifies listeners with previous and next snapshots and freezes values', async () => {
    const store = new ConfigStore<Sample>(sampleSchema);
    const listener = vi.fn();
    store.onChange(listener);
    const result = store.validate(validPayload());
    if (!result.ok) throw new Error('fixture invalid');
    await store.apply(result.payload);
    expect(listener).toHaveBeenCalledOnce();
    const [previous, next] = listener.mock.calls[0] as [{ version: null }, { version: number }];
    expect(previous.version).toBeNull();
    expect(next.version).toBe(1);
    expect(Object.isFrozen(store.global)).toBe(true);
    expect(Object.isFrozen(store.global.mapPool)).toBe(true);
  });

  it('knows which properties are guild scoped', () => {
    const store = new ConfigStore<Sample>(sampleSchema);
    expect(store.isGuildScoped('greeting')).toBe(true);
    expect(store.isGuildScoped('mapPool')).toBe(false);
  });
});
