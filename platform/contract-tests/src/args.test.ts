import { describe, expect, it } from 'vitest';
import { parseArgs, UsageError } from './args.js';

describe('parseArgs', () => {
  it('parses the bot folder and flags', () => {
    const parsed = parseArgs(['bots/pago', '--local', '--postgres-admin-url', 'postgres://a']);
    expect(parsed.botDir).toBe('bots/pago');
    expect(parsed.options).toEqual({
      mode: 'local',
      postgresAdminUrl: 'postgres://a',
    });
  });

  it('falls back to CONTRACT_TEST_POSTGRES_ADMIN_URL when the flag is absent', () => {
    const parsed = parseArgs(['bots/pago'], { CONTRACT_TEST_POSTGRES_ADMIN_URL: 'postgres://env' });
    expect(parsed.options.postgresAdminUrl).toBe('postgres://env');
  });

  it('ignores an empty CONTRACT_TEST_POSTGRES_ADMIN_URL', () => {
    const parsed = parseArgs(['bots/pago'], { CONTRACT_TEST_POSTGRES_ADMIN_URL: '' });
    expect(parsed.options.postgresAdminUrl).toBeUndefined();
  });

  it('rejects an empty --postgres-admin-url instead of passing it on', () => {
    expect(() => parseArgs(['bots/pago', '--postgres-admin-url', ''])).toThrow(UsageError);
    expect(() => parseArgs(['bots/pago', '--postgres-admin-url', ''])).toThrow(
      '--postgres-admin-url needs a value',
    );
  });

  it('rejects a value flag at the end of the line', () => {
    expect(() => parseArgs(['bots/pago', '--database-url'])).toThrow(UsageError);
    expect(() => parseArgs(['bots/pago', '--image'])).toThrow(UsageError);
  });

  it('rejects a missing bot folder and unknown flags', () => {
    expect(() => parseArgs(['--local'])).toThrow('missing bots/<id>');
    expect(() => parseArgs(['bots/pago', '--nope'])).toThrow(UsageError);
    expect(() => parseArgs(['bots/pago', 'bots/other'])).toThrow(UsageError);
  });
});
