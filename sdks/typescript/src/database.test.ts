import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Database, type Sql } from './database.js';
import { createLogger } from './logger.js';

/** A Sql stand-in that fails the test if anything calls it. migrate must not reach it on a readdir error. */
function unusedSql(): Sql {
  const refuse = (): never => {
    throw new Error('sql must not be called');
  };
  return refuse as unknown as Sql;
}

describe('Database.migrate folder handling', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sdk-db-unit-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function database(): Database {
    return new Database(
      unusedSql(),
      createLogger({ botId: 'sdk-db-unit', write: () => undefined }),
    );
  }

  it('rejects when the path is a file, not a folder (ENOTDIR)', async () => {
    const file = join(dir, 'migrations');
    await writeFile(file, 'not a folder');
    await expect(database().migrate(file)).rejects.toMatchObject({ code: 'ENOTDIR' });
  });

  it('resolves to an empty list when the migrations folder does not exist (ENOENT)', async () => {
    await expect(database().migrate(join(dir, 'missing'))).resolves.toEqual([]);
  });
});

describe('Database.migrate file names', () => {
  it('warns about a .sql file the name rule rejects instead of skipping it silently', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sdk-db-names-'));
    try {
      await writeFile(join(dir, '0001_AddIndex.sql'), 'select 1;');
      await writeFile(join(dir, 'README.md'), '# notes');
      const lines: Record<string, unknown>[] = [];
      // Answers every query with no rows: no migration is recorded, so none is applied.
      const sql = (() => Promise.resolve([])) as unknown as Sql;
      const database = new Database(
        sql,
        createLogger({
          botId: 'sdk-db-names',
          write: (line) => {
            lines.push(JSON.parse(line) as Record<string, unknown>);
          },
        }),
      );
      expect(await database.migrate(dir)).toEqual([]);
      expect(lines).toContainEqual(
        expect.objectContaining({ level: 'warn', file: '0001_AddIndex.sql' }),
      );
      expect(lines.some((line) => line['file'] === 'README.md')).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
