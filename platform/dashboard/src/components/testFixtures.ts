import type { Bot, HealthSample, Me, PlatformEvent } from '../api/types';

/** A running, healthy, configured bot. Override any field. */
export function makeBot(overrides: Partial<Bot> = {}): Bot {
  return {
    id: 'hello',
    name: 'Hello Bot',
    description: null,
    version: '1.2.0',
    state: 'running',
    desiredState: 'running',
    container: { id: 'abc123', state: 'running', image: 'hello:1.2.0', startedAt: null },
    health: {
      status: 'ok',
      checkedAt: '2026-12-09T12:00:00.000Z',
      configVersion: 1,
      payload: {},
    },
    config: {
      storedVersion: 1,
      pushedVersion: 1,
      appliedVersion: 1,
      stale: false,
      lastError: null,
    },
    intents: [],
    capabilities: {},
    guildCount: 2,
    manifest: null,
    ...overrides,
  };
}

export function makeUser(): Me {
  return { discordUserId: '42', username: 'hugo', expiresAt: '2026-12-10T00:00:00.000Z' };
}

export function makeSample(latencyMs: number | null, checkedAt: string): HealthSample {
  return {
    checkedAt,
    status: 'ok',
    configVersion: 1,
    payload: latencyMs === null ? {} : { discord: { connected: true, latencyMs, guildCount: 2 } },
  };
}

export function makeEvent(kind: string, payload: PlatformEvent['payload'] = null): PlatformEvent {
  return { id: 1, botId: 'hello', kind, payload, occurredAt: '2026-12-09T12:00:00.000Z' };
}
