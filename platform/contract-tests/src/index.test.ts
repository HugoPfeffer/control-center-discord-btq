import { describe, expect, it } from 'vitest';
import { runContractTests } from './index.js';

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
