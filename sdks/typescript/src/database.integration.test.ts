import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres, { type Sql } from 'postgres';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Database } from './database.js';
import { createLogger } from './logger.js';

/**
 * Runs only when TEST_DATABASE_URL is set (CI provides Postgres 16). The URL is
 * an admin connection; the suite creates a throwaway login role and schema and
 * drops both afterwards.
 */
const ADMIN_URL = process.env['TEST_DATABASE_URL'];

const CREATE = `create table items (
  guild_id text not null,
  value text,
  updated_at timestamptz not null default now(),
  primary key (guild_id)
);`;

const ADD_COLUMN = 'alter table items add column note text;';

function roleUrlFor(adminUrl: string, role: string, password: string): string {
  const url = new URL(adminUrl);
  url.username = role;
  url.password = password;
  return url.toString();
}

/** Returns a connection that beforeAll has created. Throws if setup never got that far. */
function conn(sql: Sql | undefined, name: string): Sql {
  if (sql === undefined) throw new Error(`${name} connection was not created in beforeAll`);
  return sql;
}

/** Runs one cleanup step and ignores its error, so later steps still run and the original failure stays visible. */
async function cleanupStep(step: () => Promise<unknown>): Promise<void> {
  try {
    await step();
  } catch {
    // Cleanup is best effort; a setup failure is what the test run must report.
  }
}

describe.skipIf(!ADMIN_URL)('Database.migrate against Postgres', () => {
  let admin: Sql | undefined;
  let roleSql: Sql | undefined;
  let roleUrl: string;
  // Fixed when the describe block is collected, so cleanup can always name them.
  const hex = randomBytes(6).toString('hex');
  const schema = `sdk_it_${hex}`;
  const role = `sdk_it_role_${hex}`;
  let db: Database | null = null;
  const tempDirs: string[] = [];

  beforeAll(async () => {
    const url = ADMIN_URL ?? '';
    const password = randomBytes(18).toString('hex');
    admin = postgres(url, { max: 1, onnotice: () => undefined });
    // Mirrors createBotRole in platform/control-plane/src/db/pg.ts.
    await admin.unsafe(`create role "${role}" login password '${password}'`); // trufflehog:ignore
    await admin.unsafe(`create schema "${schema}"`);
    await admin.unsafe(`grant usage, create on schema "${schema}" to "${role}"`);
    await admin.unsafe(`alter role "${role}" set search_path = "${schema}"`);
    await admin.unsafe(`revoke all on schema public from "${role}"`);
    roleUrl = roleUrlFor(url, role, password);
    roleSql = postgres(roleUrl, { max: 1, onnotice: () => undefined });
  });

  afterAll(async () => {
    // Each step is guarded: if beforeAll failed halfway, the connections or
    // the schema may not exist, and that error must not replace the real one.
    const roleConn = roleSql;
    const adminConn = admin;
    if (roleConn !== undefined) {
      await cleanupStep(() => roleConn.end({ timeout: 5 }));
    }
    if (adminConn !== undefined) {
      await cleanupStep(() => adminConn.unsafe(`drop schema if exists "${schema}" cascade`));
      await cleanupStep(() => adminConn.unsafe(`drop owned by "${role}"`));
      await cleanupStep(() => adminConn.unsafe(`drop role if exists "${role}"`));
      await cleanupStep(() => adminConn.end({ timeout: 5 }));
    }
  });

  beforeEach(async () => {
    // Each test starts with an empty schema: drop whatever earlier tests created.
    const roleConn = conn(roleSql, 'role');
    const tables = await roleConn<{ tablename: string }[]>`
      select tablename from pg_tables where schemaname = ${schema}`;
    for (const t of tables) {
      await roleConn.unsafe(`drop table if exists "${schema}"."${t.tablename}" cascade`);
    }
  });

  afterEach(async () => {
    await db?.close();
    db = null;
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  async function folderWith(files: Record<string, string>): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'sdk-it-migrations-'));
    tempDirs.push(dir);
    for (const [name, body] of Object.entries(files)) {
      await writeFile(join(dir, name), body);
    }
    return dir;
  }

  function openDb(): Database {
    db = Database.open(roleUrl, createLogger({ botId: 'sdk-it', write: () => undefined }));
    return db;
  }

  async function appliedNames(): Promise<string[]> {
    const rows = await conn(roleSql, 'role')<{ name: string }[]>`
      select name from _migrations order by name`;
    return rows.map((r) => r.name);
  }

  it('applies 0001 and 0002 in order and creates the table in the role schema, not public', async () => {
    const roleConn = conn(roleSql, 'role');
    const dir = await folderWith({
      '0002_add_column.sql': ADD_COLUMN,
      '0001_create.sql': CREATE,
    });
    const applied = await openDb().migrate(dir);
    expect(applied).toEqual(['0001_create.sql', '0002_add_column.sql']);

    const columns = await roleConn<{ column_name: string }[]>`
      select column_name from information_schema.columns
      where table_schema = ${schema} and table_name = 'items'
      order by ordinal_position`;
    expect(columns.map((c) => c.column_name)).toEqual(['guild_id', 'value', 'updated_at', 'note']);

    const [inPublic] = await conn(admin, 'admin')<{ r: string | null }[]>`
      select to_regclass('public.items')::text as r`;
    expect(inPublic?.r).toBeNull();
    expect(await appliedNames()).toEqual(['0001_create.sql', '0002_add_column.sql']);
  });

  it('applies nothing and returns an empty list on a second run', async () => {
    const dir = await folderWith({ '0001_create.sql': CREATE, '0002_add_column.sql': ADD_COLUMN });
    const database = openDb();
    expect(await database.migrate(dir)).toHaveLength(2);
    expect(await database.migrate(dir)).toEqual([]);
    expect(await appliedNames()).toHaveLength(2);
  });

  it('applies only a migration added later', async () => {
    const dir = await folderWith({ '0001_create.sql': CREATE, '0002_add_column.sql': ADD_COLUMN });
    const database = openDb();
    await database.migrate(dir);
    await writeFile(
      join(dir, '0003_add_index.sql'),
      'create index items_value_idx on items (value);',
    );
    expect(await database.migrate(dir)).toEqual(['0003_add_index.sql']);

    const indexes = await conn(roleSql, 'role')<{ indexname: string }[]>`
      select indexname from pg_indexes where schemaname = ${schema} and tablename = 'items'`;
    expect(indexes.map((i) => i.indexname)).toContain('items_value_idx');
  });

  it('ignores files that do not match NNNN_name.sql', async () => {
    const dir = await folderWith({
      'README.md': '# notes, not SQL',
      '1_bad.sql': 'this is not sql at all;',
      '0002_Upper.sql': 'this is not sql either;',
      '0003.sql': 'nonsense;',
      '0001_ok.sql': 'create table ok_table (id int);',
    });
    expect(await openDb().migrate(dir)).toEqual(['0001_ok.sql']);
    expect(await appliedNames()).toEqual(['0001_ok.sql']);
  });

  it('rolls back a failing migration, records nothing for it, and keeps earlier ones', async () => {
    const dir = await folderWith({
      '0001_ok.sql': 'create table part_one (id int);',
      '0002_broken.sql': 'create table partial_table (id int);\nselect * from does_not_exist;',
    });
    await expect(openDb().migrate(dir)).rejects.toThrow();

    expect(await appliedNames()).toEqual(['0001_ok.sql']);
    const partial = await conn(roleSql, 'role')<{ table_name: string }[]>`
      select table_name from information_schema.tables
      where table_schema = ${schema} and table_name = 'partial_table'`;
    expect(partial).toEqual([]);
    const kept = await conn(roleSql, 'role')<{ table_name: string }[]>`
      select table_name from information_schema.tables
      where table_schema = ${schema} and table_name = 'part_one'`;
    expect(kept).toHaveLength(1);
  });

  it('pings a live connection', async () => {
    expect(await openDb().ping()).toBe(true);
  });

  it('rejects a statement against another schema for this role', async () => {
    await expect(
      conn(roleSql, 'role').unsafe('create table public.should_fail (id int)'),
    ).rejects.toThrow();
    const leaked = await conn(admin, 'admin')<{ r: string | null }[]>`
      select to_regclass('public.should_fail')::text as r`;
    expect(leaked[0]?.r).toBeNull();
  });

  it('returns an empty list for a migrations folder that does not exist', async () => {
    const missing = join(tmpdir(), `sdk-it-missing-${randomBytes(6).toString('hex')}`);
    await expect(openDb().migrate(missing)).resolves.toEqual([]);
  });
});
