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
