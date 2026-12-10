import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineBot, type Bot, type DefineBotOptions } from './bot.js';
import { Database } from './database.js';
import { CONTRACT_TEST_TOKEN, type ConfigDocument } from './protocol.js';
import { sampleManifest } from './fixtures.test-helper.js';

const TOKEN = 'bot-test-platform-token-0123'; // trufflehog:ignore

/** A control plane stand-in: GET /v1/bots/<id>/config answers `status` with `body`. */
interface PlatformStub {
  url: string;
  close(): Promise<void>;
}

async function platformStub(status: number, body: unknown = null): Promise<PlatformStub> {
  const server: Server = createServer((_req: IncomingMessage, res: ServerResponse) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(body === null ? '{"error":"not provisioned"}' : JSON.stringify(body));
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

/** A port nothing listens on, so fetching config keeps retrying for the whole window. */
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

let rootDir: string;
let stub: PlatformStub | null = null;
const bots: Bot[] = [];

beforeEach(() => {
  rootDir = mkdtempSync(join(tmpdir(), 'sdk-bot-'));
  writeFileSync(
    join(rootDir, 'bot.manifest.json'),
    JSON.stringify(sampleManifest({ id: 'sample' })),
  );
});

afterEach(async () => {
  for (const bot of bots.splice(0)) await bot.stop();
  vi.restoreAllMocks();
  await stub?.close();
  stub = null;
  rmSync(rootDir, { recursive: true, force: true });
});

interface Harness {
  bot: Bot;
  port: number;
  exit: ReturnType<typeof vi.fn<(code: number) => void>>;
}

/** Starts a bot in offline mode with the control plane at `platformUrl`. */
async function startBot<C extends object = ConfigDocument>(
  platformUrl: string,
  options: Partial<DefineBotOptions<C>> = {},
  extraEnv: NodeJS.ProcessEnv = {},
): Promise<Harness> {
  const port = await freePort();
  const exit = vi.fn<(code: number) => void>();
  const bot = defineBot<C>({
    rootDir,
    exit,
    env: {
      BOT_ID: 'sample',
      DISCORD_TOKEN: CONTRACT_TEST_TOKEN,
      DISCORD_APPLICATION_ID: '000000000000000000',
      PLATFORM_URL: platformUrl,
      PLATFORM_BOT_TOKEN: TOKEN,
      PROTOCOL_PORT: String(port),
      LOG_LEVEL: 'error',
      ...extraEnv,
    },
    ...options,
  });
  bots.push(bot);
  void bot.start();
  await vi.waitFor(async () => {
    const res = await fetch(`http://127.0.0.1:${String(port)}/v1/health`, {
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    expect(res.status).toBeGreaterThan(0);
  });
  return { bot, port, exit };
}

async function pushConfig(port: number, body: unknown): Promise<{ status: number; json: unknown }> {
  const res = await fetch(`http://127.0.0.1:${String(port)}/v1/config`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

async function healthConfigVersion(port: number): Promise<unknown> {
  const res = await fetch(`http://127.0.0.1:${String(port)}/v1/health`, {
    headers: { authorization: `Bearer ${TOKEN}` },
  });
  return ((await res.json()) as { configVersion: unknown }).configVersion;
}

/** Commands derived from config fail for mode "loud", the way a builder rejecting a choice would. */
function commandsThatRejectLoud(config: Readonly<ConfigDocument>): never[] {
  if (config['mode'] === 'loud') throw new Error('choice list too long');
  return [];
}

const loudBody = {
  version: 1,
  global: { mode: 'loud', mapPool: [{ slug: 'mirage', name: 'Mirage' }] },
  guilds: {},
};

describe('defineBot SIGTERM during startup (sdk-2)', () => {
  it('exits 0 when SIGTERM arrives while the config fetch is still retrying', async () => {
    const { exit } = await startBot(`http://127.0.0.1:${String(await freePort())}`);
    process.emit('SIGTERM');
    await vi.waitFor(() => {
      expect(exit).toHaveBeenCalledWith(0);
    });
  });
});

describe('SIGTERM during migrations', () => {
  it('exits 0, not 1, when the migration fails after the pool was closed by the stop', async () => {
    stub = await platformStub(404);
    let migrationStarted = false;
    let failMigration: () => void = () => undefined;
    let closed = false;
    const fakeDatabase = {
      sql: null,
      migrate: () =>
        new Promise<string[]>((_resolve, reject) => {
          migrationStarted = true;
          failMigration = () => {
            reject(new Error('write CONNECTION_ENDED'));
          };
        }),
      ping: () => Promise.resolve(true),
      close: () => {
        closed = true;
        return Promise.resolve();
      },
    };
    vi.spyOn(Database, 'open').mockReturnValue(fakeDatabase as unknown as Database);
    const { exit } = await startBot(
      stub.url,
      {},
      { DATABASE_URL: 'postgres://fake:fake@127.0.0.1:1/fake' }, // trufflehog:ignore
    );
    await vi.waitFor(() => {
      expect(migrationStarted).toBe(true);
    });

    process.emit('SIGTERM');
    await vi.waitFor(() => {
      expect(closed).toBe(true);
    });
    failMigration();

    await vi.waitFor(() => {
      expect(exit).toHaveBeenCalledWith(0);
    });
    expect(exit).toHaveBeenCalledTimes(1);
  });
});

describe('signal listeners', () => {
  it('removes its SIGTERM and SIGINT listeners when stopped', async () => {
    const termBefore = process.listenerCount('SIGTERM');
    const intBefore = process.listenerCount('SIGINT');
    const { bot } = await startBot(`http://127.0.0.1:${String(await freePort())}`);
    expect(process.listenerCount('SIGTERM')).toBe(termBefore + 1);
    expect(process.listenerCount('SIGINT')).toBe(intBefore + 1);

    await bot.stop();
    expect(process.listenerCount('SIGTERM')).toBe(termBefore);
    expect(process.listenerCount('SIGINT')).toBe(intBefore);
  });

  it('keeps its SIGTERM listener while a POST /v1/shutdown stop is still pending', async () => {
    stub = await platformStub(404);
    const termBefore = process.listenerCount('SIGTERM');
    let closeStarted = false;
    let releaseClose: () => void = () => undefined;
    const fakeDatabase = {
      sql: null,
      migrate: () => Promise.resolve([] as string[]),
      ping: () => Promise.resolve(true),
      close: () => {
        closeStarted = true;
        return new Promise<void>((resolve) => {
          releaseClose = resolve;
        });
      },
    };
    vi.spyOn(Database, 'open').mockReturnValue(fakeDatabase as unknown as Database);
    const { port, exit } = await startBot(
      stub.url,
      {},
      { DATABASE_URL: 'postgres://fake:fake@127.0.0.1:1/fake' }, // trufflehog:ignore
    );
    expect(process.listenerCount('SIGTERM')).toBe(termBefore + 1);

    const res = await fetch(`http://127.0.0.1:${String(port)}/v1/shutdown`, {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    expect(res.status).toBe(202);
    await vi.waitFor(() => {
      expect(closeStarted).toBe(true);
    });

    // The stop is still pending here: a SIGTERM must reach a listener, not kill the process.
    process.emit('SIGTERM');
    expect(process.listenerCount('SIGTERM')).toBeGreaterThan(termBefore);
    expect(exit).not.toHaveBeenCalled();

    releaseClose();
    await vi.waitFor(() => {
      expect(exit).toHaveBeenCalledWith(0);
    });
    expect(exit).toHaveBeenCalledTimes(1);
    expect(process.listenerCount('SIGTERM')).toBe(termBefore);
  });
});

describe('config push answers (sdk-1)', () => {
  it('answers 422 and keeps the old config when a command definition cannot be built', async () => {
    stub = await platformStub(404);
    const { port } = await startBot(stub.url, { commands: commandsThatRejectLoud });

    const res = await pushConfig(port, loudBody);
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.json)).toMatch(/command definitions: choice list too long/);
    expect(await healthConfigVersion(port)).toBeNull();
  });

  it('answers 200 when a listener fails after the swap, because the bot already runs the version', async () => {
    stub = await platformStub(404);
    const onConfigChange = vi.fn(() => {
      throw new Error('hook broke');
    });
    const { port } = await startBot(stub.url, { onConfigChange });

    const res = await pushConfig(port, { ...loudBody, global: { mode: 'quiet' } });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ appliedVersion: 1 });
    expect(onConfigChange).toHaveBeenCalledTimes(1);
    expect(await healthConfigVersion(port)).toBe(1);
  });

  it('runs on schema defaults at startup when the fetched config cannot build its commands', async () => {
    stub = await platformStub(200, loudBody);
    const { port } = await startBot(stub.url, { commands: commandsThatRejectLoud });

    expect(await healthConfigVersion(port)).toBeNull();
  });
});
