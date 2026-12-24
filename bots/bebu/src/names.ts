/**
 * Display names for the drawn rows (docs/17-bebu-plan.md, Code). The guild's
 * members are read by REST (`members.fetch` with `force`), so no GuildMembers
 * intent is needed. Every lookup has a time limit and the call has a total
 * budget; a row left unresolved falls back to MEMBRO. Never rejects. Names
 * are replies and never log fields.
 */

/** The subset of discord.js's GuildMember this module reads. */
export interface MemberLike {
  readonly displayName: string;
}

/** The subset of discord.js's User this module reads. */
export interface UserLike {
  readonly username: string;
  readonly globalName: string | null;
}

/** The guild as the lookups use it: its member manager and the client's user manager. */
export interface GuildLike {
  readonly members: { fetch(opts: { user: string; force: true }): Promise<MemberLike> };
  readonly client: {
    readonly users: { fetch(id: string, opts: { force: true }): Promise<UserLike> };
  };
}

export interface NameOptions {
  /** Time one member lookup may take before it counts as a timeout. */
  perMemberMs: number;
  /** Time the whole call waits; rows still unresolved then fall back. */
  totalMs: number;
  /** Lookups in flight at once. */
  concurrency: number;
}

/**
 * 1.5 s per member, 5 s in all, 5 at a time: the 14 names of a full leaderboard (8 rows, the caller
 * and 5 muted) fit in the budget even when every lookup times out.
 */
export const NAME_OPTIONS: NameOptions = { perMemberMs: 1500, totalMs: 5000, concurrency: 5 };

export const MEMBER_FALLBACK = 'MEMBRO';
export const DEPARTED_FALLBACK = 'EX-MEMBRO';

const TIMED_OUT: unique symbol = Symbol('timed-out');

type Attempt<T> =
  { status: 'ok'; value: T } | { status: 'timeout' } | { status: 'error'; code: unknown };

/** Discord's error code 10007: Unknown Member, the member is not in the guild. */
export const UNKNOWN_MEMBER = 10007;

/** The `code` a discord.js REST error carries, or undefined for any other error. */
function errorCode(err: unknown): unknown {
  return typeof err === 'object' && err !== null && 'code' in err ? err.code : undefined;
}

/** Runs `call` and gives up after `ms`. A synchronous throw is an error outcome. */
async function attempt<T>(call: () => Promise<T>, ms: number): Promise<Attempt<T>> {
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
  } catch (err) {
    return { status: 'error', code: errorCode(err) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A member still in the guild: their display name. A member who has left but
 * whose account still exists: EX-MEMBRO. Anything else, or a slow lookup: MEMBRO.
 */
async function lookupOne(guild: GuildLike, id: string, perMemberMs: number): Promise<string> {
  const member = await attempt(() => guild.members.fetch({ user: id, force: true }), perMemberMs);
  if (member.status === 'ok') {
    const name = member.value.displayName.trim();
    return name === '' ? MEMBER_FALLBACK : name;
  }
  // Only "Unknown Member" says the member left. Timeouts, 5xx and rate limits assert nothing.
  if (member.status !== 'error' || member.code !== UNKNOWN_MEMBER) return MEMBER_FALLBACK;
  const user = await attempt(() => guild.client.users.fetch(id, { force: true }), perMemberMs);
  return user.status === 'ok' ? DEPARTED_FALLBACK : MEMBER_FALLBACK;
}

/**
 * Display names for `userIds`, keyed by id. Each distinct id is looked up once.
 * Without a cached guild there is no member manager, so every row is MEMBRO.
 */
export async function resolveNames(
  guild: GuildLike | null,
  userIds: readonly string[],
  options: NameOptions = NAME_OPTIONS,
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const unique = [...new Set(userIds)];
  if (guild === null) {
    for (const id of unique) result.set(id, MEMBER_FALLBACK);
    return result;
  }

  let expired = false;
  let budgetTimer: ReturnType<typeof setTimeout> | undefined;
  const budget = new Promise<undefined>((resolve) => {
    budgetTimer = setTimeout(() => {
      expired = true;
      resolve(undefined);
    }, options.totalMs);
  });

  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < unique.length) {
      const id = unique[next];
      next += 1;
      if (id === undefined) break;
      // Rows not started before the budget ends get no lookup of their own.
      const name = expired
        ? undefined
        : await Promise.race([lookupOne(guild, id, options.perMemberMs), budget]);
      result.set(id, name ?? MEMBER_FALLBACK);
    }
  };

  try {
    await Promise.all(
      Array.from({ length: Math.min(Math.max(1, options.concurrency), unique.length) }, () =>
        worker(),
      ),
    );
  } finally {
    clearTimeout(budgetTimer);
  }
  return result;
}
