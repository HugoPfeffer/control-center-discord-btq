import { describe, expect, it } from 'vitest';
import type { Bot } from '../api/types';
import {
  deliveryBadgeProps,
  deliveryLabel,
  deliveryTone,
  discordLine,
  discordSummary,
  healthChecks,
  isPrivilegedIntent,
  summarizePayload,
} from './botFormat';

function makeBot(overrides: Partial<Bot>): Bot {
  return {
    id: 'hello',
    name: 'Hello Bot',
    description: 'Says hello',
    version: '1.2.0',
    state: 'running',
    desiredState: 'running',
    container: null,
    health: null,
    config: {
      storedVersion: 3,
      pushedVersion: 3,
      appliedVersion: 3,
      stale: false,
      lastError: null,
    },
    intents: [],
    capabilities: {},
    guildCount: null,
    manifest: null,
    ...overrides,
  };
}

describe('isPrivilegedIntent', () => {
  it('is true for the three privileged intents only', () => {
    expect(isPrivilegedIntent('GuildMembers')).toBe(true);
    expect(isPrivilegedIntent('GuildPresences')).toBe(true);
    expect(isPrivilegedIntent('MessageContent')).toBe(true);
    expect(isPrivilegedIntent('Guilds')).toBe(false);
    expect(isPrivilegedIntent('GuildMessages')).toBe(false);
  });
});

describe('deliveryLabel', () => {
  it('says defaults before the first write', () => {
    const bot = makeBot({
      config: {
        storedVersion: 0,
        pushedVersion: null,
        appliedVersion: null,
        stale: false,
        lastError: null,
      },
    });
    expect(deliveryLabel(bot)).toBe('defaults');
  });

  it('says the applied version when the bot is current', () => {
    expect(deliveryLabel(makeBot({}))).toBe('v3 applied');
  });

  it('says stale with both versions when the bot lags', () => {
    const bot = makeBot({
      config: {
        storedVersion: 4,
        pushedVersion: 4,
        appliedVersion: 2,
        stale: true,
        lastError: 'timeout',
      },
    });
    expect(deliveryLabel(bot)).toBe('stale: v2 of v4');
  });

  it('counts a never-applied version as 0 when the push failed', () => {
    const bot = makeBot({
      config: {
        storedVersion: 1,
        pushedVersion: null,
        appliedVersion: null,
        stale: true,
        lastError: 'timeout',
      },
    });
    expect(deliveryLabel(bot)).toBe('stale: v0 of v1');
  });

  it('says pending while a push is in flight, with no error', () => {
    const bot = makeBot({
      config: {
        storedVersion: 4,
        pushedVersion: 4,
        appliedVersion: 3,
        stale: true,
        lastError: null,
      },
    });
    expect(deliveryLabel(bot)).toBe('v4 pending');
  });
});

describe('deliveryBadgeProps', () => {
  it('uses the last error as the title', () => {
    const bot = makeBot({
      config: {
        storedVersion: 4,
        pushedVersion: 4,
        appliedVersion: 2,
        stale: true,
        lastError: 'timeout',
      },
    });
    expect(deliveryBadgeProps(bot)).toEqual({ title: 'timeout' });
  });

  it('has no title when there is no error', () => {
    expect(deliveryBadgeProps(makeBot({}))).toEqual({});
  });

  it('has no title while a push is pending', () => {
    const bot = makeBot({
      config: {
        storedVersion: 4,
        pushedVersion: 4,
        appliedVersion: 3,
        stale: true,
        lastError: null,
      },
    });
    expect(deliveryBadgeProps(bot)).toEqual({});
  });
});

describe('deliveryTone', () => {
  it('is neutral before the first write, good when applied, neutral while pending, warn when failed', () => {
    const config = (
      storedVersion: number,
      stale: boolean,
      lastError: string | null,
    ): Bot['config'] => ({
      storedVersion,
      pushedVersion: null,
      appliedVersion: 1,
      stale,
      lastError,
    });
    expect(deliveryTone(makeBot({ config: config(0, false, null) }))).toBe('neutral');
    expect(deliveryTone(makeBot({ config: config(3, false, null) }))).toBe('good');
    expect(deliveryTone(makeBot({ config: config(3, true, null) }))).toBe('neutral');
    expect(deliveryTone(makeBot({ config: config(3, true, 'timeout') }))).toBe('warn');
  });
});

describe('summarizePayload', () => {
  it('renders nothing for null and undefined', () => {
    expect(summarizePayload(null)).toBe('');
    expect(summarizePayload(undefined)).toBe('');
  });

  it('renders compact JSON', () => {
    expect(summarizePayload({ a: 1, b: ['x'] })).toBe('{"a":1,"b":["x"]}');
  });

  it('truncates to 160 characters with an ellipsis', () => {
    const long = { text: 'x'.repeat(300) };
    const summary = summarizePayload(long);
    expect(summary).toHaveLength(160);
    expect(summary.endsWith('…')).toBe(true);
  });
});

describe('healthChecks', () => {
  it('returns the named checks as pairs', () => {
    expect(healthChecks({ checks: { config: 'ok', database: 'fail' } })).toEqual([
      ['config', 'ok'],
      ['database', 'fail'],
    ]);
  });

  it('returns nothing when the payload has no checks', () => {
    expect(healthChecks({})).toEqual([]);
    expect(healthChecks(null)).toEqual([]);
    expect(healthChecks({ checks: 'nope' })).toEqual([]);
  });
});

describe('discordSummary and discordLine', () => {
  it('reads a connected payload', () => {
    const payload = { discord: { connected: true, latencyMs: 42, guildCount: 2 } };
    expect(discordSummary(payload)).toEqual({ connected: true, guildCount: 2, latencyMs: 42 });
    expect(discordLine(payload)).toBe('connected, 2 guilds, latency 42 ms');
  });

  it('says not connected when the gateway is down or absent', () => {
    expect(discordLine({ discord: { connected: false, latencyMs: null, guildCount: 0 } })).toBe(
      'not connected',
    );
    expect(discordLine({})).toBe('not connected');
  });

  it('marks a missing latency as unknown', () => {
    expect(discordLine({ discord: { connected: true, latencyMs: null, guildCount: 1 } })).toBe(
      'connected, 1 guilds, latency unknown',
    );
  });
});
