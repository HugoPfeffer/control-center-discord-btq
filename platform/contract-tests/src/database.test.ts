import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  compareMigrations,
  dropThrowaway,
  inspectBotSchema,
  looksLikePlatformDatabase,
  migrationFiles,
  provisionThrowaway,
  quoteLiteral,
  roleFor,
  throwawayName,
  type SqlClient,
} from './database.js';

type Answer = (text: string) => Record<string, unknown>[];

interface Statement {
  text: string;
  params: readonly unknown[] | undefined;
}

/** A SqlClient that records every statement and answers with canned rows. */
function fakeAdmin(answer: Answer = () => []): { client: SqlClient; statements: Statement[] } {
  const statements: Statement[] = [];
  const client: SqlClient = {
    query(text, params) {
      statements.push({ text, params });
      return Promise.resolve(answer(text));
    },
    end() {
      statements.push({ text: '<end>', params: undefined });
      return Promise.resolve();
    },
  };
  return { client, statements };
}

const roleExists: Answer = (text) =>
  text.includes('pg_roles') ? [{ rolname: 'ct_hello_deadbeef' }] : [];
const ADMIN_URL = 'postgres://postgres:admin-pass@127.0.0.1:5432/platform'; // trufflehog:ignore

describe('roleFor', () => {
  it('prefixes bot_ and turns dashes into underscores', () => {
    expect(roleFor('hello')).toBe('bot_hello');
    expect(roleFor('platform-bot')).toBe('bot_platform_bot');
  });
});

describe('throwawayName', () => {
  it('is ct_ plus the id with dashes as underscores, plus an 8-hex suffix', () => {
    expect(throwawayName('hello', 'deadbeef')).toBe('ct_hello_deadbeef');
    expect(throwawayName('platform-bot', '0a1b2c3d')).toBe('ct_platform_bot_0a1b2c3d');
  });

  it('draws a random 8-hex suffix when none is given, different on each call', () => {
    const a = throwawayName('hello');
    const b = throwawayName('hello');
    expect(a).toMatch(/^ct_hello_[0-9a-f]{8}$/);
    expect(b).toMatch(/^ct_hello_[0-9a-f]{8}$/);
    expect(a).not.toBe(b);
  });

  it('never equals a production name', () => {
    expect(throwawayName('hello')).not.toBe(roleFor('hello'));
    expect(throwawayName('hello').startsWith('bot_')).toBe(false);
  });

  it('fits the 63-character identifier limit for the longest allowed bot id', () => {
    const name = throwawayName('a'.repeat(32));
    expect(name).toHaveLength(44);
    expect(name.length).toBeLessThanOrEqual(63);
  });
});

describe('quoteLiteral', () => {
  it('wraps in single quotes and doubles embedded ones', () => {
    expect(quoteLiteral('abc')).toBe("'abc'");
    expect(quoteLiteral("it's'x")).toBe("'it''s''x'");
  });
});

describe('compareMigrations', () => {
  it('reports nothing when every file is recorded once', () => {
    expect(compareMigrations(['0001_a.sql', '0002_b.sql'], ['0001_a.sql', '0002_b.sql'])).toEqual({
      missing: [],
      unexpected: [],
      duplicated: [],
    });
  });

  it('reports a file that is not recorded as missing', () => {
    expect(compareMigrations(['0001_a.sql', '0002_b.sql'], ['0001_a.sql'])).toEqual({
      missing: ['0002_b.sql'],
      unexpected: [],
      duplicated: [],
    });
  });

  it('reports a recorded name with no file as unexpected', () => {
    expect(compareMigrations(['0001_a.sql'], ['0001_a.sql', '0009_gone.sql'])).toEqual({
      missing: [],
      unexpected: ['0009_gone.sql'],
      duplicated: [],
    });
  });

  it('reports a name recorded twice as duplicated', () => {
    expect(compareMigrations(['0001_a.sql'], ['0001_a.sql', '0001_a.sql'])).toEqual({
      missing: [],
      unexpected: [],
      duplicated: ['0001_a.sql'],
    });
  });

  it('is empty on both sides', () => {
    expect(compareMigrations([], [])).toEqual({ missing: [], unexpected: [], duplicated: [] });
  });
});

describe('migrationFiles', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'contract-migrations-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('returns sorted names matching the SDK pattern and ignores the rest', () => {
    mkdirSync(join(dir, 'migrations'));
    for (const name of [
      '0002_second.sql',
      '0001_first.sql',
      'README.md',
      '0003_Bad_Case.sql',
      '3_short.sql',
      '0004_ok-name_2.sql',
      '0005_notsql.txt',
    ]) {
      writeFileSync(join(dir, 'migrations', name), '');
    }
    expect(migrationFiles(dir)).toEqual([
      '0001_first.sql',
      '0002_second.sql',
      '0004_ok-name_2.sql',
    ]);
  });

  it('returns an empty list when the migrations folder is missing', () => {
    expect(migrationFiles(dir)).toEqual([]);
  });
});

describe('provisionThrowaway', () => {
  it('issues exactly the grant sequence, with no drop statements, for a fixed suffix', async () => {
    const { client, statements } = fakeAdmin();
    const result = await provisionThrowaway(client, 'hello', ADMIN_URL, 'deadbeef');

    expect(statements.map((s) => s.text)).toEqual([
      'begin',
      expect.stringMatching(/^create role "ct_hello_deadbeef" login password '[A-Za-z0-9_-]+'$/),
      'create schema if not exists "ct_hello_deadbeef"',
      'grant usage, create on schema "ct_hello_deadbeef" to "ct_hello_deadbeef"',
      'alter role "ct_hello_deadbeef" set search_path = "ct_hello_deadbeef"',
      'revoke all on schema public from "ct_hello_deadbeef"',
      'commit',
    ]);
    expect(result.role).toBe('ct_hello_deadbeef');
    expect(result.schema).toBe('ct_hello_deadbeef');
  });

  it('issues no drop statement at all, even when a same-looking role exists', async () => {
    const { client, statements } = fakeAdmin(roleExists);
    await provisionThrowaway(client, 'hello', ADMIN_URL);
    expect(statements.some((s) => s.text.includes('drop'))).toBe(false);
  });

  it('names the role and schema with the ct_ prefix, never the production bot_ name', async () => {
    const { client, statements } = fakeAdmin();
    const result = await provisionThrowaway(client, 'platform-bot', ADMIN_URL);
    expect(result.role).toMatch(/^ct_platform_bot_[0-9a-f]{8}$/);
    expect(result.schema).toBe(result.role);
    expect(statements.some((s) => s.text.includes('"bot_'))).toBe(false);
  });

  it('puts the same password in the statement and the URL, and the URL names the role and admin host, port and database', async () => {
    const { client, statements } = fakeAdmin();
    const result = await provisionThrowaway(client, 'hello', ADMIN_URL);
    const url = new URL(result.databaseUrl);
    const createRole = statements.find((s) => s.text.startsWith('create role'));
    expect(createRole?.text).toBe(`create role "${result.role}" login password '${url.password}'`);
    expect(url.username).toBe(result.role);
    expect(url.host).toBe('127.0.0.1:5432');
    expect(url.pathname).toBe('/platform');
    expect(url.password).not.toBe('admin-pass');
    expect(url.password.length).toBeGreaterThanOrEqual(24);
  });

  it('rolls back and rethrows when a grant fails', async () => {
    const statements: string[] = [];
    const client: SqlClient = {
      query(text) {
        statements.push(text);
        if (text.startsWith('grant')) return Promise.reject(new Error('denied'));
        return Promise.resolve([]);
      },
      end() {
        return Promise.resolve();
      },
    };
    await expect(provisionThrowaway(client, 'hello', ADMIN_URL)).rejects.toThrow('denied');
    expect(statements).toContain('rollback');
    expect(statements).not.toContain('commit');
  });

  it('throws before any statement for an identifier that is not safe', async () => {
    const { client, statements } = fakeAdmin();
    await expect(provisionThrowaway(client, 'Bad Id', ADMIN_URL)).rejects.toThrow(
      /invalid SQL identifier/,
    );
    await expect(provisionThrowaway(client, 'x;drop table y', ADMIN_URL)).rejects.toThrow(
      /invalid SQL identifier/,
    );
    expect(statements).toEqual([]);
  });
});

describe('dropThrowaway', () => {
  it('drops the schema only when the role is absent', async () => {
    const { client, statements } = fakeAdmin();
    await dropThrowaway(client, 'ct_hello_deadbeef', 'ct_hello_deadbeef');
    expect(statements.map((s) => s.text)).toEqual([
      'drop schema if exists "ct_hello_deadbeef" cascade',
      'select rolname from pg_roles where rolname = $1',
    ]);
  });

  it('drops owned objects and the role after the schema when the role exists', async () => {
    const { client, statements } = fakeAdmin(roleExists);
    await dropThrowaway(client, 'ct_hello_deadbeef', 'ct_hello_deadbeef');
    expect(statements.map((s) => s.text)).toEqual([
      'drop schema if exists "ct_hello_deadbeef" cascade',
      'select rolname from pg_roles where rolname = $1',
      'drop owned by "ct_hello_deadbeef"',
      'drop role "ct_hello_deadbeef"',
    ]);
  });

  it('refuses a production bot_hello role and schema before any statement', async () => {
    const { client, statements } = fakeAdmin(roleExists);
    await expect(dropThrowaway(client, 'bot_hello', 'bot_hello')).rejects.toThrow(
      /refusing to drop/,
    );
    expect(statements).toEqual([]);
  });

  it('refuses when only one of the two names is a production name', async () => {
    const { client, statements } = fakeAdmin();
    await expect(dropThrowaway(client, 'ct_hello_deadbeef', 'bot_hello')).rejects.toThrow(
      /refusing to drop/,
    );
    await expect(dropThrowaway(client, 'bot_hello', 'ct_hello_deadbeef')).rejects.toThrow(
      /refusing to drop/,
    );
    expect(statements).toEqual([]);
  });

  it('throws before any statement for an identifier that is not safe', async () => {
    const { client, statements } = fakeAdmin();
    await expect(dropThrowaway(client, 'ct_hello_deadbeef', 'ct_"; --')).rejects.toThrow(
      /invalid SQL identifier/,
    );
    expect(statements).toEqual([]);
  });
});

describe('looksLikePlatformDatabase', () => {
  it('is true when platform.bots exists', async () => {
    const { client, statements } = fakeAdmin(() => [{ table_name: 'bots' }]);
    await expect(looksLikePlatformDatabase(client)).resolves.toBe(true);
    expect(statements[0]?.params).toEqual(['platform', 'bots']);
  });

  it('is false when no such table exists', async () => {
    const { client } = fakeAdmin(() => []);
    await expect(looksLikePlatformDatabase(client)).resolves.toBe(false);
  });
});

describe('inspectBotSchema', () => {
  it('reads the migrations table, the recorded names and stray tables', async () => {
    const { client, statements } = fakeAdmin((text) => {
      if (text.includes('information_schema')) return [{ table_name: '_migrations' }];
      if (text.includes('_migrations')) return [{ name: '0001_a.sql' }, { name: '0002_b.sql' }];
      return [{ schemaname: 'public', tablename: 'leaked' }];
    });
    const result = await inspectBotSchema(client, 'bot_hello', 'bot_hello');
    expect(result).toEqual({
      migrationsTable: true,
      recorded: ['0001_a.sql', '0002_b.sql'],
      strayTables: ['public.leaked'],
    });
    expect(statements.map((s) => s.text)).toEqual([
      'select table_name from information_schema.tables where table_schema = $1 and table_name = $2',
      'select name from "bot_hello"._migrations order by name',
      'select schemaname, tablename from pg_tables where tableowner = $1 and schemaname <> $2 order by schemaname, tablename',
    ]);
    expect(statements[0]?.params).toEqual(['bot_hello', '_migrations']);
    expect(statements[2]?.params).toEqual(['bot_hello', 'bot_hello']);
  });

  it('reports no recorded names and does not query the table when it is missing', async () => {
    const { client, statements } = fakeAdmin();
    const result = await inspectBotSchema(client, 'bot_hello', 'bot_hello');
    expect(result).toEqual({ migrationsTable: false, recorded: [], strayTables: [] });
    expect(statements.some((s) => s.text.includes('"bot_hello"._migrations'))).toBe(false);
  });
});
