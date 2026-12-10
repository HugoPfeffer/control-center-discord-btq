import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { checkDatabaseSchema, checkSigtermShutdown, type Session } from './dynamic-checks.js';
import { ProtocolValidators } from './openapi.js';
import { CheckContext } from './report.js';
import type { BotTarget } from './target.js';

const healthy = { status: 'ok', checks: { database: 'ok' } };
const inspected = {
  migrationsTable: true,
  recorded: ['0001_a.sql'],
  strayTables: [] as string[],
};

function run(overrides: Partial<Parameters<typeof checkDatabaseSchema>[1]>): CheckContext {
  const ctx = new CheckContext();
  checkDatabaseSchema(ctx, {
    lastHealth: healthy,
    role: 'bot_hello',
    schema: 'bot_hello',
    inspection: inspected,
    files: ['0001_a.sql'],
    ...overrides,
  });
  return ctx;
}

describe('checkDatabaseSchema', () => {
  it('passes when health is ok, migrations match and nothing strays', () => {
    const ctx = run({});
    expect(ctx.failures).toEqual([]);
    expect(ctx.notes).toEqual(['1 migration files recorded in bot_hello._migrations']);
  });

  it('fails when the last health snapshot does not say database ok', () => {
    const ctx = run({ lastHealth: { checks: { database: 'fail' } } });
    expect(ctx.failures).toEqual([
      'health checks.database: expected "ok" in the last health snapshot, got "fail"',
    ]);
  });

  it('fails when no health snapshot was taken', () => {
    const ctx = run({ lastHealth: null });
    expect(ctx.failures).toContain('no health snapshot was taken during the run');
  });

  it('fails when the _migrations table is missing', () => {
    const ctx = run({ inspection: { migrationsTable: false, recorded: [], strayTables: [] } });
    expect(ctx.failures).toContain('table _migrations does not exist in schema "bot_hello"');
  });

  it('reports missing, unexpected, duplicated and stray entries precisely', () => {
    const ctx = run({
      files: ['0001_a.sql', '0002_b.sql'],
      inspection: {
        migrationsTable: true,
        recorded: ['0001_a.sql', '0001_a.sql', '0009_gone.sql'],
        strayTables: ['public.leaked'],
      },
    });
    expect(ctx.failures).toEqual([
      'migration file 0002_b.sql is not recorded in bot_hello._migrations',
      'bot_hello._migrations records 0009_gone.sql, which is not in migrations/',
      'bot_hello._migrations records 0001_a.sql more than once',
      'role bot_hello owns table public.leaked, outside its schema',
    ]);
  });
});

/** A bot stand-in whose GET /v1/health answers, and whose exit code and SIGTERM handling the test sets. */
function fakeTarget(exitCode: number | null): {
  target: BotTarget;
  terminated: () => number;
  killed: () => number;
  close: () => Promise<void>;
} {
  let terminated = 0;
  let killed = 0;
  const server: Server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'starting' }));
  });
  const ready = new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const target: BotTarget = {
    get baseUrl(): string {
      const address = server.address() as AddressInfo | null;
      return `http://127.0.0.1:${String(address?.port ?? 0)}`;
    },
    stdout: [],
    stderr: [],
    waitForExit: () => Promise.resolve(exitCode),
    terminate: () => {
      terminated += 1;
      return Promise.resolve();
    },
    kill: () => {
      killed += 1;
      return Promise.resolve();
    },
  };
  return {
    target,
    terminated: () => terminated,
    killed: () => killed,
    close: async () => {
      await ready;
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    },
  };
}

const servers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of servers.splice(0)) await close();
});

function sessionFor(target: BotTarget): Session {
  return {
    target,
    env: {
      BOT_ID: 'sample',
      DISCORD_TOKEN: 'contract-test',
      DISCORD_APPLICATION_ID: '000000000000000000',
      PLATFORM_URL: 'http://127.0.0.1:1',
      PLATFORM_BOT_TOKEN: 'token-for-test',
      LOG_LEVEL: 'debug',
    },
    manifest: { raw: '', value: {}, id: 'sample', configSchema: {} },
    validators: new ProtocolValidators(),
    lastHealth: null,
  };
}

describe('checkSigtermShutdown', () => {
  it('passes when a bot that is still starting exits 0 on SIGTERM', async () => {
    const fake = fakeTarget(0);
    servers.push(fake.close);
    const ctx = new CheckContext();
    await checkSigtermShutdown(sessionFor(fake.target), ctx, () => fake.target);
    expect(ctx.failures).toEqual([]);
    expect(fake.terminated()).toBe(1);
    expect(fake.killed()).toBe(1);
  });

  it('fails when the bot does not exit within the window after SIGTERM', async () => {
    const fake = fakeTarget(null);
    servers.push(fake.close);
    const ctx = new CheckContext();
    await checkSigtermShutdown(sessionFor(fake.target), ctx, () => fake.target);
    expect(ctx.failures).toEqual(['bot did not exit within 10 s of SIGTERM sent during startup']);
  });

  it('fails on a non-zero exit code after SIGTERM', async () => {
    const fake = fakeTarget(143);
    servers.push(fake.close);
    const ctx = new CheckContext();
    await checkSigtermShutdown(sessionFor(fake.target), ctx, () => fake.target);
    expect(ctx.failures).toEqual(['exit code after SIGTERM during startup: expected 0, got 143']);
  });
});
