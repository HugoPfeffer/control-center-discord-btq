/**
 * Throwaway Postgres for check 10. Mirrors what `control-plane provision` does
 * (control-plane/src/db/pg.ts createBotRole): a login role, a schema of the
 * same name owned by the admin, USAGE and CREATE on that schema, search_path
 * set to it, and nothing on public. Also the read side: what the bot recorded
 * in its _migrations table and whether it left tables outside its schema.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import postgres from 'postgres';

/** The subset of a postgres.js client this module uses. Tests pass a fake. */
export interface SqlClient {
  query(text: string, params?: readonly unknown[]): Promise<Record<string, unknown>[]>;
  end(): Promise<void>;
}

export interface Throwaway {
  role: string;
  schema: string;
  databaseUrl: string;
}

export interface SchemaInspection {
  migrationsTable: boolean;
  recorded: string[];
  strayTables: string[];
}

export interface MigrationComparison {
  missing: string[];
  unexpected: string[];
  duplicated: string[];
}

/** Same pattern the SDK applies to migrations/ (sdks/typescript/src/database.ts). */
const MIGRATION_FILE = /^\d{4}_[a-z0-9_-]+\.sql$/;
const IDENT = /^[a-z_][a-z0-9_]*$/;

export function connect(url: string): SqlClient {
  const sql = postgres(url, {
    max: 1,
    onnotice: () => undefined,
  });
  return {
    async query(text, params) {
      const values = (params ?? []) as postgres.SerializableParameter[];
      const rows = await sql.unsafe(text, values);
      return [...rows];
    },
    async end() {
      await sql.end({ timeout: 5 });
    },
  };
}

/** Prefix every throwaway role and schema carries. Production names never start with it. */
const THROWAWAY_PREFIX = 'ct_';

/**
 * Role and schema name for one contract-test run: `ct_<id>_<8 hex>`. The random
 * suffix makes each run's names unique, so nothing is ever dropped that this run
 * did not create. The optional suffix exists so tests can be deterministic.
 */
export function throwawayName(botId: string, suffix?: string): string {
  const hex = suffix ?? randomBytes(4).toString('hex');
  return `${THROWAWAY_PREFIX}${botId.replaceAll('-', '_')}_${hex}`;
}

/** Quotes an identifier after checking it; throws before anything reaches SQL. */
function ident(name: string): string {
  if (!IDENT.test(name) || name.length > 63) {
    throw new Error(`unsafe or invalid SQL identifier "${name}"`);
  }
  return `"${name}"`;
}

/** Single-quoted SQL string literal with embedded quotes doubled. */
export function quoteLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

async function roleExists(admin: SqlClient, role: string): Promise<boolean> {
  const rows = await admin.query('select rolname from pg_roles where rolname = $1', [role]);
  return rows.length > 0;
}

/**
 * Removes the schema, then the role and what it owns. Safe when either is already gone.
 * Refuses, before any statement, a role or schema whose name lacks the `ct_` prefix,
 * so it can never drop a production bot's data.
 */
export async function dropThrowaway(admin: SqlClient, role: string, schema: string): Promise<void> {
  if (!role.startsWith(THROWAWAY_PREFIX) || !schema.startsWith(THROWAWAY_PREFIX)) {
    throw new Error(
      `refusing to drop "${role}" / "${schema}": only names starting with "${THROWAWAY_PREFIX}" are throwaway`,
    );
  }
  const r = ident(role);
  const s = ident(schema);
  await admin.query(`drop schema if exists ${s} cascade`);
  if (await roleExists(admin, role)) {
    await admin.query(`drop owned by ${r}`);
    await admin.query(`drop role ${r}`);
  }
}

/**
 * True when the admin database already holds the platform's own `platform.bots` table.
 * Check ten refuses to provision there.
 */
export async function looksLikePlatformDatabase(admin: SqlClient): Promise<boolean> {
  const rows = await admin.query(
    'select table_name from information_schema.tables where table_schema = $1 and table_name = $2',
    ['platform', 'bots'],
  );
  return rows.length > 0;
}

/**
 * Creates a fresh throwaway role and schema for one run. Issues no drop statements:
 * names are unique per run, so there is nothing of ours to clear.
 */
export async function provisionThrowaway(
  admin: SqlClient,
  botId: string,
  adminUrl: string,
  suffix?: string,
): Promise<Throwaway> {
  const role = throwawayName(botId, suffix);
  const schema = role;
  // Validate every identifier before the first statement.
  const r = ident(role);
  const s = ident(schema);

  const password = randomBytes(18).toString('base64url');
  await admin.query('begin');
  try {
    await admin.query(`create role ${r} login password ${quoteLiteral(password)}`);
    await admin.query(`create schema if not exists ${s}`);
    await admin.query(`grant usage, create on schema ${s} to ${r}`);
    await admin.query(`alter role ${r} set search_path = ${s}`);
    await admin.query(`revoke all on schema public from ${r}`);
    await admin.query('commit');
  } catch (err) {
    await admin.query('rollback').catch(() => undefined);
    throw err;
  }

  const url = new URL(adminUrl);
  url.username = role;
  url.password = password;
  return { role, schema, databaseUrl: url.toString() };
}

export async function inspectBotSchema(
  admin: SqlClient,
  role: string,
  schema: string,
): Promise<SchemaInspection> {
  const s = ident(schema);
  const tables = await admin.query(
    'select table_name from information_schema.tables where table_schema = $1 and table_name = $2',
    [schema, '_migrations'],
  );
  const migrationsTable = tables.length > 0;
  let recorded: string[] = [];
  if (migrationsTable) {
    const rows = await admin.query(`select name from ${s}._migrations order by name`);
    recorded = rows.map((row) => String(row['name']));
  }
  const strays = await admin.query(
    'select schemaname, tablename from pg_tables where tableowner = $1 and schemaname <> $2 order by schemaname, tablename',
    [role, schema],
  );
  return {
    migrationsTable,
    recorded,
    strayTables: strays.map((row) => `${String(row['schemaname'])}.${String(row['tablename'])}`),
  };
}

/** Sorted names in `<botDir>/migrations` that the SDK would apply. Empty when the folder is missing. */
export function migrationFiles(botDir: string): string[] {
  const dir = join(botDir, 'migrations');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => MIGRATION_FILE.test(name))
    .sort();
}

/**
 * `.sql` entries in `<botDir>/migrations` whose name the SDK rejects. The SDK
 * never applies them, so they must fail the check instead of passing silently.
 */
export function misnamedMigrations(botDir: string): string[] {
  const dir = join(botDir, 'migrations');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => /\.sql$/i.test(name) && !MIGRATION_FILE.test(name))
    .sort();
}

export function compareMigrations(
  files: readonly string[],
  recorded: readonly string[],
): MigrationComparison {
  const onDisk = new Set(files);
  const inTable = new Set(recorded);
  const counts = new Map<string, number>();
  for (const name of recorded) counts.set(name, (counts.get(name) ?? 0) + 1);
  return {
    missing: files.filter((name) => !inTable.has(name)).sort(),
    unexpected: [...inTable].filter((name) => !onDisk.has(name)).sort(),
    duplicated: [...counts]
      .filter(([, count]) => count > 1)
      .map(([name]) => name)
      .sort(),
  };
}
