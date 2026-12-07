import { describe, expect, it } from 'vitest';
import { createLogger } from './logger.js';

function capture(): { raw: string[]; write: (line: string) => void } {
  const raw: string[] = [];
  return { raw, write: (line) => raw.push(line) };
}

describe('createLogger', () => {
  it('writes one JSON object per line with the required fields', () => {
    const { raw, write } = capture();
    const log = createLogger({ botId: 'hello', write, now: () => new Date(0) });
    log.info('started', { port: 8080 });
    expect(raw).toHaveLength(1);
    expect(JSON.parse(raw[0] ?? '')).toEqual({
      ts: '1970-01-01T00:00:00.000Z',
      level: 'info',
      msg: 'started',
      botId: 'hello',
      port: 8080,
    });
  });

  it('drops lines below the configured level', () => {
    const { raw, write } = capture();
    const log = createLogger({ botId: 'hello', level: 'warn', write });
    log.debug('a');
    log.info('b');
    log.warn('c');
    log.error('d');
    expect(raw.map((l) => (JSON.parse(l) as { level: string }).level)).toEqual(['warn', 'error']);
  });

  it('redacts secrets wherever they appear, including inside error messages', () => {
    const { raw, write } = capture();
    const token = 'MTIzNDU2Nzg5.abcdef.ghijkl'; // trufflehog:ignore
    const log = createLogger({ botId: 'hello', write, redact: [token, 'short'] });
    log.error('login failed', { err: new Error(`bad token ${token}`), token });
    log.info('a short word stays');
    expect(raw[0]).not.toContain(token);
    expect(raw[0]).toContain('[redacted]');
    expect(raw[1]).toContain('short');
  });

  it('serializes errors with name, message and stack', () => {
    const { raw, write } = capture();
    const log = createLogger({ botId: 'hello', write });
    log.error('boom', { err: new TypeError('nope') });
    const parsed = JSON.parse(raw[0] ?? '') as {
      err: { name: string; message: string; stack?: string };
    };
    expect(parsed.err.name).toBe('TypeError');
    expect(parsed.err.message).toBe('nope');
    expect(parsed.err.stack).toContain('TypeError: nope');
  });

  it('child loggers carry their fields on every line', () => {
    const { raw, write } = capture();
    const log = createLogger({ botId: 'hello', write }).child({ guildId: '1' });
    log.info('x');
    expect(JSON.parse(raw[0] ?? '')).toMatchObject({ guildId: '1', botId: 'hello' });
  });
});
