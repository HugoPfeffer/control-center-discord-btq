/**
 * The activity service (docs/17-bebu-plan.md, "Voice tracking"). Connects the
 * gateway events and the checkpoint job to the pure decisions in tracker.ts
 * and the storage in store.ts. Logs carry ids and counts only, never message
 * content, display names or alt text.
 */
import type { BotContext, Client, Guild, Message, Sql, VoiceState } from '@platform/sdk';
import type { BotConfig } from './config.generated.js';
import { dayKey } from './period.js';
import { createPgStore, type ActivityStore } from './store.js';
import {
  counting,
  isCountedMessage,
  reconcilePlan,
  voiceTransition,
  type VoiceSnapshot,
} from './tracker.js';

export interface ActivityDeps {
  /** Builds the store for a connection. Defaults to the Postgres store. */
  store?: (sql: Sql) => ActivityStore;
  /** The clock. Defaults to `new Date()`. */
  now?: () => Date;
}

export interface ActivityService {
  /** clientReady: keeps the client and runs the startup reconcile. */
  onReady(ctx: BotContext<BotConfig>, client: Client): Promise<void>;
  /** voiceStateUpdate: opens, closes or keeps the member's session. */
  onVoiceState(ctx: BotContext<BotConfig>, before: VoiceState, after: VoiceState): Promise<void>;
  /** messageCreate: counts one message for its author today. */
  onMessage(ctx: BotContext<BotConfig>, message: Message): Promise<void>;
  /** shardReady and shardResume: clears the gateway outage flag, then a live reconcile against the cache. */
  reconcileLive(ctx: BotContext<BotConfig>): Promise<void>;
  /** shardDisconnect and shardReconnecting: the gateway is down, so the checkpoint folds nothing. */
  onGatewayDown(): void;
  /** Whether the gateway is down: set by onGatewayDown, cleared by reconcileLive. */
  isGatewayDown(): boolean;
  /** The 60 s job: folds open sessions and reconciles against the cache. Does nothing while the gateway is down. */
  checkpoint(ctx: BotContext<BotConfig>): Promise<void>;
  /** onShutdown: folds every open session up to now, so a restart loses nothing. */
  flushAll(ctx: BotContext<BotConfig>): Promise<void>;
}

/** Errors become a short line with the guild id; the message text is never logged. */
function errorFields(err: unknown): Record<string, unknown> {
  return { error: err instanceof Error ? err.name : 'unknown' };
}

export function createActivityService(deps: ActivityDeps = {}): ActivityService {
  const makeStore = deps.store ?? createPgStore;
  const now = deps.now ?? ((): Date => new Date());

  // Time before the process started is never folded: whatever happened while bebu was down is
  // unknown (A15). Every fold and close passes it as `notBefore`, so a session row left over from
  // the last run can never count the downtime, whichever path reaches it first.
  const bootAt = now();

  let client: Client | undefined;
  let warnedNoStore = false;
  // True between shardDisconnect/shardReconnecting and shardReady/shardResume.
  let gatewayDown = false;

  // Per guild:user promise chain, so an event and a checkpoint never interleave on one member.
  const chains = new Map<string, Promise<unknown>>();
  const serial = <T>(key: string, task: () => Promise<T>): Promise<T> => {
    const prev = chains.get(key) ?? Promise.resolve();
    const next = prev.then(task, task);
    const tail = next.then(
      () => undefined,
      () => undefined,
    );
    chains.set(key, tail);
    void tail.then(() => {
      if (chains.get(key) === tail) chains.delete(key);
    });
    return next;
  };

  /** The store for this connection, or undefined (with one warning) when there is no database. */
  const storeOf = (ctx: BotContext<BotConfig>): ActivityStore | undefined => {
    if (!ctx.sql) {
      if (!warnedNoStore) {
        warnedNoStore = true;
        ctx.logger.warn('activity store unavailable');
      }
      return undefined;
    }
    return makeStore(ctx.sql);
  };

  const tzFor = (ctx: BotContext<BotConfig>, guildId: string): string =>
    ctx.config.forGuild(guildId).timezone;

  /** The voice snapshot of one member's state, read from its guild. */
  const snapshotOf = (state: VoiceState, guild: Guild): VoiceSnapshot => ({
    guildId: guild.id,
    userId: state.id,
    channelId: state.channelId,
    afkChannelId: guild.afkChannelId,
    isBot: state.member?.user.bot ?? false,
  });

  /** The members counting in one guild right now, from the voice state cache. */
  const countingIn = (guild: Guild): Set<string> => {
    const out = new Set<string>();
    for (const state of guild.voiceStates.cache.values()) {
      if (counting(snapshotOf(state, guild))) out.add(state.id);
    }
    return out;
  };

  /** Whether one member counts in the guild's cache at this moment. */
  const isCountingNow = (guild: Guild, userId: string): boolean => {
    const state = guild.voiceStates.cache.get(userId);
    return state !== undefined && counting(snapshotOf(state, guild));
  };

  /** Folds, closes and opens sessions of one guild against its cache. */
  const reconcileGuild = async (
    ctx: BotContext<BotConfig>,
    store: ActivityStore,
    guild: Guild,
  ): Promise<void> => {
    const guildId = guild.id;
    const timeZone = tzFor(ctx, guildId);
    const sessions = await store.listSessions(guildId);
    const plan = reconcilePlan({
      openSessions: sessions.map((s) => ({ userId: s.userId })),
      counting: countingIn(guild),
    });
    const lastFold = new Map(sessions.map((s) => [s.userId, s.countedUntil.getTime()]));
    for (const userId of plan.keep) {
      await serial(`${guildId}:${userId}`, () =>
        store.foldSession(guildId, userId, now(), timeZone, bootAt),
      );
    }
    for (const userId of plan.close) {
      // A session from the last run whose member is not in voice now: when they left is unknown,
      // so close it at the process start and count nothing.
      const before = (lastFold.get(userId) ?? 0) < bootAt.getTime();
      await serial(`${guildId}:${userId}`, () =>
        store.closeSession(guildId, userId, before ? bootAt : now(), timeZone, bootAt),
      );
    }
    for (const userId of plan.open) {
      await serial(`${guildId}:${userId}`, async () => {
        // Re-check under the lock: an event may have run since the plan was made.
        if (isCountingNow(guild, userId)) await store.openSession(guildId, userId, now());
      });
    }
  };

  /**
   * Drops every stored session, then opens the members counting now. Best effort: if a step
   * fails, the live reconcile repairs the sessions later, and `bootAt` keeps the downtime out.
   */
  const startupReconcile = async (
    ctx: BotContext<BotConfig>,
    store: ActivityStore,
    ready: Client,
  ): Promise<void> => {
    try {
      // The process was down: the time since each session's last fold is unknown, so it is not counted.
      await store.dropStaleSessions();
    } catch (err) {
      ctx.logger.error('activity startup failed', errorFields(err));
    }
    for (const guild of ready.guilds.cache.values()) {
      try {
        const started = now();
        for (const state of guild.voiceStates.cache.values()) {
          if (!counting(snapshotOf(state, guild))) continue;
          await serial(`${guild.id}:${state.id}`, () =>
            store.openSession(guild.id, state.id, started),
          );
        }
      } catch (err) {
        ctx.logger.error('activity startup failed', { guildId: guild.id, ...errorFields(err) });
      }
    }
  };

  /** Drops, without folding, the stored sessions of guilds the client is no longer in. */
  const dropAbsentGuilds = async (
    ctx: BotContext<BotConfig>,
    store: ActivityStore,
    ready: Client,
  ): Promise<void> => {
    let stored;
    try {
      stored = await store.listSessions();
    } catch (err) {
      ctx.logger.error('activity reconcile failed', errorFields(err));
      return;
    }
    const absent = new Set(
      stored.map((s) => s.guildId).filter((guildId) => !ready.guilds.cache.has(guildId)),
    );
    for (const guildId of absent) {
      try {
        await store.dropStaleSessions(guildId);
      } catch (err) {
        ctx.logger.error('activity reconcile failed', { guildId, ...errorFields(err) });
      }
    }
  };

  /** Live reconcile of every guild the client is in. Never throws. */
  const reconcileAll = async (ctx: BotContext<BotConfig>): Promise<void> => {
    const ready = client;
    if (!ready?.isReady()) return;
    const store = storeOf(ctx);
    if (!store) return;
    await dropAbsentGuilds(ctx, store, ready);
    for (const guild of ready.guilds.cache.values()) {
      try {
        await reconcileGuild(ctx, store, guild);
      } catch (err) {
        ctx.logger.error('activity reconcile failed', { guildId: guild.id, ...errorFields(err) });
      }
    }
  };

  return {
    async onReady(ctx, readyClient) {
      client = readyClient;
      const store = storeOf(ctx);
      if (!store) return;
      await startupReconcile(ctx, store, readyClient);
    },

    async onVoiceState(ctx, before, after) {
      const store = storeOf(ctx);
      if (!store) return;
      const guild = after.guild;
      const guildId = guild.id;
      const userId = after.id;
      const transition = voiceTransition(
        snapshotOf(before, before.guild),
        snapshotOf(after, guild),
      );
      if (transition === 'none') return;
      try {
        await serial(`${guildId}:${userId}`, async () => {
          if (transition === 'open') {
            await store.openSession(guildId, userId, now());
          } else {
            await store.closeSession(guildId, userId, now(), tzFor(ctx, guildId), bootAt);
          }
        });
      } catch (err) {
        ctx.logger.error('activity voice update failed', { guildId, ...errorFields(err) });
      }
    },

    async onMessage(ctx, message) {
      const store = storeOf(ctx);
      if (!store) return;
      const counted = isCountedMessage({
        inGuild: message.inGuild(),
        authorIsBot: message.author.bot,
        webhookId: message.webhookId,
        system: message.system,
        authorId: message.author.id,
        selfId: message.client.user.id,
      });
      if (!counted || message.guildId === null) return;
      const guildId = message.guildId;
      try {
        const day = dayKey(now(), tzFor(ctx, guildId));
        await store.addMessage(guildId, message.author.id, day);
      } catch (err) {
        ctx.logger.error('activity message failed', { guildId, ...errorFields(err) });
      }
    },

    async reconcileLive(ctx) {
      gatewayDown = false;
      await reconcileAll(ctx);
    },

    onGatewayDown() {
      gatewayDown = true;
    },

    isGatewayDown() {
      return gatewayDown;
    },

    async checkpoint(ctx) {
      if (gatewayDown) return;
      await reconcileAll(ctx);
    },

    async flushAll(ctx) {
      const store = storeOf(ctx);
      if (!store) return;
      let sessions;
      try {
        sessions = await store.listSessions();
      } catch (err) {
        ctx.logger.error('activity flush failed', errorFields(err));
        return;
      }
      for (const { guildId, userId } of sessions) {
        try {
          await serial(`${guildId}:${userId}`, () =>
            store.foldSession(guildId, userId, now(), tzFor(ctx, guildId), bootAt),
          );
        } catch (err) {
          ctx.logger.error('activity flush failed', { guildId, ...errorFields(err) });
        }
      }
    },
  };
}
