/**
 * defineBot with a fake discord.js Client, so the real client factory, the
 * event attachment before connect, the onShutdown ordering and the awaited
 * scheduler stop run end to end without a gateway.
 */
import type * as DiscordJs from 'discord.js';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer as createHttpServer } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineBot, type Bot, type BotContext, type DefineBotOptions } from './bot.js';
import { Database } from './database.js';
import { sampleManifest } from './fixtures.test-helper.js';

const shared = vi.hoisted(() => ({
  /** Ordered record of lifecycle steps across the fake gateway, database and hooks. */
  log: [] as string[],
  clientOptions: [] as { intents: unknown; makeCache?: unknown }[],
}));

vi.mock('discord.js', async (importOriginal) => {
  const { EventEmitter } = await import('node:events');
  const actual = await importOriginal<typeof DiscordJs>();

  class FakeClient extends EventEmitter {
    readonly ws = {
      status: actual.Status.Idle,
      ping: -1,
      shards: new Map<number, { status: number }>([[0, { status: actual.Status.Connecting }]]),
    };
    readonly guilds = {
      cache: {
        map: (): never[] => [],
        size: 0,
      },
    };
    readonly rest = {
      put: (): Promise<undefined> => Promise.resolve(undefined),
    };

    constructor(options: { intents: unknown; makeCache?: unknown }) {
      super();
      shared.clientOptions.push(options);
    }

    login(token: string): Promise<string> {
      queueMicrotask(() => {
        this.ws.status = actual.Status.Ready;
        for (const shard of this.ws.shards.values()) shard.status = actual.Status.Ready;
        this.emit(actual.Events.ClientReady, this);
      });
      return Promise.resolve(token);
    }

    destroy(): Promise<void> {
      shared.log.push('gateway destroy');
      for (const shard of this.ws.shards.values()) shard.status = actual.Status.Disconnected;
      return Promise.resolve();
    }
  }

  return { ...actual, Client: FakeClient };
});

const TOKEN = 'bot-events-platform-token-0123'; // trufflehog:ignore
const DISCORD_TOKEN = 'bot-events-discord-token-0123456789'; // trufflehog:ignore

let rootDir: string;
let platform: { url: string; close(): Promise<void> } | null = null;
const bots: Bot[] = [];

/** A control plane that serves a valid config at once, so startup does not wait for retries. */
async function platformStub(): Promise<{ url: string; close(): Promise<void> }> {
  const server = createHttpServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ version: 1, global: { mode: 'quiet' }, guilds: {} }));
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${String(port)}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      }),
  };
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = (server.address() as AddressInfo).port;
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
  return port;
}

function fakeDatabase(): Database {
  return {
    sql: null,
    migrate: () => Promise.resolve([] as string[]),
    ping: () => Promise.resolve(true),
    close: () => {
      shared.log.push('database close');
      return Promise.resolve();
    },
  } as unknown as Database;
}

interface Started {
  bot: Bot;
  exit: ReturnType<typeof vi.fn<(code: number) => void>>;
}

async function startBot(
  options: Partial<DefineBotOptions<Record<string, unknown>>> = {},
  withDatabase = false,
): Promise<Started> {
  const port = await freePort();
  const exit = vi.fn<(code: number) => void>();
  const env: NodeJS.ProcessEnv = {
    BOT_ID: 'sample',
    DISCORD_TOKEN,
    DISCORD_APPLICATION_ID: '000000000000000000',
    PLATFORM_URL: platform?.url ?? '',
    PLATFORM_BOT_TOKEN: TOKEN,
    PROTOCOL_PORT: String(port),
    LOG_LEVEL: 'debug',
  };
  if (withDatabase) env['DATABASE_URL'] = 'postgres://fake:fake@127.0.0.1:1/fake'; // trufflehog:ignore
  const bot = defineBot<Record<string, unknown>>({ rootDir, exit, env, ...options });
  bots.push(bot);
  await bot.start();
  return { bot, exit };
}

/** Log lines written to stdout while `fn` runs. */
function captureStdout(): { lines: () => Record<string, unknown>[]; restore: () => void } {
  const written: string[] = [];
  const spy = vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
    written.push(String(chunk));
    return true;
  });
  return {
    lines: () =>
      written
        .flatMap((chunk) => chunk.split('\n'))
        .filter((line) => line.startsWith('{'))
        .map((line) => JSON.parse(line) as Record<string, unknown>),
    restore: () => {
      spy.mockRestore();
    },
  };
}

beforeEach(() => {
  shared.log.length = 0;
  shared.clientOptions.length = 0;
  rootDir = mkdtempSync(join(tmpdir(), 'sdk-events-'));
  writeFileSync(
    join(rootDir, 'bot.manifest.json'),
    JSON.stringify(sampleManifest({ id: 'sample' })),
  );
});

afterEach(async () => {
  for (const bot of bots.splice(0)) await bot.stop();
  vi.restoreAllMocks();
  vi.useRealTimers();
  await platform?.close();
  platform = null;
  rmSync(rootDir, { recursive: true, force: true });
});

describe('defineBot gateway events', () => {
  it('attaches events before connect, so clientReady reaches the listener', async () => {
    platform = await platformStub();
    const seen: string[] = [];
    await startBot({
      events: {
        clientReady: (ctx: BotContext<Record<string, unknown>>) => {
          seen.push(ctx.botId);
        },
      },
    });
    expect(seen).toEqual(['sample']);
  });

  it('builds the gateway client with the message cache disabled', async () => {
    platform = await platformStub();
    await startBot();
    expect(shared.clientOptions).toHaveLength(1);
    const options = shared.clientOptions[0];
    expect(options?.intents).toEqual([expect.any(Number)]);
    const makeCache = options?.makeCache as (
      managerType: { name: string },
      holds: unknown,
      manager: { name: string },
    ) => { maxSize?: number };
    expect(
      makeCache({ name: 'MessageManager' }, undefined, { name: 'MessageManager' }).maxSize,
    ).toBe(0);
  });
});

describe('defineBot onStopping', () => {
  it('runs before the scheduler stops and the gateway is destroyed', async () => {
    platform = await platformStub();
    vi.spyOn(Database, 'open').mockReturnValue(fakeDatabase());
    const { bot } = await startBot(
      {
        onStopping: () => {
          shared.log.push('onStopping');
        },
        onShutdown: () => {
          shared.log.push('onShutdown');
        },
      },
      true,
    );
    await bot.stop();
    expect(shared.log).toEqual(['onStopping', 'gateway destroy', 'onShutdown', 'database close']);
  });

  it('gives up after 2 s when the hook never finishes, and still stops', async () => {
    platform = await platformStub();
    vi.spyOn(Database, 'open').mockReturnValue(fakeDatabase());
    const { bot } = await startBot({ onStopping: () => new Promise<void>(() => undefined) }, true);
    const out = captureStdout();
    vi.useFakeTimers();
    try {
      const stopping = bot.stop();
      let stopped = false;
      void stopping.then(() => {
        stopped = true;
      });
      await vi.advanceTimersByTimeAsync(1999);
      expect(stopped).toBe(false);
      expect(shared.log).not.toContain('gateway destroy');
      await vi.advanceTimersByTimeAsync(1);
      await stopping;
      expect(out.lines().some((l) => l['msg'] === 'onStopping timed out')).toBe(true);
      expect(shared.log).toEqual(['gateway destroy', 'database close']);
    } finally {
      vi.useRealTimers();
      out.restore();
    }
  });

  it('logs a failing hook and still stops', async () => {
    platform = await platformStub();
    vi.spyOn(Database, 'open').mockReturnValue(fakeDatabase());
    const { bot } = await startBot(
      {
        onStopping: () => {
          throw new Error('leave broke');
        },
      },
      true,
    );
    const out = captureStdout();
    try {
      await bot.stop();
    } finally {
      out.restore();
    }
    expect(out.lines().find((l) => l['msg'] === 'onStopping failed')).toMatchObject({
      level: 'error',
    });
    expect(shared.log).toEqual(['gateway destroy', 'database close']);
  });
});

describe('defineBot onShutdown', () => {
  it('runs after the gateway is destroyed and before the database closes', async () => {
    platform = await platformStub();
    vi.spyOn(Database, 'open').mockReturnValue(fakeDatabase());
    const { bot } = await startBot(
      {
        onShutdown: () => {
          shared.log.push('onShutdown');
        },
      },
      true,
    );
    await bot.stop();
    expect(shared.log).toEqual(['gateway destroy', 'onShutdown', 'database close']);
  });

  it('logs a failing hook and still closes the database', async () => {
    platform = await platformStub();
    vi.spyOn(Database, 'open').mockReturnValue(fakeDatabase());
    const { bot } = await startBot(
      {
        onShutdown: () => {
          throw new Error('flush broke');
        },
      },
      true,
    );
    const out = captureStdout();
    try {
      await bot.stop();
    } finally {
      out.restore();
    }
    const failed = out.lines().find((l) => l['msg'] === 'onShutdown failed');
    expect(failed).toMatchObject({ level: 'error' });
    expect(shared.log).toContain('database close');
  });

  it('gives up after 5 s when the hook never finishes, and still closes the database', async () => {
    platform = await platformStub();
    vi.spyOn(Database, 'open').mockReturnValue(fakeDatabase());
    const { bot } = await startBot(
      {
        onShutdown: () => new Promise<void>(() => undefined),
      },
      true,
    );
    const out = captureStdout();
    vi.useFakeTimers();
    try {
      const stopping = bot.stop();
      let stopped = false;
      void stopping.then(() => {
        stopped = true;
      });
      await vi.advanceTimersByTimeAsync(4999);
      expect(stopped).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await stopping;
      expect(out.lines().some((l) => l['msg'] === 'onShutdown timed out')).toBe(true);
      expect(shared.log).toContain('database close');
    } finally {
      vi.useRealTimers();
      out.restore();
    }
  });

  it('waits for a running scheduled job before the gateway is destroyed', async () => {
    platform = await platformStub();
    let release: () => void = () => undefined;
    let started = false;
    const { bot } = await startBot({
      jobs: [
        {
          name: 'checkpoint',
          everyMs: 1000,
          run: () => {
            started = true;
            return new Promise<void>((resolve) => {
              release = () => {
                shared.log.push('job finished');
                resolve();
              };
            });
          },
        },
      ],
    });
    await vi.waitFor(
      () => {
        expect(started).toBe(true);
      },
      { timeout: 4000 },
    );

    const stopping = bot.stop();
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 50);
    });
    expect(shared.log).not.toContain('gateway destroy');
    release();
    await stopping;
    expect(shared.log).toEqual(['job finished', 'gateway destroy']);
  });
});
