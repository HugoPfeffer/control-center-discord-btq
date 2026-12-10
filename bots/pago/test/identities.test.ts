import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Avatars } from '../src/avatars.js';
import { defaultAvatarUrl } from '../src/avatars.js';
import {
  callerIdentity,
  defaultAvatarIndex,
  isDiscordError,
  resolveIdentities,
  type CallerInteraction,
  type IdentitySource,
  type MemberLike,
  type UserLike,
} from '../src/identities.js';
import type { Identity } from '../src/profile.js';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const AVATARS: Avatars = {
  get: (url) => Promise.resolve(url.includes('no-picture') ? null : PNG),
};
const CONFIG = { concurrency: 4, budgetMs: 60_000, avatars: AVATARS };

const memberAvatar = (id: string): string => `https://cdn.discordapp.com/avatars/${id}/a.png`;

function member(id: string, displayName: string, username: string): MemberLike {
  return {
    displayName,
    user: { id, username },
    displayAvatarURL: () => memberAvatar(id),
  };
}

function user(id: string, username: string, globalName: string | null): UserLike {
  return {
    id,
    username,
    globalName,
    displayAvatarURL: () => memberAvatar(id),
  };
}

const discordError = (code: number): Error & { code: number } =>
  Object.assign(new Error(`discord ${String(code)}`), { code });

/** A guild source whose lookups are the given functions. */
function guild(
  members: (id: string) => Promise<MemberLike>,
  users: (id: string) => Promise<UserLike> = () => Promise.reject(new Error('no user')),
): IdentitySource {
  return {
    kind: 'guild',
    guildId: 'g1',
    members: { fetch: ({ user: id }) => members(id) },
    users: { fetch: (id) => users(id) },
  };
}

const row = (identities: Map<string, Identity>, id: string): Identity => {
  const found = identities.get(id);
  if (found === undefined) throw new Error(`no identity for ${id}`);
  return found;
};

afterEach(() => {
  vi.useRealTimers();
});

describe('defaultAvatarIndex and defaultAvatarUrl', () => {
  it('uses the snowflake timestamp bits, for ids above 2^53', () => {
    // 1234567890123456789 is past Number.MAX_SAFE_INTEGER, so the shift must stay in BigInt.
    expect(defaultAvatarIndex('1234567890123456789')).toBe(1);
    expect(defaultAvatarIndex('175928847299117063')).toBe(2);
  });

  it('builds the CDN URL from that index', () => {
    expect(defaultAvatarUrl('175928847299117063')).toBe(
      'https://cdn.discordapp.com/embed/avatars/2.png',
    );
  });
});

describe('isDiscordError', () => {
  it('matches a numeric code only', () => {
    expect(isDiscordError({ code: 10007 }, 10007)).toBe(true);
    expect(isDiscordError({ code: 10013 }, 10007)).toBe(false);
    expect(isDiscordError({ code: '10007' }, 10007)).toBe(false);
    expect(isDiscordError(discordError(10007), 10007)).toBe(true);
  });

  it('is false for anything that is not an object with a code', () => {
    expect(isDiscordError(null, 10007)).toBe(false);
    expect(isDiscordError(undefined, 10007)).toBe(false);
    expect(isDiscordError('10007', 10007)).toBe(false);
    expect(isDiscordError(new Error('plain'), 10007)).toBe(false);
  });
});

describe('resolveIdentities', () => {
  it('draws a member found through the guild with the display name and the picture', async () => {
    const identities = await resolveIdentities(
      guild(() => Promise.resolve(member('1', 'Ana Silva', 'ana'))),
      ['1'],
      { ...CONFIG, shared: new Map() },
    );
    expect(row(identities, '1')).toEqual({
      name: 'Ana Silva',
      avatar: PNG,
      avatarKey: memberAvatar('1'),
    });
  });

  it('a departed member (10007) takes the global name and the default avatar', async () => {
    const identities = await resolveIdentities(
      guild(
        () => Promise.reject(discordError(10007)),
        () => Promise.resolve(user('175928847299117063', 'ana_user', 'Ana Global')),
      ),
      ['175928847299117063'],
      { ...CONFIG, shared: new Map() },
    );
    expect(row(identities, '175928847299117063')).toEqual({
      name: 'Ana Global',
      avatar: PNG,
      avatarKey: 'https://cdn.discordapp.com/embed/avatars/2.png',
      fallback: 'left',
    });
  });

  it('a departed member with no global name takes the username', async () => {
    const identities = await resolveIdentities(
      guild(
        () => Promise.reject(discordError(10007)),
        () => Promise.resolve(user('1', 'ana_user', null)),
      ),
      ['1'],
      { ...CONFIG, shared: new Map() },
    );
    expect(row(identities, '1').name).toBe('ana_user');
    expect(row(identities, '1').fallback).toBe('left');
  });

  it('10013 on the user lookup draws EX-MEMBRO with the default avatar', async () => {
    const identities = await resolveIdentities(
      guild(
        () => Promise.reject(discordError(10007)),
        () => Promise.reject(discordError(10013)),
      ),
      ['1'],
      { ...CONFIG, shared: new Map() },
    );
    expect(row(identities, '1')).toEqual({
      name: 'EX-MEMBRO',
      avatar: PNG,
      avatarKey: defaultAvatarUrl('1'),
      fallback: 'unknown-user',
    });
  });

  it('a timed-out member lookup draws MEMBRO with the initial avatar and never reads the user', async () => {
    vi.useFakeTimers();
    const users = vi.fn((): Promise<UserLike> => Promise.resolve(user('1', 'x', null)));
    const pending = resolveIdentities(
      guild(() => new Promise<MemberLike>(() => undefined), users),
      ['1'],
      { ...CONFIG, shared: new Map() },
    );
    await vi.advanceTimersByTimeAsync(2_000);
    const identities = await pending;
    expect(row(identities, '1')).toEqual({
      name: 'MEMBRO',
      avatar: null,
      avatarKey: 'initial',
      fallback: 'timeout',
    });
    expect(users).not.toHaveBeenCalled();
  });

  it('another error on the member lookup draws MEMBRO with the initial avatar', async () => {
    const identities = await resolveIdentities(
      guild(() => Promise.reject(discordError(50001))),
      ['1'],
      { ...CONFIG, shared: new Map() },
    );
    expect(row(identities, '1')).toEqual({
      name: 'MEMBRO',
      avatar: null,
      avatarKey: 'initial',
      fallback: 'error',
    });
  });

  it('a picture that does not load within one fetch falls back to the initial, with no second fetch', async () => {
    const get = vi.fn(() => Promise.resolve(null));
    const identities = await resolveIdentities(
      guild(() =>
        Promise.resolve({
          displayName: 'Bia',
          user: { id: '2', username: 'bia' },
          displayAvatarURL: () => 'https://cdn.discordapp.com/no-picture.png',
        }),
      ),
      ['2'],
      { ...CONFIG, avatars: { get }, shared: new Map() },
    );
    expect(get).toHaveBeenCalledTimes(1);
    expect(row(identities, '2')).toEqual({ name: 'Bia', avatar: null, avatarKey: 'initial' });
  });

  it('without a cached guild, every row is a user lookup with the global name', async () => {
    const users = vi.fn((id: string): Promise<UserLike> =>
      Promise.resolve(user(id, `u${id}`, `Global ${id}`)),
    );
    const source: IdentitySource = { kind: 'client', guildId: 'g1', users: { fetch: users } };
    const identities = await resolveIdentities(source, ['1', '2'], {
      ...CONFIG,
      shared: new Map(),
    });
    expect(row(identities, '1').name).toBe('Global 1');
    expect(row(identities, '2').name).toBe('Global 2');
    expect(users).toHaveBeenCalledTimes(2);
    expect(users).toHaveBeenCalledWith('1', { force: true });
  });

  it('never rejects even when the fetch throws synchronously', async () => {
    const identities = await resolveIdentities(
      guild(() => {
        throw new Error('boom');
      }),
      ['1'],
      { ...CONFIG, shared: new Map() },
    );
    expect(row(identities, '1')).toEqual({
      name: 'MEMBRO',
      avatar: null,
      avatarKey: 'initial',
      fallback: 'error',
    });
  });

  it('never has more than four lookups in flight', async () => {
    let inFlight = 0;
    let peak = 0;
    const source = guild(async (id) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return member(id, `m${id}`, `u${id}`);
    });
    const ids = Array.from({ length: 12 }, (_, i) => String(100 + i));
    const identities = await resolveIdentities(source, ids, { ...CONFIG, shared: new Map() });
    expect(identities.size).toBe(12);
    expect(peak).toBe(4);
  });

  it('a lookup already running for the same member is joined and fetched once', async () => {
    const members = vi.fn(async (id: string) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return member(id, 'Joined', 'joined');
    });
    const shared = new Map<string, Promise<Identity>>();
    const stats = { joined: 0, fallbacks: 0 };
    const [first, second] = await Promise.all([
      resolveIdentities(guild(members), ['7'], { ...CONFIG, shared }),
      resolveIdentities(guild(members), ['7'], { ...CONFIG, shared, stats }),
    ]);
    expect(members).toHaveBeenCalledTimes(1);
    expect(row(first, '7').name).toBe('Joined');
    expect(row(second, '7').name).toBe('Joined');
    expect(stats.joined).toBe(1);
    expect(shared.size).toBe(0);
  });

  it('counts fallbacks in the stats', async () => {
    const stats = { joined: 0, fallbacks: 0 };
    await resolveIdentities(
      guild(() => Promise.reject(discordError(50001))),
      ['1', '2'],
      { ...CONFIG, shared: new Map(), stats },
    );
    expect(stats.fallbacks).toBe(2);
  });

  it('a row not resolved within the budget gets MEMBRO for this caller only', async () => {
    const shared = new Map<string, Promise<Identity>>();
    const identities = await resolveIdentities(
      guild(() => new Promise<MemberLike>(() => undefined)),
      ['1'],
      { concurrency: 4, budgetMs: 50, avatars: AVATARS, shared },
    );
    expect(row(identities, '1')).toEqual({
      name: 'MEMBRO',
      avatar: null,
      avatarKey: 'initial',
      fallback: 'timeout',
    });
  });

  it('a row past the budget gets no lookup of its own', async () => {
    const members = vi.fn(() => new Promise<MemberLike>(() => undefined));
    await resolveIdentities(guild(members), ['1', '2', '3', '4', '5'], {
      concurrency: 1,
      budgetMs: 30,
      avatars: AVATARS,
      shared: new Map(),
    });
    expect(members.mock.calls.length).toBeLessThan(5);
  });

  it('resolves the same id once per call', async () => {
    const members = vi.fn((id: string) => Promise.resolve(member(id, 'X', 'x')));
    const identities = await resolveIdentities(guild(members), ['1', '1', '1'], {
      ...CONFIG,
      shared: new Map(),
    });
    expect(identities.size).toBe(1);
    expect(members).toHaveBeenCalledTimes(1);
  });
});

describe('callerIdentity', () => {
  // A type predicate cannot be written as a plain arrow, hence the casts.
  const cachedCaller = (name: string, username: string, id: string): CallerInteraction => ({
    user: user(id, username, null),
    member: member(id, name, username),
    inCachedGuild: (() => true) as CallerInteraction['inCachedGuild'],
  });

  it('uses the member display name and picture in a cached guild', async () => {
    const identity = await callerIdentity(cachedCaller('Ana Nick', 'ana', '1'), AVATARS, 256);
    expect(identity).toEqual({ name: 'Ana Nick', avatar: PNG, avatarKey: memberAvatar('1') });
  });

  it('uses the global name outside a cached guild', async () => {
    const interaction: CallerInteraction = {
      user: user('1', 'ana', 'Ana Global'),
      member: null,
      inCachedGuild: (() => false) as CallerInteraction['inCachedGuild'],
    };
    const identity = await callerIdentity(interaction, AVATARS, 128);
    expect(identity.name).toBe('Ana Global');
    expect(identity.avatarKey).toBe(memberAvatar('1'));
  });

  it('falls back to the initial after one failed fetch when the picture does not load', async () => {
    const get = vi.fn(() => Promise.resolve(null));
    const none: Avatars = { get };
    const identity = await callerIdentity(cachedCaller('Ana', 'ana', '1'), none, 128);
    expect(get).toHaveBeenCalledTimes(1);
    expect(identity).toEqual({ name: 'Ana', avatar: null, avatarKey: 'initial' });
  });
});
