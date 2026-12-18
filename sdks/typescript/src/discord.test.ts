import { EventEmitter } from 'node:events';
import {
  Events,
  Routes,
  SlashCommandBuilder,
  Status,
  type Client,
  type ClientEvents,
  type Interaction,
  type Message,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { captureLogger } from './fixtures.test-helper.js';
import {
  DiscordRuntime,
  type DiscordClientLike,
  type DiscordRuntimeOptions,
  type GuildLike,
} from './discord.js';
import { createLogger, type Logger } from './logger.js';

const APP_ID = '111111111111111111';
const TOKEN = 'test-discord-token-0123456789'; // trufflehog:ignore

interface FakeGuild extends GuildLike {
  readonly id: string;
  readonly name: string;
  readonly iconHash: string | null;
}

function guild(id: string, name: string, iconHash: string | null = null): FakeGuild {
  return {
    id,
    name,
    iconHash,
    iconURL: ({ size }) =>
      iconHash === null
        ? null
        : `https://cdn.example.test/icons/${id}/${iconHash}.png?size=${String(size)}`,
  };
}

/**
 * A discord.js Client stand-in that follows the real client's status rules:
 * ws.status becomes Ready once, at ready, and never changes afterwards; each
 * shard has its own status, which the test changes to model reconnects; and
 * GuildCreate fires only once the client is ready.
 */
class FakeDiscordClient implements DiscordClientLike {
  readonly emitter = new EventEmitter();
  readonly guildMap = new Map<string, FakeGuild>();
  readonly ws: { status: Status; ping: number; shards: Map<number, { status: Status }> } = {
    status: Status.Idle,
    ping: -1,
    // Real shards exist from login onwards; shard 0 is the only one in these tests.
    shards: new Map<number, { status: Status }>([[0, { status: Status.Connecting }]]),
  };
  readonly rest = {
    put: vi.fn((_route: string, _options: { body: unknown }) => Promise.resolve(undefined)),
  };
  readonly guilds: DiscordClientLike['guilds'];
  readonly login = vi.fn((token: string) => {
    this.loginCalls.push(token);
    return this.loginImpl(token);
  });
  readonly destroy = vi.fn(() => {
    for (const shard of this.ws.shards.values()) shard.status = Status.Disconnected;
    return Promise.resolve();
  });
  readonly loginCalls: string[] = [];
  /** When false, login resolves but ready is only emitted when the test calls emitReady(). */
  private readonly readyOnLogin: boolean;

  constructor(options: { readyOnLogin?: boolean | undefined } = {}) {
    this.readyOnLogin = options.readyOnLogin ?? true;
    const cache = this.guildMap;
    this.guilds = {
      cache: {
        map: <T>(fn: (guild: GuildLike) => T): T[] => [...cache.values()].map(fn),
        get size(): number {
          return cache.size;
        },
      },
    };
  }

  private loginImpl(token: string): Promise<string> {
    if (this.readyOnLogin) {
      queueMicrotask(() => {
        this.emitReady();
      });
    }
    return Promise.resolve(token);
  }

  /** The real client sets ws.status and marks every shard Ready before it emits ready. */
  emitReady(): void {
    this.ws.status = Status.Ready;
    for (const shard of this.ws.shards.values()) shard.status = Status.Ready;
    this.emitter.emit(Events.ClientReady, this);
  }

  /** Changes one shard's status, as a reconnect or close does in discord.js. ws.status is untouched. */
  setShardStatus(shardId: number, status: Status): void {
    const shard = this.ws.shards.get(shardId);
    if (shard === undefined) throw new Error(`no shard ${String(shardId)}`);
    shard.status = status;
  }

  /**
   * A guild joined. discord.js emits GuildCreate only once the client is ready
   * (handlers/GUILD_CREATE.js); the guilds of the initial ready sequence are
   * cached silently. This helper throws before ready so no test relies on the
   * impossible case.
   */
  join(g: FakeGuild): void {
    if (this.ws.status !== Status.Ready) {
      throw new Error('discord.js does not emit GuildCreate before ready');
    }
    this.guildMap.set(g.id, g);
    this.emitter.emit(Events.GuildCreate, g);
  }

  /** Emits any event; the runtime only listens, so the payload is a plain value. */
  emit(event: string, ...args: unknown[]): void {
    this.emitter.emit(event, ...args);
  }

  on<Event extends keyof ClientEvents>(
    event: Event,
    listener: (...args: ClientEvents[Event]) => void,
  ): unknown {
    this.emitter.on(event, listener);
    return this;
  }

  once<Event extends keyof ClientEvents>(
    event: Event,
    listener: (...args: ClientEvents[Event]) => void,
  ): unknown {
    this.emitter.once(event, listener);
    return this;
  }

  addGuild(g: FakeGuild): void {
    this.guildMap.set(g.id, g);
  }
}

interface Harness {
  client: FakeDiscordClient;
  lines: Record<string, unknown>[];
  logger: Logger;
  runtime: DiscordRuntime;
}

function harness(
  options: Partial<DiscordRuntimeOptions> & { readyOnLogin?: boolean | undefined } = {},
): Harness {
  const { lines, write } = captureLogger();
  const logger = createLogger({ botId: 'discord-test', level: 'debug', write });
  const { readyOnLogin, ...runtimeOptions } = options;
  const client = new FakeDiscordClient({ readyOnLogin });
  const runtime = new DiscordRuntime({
    token: TOKEN,
    applicationId: APP_ID,
    intents: ['Guilds'],
    logger,
    offline: false,
    clientFactory: () => client,
    ...runtimeOptions,
  });
  return { client, lines, logger, runtime };
}

function command(name: string, description = 'A test command'): SlashCommandBuilder {
  return new SlashCommandBuilder().setName(name).setDescription(description);
}

/** Logs in; the fake's login emits ready, so the client is ready and every shard is Ready when this resolves. */
async function connected(h: Harness): Promise<void> {
  await h.runtime.connect();
}

/** Lets pending microtasks and queued promise callbacks run. */
async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  }
}

describe('DiscordRuntime offline mode', () => {
  it('never builds a client and connects at once', async () => {
    const factory = vi.fn();
    const { lines, logger } = harness();
    const runtime = new DiscordRuntime({
      token: 'contract-test',
      applicationId: APP_ID,
      intents: ['Guilds'],
      logger,
      offline: true,
      clientFactory: factory,
    });
    await expect(runtime.connect()).resolves.toBeUndefined();
    expect(factory).not.toHaveBeenCalled();
    expect(runtime.offline).toBe(true);
    expect(runtime.connected).toBe(false);
    expect(runtime.guilds()).toEqual([]);
    expect(runtime.latencyMs).toBeNull();
    await expect(runtime.setCommands([command('ping')])).resolves.toBeUndefined();
    await expect(runtime.destroy()).resolves.toBeUndefined();
    expect(
      lines.some((l) => l['msg'] === 'gateway skipped, running without a Discord connection'),
    ).toBe(true);
  });
});

describe('DiscordRuntime connection', () => {
  it('logs in with the token and resolves only after the ready event', async () => {
    const h = harness({ readyOnLogin: false });
    let settled = false;
    const promise = h.runtime.connect().then(() => {
      settled = true;
    });
    await flush();
    expect(h.client.loginCalls).toEqual([TOKEN]);
    expect(settled).toBe(false);
    h.client.emitReady();
    await promise;
    expect(settled).toBe(true);
  });

  it('is connected only when ready, with at least one shard, and every shard Ready', async () => {
    const h = harness();
    expect(h.runtime.connected).toBe(false);
    await connected(h);
    expect(h.runtime.connected).toBe(true);

    h.client.setShardStatus(0, Status.Reconnecting);
    expect(h.client.ws.status).toBe(Status.Ready);
    expect(h.runtime.connected).toBe(false);

    h.client.setShardStatus(0, Status.Disconnected);
    expect(h.client.ws.status).toBe(Status.Ready);
    expect(h.runtime.connected).toBe(false);

    h.client.setShardStatus(0, Status.Ready);
    expect(h.runtime.connected).toBe(true);
  });

  it('is not connected when one of several shards is reconnecting', async () => {
    const h = harness();
    h.client.ws.shards.set(1, { status: Status.Connecting });
    await h.runtime.connect();
    expect(h.runtime.connected).toBe(true);

    h.client.setShardStatus(1, Status.Resuming);
    expect(h.runtime.connected).toBe(false);
  });

  it('is not connected with zero shards, even when ready and ws.status is Ready', async () => {
    const h = harness();
    await connected(h);
    expect(h.runtime.connected).toBe(true);

    h.client.ws.shards.clear();
    expect(h.client.ws.status).toBe(Status.Ready);
    expect(h.runtime.connected).toBe(false);
  });

  it('rounds latency and reports null when not connected or when ping is negative', async () => {
    const h = harness();
    h.client.ws.ping = 42.6;
    expect(h.runtime.latencyMs).toBeNull();
    await connected(h);
    expect(h.runtime.latencyMs).toBe(43);
    h.client.ws.ping = -1;
    expect(h.runtime.latencyMs).toBeNull();
    h.client.ws.ping = 7.2;
    h.client.setShardStatus(0, Status.Disconnected);
    expect(h.runtime.latencyMs).toBeNull();
  });

  it('logs resumes and client errors without treating them as fatal', async () => {
    const h = harness();
    const fatal = vi.fn((_error: Error): void => undefined);
    h.runtime.onFatal(fatal);
    await connected(h);
    h.client.emit(Events.ShardResume);
    h.client.emit(Events.Error, new Error('boom'));
    const msgs = h.lines.map((l) => l['msg']);
    expect(msgs).toEqual(expect.arrayContaining(['gateway resumed', 'discord client error']));
    expect(fatal).not.toHaveBeenCalled();
  });

  it('calls the fatal listener with the close code when the gateway will not reconnect', async () => {
    const h = harness();
    const fatal = vi.fn((_error: Error): void => undefined);
    h.runtime.onFatal(fatal);
    await connected(h);

    h.client.emit(Events.ShardDisconnect, { code: 4004, reason: '', wasClean: true }, 0);

    expect(fatal).toHaveBeenCalledOnce();
    const error = fatal.mock.calls[0]?.[0];
    expect(error).toBeInstanceOf(Error);
    expect(error?.message).toBe('gateway closed and will not reconnect (code 4004)');
    expect(h.lines.find((l) => l['msg'] === 'gateway closed and will not reconnect')).toMatchObject(
      { level: 'error', code: 4004, shardId: 0 },
    );
    expect(JSON.stringify(h.lines)).not.toContain(TOKEN);
  });

  it('reports the fatal close once, even when several shards close', async () => {
    const h = harness();
    const fatal = vi.fn((_error: Error): void => undefined);
    h.runtime.onFatal(fatal);
    await connected(h);
    h.client.emit(Events.ShardDisconnect, { code: 4013, reason: '', wasClean: true }, 0);
    h.client.emit(Events.ShardDisconnect, { code: 4014, reason: '', wasClean: true }, 1);
    expect(fatal).toHaveBeenCalledOnce();
  });

  it('a close with no code still logs at error and calls the fatal listener', async () => {
    const h = harness();
    const fatal = vi.fn((_error: Error): void => undefined);
    h.runtime.onFatal(fatal);
    await connected(h);
    h.client.emit(Events.ShardDisconnect);
    expect(fatal.mock.calls[0]?.[0]?.message).toBe('gateway closed and will not reconnect');
  });

  it('does not treat the closes that follow a deliberate destroy as fatal', async () => {
    const h = harness();
    const fatal = vi.fn((_error: Error): void => undefined);
    h.runtime.onFatal(fatal);
    await connected(h);
    await h.runtime.destroy();
    h.client.emit(Events.ShardDisconnect, { code: 1000, reason: '', wasClean: true }, 0);
    expect(fatal).not.toHaveBeenCalled();
  });

  it('lets a failing login reject connect', async () => {
    const h = harness();
    h.client.login.mockImplementationOnce(() => Promise.reject(new Error('bad token')));
    await expect(h.runtime.connect()).rejects.toThrow('bad token');
  });
});

describe('DiscordRuntime guilds', () => {
  it('maps id, name and icon URL, with null when the guild has no icon', async () => {
    const h = harness();
    h.client.addGuild(guild('g1', 'Alpha', 'abc'));
    h.client.addGuild(guild('g2', 'Beta'));
    await connected(h);
    expect(h.runtime.guilds()).toEqual([
      { id: 'g1', name: 'Alpha', iconUrl: 'https://cdn.example.test/icons/g1/abc.png?size=128' },
      { id: 'g2', name: 'Beta', iconUrl: null },
    ]);
  });
});

describe('DiscordRuntime command registration', () => {
  it('registers per guild, never globally, after ready', async () => {
    const h = harness();
    h.client.addGuild(guild('g1', 'Alpha'));
    h.client.addGuild(guild('g2', 'Beta'));
    await connected(h);
    const ping = command('ping');
    await h.runtime.setCommands([ping]);

    expect(h.client.rest.put).toHaveBeenCalledTimes(2);
    expect(h.client.rest.put).toHaveBeenCalledWith(Routes.applicationGuildCommands(APP_ID, 'g1'), {
      body: [ping.toJSON()],
    });
    expect(h.client.rest.put).toHaveBeenCalledWith(Routes.applicationGuildCommands(APP_ID, 'g2'), {
      body: [ping.toJSON()],
    });
    const routes = h.client.rest.put.mock.calls.map((call) => call[0]);
    expect(routes).not.toContain(Routes.applicationCommands(APP_ID));
  });

  it('issues no further PUT for an unchanged command set and re-registers every guild on change', async () => {
    const h = harness();
    h.client.addGuild(guild('g1', 'Alpha'));
    h.client.addGuild(guild('g2', 'Beta'));
    await connected(h);
    await h.runtime.setCommands([command('ping')]);
    expect(h.client.rest.put).toHaveBeenCalledTimes(2);

    await h.runtime.setCommands([command('ping')]);
    expect(h.client.rest.put).toHaveBeenCalledTimes(2);

    const changed = command('ping', 'Changed description');
    await h.runtime.setCommands([changed]);
    expect(h.client.rest.put).toHaveBeenCalledTimes(4);
    expect(h.client.rest.put).toHaveBeenLastCalledWith(
      Routes.applicationGuildCommands(APP_ID, 'g2'),
      { body: [changed.toJSON()] },
    );
  });

  it('registers nothing when commands are set before connect; bot.ts must call setCommands after connect', async () => {
    const h = harness();
    h.client.addGuild(guild('g1', 'Alpha'));
    await h.runtime.setCommands([command('ping')]);
    expect(h.client.rest.put).not.toHaveBeenCalled();

    await connected(h);
    // The runtime does not register on its own at ready time; the caller does.
    expect(h.client.rest.put).not.toHaveBeenCalled();

    await h.runtime.setCommands([command('ping')]);
    expect(h.client.rest.put).toHaveBeenCalledTimes(1);
  });

  it('throws when a test tries to join a guild before ready', () => {
    const h = harness({ readyOnLogin: false });
    expect(() => {
      h.client.join(guild('g1', 'Alpha'));
    }).toThrow('before ready');
  });

  it('does not send an empty command list to a guild joined before the first setCommands, and registers it when setCommands runs', async () => {
    const h = harness();
    h.client.addGuild(guild('g1', 'Alpha'));
    await connected(h);

    // Joined after ready, before the bot has set any commands.
    h.client.join(guild('g2', 'Beta'));
    await flush();
    expect(h.client.rest.put).not.toHaveBeenCalled();

    const ping = command('ping');
    await h.runtime.setCommands([ping]);
    expect(h.client.rest.put).toHaveBeenCalledTimes(2);
    expect(h.client.rest.put).toHaveBeenCalledWith(Routes.applicationGuildCommands(APP_ID, 'g2'), {
      body: [ping.toJSON()],
    });
    for (const call of h.client.rest.put.mock.calls) {
      expect(call[1].body).not.toEqual([]);
    }
  });

  it('registers the current commands for a joined guild only, and again after a leave and rejoin', async () => {
    const h = harness();
    h.client.addGuild(guild('g1', 'Alpha'));
    await connected(h);
    const ping = command('ping');
    await h.runtime.setCommands([ping]);
    h.client.rest.put.mockClear();

    const joined = guild('g2', 'Beta');
    h.client.join(joined);
    await flush();
    expect(h.client.rest.put).toHaveBeenCalledTimes(1);
    expect(h.client.rest.put).toHaveBeenCalledWith(Routes.applicationGuildCommands(APP_ID, 'g2'), {
      body: [ping.toJSON()],
    });

    h.client.emit(Events.GuildDelete, joined);
    h.client.guildMap.delete('g2');
    h.client.join(joined);
    await flush();
    expect(h.client.rest.put).toHaveBeenCalledTimes(2);
  });

  it('setCommands([]) after ready clears every guild once and issues nothing on a repeat call', async () => {
    const h = harness();
    h.client.addGuild(guild('g1', 'Alpha'));
    h.client.addGuild(guild('g2', 'Beta'));
    await connected(h);

    await h.runtime.setCommands([]);
    expect(h.client.rest.put).toHaveBeenCalledTimes(2);
    expect(h.client.rest.put).toHaveBeenCalledWith(Routes.applicationGuildCommands(APP_ID, 'g1'), {
      body: [],
    });
    expect(h.client.rest.put).toHaveBeenCalledWith(Routes.applicationGuildCommands(APP_ID, 'g2'), {
      body: [],
    });

    await h.runtime.setCommands([]);
    expect(h.client.rest.put).toHaveBeenCalledTimes(2);
  });

  it('logs a failing PUT for one guild and still registers the others', async () => {
    const h = harness();
    h.client.addGuild(guild('g1', 'Alpha'));
    h.client.addGuild(guild('g2', 'Beta'));
    await connected(h);
    h.client.rest.put.mockImplementation((route: string) =>
      route === Routes.applicationGuildCommands(APP_ID, 'g1')
        ? Promise.reject(new Error('403 Missing Access'))
        : Promise.resolve(undefined),
    );

    await expect(h.runtime.setCommands([command('ping')])).resolves.toBeUndefined();
    expect(h.client.rest.put).toHaveBeenCalledTimes(2);
    const failed = h.lines.find((l) => l['msg'] === 'command registration failed');
    expect(failed).toMatchObject({ level: 'error', guildId: 'g1' });
    expect(h.lines.some((l) => l['msg'] === 'commands registered' && l['guildId'] === 'g2')).toBe(
      true,
    );
  });

  it('retries a guild whose registration failed on the next setCommands', async () => {
    const h = harness();
    h.client.addGuild(guild('g1', 'Alpha'));
    await connected(h);
    h.client.rest.put.mockImplementationOnce(() => Promise.reject(new Error('transient')));
    await h.runtime.setCommands([command('ping')]);
    await h.runtime.setCommands([command('ping')]);
    expect(h.client.rest.put).toHaveBeenCalledTimes(2);
  });
});

describe('DiscordRuntime lifecycle and interactions', () => {
  it('destroy calls the client and reports disconnected', async () => {
    const h = harness();
    await connected(h);
    expect(h.runtime.connected).toBe(true);
    await h.runtime.destroy();
    expect(h.client.destroy).toHaveBeenCalledOnce();
    expect(h.runtime.connected).toBe(false);
  });

  it('forwards interaction events to the handler', async () => {
    const h = harness();
    const handler = vi.fn((_interaction: Interaction) => Promise.resolve());
    h.runtime.onInteraction(handler);
    await connected(h);
    const interaction = { id: 'i1' };
    h.client.emit(Events.InteractionCreate, interaction);
    expect(handler).toHaveBeenCalledWith(interaction);
  });

  it('drains accepted interactions before disconnect and ignores new arrivals', async () => {
    const h = harness();
    const first = Promise.withResolvers<undefined>();
    const second = Promise.withResolvers<undefined>();
    const handler = vi
      .fn<(_interaction: Interaction) => Promise<void>>()
      .mockResolvedValue(undefined)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    h.runtime.onInteraction(handler);
    await connected(h);

    h.client.emit(Events.InteractionCreate, { id: 'first' });
    h.client.emit(Events.InteractionCreate, { id: 'second' });
    const stopping = h.runtime.destroy();
    h.client.emit(Events.InteractionCreate, { id: 'late' });
    first.reject(new Error('command failed'));
    await flush();
    expect(handler).toHaveBeenCalledTimes(2);
    expect(h.client.destroy).not.toHaveBeenCalled();

    second.resolve(undefined);
    await stopping;
    expect(h.client.destroy).toHaveBeenCalledOnce();
  });

  it('logs a rejecting interaction handler instead of leaving it unhandled', async () => {
    const h = harness();
    h.runtime.onInteraction(() => Promise.reject(new Error('handler exploded')));
    await connected(h);
    h.client.emit(Events.InteractionCreate, { id: 'i2' });
    await flush();
    expect(
      h.lines.some((l) => l['msg'] === 'interaction handler failed' && l['level'] === 'error'),
    ).toBe(true);
  });
});

describe('DiscordRuntime gateway event listeners', () => {
  it('attaches before connect, so a listener sees clientReady emitted during login', async () => {
    const h = harness();
    const ready = vi.fn((_client: unknown): void => undefined);
    h.runtime.on(Events.ClientReady, ready);
    await connected(h);
    expect(ready).toHaveBeenCalledOnce();
  });

  it('is a no-op when offline and never builds a client', () => {
    const factory = vi.fn();
    const { write } = captureLogger();
    const logger = createLogger({ botId: 'discord-test', level: 'debug', write });
    const runtime = new DiscordRuntime({
      token: 'contract-test',
      applicationId: APP_ID,
      intents: ['Guilds'],
      logger,
      offline: true,
      clientFactory: factory,
    });
    expect(() => {
      runtime.on(Events.MessageCreate, () => undefined);
    }).not.toThrow();
    expect(factory).not.toHaveBeenCalled();
  });

  it('logs a throwing listener and still runs the other listeners on the same event', async () => {
    const h = harness();
    const second = vi.fn((_message: Message): void => undefined);
    h.runtime.on(Events.MessageCreate, () => {
      throw new Error('sync boom');
    });
    h.runtime.on(Events.MessageCreate, () => Promise.reject(new Error('async boom')));
    h.runtime.on(Events.MessageCreate, second);
    await connected(h);

    h.client.emit(Events.MessageCreate, { id: 'm1' });
    await flush();

    expect(second).toHaveBeenCalledOnce();
    const failures = h.lines.filter((l) => l['msg'] === 'gateway event handler failed');
    expect(failures).toHaveLength(2);
    expect(failures[0]).toMatchObject({ level: 'error', event: Events.MessageCreate });
    expect(JSON.stringify(h.lines)).not.toContain(TOKEN);
  });

  it('ignores events that arrive after shutdown has begun', async () => {
    const h = harness();
    const listener = vi.fn((_message: Message): void => undefined);
    h.runtime.on(Events.MessageCreate, listener);
    await connected(h);
    await h.runtime.destroy();

    h.client.emit(Events.MessageCreate, { id: 'late' });
    expect(listener).not.toHaveBeenCalled();
  });

  it('destroy waits for a running listener before it destroys the client', async () => {
    const h = harness();
    const release = Promise.withResolvers<undefined>();
    const listener = vi.fn((_message: Message) => release.promise);
    h.runtime.on(Events.MessageCreate, listener);
    await connected(h);

    h.client.emit(Events.MessageCreate, { id: 'slow' });
    const stopping = h.runtime.destroy();
    await flush();
    expect(listener).toHaveBeenCalledOnce();
    expect(h.client.destroy).not.toHaveBeenCalled();

    release.resolve(undefined);
    await stopping;
    expect(h.client.destroy).toHaveBeenCalledOnce();
  });
});

describe('DiscordRuntime client options', () => {
  it('builds the default client with the message cache disabled and other caches unchanged', async () => {
    const { write } = captureLogger();
    const logger = createLogger({ botId: 'discord-test', level: 'debug', write });
    const runtime = new DiscordRuntime({
      token: TOKEN,
      applicationId: APP_ID,
      intents: ['Guilds'],
      logger,
      offline: false,
    });
    const client = (runtime as unknown as { client: Client }).client;
    try {
      const makeCache = client.options.makeCache as unknown as (
        managerType: { name: string },
        holds: unknown,
        manager: { name: string },
      ) => { maxSize?: number };
      const messages = makeCache({ name: 'MessageManager' }, undefined, { name: 'MessageManager' });
      expect(messages.maxSize).toBe(0);
      const members = makeCache({ name: 'GuildMemberManager' }, undefined, {
        name: 'GuildMemberManager',
      });
      expect(members.maxSize).not.toBe(0);
    } finally {
      await runtime.destroy();
    }
  });
});
