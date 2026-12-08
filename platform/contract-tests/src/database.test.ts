import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  compareMigrations,
  dropThrowaway,
  inspectBotSchema,
  migrationFiles,
  provisionThrowaway,
  quoteLiteral,
  roleFor,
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

const roleExists: Answer = (text) => (text.includes('pg_roles') ? [{ rolname: 'bot_hello' }] : []);
const ADMIN_URL = 'postgres://postgres:admin-pass@127.0.0.1:5432/platform'; // trufflehog:ignore

describe('roleFor', () => {
  it('prefixes bot_ and turns dashes into underscores', () => {
    expect(roleFor('hello')).toBe('bot_hello');
    expect(roleFor('platform-bot')).toBe('bot_platform_bot');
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
  it('issues the cleanup, then the production grant sequence, in order', async () => {
    const { client, statements } = fakeAdmin();
    const result = await provisionThrowaway(client, 'hello', ADMIN_URL);

    expect(statements.map((s) => s.text)).toEqual([
      'drop schema if exists "bot_hello" cascade',
      'select rolname from pg_roles where rolname = $1',
      'begin',
      expect.stringMatching(/^create role "bot_hello" login password '[A-Za-z0-9_-]+'$/),
      'create schema if not exists "bot_hello"',
      'grant usage, create on schema "bot_hello" to "bot_hello"',
      'alter role "bot_hello" set search_path = "bot_hello"',
      'revoke all on schema public from "bot_hello"',
      'commit',
    ]);
    expect(statements[1]?.params).toEqual(['bot_hello']);
    expect(result.role).toBe('bot_hello');
    expect(result.schema).toBe('bot_hello');
  });

  it('drops the schema, owned objects and role first when they are left from a previous run', async () => {
    const { client, statements } = fakeAdmin(roleExists);
    await provisionThrowaway(client, 'hello', ADMIN_URL);
    expect(statements.map((s) => s.text).slice(0, 5)).toEqual([
      'drop schema if exists "bot_hello" cascade',
      'select rolname from pg_roles where rolname = $1',
      'drop owned by "bot_hello"',
      'drop role "bot_hello"',
      'begin',
    ]);
  });

  it('puts the same password in the statement and the URL, and the URL names the role and admin host, port and database', async () => {
    const { client, statements } = fakeAdmin();
    const result = await provisionThrowaway(client, 'hello', ADMIN_URL);
    const url = new URL(result.databaseUrl);
    const createRole = statements.find((s) => s.text.startsWith('create role'));
    expect(createRole?.text).toBe(`create role "bot_hello" login password '${url.password}'`);
    expect(url.username).toBe('bot_hello');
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
    await dropThrowaway(client, 'bot_hello', 'bot_hello');
    expect(statements.map((s) => s.text)).toEqual([
      'drop schema if exists "bot_hello" cascade',
      'select rolname from pg_roles where rolname = $1',
    ]);
  });

  it('drops owned objects and the role after the schema when the role exists', async () => {
    const { client, statements } = fakeAdmin(roleExists);
    await dropThrowaway(client, 'bot_hello', 'bot_hello');
    expect(statements.map((s) => s.text)).toEqual([
      'drop schema if exists "bot_hello" cascade',
      'select rolname from pg_roles where rolname = $1',
      'drop owned by "bot_hello"',
      'drop role "bot_hello"',
    ]);
  });

  it('throws before any statement for an identifier that is not safe', async () => {
    const { client, statements } = fakeAdmin();
    await expect(dropThrowaway(client, 'bot_hello', 'public"; --')).rejects.toThrow(
      /invalid SQL identifier/,
    );
    expect(statements).toEqual([]);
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
