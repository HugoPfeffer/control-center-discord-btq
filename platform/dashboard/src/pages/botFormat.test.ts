import { describe, expect, it } from 'vitest';
import type { Bot, HealthSummary } from '../api/types';
import {
  bucketsFor,
  deliveryBadgeProps,
  deliveryLabel,
  deliveryShortLabel,
  deliveryTone,
  discordLine,
  discordSummary,
  healthChecks,
  healthOkShare,
  isPrivilegedIntent,
  okShareTone,
  pluralize,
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

describe('pluralize', () => {
  it('adds an s unless the count is one', () => {
    expect(pluralize(1, 'problem')).toBe('1 problem');
    expect(pluralize(0, 'bot')).toBe('0 bots');
    expect(pluralize(3, 'guild')).toBe('3 guilds');
  });

  it('takes an explicit plural for words that do not add a plain s', () => {
    expect(pluralize(1, 'push', 'pushes')).toBe('1 push');
    expect(pluralize(2, 'push', 'pushes')).toBe('2 pushes');
    expect(pluralize(0, 'push', 'pushes')).toBe('0 pushes');
  });
});

describe('deliveryShortLabel', () => {
  it('says "not applied" for a refused push and keeps the other labels', () => {
    const refused = makeBot({
      config: {
        storedVersion: 4,
        pushedVersion: 4,
        appliedVersion: 2,
        stale: true,
        lastError: 'x',
      },
    });
    expect(deliveryShortLabel(refused)).toBe('v4 not applied');
    expect(deliveryShortLabel(makeBot({}))).toBe('v3 applied');
    const pending = makeBot({
      config: {
        storedVersion: 4,
        pushedVersion: 4,
        appliedVersion: 3,
        stale: true,
        lastError: null,
      },
    });
    expect(deliveryShortLabel(pending)).toBe('v4 pending');
    expect(
      deliveryShortLabel(
        makeBot({
          config: {
            storedVersion: 0,
            pushedVersion: null,
            appliedVersion: null,
            stale: false,
            lastError: null,
          },
        }),
      ),
    ).toBe('defaults');
  });
});

describe('healthOkShare and okShareTone', () => {
  const summary: HealthSummary = {
    from: '2026-12-08T12:00:00.000Z',
    bucketMinutes: 15,
    bots: [
      { id: 'a', buckets: ['ok', 'ok', null, 'degraded'] },
      { id: 'b', buckets: [null, 'ok', 'unreachable', 'ok'] },
    ],
  };

  it('counts ok over the buckets that have data, across bots', () => {
    expect(healthOkShare(summary)).toEqual({ ok: 4, total: 6, percent: (4 / 6) * 100 });
  });

  it('has no percent without a summary or without any data', () => {
    expect(healthOkShare(undefined)).toEqual({ ok: 0, total: 0, percent: null });
    expect(
      healthOkShare({ ...summary, bots: [{ id: 'a', buckets: [null, null] }] }).percent,
    ).toBeNull();
  });

  it('tones the share at 99 and 90 per cent', () => {
    expect(okShareTone(null)).toBe('neutral');
    expect(okShareTone(99)).toBe('good');
    expect(okShareTone(98.9)).toBe('warn');
    expect(okShareTone(90)).toBe('warn');
    expect(okShareTone(89.9)).toBe('bad');
    expect(okShareTone(98.57)).toBe('warn');
    expect(okShareTone(98.99)).toBe('warn');
  });
});

describe('bucketsFor', () => {
  it('returns the buckets of one listed bot, or undefined', () => {
    const summary: HealthSummary = {
      from: '2026-12-08T12:00:00.000Z',
      bucketMinutes: 15,
      bots: [{ id: 'a', buckets: ['ok'] }],
    };
    expect(bucketsFor(summary, 'a')).toEqual(['ok']);
    expect(bucketsFor(summary, 'b')).toBeUndefined();
    expect(bucketsFor(undefined, 'a')).toBeUndefined();
  });
});
