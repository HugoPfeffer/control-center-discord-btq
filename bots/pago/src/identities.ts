/**
 * Names and avatars for the images (docs/14-pago-images-plan.md sections 1.4,
 * 2.5 and 5.2 step 10, D-49 (18)). Every row ends in an Identity: a failed or
 * slow lookup falls back on its own row, so resolveIdentities never rejects.
 *
 * Structural types only, no discord.js import (pago invariant 28). Discord
 * errors are matched by their numeric code.
 */
import type { Avatars } from './avatars.js';
// avatars.ts imports defaultAvatarIndex from here as a value; the reverse edge is type-only.
import { displayName } from './render/text.js';
import type { Identity } from './profile.js';

const LOOKUP_TIMEOUT_MS = 2_000;
const AVATAR_TIMEOUT_MS = 1_500;
const UNKNOWN_MEMBER = 10_007;
const UNKNOWN_USER = 10_013;

export type AvatarSize = 128 | 256;

export interface AvatarOptions {
  extension: 'png';
  forceStatic: true;
  size: AvatarSize;
}

/** The subset of discord.js's `User` this module reads. */
export interface UserLike {
  readonly id: string;
  readonly username: string;
  readonly globalName: string | null;
  displayAvatarURL(options: AvatarOptions): string;
}

/** The subset of discord.js's `GuildMember` this module reads. */
export interface MemberLike {
  readonly displayName: string;
  readonly user: { readonly id: string; readonly username: string };
  displayAvatarURL(options: AvatarOptions): string;
}

/** The caller's interaction: what `callerIdentity` reads, structurally. */
export interface CallerInteraction {
  readonly user: UserLike;
  readonly member: unknown;
  inCachedGuild(): this is { readonly member: MemberLike };
}

export interface UserSource {
  fetch(id: string, opts: { force: true }): Promise<UserLike>;
}

export type IdentitySource =
  | {
      kind: 'guild';
      guildId: string;
      members: { fetch(opts: { user: string; force: true }): Promise<MemberLike> };
      users: UserSource;
    }
  | {
      kind: 'client';
      guildId: string;
      users: UserSource;
    };

type GuildSource = Extract<IdentitySource, { kind: 'guild' }>;

/** Counters a caller can ask for; filled by `resolveIdentities`. */
export interface IdentityStats {
  /** Rows that joined a lookup another caller had already started. */
  joined: number;
  /** Rows drawn with a fallback name or avatar, timeouts included. */
  fallbacks: number;
}

export interface ResolveOptions {
  /** Lookups in flight for this call at once. */
  concurrency: number;
  /** Total time this call waits for its rows; unresolved rows fall back for this caller. */
  budgetMs: number;
  avatars: Avatars;
  /** Guild-wide in-flight lookups, keyed `${guildId}:${userId}`; emptied as they settle. */
  shared: Map<string, Promise<Identity>>;
  stats?: IdentityStats;
}

type Fallback = NonNullable<Identity['fallback']>;

interface Picture {
  avatar: Buffer | null;
  avatarKey: string;
}

const INITIAL: Picture = { avatar: null, avatarKey: 'initial' };

/** An Identity with `fallback` only when there is one (exactOptionalPropertyTypes). */
function identity(name: string, picture: Picture, fallback?: Fallback): Identity {
  return fallback === undefined
    ? { name, avatar: picture.avatar, avatarKey: picture.avatarKey }
    : { name, avatar: picture.avatar, avatarKey: picture.avatarKey, fallback };
}

function fallbackIdentity(name: string, fallback: Fallback): Identity {
  return identity(name, INITIAL, fallback);
}

/** Discord's default avatar for a user with no picture of their own. */
export function defaultAvatarIndex(userId: string): number {
  return Number((BigInt(userId) >> 22n) % 6n);
}

function defaultAvatarOf(userId: string): string | null {
  try {
    return `https://cdn.discordapp.com/embed/avatars/${String(defaultAvatarIndex(userId))}.png`;
  } catch {
    return null;
  }
}

function avatarOptions(size: AvatarSize): AvatarOptions {
  return { extension: 'png', forceStatic: true, size };
}

function urlOrNull(make: () => string): string | null {
  try {
    return make();
  } catch {
    return null;
  }
}

/**
 * The picture at `url` if its bytes load within one timeout; the initial letter
 * otherwise (plan 1.4). One fetch per row: a second candidate would double the
 * wait and push later rows past the call's budget.
 */
async function pictureFrom(url: string | null, avatars: Avatars): Promise<Picture> {
  if (url === null) return INITIAL;
  try {
    const bytes = await avatars.get(url, AbortSignal.timeout(AVATAR_TIMEOUT_MS));
    if (bytes !== null) return { avatar: bytes, avatarKey: url };
  } catch {
    // Fall through to the initial letter.
  }
  return INITIAL;
}

const TIMED_OUT: unique symbol = Symbol('timed-out');

type Settled<T> =
  { status: 'ok'; value: T } | { status: 'timeout' } | { status: 'error'; error: unknown };

/**
 * Runs `call` and gives up after `ms`. The call is made inside the try, so a
 * synchronous throw is an error outcome, not an exception.
 */
async function settle<T>(call: () => Promise<T>, ms: number): Promise<Settled<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => {
      resolve(TIMED_OUT);
    }, ms);
  });
  try {
    const outcome = await Promise.race([call(), timeout]);
    if (outcome === TIMED_OUT) return { status: 'timeout' };
    return { status: 'ok', value: outcome };
  } catch (error) {
    return { status: 'error', error };
  } finally {
    clearTimeout(timer);
  }
}

export function isDiscordError(err: unknown, code: number): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === code;
}

async function departed(source: GuildSource, id: string, avatars: Avatars): Promise<Identity> {
  const outcome = await settle(() => source.users.fetch(id, { force: true }), LOOKUP_TIMEOUT_MS);
  const picture = await pictureFrom(defaultAvatarOf(id), avatars);
  if (outcome.status === 'ok') {
    const user = outcome.value;
    return identity(
      displayName(user.globalName ?? user.username, user.username, 'EX-MEMBRO'),
      picture,
      'left',
    );
  }
  // 10013 or any other failure: the departed label, whatever the reason.
  return identity('EX-MEMBRO', picture, 'unknown-user');
}

async function lookupGuildMember(
  source: GuildSource,
  id: string,
  avatars: Avatars,
): Promise<Identity> {
  const outcome = await settle(
    () => source.members.fetch({ user: id, force: true }),
    LOOKUP_TIMEOUT_MS,
  );
  if (outcome.status === 'timeout') return fallbackIdentity('MEMBRO', 'timeout');
  if (outcome.status === 'error') {
    if (isDiscordError(outcome.error, UNKNOWN_MEMBER)) return departed(source, id, avatars);
    return fallbackIdentity('MEMBRO', 'error');
  }
  const member = outcome.value;
  // displayAvatarURL already answers Discord's default avatar for a member with no picture.
  const picture = await pictureFrom(
    urlOrNull(() => member.displayAvatarURL(avatarOptions(128))),
    avatars,
  );
  return identity(displayName(member.displayName, member.user.username, 'MEMBRO'), picture);
}

async function lookupUser(id: string, users: UserSource, avatars: Avatars): Promise<Identity> {
  const outcome = await settle(() => users.fetch(id, { force: true }), LOOKUP_TIMEOUT_MS);
  if (outcome.status === 'timeout') return fallbackIdentity('MEMBRO', 'timeout');
  if (outcome.status === 'error') {
    if (isDiscordError(outcome.error, UNKNOWN_USER)) {
      const picture = await pictureFrom(defaultAvatarOf(id), avatars);
      return identity('EX-MEMBRO', picture, 'unknown-user');
    }
    return fallbackIdentity('MEMBRO', 'error');
  }
  const user = outcome.value;
  const picture = await pictureFrom(
    urlOrNull(() => user.displayAvatarURL(avatarOptions(128))),
    avatars,
  );
  return identity(displayName(user.globalName ?? user.username, user.username, 'MEMBRO'), picture);
}

/** One row's lookup. Never rejects. */
async function lookupRow(source: IdentitySource, id: string, avatars: Avatars): Promise<Identity> {
  try {
    if (source.kind === 'guild') return await lookupGuildMember(source, id, avatars);
    return await lookupUser(id, source.users, avatars);
  } catch {
    return fallbackIdentity('MEMBRO', 'error');
  }
}

export async function callerIdentity(
  interaction: CallerInteraction,
  avatars: Avatars,
  size: AvatarSize,
): Promise<Identity> {
  try {
    if (interaction.inCachedGuild()) {
      const member = interaction.member;
      const picture = await pictureFrom(
        urlOrNull(() => member.displayAvatarURL(avatarOptions(size))),
        avatars,
      );
      return identity(displayName(member.displayName, member.user.username, 'MEMBRO'), picture);
    }
    const user = interaction.user;
    const picture = await pictureFrom(
      urlOrNull(() => user.displayAvatarURL(avatarOptions(size))),
      avatars,
    );
    return identity(
      displayName(user.globalName ?? user.username, user.username, 'MEMBRO'),
      picture,
    );
  } catch {
    return identity('MEMBRO', INITIAL);
  }
}

/**
 * Identities for `ids`. Each distinct id is looked up at most once per call; a
 * lookup already running in `shared` for the same member is joined instead of
 * repeated. Never rejects.
 */
export async function resolveIdentities(
  source: IdentitySource,
  ids: readonly string[],
  opts: ResolveOptions,
): Promise<Map<string, Identity>> {
  const result = new Map<string, Identity>();
  const unique = [...new Set(ids)];
  const stats = opts.stats;
  const concurrency = Math.max(1, opts.concurrency);

  let expired = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const budget = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      expired = true;
      resolve(undefined);
    }, opts.budgetMs);
  });

  const rowIdentity = (id: string): Promise<Identity> => {
    const key = `${source.guildId}:${id}`;
    const running = opts.shared.get(key);
    if (running !== undefined) {
      if (stats !== undefined) stats.joined += 1;
      return running;
    }
    const started = lookupRow(source, id, opts.avatars);
    opts.shared.set(key, started);
    const forget = (): void => {
      if (opts.shared.get(key) === started) opts.shared.delete(key);
    };
    started.then(forget, forget);
    return started;
  };

  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < unique.length) {
      const id = unique[next];
      next += 1;
      if (id === undefined) break;
      // Rows not started before the budget ends get no lookup of their own.
      const identityFor = expired ? undefined : await Promise.race([rowIdentity(id), budget]);
      result.set(id, identityFor ?? fallbackIdentity('MEMBRO', 'timeout'));
    }
  };

  try {
    await Promise.all(Array.from({ length: Math.min(concurrency, unique.length) }, () => worker()));
  } finally {
    clearTimeout(timer);
  }

  if (stats !== undefined) {
    for (const row of result.values()) {
      if (row.fallback !== undefined) stats.fallbacks += 1;
    }
  }
  return result;
}
