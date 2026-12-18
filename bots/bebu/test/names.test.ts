import { describe, expect, it } from 'vitest';
import { resolveNames, type GuildLike, NAME_OPTIONS } from '../src/names.js';

const FAST = { perMemberMs: 50, totalMs: 500, concurrency: 4 };

const never = <T>(): Promise<T> => new Promise<T>(() => undefined);
/** Member entries with these values stand for a lookup that never answers, and one that throws. */
const TIMEOUT = '<timeout>';
const THROW = '<throw>';

/** A guild whose member and user lookups are given per id. Unknown ids reject like Discord's 10007 / 10013. */
function fakeGuild(opts: {
  members?: Record<string, string>;
  users?: Record<string, string>;
  onMemberFetch?: (id: string) => void;
}): { guild: GuildLike; memberCalls: string[]; userCalls: string[] } {
  const memberCalls: string[] = [];
  const userCalls: string[] = [];
  const guild: GuildLike = {
    members: {
      fetch(query) {
        memberCalls.push(query.user);
        opts.onMemberFetch?.(query.user);
        const entry = opts.members?.[query.user];
        if (entry === TIMEOUT) return never();
        if (entry === THROW) throw new Error('boom');
        if (entry === undefined)
          return Promise.reject(Object.assign(new Error('Unknown Member'), { code: 10007 }));
        return Promise.resolve({ displayName: entry });
      },
    },
    client: {
      users: {
        fetch(id) {
          userCalls.push(id);
          const name = opts.users?.[id];
          if (name === undefined)
            return Promise.reject(Object.assign(new Error('Unknown User'), { code: 10013 }));
          return Promise.resolve({ username: name, globalName: null });
        },
      },
    },
  };
  return { guild, memberCalls, userCalls };
}

describe('resolveNames', () => {
  it('uses the display name of a member still in the guild', async () => {
    const { guild, userCalls } = fakeGuild({ members: { u1: 'Ana Ribeiro' } });
    const names = await resolveNames(guild, ['u1'], FAST);
    expect(names.get('u1')).toBe('Ana Ribeiro');
    expect(userCalls).toEqual([]);
  });

  it('gives EX-MEMBRO for a user who has left but still exists', async () => {
    const { guild } = fakeGuild({ users: { u2: 'antigo' } });
    const names = await resolveNames(guild, ['u2'], FAST);
    expect(names.get('u2')).toBe('EX-MEMBRO');
  });

  it('gives MEMBRO when neither the member nor the user can be found', async () => {
    const { guild } = fakeGuild({});
    const names = await resolveNames(guild, ['u3'], FAST);
    expect(names.get('u3')).toBe('MEMBRO');
  });

  it('gives MEMBRO when a member lookup times out, without asking for the user', async () => {
    const { guild, userCalls } = fakeGuild({ members: { u4: TIMEOUT } });
    const names = await resolveNames(guild, ['u4'], FAST);
    expect(names.get('u4')).toBe('MEMBRO');
    expect(userCalls).toEqual([]);
  });

  it('gives MEMBRO when a lookup throws synchronously, and never rejects', async () => {
    const { guild } = fakeGuild({ members: { u5: THROW } });
    const names = await resolveNames(guild, ['u5'], FAST);
    expect(names.get('u5')).toBe('MEMBRO');
  });

  it('looks each distinct id up once', async () => {
    const { guild, memberCalls } = fakeGuild({ members: { u6: 'Bia' } });
    const names = await resolveNames(guild, ['u6', 'u6', 'u6'], FAST);
    expect(memberCalls).toEqual(['u6']);
    expect(names.size).toBe(1);
  });

  it('never runs more lookups at once than the concurrency allows', async () => {
    let inFlight = 0;
    let peak = 0;
    const guild: GuildLike = {
      members: {
        fetch(query) {
          inFlight += 1;
          peak = Math.max(peak, inFlight);
          return new Promise((resolve) => {
            setTimeout(() => {
              inFlight -= 1;
              resolve({ displayName: `n${query.user}` });
            }, 5);
          });
        },
      },
      client: { users: { fetch: () => never() } },
    };
    const ids = Array.from({ length: 9 }, (_, i) => `id${String(i)}`);
    const names = await resolveNames(guild, ids, {
      perMemberMs: 100,
      totalMs: 1000,
      concurrency: 4,
    });
    expect(peak).toBeLessThanOrEqual(4);
    expect(peak).toBeGreaterThan(1);
    expect(names.size).toBe(9);
  });

  it('gives MEMBRO to the rows the total budget does not reach, and returns in time', async () => {
    const started = Date.now();
    const guild: GuildLike = {
      members: { fetch: () => never() },
      client: { users: { fetch: () => never() } },
    };
    const names = await resolveNames(guild, ['a', 'b', 'c', 'd', 'e', 'f'], {
      perMemberMs: 10_000,
      totalMs: 60,
      concurrency: 2,
    });
    expect(Date.now() - started).toBeLessThan(1000);
    expect([...names.values()].every((name) => name === 'MEMBRO')).toBe(true);
    expect(names.size).toBe(6);
  });

  it('gives MEMBRO for every row when there is no cached guild, with no lookups', async () => {
    const names = await resolveNames(null, ['x', 'y'], FAST);
    expect(names.get('x')).toBe('MEMBRO');
    expect(names.get('y')).toBe('MEMBRO');
  });

  it('keeps the documented limits', () => {
    expect(NAME_OPTIONS).toEqual({ perMemberMs: 1500, totalMs: 5000, concurrency: 4 });
  });
});

describe('resolveNames: only Unknown Member means the member left', () => {
  it('gives MEMBRO, not EX-MEMBRO, when the member lookup fails with a 5xx', async () => {
    const userCalls: string[] = [];
    const guild: GuildLike = {
      members: {
        fetch: () => Promise.reject(Object.assign(new Error('server error'), { code: 500 })),
      },
      client: {
        users: {
          fetch: (id) => {
            userCalls.push(id);
            return Promise.resolve({ username: 'antigo', globalName: null });
          },
        },
      },
    };
    const names = await resolveNames(guild, ['u7'], FAST);
    expect(names.get('u7')).toBe('MEMBRO');
    expect(userCalls).toEqual([]);
  });

  it('gives MEMBRO for a rate limit or an error without a code, without asserting departure', async () => {
    const userCalls: string[] = [];
    const guild: GuildLike = {
      members: {
        fetch: (query) =>
          query.user === 'rl'
            ? Promise.reject(Object.assign(new Error('rate limited'), { status: 429 }))
            : Promise.reject(new Error('socket hang up')),
      },
      client: {
        users: {
          fetch: (id) => {
            userCalls.push(id);
            return Promise.resolve({ username: 'x', globalName: null });
          },
        },
      },
    };
    const names = await resolveNames(guild, ['rl', 'net'], FAST);
    expect(names.get('rl')).toBe('MEMBRO');
    expect(names.get('net')).toBe('MEMBRO');
    expect(userCalls).toEqual([]);
  });

  it('gives EX-MEMBRO only for code 10007 with the user still existing', async () => {
    const { guild } = fakeGuild({ users: { u8: 'antigo' } });
    const names = await resolveNames(guild, ['u8'], FAST);
    expect(names.get('u8')).toBe('EX-MEMBRO');
  });
});
