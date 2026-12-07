import { describe, expect, it, vi } from 'vitest';
import { captureLogger } from './fixtures.test-helper.js';
import { createLogger } from './logger.js';
import { fetchConfig } from './platform-client.js';

function harness(responses: (Response | Error)[]) {
  let clock = 0;
  const fetchImpl = vi.fn((): Promise<Response> => {
    const next = responses.shift();
    if (next === undefined) return Promise.reject(new Error('no more responses'));
    if (next instanceof Error) return Promise.reject(next);
    return Promise.resolve(next);
  });
  const sleeps: number[] = [];
  const { lines, write } = captureLogger();
  return {
    fetchImpl,
    sleeps,
    lines,
    run: () =>
      fetchConfig({
        platformUrl: 'http://control-plane:8080',
        botId: 'hello',
        token: 'tok',
        logger: createLogger({ botId: 'hello', write }),
        windowMs: 60_000,
        fetchImpl: fetchImpl,
        sleep: (ms) => {
          sleeps.push(ms);
          clock += ms;
          return Promise.resolve();
        },
        now: () => clock,
      }),
  };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('fetchConfig', () => {
  it('returns the payload on 200 and sends the bearer token', async () => {
    const h = harness([json(200, { version: 1, global: {}, guilds: {} })]);
    const out = await h.run();
    expect(out).toEqual({ ok: true, payload: { version: 1, global: {}, guilds: {} } });
    const [url, init] = h.fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://control-plane:8080/v1/bots/hello/config');
    expect((init.headers as Record<string, string>)['authorization']).toBe('Bearer tok');
  });

  it('retries network errors and 5xx with exponential backoff until the window closes', async () => {
    const h = harness([
      new Error('ECONNREFUSED'),
      json(503, {}),
      new Error('ECONNREFUSED'),
      new Error('ECONNREFUSED'),
      new Error('ECONNREFUSED'),
      new Error('ECONNREFUSED'),
      new Error('ECONNREFUSED'),
      new Error('ECONNREFUSED'),
    ]);
    const out = await h.run();
    expect(out).toEqual({ ok: false, reason: 'unreachable' });
    expect(h.sleeps).toEqual([1000, 2000, 4000, 8000, 16000, 16000]);
    expect(h.sleeps.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(60_000);
  });

  it('gives up at once on 401 and 404', async () => {
    expect(await harness([json(401, { error: 'unauthorized' })]).run()).toEqual({
      ok: false,
      reason: 'unauthorized',
    });
    expect(await harness([json(404, { error: 'not found' })]).run()).toEqual({
      ok: false,
      reason: 'not-provisioned',
    });
  });
});
