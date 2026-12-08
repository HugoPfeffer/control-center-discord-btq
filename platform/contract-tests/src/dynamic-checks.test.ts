import { describe, expect, it } from 'vitest';
import { checkDatabaseSchema } from './dynamic-checks.js';
import { CheckContext } from './report.js';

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
