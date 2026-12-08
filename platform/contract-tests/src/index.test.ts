import { describe, expect, it } from 'vitest';
import { CHECKS, CONTRACT_VERSION, runContractTests } from './index.js';

describe('contract test catalogue', () => {
  it('lists the ten checks from docs/02-bot-contract.md', () => {
    expect(CHECKS).toHaveLength(10);
    expect(new Set(CHECKS).size).toBe(10);
    expect(CHECKS[9]).toBe('database-schema-and-migrations');
  });

  it('targets contract version 1', () => {
    expect(CONTRACT_VERSION).toBe('1');
  });
});

describe('runContractTests options', () => {
  it('refuses both --postgres-admin-url and --database-url before starting anything', async () => {
    await expect(
      runContractTests({
        botDir: '/nonexistent/bots/hello',
        mode: 'local',
        postgresAdminUrl: 'postgres://postgres:x@127.0.0.1:5432/platform', // trufflehog:ignore
        databaseUrl: 'postgres://bot:y@127.0.0.1:5432/platform', // trufflehog:ignore
      }),
    ).rejects.toThrow(/not both/);
  });
});
