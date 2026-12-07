import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { captureLogger, sampleManifest } from './fixtures.test-helper.js';
import { createLogger } from './logger.js';
import { bearerMatches, buildProtocolServer, type ProtocolHandlers } from './protocol-server.js';
import type { Health } from './protocol.js';

const TOKEN = 'test-platform-token-0123456789'; // trufflehog:ignore

const health: Health = {
  status: 'degraded',
  uptimeSeconds: 3,
  configVersion: null,
  discord: { connected: false, latencyMs: null, guildCount: 0 },
  checks: { config: 'fail' },
};

function build(overrides: Partial<ProtocolHandlers> = {}): {
  app: FastifyInstance;
  handlers: ProtocolHandlers;
} {
  const handlers: ProtocolHandlers = {
    manifest: () => sampleManifest(),
    health: () => health,
    guilds: () => ({ guilds: [] }),
    pushConfig: vi.fn((body: unknown) => {
      const version = (body as { version?: number }).version;
      return Promise.resolve(
        typeof version === 'number'
          ? { status: 200 as const, body: { appliedVersion: version } }
          : {
              status: 422 as const,
              body: {
                error: 'config rejected',
                reasons: [{ path: '/version', message: 'missing' }],
              },
            },
      );
    }),
    shutdown: vi.fn(),
    ...overrides,
  };
  const { write } = captureLogger();
  const app = buildProtocolServer({
    token: TOKEN,
    handlers,
    logger: createLogger({ botId: 'sample', write }),
  });
  return { app, handlers };
}

let app: FastifyInstance | null = null;
afterEach(async () => {
  await app?.close();
  app = null;
});

const auth = { authorization: `Bearer ${TOKEN}` };

describe('protocol server', () => {
  it('rejects requests without a valid bearer token on every route', async () => {
    ({ app } = build());
    for (const [method, url] of [
      ['GET', '/v1/manifest'],
      ['GET', '/v1/health'],
      ['GET', '/v1/guilds'],
      ['POST', '/v1/config'],
      ['POST', '/v1/shutdown'],
    ] as const) {
      const none = await app.inject({ method, url });
      expect(none.statusCode, `${method} ${url} without token`).toBe(401);
      expect(none.json()).toEqual({ error: 'unauthorized' });
      const wrong = await app.inject({ method, url, headers: { authorization: 'Bearer nope' } });
      expect(wrong.statusCode, `${method} ${url} wrong token`).toBe(401);
    }
  });

  it('serves the manifest, health and guilds', async () => {
    ({ app } = build());
    expect(
      (await app.inject({ method: 'GET', url: '/v1/manifest', headers: auth })).json(),
    ).toEqual(sampleManifest());
    expect((await app.inject({ method: 'GET', url: '/v1/health', headers: auth })).json()).toEqual(
      health,
    );
    expect((await app.inject({ method: 'GET', url: '/v1/guilds', headers: auth })).json()).toEqual({
      guilds: [],
    });
  });

  it('acknowledges or rejects a config push', async () => {
    ({ app } = build());
    const ok = await app.inject({
      method: 'POST',
      url: '/v1/config',
      headers: auth,
      payload: { version: 3, global: {}, guilds: {} },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ appliedVersion: 3 });

    const bad = await app.inject({ method: 'POST', url: '/v1/config', headers: auth, payload: {} });
    expect(bad.statusCode).toBe(422);
    expect(bad.json()).toMatchObject({ error: 'config rejected' });
  });

  it('answers 202 to shutdown and calls the handler afterwards', async () => {
    const shutdown = vi.fn();
    ({ app } = build({ shutdown }));
    const res = await app.inject({ method: 'POST', url: '/v1/shutdown', headers: auth });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ status: 'stopping' });
    await new Promise((r) => setImmediate(r));
    expect(shutdown).toHaveBeenCalledOnce();
  });

  it('returns 404 JSON for unknown routes and hides handler errors', async () => {
    ({ app } = build({
      guilds: () => {
        throw new Error('secret detail');
      },
    }));
    const missing = await app.inject({ method: 'GET', url: '/v1/nope', headers: auth });
    expect(missing.statusCode).toBe(404);
    const failed = await app.inject({ method: 'GET', url: '/v1/guilds', headers: auth });
    expect(failed.statusCode).toBe(500);
    expect(failed.json()).toEqual({ error: 'internal error' });
  });
});

describe('bearerMatches', () => {
  it('compares tokens without leaking length', () => {
    expect(bearerMatches(`Bearer ${TOKEN}`, TOKEN)).toBe(true);
    expect(bearerMatches(`bearer ${TOKEN}`, TOKEN)).toBe(true);
    expect(bearerMatches(TOKEN, TOKEN)).toBe(false);
    expect(bearerMatches('Bearer x', TOKEN)).toBe(false);
    expect(bearerMatches(undefined, TOKEN)).toBe(false);
  });
});
