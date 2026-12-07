import { describe, expect, it } from 'vitest';
import { ProtocolValidators } from './openapi.js';

const v = new ProtocolValidators();

describe('ProtocolValidators', () => {
  it('validates documented shapes from bot.openapi.yaml', () => {
    expect(
      v.problems('Health', {
        status: 'ok',
        uptimeSeconds: 1,
        configVersion: null,
        discord: { connected: true, latencyMs: 12, guildCount: 1 },
        checks: { database: 'ok' },
      }),
    ).toEqual([]);
    expect(v.problems('Health', { status: 'meh', uptimeSeconds: -1 })).not.toEqual([]);
    expect(
      v.problems('GuildList', { guilds: [{ id: '123456789012345678', name: 'x', iconUrl: null }] }),
    ).toEqual([]);
    expect(
      v.problems('GuildList', { guilds: [{ id: 'abc', name: 'x', iconUrl: null }] }),
    ).not.toEqual([]);
    expect(v.problems('ConfigApplied', { appliedVersion: 3 })).toEqual([]);
    expect(
      v.problems('ConfigRejected', { error: 'x', reasons: [{ path: '/a', message: 'b' }] }),
    ).toEqual([]);
    expect(v.problems('ShutdownAccepted', { status: 'stopping' })).toEqual([]);
    expect(v.problems('ShutdownAccepted', { status: 'ok' })).not.toEqual([]);
    expect(v.problems('Error', { error: 'unauthorized' })).toEqual([]);
    expect(v.problems('Error', { error: 'x', extra: 1 })).not.toEqual([]);
  });
});
