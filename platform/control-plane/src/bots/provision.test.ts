import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MemoryStore } from '../db/memory.js';
import { memoryLogger } from '../logger.js';
import { botDatabaseUrl, provision, roleFor, upsertEnvLines } from './provision.js';

describe('provision', () => {
  it('derives role and database url', () => {
    expect(roleFor('cs2-tracker')).toBe('bot_cs2_tracker');
    expect(
      botDatabaseUrl('postgres://platform_cp:secret@postgres:5432/platform', 'bot_x', 'p w'), // trufflehog:ignore
    ).toBe('postgres://bot_x:p%20w@postgres:5432/platform'); // trufflehog:ignore
  });

  it('upserts env lines without touching other keys', () => {
    const out = upsertEnvLines('DISCORD_TOKEN=abc\nDATABASE_URL=old\n', {
      DATABASE_URL: 'new',
      PLATFORM_BOT_TOKEN: 't',
    });
    expect(out).toBe('DISCORD_TOKEN=abc\nDATABASE_URL=new\nPLATFORM_BOT_TOKEN=t\n');
    expect(upsertEnvLines('', { A: '1' })).toBe('A=1\n');
  });

  it('creates role, row and env file once; rotates only when asked', async () => {
    const store = new MemoryStore();
    const { logger } = memoryLogger();
    const envDir = await mkdtemp(join(tmpdir(), 'env-'));
    const base = {
      store,
      logger,
      platformDatabaseUrl: 'postgres://platform_cp:s@postgres:5432/platform', // trufflehog:ignore
      envDir,
    };

    const first = await provision({ ...base, id: 'hello' });
    expect(first).toMatchObject({
      created: true,
      rotated: false,
      role: 'bot_hello',
      schema: 'bot_hello',
    });
    const file = await readFile(first.envFile, 'utf8');
    expect(file).toContain('DISCORD_TOKEN=\n');
    expect(file).toMatch(/DATABASE_URL=postgres:\/\/bot_hello:.+@postgres:5432\/platform\n/);
    expect(file).toMatch(/PLATFORM_BOT_TOKEN=[0-9a-f]{64}\n/);
    expect(((await stat(first.envFile)).mode & 0o777).toString(8)).toBe('600');
    const token1 = (await store.getBot('hello'))?.protocolToken;
    expect(store.roles.get('bot_hello')?.schema).toBe('bot_hello');

    const again = await provision({ ...base, id: 'hello' });
    expect(again).toMatchObject({ created: false, rotated: false });
    expect((await store.getBot('hello'))?.protocolToken).toBe(token1);

    const rotated = await provision({ ...base, id: 'hello', rotate: true });
    expect(rotated).toMatchObject({ created: false, rotated: true });
    expect((await store.getBot('hello'))?.protocolToken).not.toBe(token1);
    expect(await readFile(first.envFile, 'utf8')).toContain('DISCORD_TOKEN=\n');
  });

  it('refuses to report already provisioned when the env file with the credentials is gone', async () => {
    const store = new MemoryStore();
    const { logger } = memoryLogger();
    const envDir = await mkdtemp(join(tmpdir(), 'env-'));
    const base = {
      store,
      logger,
      platformDatabaseUrl: 'postgres://platform_cp:s@postgres:5432/platform', // trufflehog:ignore
      envDir,
      id: 'hello',
    };
    const first = await provision(base);
    const token1 = (await store.getBot('hello'))?.protocolToken;
    await rm(first.envFile);

    // The role and row exist, but the password was only ever in the file: a rerun must not pretend all is well.
    await expect(provision(base)).rejects.toThrow(/--rotate-token/);
    expect((await store.getBot('hello'))?.protocolToken).toBe(token1);

    const repaired = await provision({ ...base, rotate: true });
    expect(repaired).toMatchObject({ created: false, rotated: true });
    expect(await readFile(first.envFile, 'utf8')).toMatch(/PLATFORM_BOT_TOKEN=[0-9a-f]{64}\n/);
  });

  it('rejects invalid ids', async () => {
    const store = new MemoryStore();
    const { logger } = memoryLogger();
    await expect(
      provision({
        id: '-bad',
        store,
        logger,
        platformDatabaseUrl: 'postgres://a:b@c/d', // trufflehog:ignore
        envDir: tmpdir(),
      }),
    ).rejects.toThrow(/invalid bot id/);
  });
});
