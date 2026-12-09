/**
 * The bot's own schema. DATABASE_URL is a role whose search_path is the bot's
 * schema; the bot owns its migrations and applies them at startup.
 * Migration files: migrations/NNNN_description.sql, applied in name order, once.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import postgres, { type Sql } from 'postgres';
import type { Logger } from './logger.js';

export type { Sql };

const MIGRATION_FILE = /^\d{4}_[a-z0-9_-]+\.sql$/;

/** The Node system error code (ENOENT, EACCES, ...) of a thrown value, if it has one. */
function errorCode(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null || !('code' in err)) return undefined;
  return typeof err.code === 'string' ? err.code : undefined;
}

export class Database {
  constructor(
    readonly sql: Sql,
    private readonly logger: Logger,
  ) {}

  static open(url: string, logger: Logger): Database {
    const sql = postgres(url, {
      max: 5,
      idle_timeout: 30,
      connect_timeout: 10,
      onnotice: () => undefined,
    });
    return new Database(sql, logger);
  }

  async ping(): Promise<boolean> {
    try {
      await this.sql`select 1`;
      return true;
    } catch (err) {
      this.logger.warn('database ping failed', { err });
      return false;
    }
  }

  /** Applies pending migrations in order. Returns the names applied this run. */
  async migrate(dir: string): Promise<string[]> {
    let entries: string[];
    try {
      entries = await readdir(dir);
    } catch (err) {
      // Only a missing folder means "no migrations". Anything else, such as
      // EACCES or ENOTDIR, must stop the bot: it must not run on an unknown schema.
      if (errorCode(err) === 'ENOENT') {
        this.logger.info('no migrations folder, skipping', { dir });
        return [];
      }
      throw err;
    }
    const files = entries.filter((f) => MIGRATION_FILE.test(f)).sort();
    // A .sql file the name rule rejects would never run. Say so, instead of skipping it silently.
    for (const name of entries) {
      if (/\.sql$/i.test(name) && !MIGRATION_FILE.test(name)) {
        this.logger.warn('migration file name ignored, expected NNNN_name.sql', { file: name });
      }
    }
    await this.sql`
      create table if not exists _migrations (
        name text primary key,
        applied_at timestamptz not null default now()
      )`;
    const applied = new Set(
      (await this.sql<{ name: string }[]>`select name from _migrations`).map((r) => r.name),
    );
    const done: string[] = [];
    for (const file of files) {
      if (applied.has(file)) continue;
      const body = await readFile(join(dir, file), 'utf8');
      await this.sql.begin(async (tx) => {
        await tx.unsafe(body);
        await tx`insert into _migrations (name) values (${file})`;
      });
      this.logger.info('migration applied', { migration: file });
      done.push(file);
    }
    return done;
  }

  async close(): Promise<void> {
    await this.sql.end({ timeout: 5 });
  }
}
