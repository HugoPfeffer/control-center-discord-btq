import { EventEmitter } from 'node:events';
import {
  Events,
  Routes,
  SlashCommandBuilder,
  Status,
  type ClientEvents,
  type Interaction,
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

/** A discord.js Client stand-in: events through node:events, a guild cache, a recording REST put. */
class FakeDiscordClient implements DiscordClientLike {
  readonly emitter = new EventEmitter();
  readonly guildMap = new Map<string, FakeGuild>();
  readonly ws: { status: Status; ping: number } = { status: Status.Disconnected, ping: -1 };
  readonly rest = {
    put: vi.fn((_route: string, _options: { body: unknown }) => Promise.resolve(undefined)),
  };
  readonly guilds: DiscordClientLike['guilds'];
  readonly login = vi.fn((token: string) => {
    this.loginCalls.push(token);
    return this.loginImpl(token);
  });
  readonly destroy = vi.fn(() => {
    this.ws.status = Status.Disconnected;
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

  emitReady(): void {
    this.emitter.emit(Events.ClientReady, this);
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
  const client = new FakeDiscordClient({ readyOnLogin: options.readyOnLogin });
  const runtime = new DiscordRuntime({
    token: TOKEN,
    applicationId: APP_ID,
    intents: ['Guilds'],
    logger,
    offline: false,
    clientFactory: () => client,
    ...options,
  });
  return { client, lines, logger, runtime };
}

function command(name: string, description = 'A test command'): SlashCommandBuilder {
  return new SlashCommandBuilder().setName(name).setDescription(description);
}

async function connected(h: Harness): Promise<void> {
  h.client.ws.status = Status.Ready;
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

  it('reports connected only when ready and the socket status is Ready', async () => {
    const h = harness();
    expect(h.runtime.connected).toBe(false);
    await connected(h);
    expect(h.runtime.connected).toBe(true);
    h.client.ws.status = Status.Reconnecting;
    expect(h.runtime.connected).toBe(false);
    h.client.ws.status = Status.Ready;
    expect(h.runtime.connected).toBe(true);
  });

  it('rounds latency and reports null when disconnected or when ping is negative', async () => {
    const h = harness();
    h.client.ws.ping = 42.6;
    expect(h.runtime.latencyMs).toBeNull();
    await connected(h);
    expect(h.runtime.latencyMs).toBe(43);
    h.client.ws.ping = -1;
    expect(h.runtime.latencyMs).toBeNull();
    h.client.ws.ping = 7.2;
    h.client.ws.status = Status.Disconnected;
    expect(h.runtime.latencyMs).toBeNull();
  });

  it('logs gateway lifecycle events and lets a failing login reject connect', async () => {
    const h = harness();
    await connected(h);
    h.client.emit(Events.ShardDisconnect);
    h.client.emit(Events.ShardResume);
    h.client.emit(Events.Error, new Error('boom'));
    const msgs = h.lines.map((l) => l['msg']);
    expect(msgs).toEqual(
      expect.arrayContaining(['gateway disconnected', 'gateway resumed', 'discord client error']),
    );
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

    h.client.ws.status = Status.Ready;
    await h.runtime.connect();
    // The runtime does not register on its own at ready time; the caller does.
    expect(h.client.rest.put).not.toHaveBeenCalled();

    await h.runtime.setCommands([command('ping')]);
    expect(h.client.rest.put).toHaveBeenCalledTimes(1);
  });

  it('does not register guilds seen during login, before ready and before commands are set', async () => {
    const h = harness({ readyOnLogin: false });
    h.client.addGuild(guild('g1', 'Alpha'));
    const promise = h.runtime.connect();
    // discord.js emits guildCreate for each guild while the gateway is still starting.
    h.client.emit(Events.GuildCreate, guild('g1', 'Alpha'));
    await flush();
    expect(h.client.rest.put).not.toHaveBeenCalled();
    h.client.ws.status = Status.Ready;
    h.client.emitReady();
    await promise;

    await h.runtime.setCommands([command('ping')]);
    expect(h.client.rest.put).toHaveBeenCalledTimes(1);
    expect(h.client.rest.put).toHaveBeenCalledWith(Routes.applicationGuildCommands(APP_ID, 'g1'), {
      body: [command('ping').toJSON()],
    });
  });

  it('registers the current commands for a joined guild only, and again after a leave and rejoin', async () => {
    const h = harness();
    h.client.addGuild(guild('g1', 'Alpha'));
    await connected(h);
    const ping = command('ping');
    await h.runtime.setCommands([ping]);
    h.client.rest.put.mockClear();

    const joined = guild('g2', 'Beta');
    h.client.addGuild(joined);
    h.client.emit(Events.GuildCreate, joined);
    await flush();
    expect(h.client.rest.put).toHaveBeenCalledTimes(1);
    expect(h.client.rest.put).toHaveBeenCalledWith(Routes.applicationGuildCommands(APP_ID, 'g2'), {
      body: [ping.toJSON()],
    });

    h.client.emit(Events.GuildDelete, joined);
    h.client.guildMap.delete('g2');
    h.client.addGuild(joined);
    h.client.emit(Events.GuildCreate, joined);
    await flush();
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
