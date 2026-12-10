import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { Sessions, SESSION_COOKIE } from '../auth/sessions.js';
import { readEnv } from '../env.js';
import { memoryLogger } from '../logger.js';
import { GUILD, harness, helloManifest, TOKEN, type Harness } from '../test-helpers.js';
import { buildApp } from './app.js';

const ENV = {
  PLATFORM_DB_URL: 'postgres://x:y@localhost/platform', // trufflehog:ignore
  SESSION_SECRET: 'unit-test-session-secret-0123456789',
  PLATFORM_ADMIN_DISCORD_IDS: '42, 43',
  PLATFORM_VERSION: 'test-sha',
};

async function appFor(
  h: Harness,
  now?: () => Date,
): Promise<{ app: FastifyInstance; cookie: string }> {
  const sessions = new Sessions(h.store);
  const session = await sessions.create({ id: '42', username: 'hugo' });
  const app = buildApp({
    env: readEnv(ENV),
    store: h.store,
    docker: h.docker,
    supervisor: h.supervisor,
    config: h.config,
    alerter: h.alerter,
    sessions,
    oauth: null,
    logger: memoryLogger().logger,
    ...(now ? { now } : {}),
  });
  await app.ready();
  return { app, cookie: `${SESSION_COOKIE}=${session.id}` };
}

let app: FastifyInstance | null = null;
afterEach(async () => {
  await app?.close();
  app = null;
});

describe('control plane http', () => {
  it('serves healthz and the loopback smoke summary', async () => {
    const h = await harness();
    ({ app } = await appFor(h));
    const hz = await app.inject({ method: 'GET', url: '/healthz' });
    expect(hz.json()).toEqual({ status: 'ok', version: 'test-sha' });
    const smoke = await app.inject({
      method: 'GET',
      url: '/internal/smoke',
      remoteAddress: '127.0.0.1',
    });
    expect(smoke.json()).toMatchObject({
      version: 'test-sha',
      bots: [{ id: 'hello', state: 'running', containerState: 'running' }],
    });
    const outside = await app.inject({
      method: 'GET',
      url: '/internal/smoke',
      remoteAddress: '8.8.8.8',
    });
    expect(outside.statusCode).toBe(404);
  });

  it('waits for a health sample from the current container during deploy smoke', async () => {
    const h = await harness();
    ({ app } = await appFor(h));
    const url = '/internal/smoke';
    const sample = { botId: 'hello', status: 'ok' as const, configVersion: 0, payload: {} };
    await h.store.insertHealth({ ...sample, checkedAt: new Date(0) });
    expect((await app.inject({ url })).json()).toMatchObject({ bots: [{ health: null }] });
    await h.store.insertHealth({ ...sample, checkedAt: new Date() });
    expect((await app.inject({ url })).json()).toMatchObject({ bots: [{ health: 'ok' }] });
  });

  it('serves the bot-facing config endpoint only to the bot holding the token', async () => {
    const h = await harness();
    ({ app } = await appFor(h));
    const noToken = await app.inject({ method: 'GET', url: '/v1/bots/hello/config' });
    expect(noToken.statusCode).toBe(401);
    const wrong = await app.inject({
      method: 'GET',
      url: '/v1/bots/hello/config',
      headers: { authorization: 'Bearer nope' },
    });
    expect(wrong.statusCode).toBe(401);
    const unknown = await app.inject({
      method: 'GET',
      url: '/v1/bots/nope/config',
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    expect(unknown.statusCode).toBe(404);
    const ok = await app.inject({
      method: 'GET',
      url: '/v1/bots/hello/config',
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({
      version: 1,
      global: { greeting: 'Hello', mode: 'quiet' },
      guilds: {},
    });
  });

  it('serves first-start defaults to a newly provisioned bot before periodic discovery', async () => {
    const h = await harness();
    await h.store.updateBot('hello', { manifest: null });
    ({ app } = await appFor(h));
    const request = { url: '/v1/bots/hello/config', headers: { authorization: `Bearer ${TOKEN}` } };

    h.bot.reachable = false;
    expect((await app.inject(request)).statusCode).toBe(503);
    h.bot.reachable = true;
    const config = await app.inject(request);
    expect(config.statusCode).toBe(200);
    expect(config.json()).toEqual({
      version: 1,
      global: { greeting: 'Hello', mode: 'quiet' },
      guilds: {},
    });
    expect(await h.store.listRevisions('hello', 10)).toHaveLength(0);
  });

  it('answers a redeployed bot under the manifest it now serves', async () => {
    const h = await harness();
    ({ app } = await appFor(h));
    // The new release adds a field; its container replaces the old one and asks for config.
    const manifest = helloManifest();
    (manifest['configSchema'] as { properties: Record<string, unknown> }).properties['farewell'] = {
      'x-scope': 'guild',
      type: 'string',
      default: 'Bye',
    };
    h.bot.manifest = manifest;
    const old = h.docker.containers.get('ctr-hello');
    if (!old) throw new Error('fixture container missing');
    h.docker.containers.delete(old.id);
    h.docker.containers.set('ctr-hello-next', { ...old, id: 'ctr-hello-next' });

    const config = await app.inject({
      url: '/v1/bots/hello/config',
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    expect(config.json()).toMatchObject({ global: { greeting: 'Hello', farewell: 'Bye' } });
  });

  it('ends a session whose user is no longer on the operator allowlist', async () => {
    const h = await harness();
    const built = await appFor(h);
    app = built.app;
    // A session minted while user 99 was an operator; the allowlist no longer names them.
    const formerOperator = await new Sessions(h.store).create({ id: '99', username: 'former' });
    const cookie = `${SESSION_COOKIE}=${formerOperator.id}`;
    const me = await app.inject({ method: 'GET', url: '/api/v1/me', headers: { cookie } });
    expect(me.statusCode).toBe(401);
    const stop = await app.inject({
      method: 'POST',
      url: '/api/v1/bots/hello/stop',
      headers: { cookie },
    });
    expect(stop.statusCode).toBe(401);
    expect(h.supervisor.get('hello')?.row?.desiredState).toBe('running');
    expect(await h.store.getSession(formerOperator.id)).toBeNull();
    // Allowlisted operators are unaffected.
    const ok = await app.inject({
      method: 'GET',
      url: '/api/v1/me',
      headers: { cookie: built.cookie },
    });
    expect(ok.statusCode).toBe(200);
  });

  it('requires a session on the dashboard api and reports who is logged in', async () => {
    const h = await harness();
    const built = await appFor(h);
    app = built.app;
    expect((await app.inject({ method: 'GET', url: '/api/v1/bots' })).statusCode).toBe(401);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/v1/bots',
          headers: { cookie: `${SESSION_COOKIE}=bogus-bogus-bogus-bogus` },
        })
      ).statusCode,
    ).toBe(401);
    const me = await app.inject({
      method: 'GET',
      url: '/api/v1/me',
      headers: { cookie: built.cookie },
    });
    expect(me.json()).toMatchObject({ discordUserId: '42', username: 'hugo' });
    const login = await app.inject({ method: 'GET', url: '/auth/login' });
    expect(login.statusCode).toBe(503);
    const logout = await app.inject({
      method: 'POST',
      url: '/auth/logout',
      headers: { cookie: built.cookie },
    });
    expect(logout.statusCode).toBe(204);
    expect(
      (await app.inject({ method: 'GET', url: '/api/v1/me', headers: { cookie: built.cookie } }))
        .statusCode,
    ).toBe(401);
  });

  it('lists bots, drives start/stop/restart and records the acting user', async () => {
    const h = await harness();
    const built = await appFor(h);
    app = built.app;
    const headers = { cookie: built.cookie };
    const list = await app.inject({ method: 'GET', url: '/api/v1/bots', headers });
    expect(list.json()).toMatchObject({
      bots: [
        {
          id: 'hello',
          // The manifest's name, read from the running bot, not the name it was provisioned under.
          name: 'Hello',
          state: 'running',
          intents: ['Guilds'],
          config: { storedVersion: 0, stale: false },
          manifest: { id: 'hello' },
        },
      ],
    });

    const stopped = await app.inject({ method: 'POST', url: '/api/v1/bots/hello/stop', headers });
    expect(stopped.json()).toMatchObject({ state: 'stopped', desiredState: 'stopped' });
    const started = await app.inject({ method: 'POST', url: '/api/v1/bots/hello/start', headers });
    expect(started.json()).toMatchObject({ state: 'running' });
    const restarted = await app.inject({
      method: 'POST',
      url: '/api/v1/bots/hello/restart',
      headers,
    });
    expect(restarted.statusCode).toBe(200);
    const events = await app.inject({ method: 'GET', url: '/api/v1/bots/hello/events', headers });
    const kinds = events.json<{ events: { kind: string; payload: { actor?: string } }[] }>().events;
    expect(kinds.find((e) => e.kind === 'bot.stop')?.payload.actor).toBe('42');
    expect(
      (await app.inject({ method: 'POST', url: '/api/v1/bots/nope/start', headers })).statusCode,
    ).toBe(404);
  });

  it('edits configuration through the api and the bot receives it', async () => {
    const h = await harness();
    const built = await appFor(h);
    app = built.app;
    const headers = { cookie: built.cookie };
    const before = await app.inject({ method: 'GET', url: '/api/v1/bots/hello/config', headers });
    expect(before.json()).toMatchObject({
      version: 0,
      global: { greeting: 'Hello' },
      guilds: {},
      delivery: { stale: false },
    });

    const put = await app.inject({
      method: 'PUT',
      url: '/api/v1/bots/hello/config/global',
      headers,
      payload: { greeting: 'Howdy', mode: 'loud' },
    });
    expect(put.json()).toEqual({ version: 1 });
    const guild = await app.inject({
      method: 'PUT',
      url: `/api/v1/bots/hello/config/guilds/${GUILD}`,
      headers,
      payload: { greeting: 'Oi' },
    });
    expect(guild.json()).toEqual({ version: 2 });
    await h.config.settled('hello');
    expect(h.bot.pushes.at(-1)).toEqual({
      version: 2,
      global: { greeting: 'Howdy', mode: 'loud' },
      guilds: { [GUILD]: { greeting: 'Oi' } },
    });

    const bad = await app.inject({
      method: 'PUT',
      url: '/api/v1/bots/hello/config/global',
      headers,
      payload: { greeting: '' },
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toMatchObject({ details: [{ path: '/greeting' }] });

    const del = await app.inject({
      method: 'DELETE',
      url: `/api/v1/bots/hello/config/guilds/${GUILD}`,
      headers,
    });
    expect(del.json()).toEqual({ version: 3 });
    const revisions = await app.inject({
      method: 'GET',
      url: '/api/v1/bots/hello/config/revisions',
      headers,
    });
    expect(revisions.json<{ revisions: unknown[] }>().revisions).toHaveLength(3);
    const restore = await app.inject({
      method: 'POST',
      url: '/api/v1/bots/hello/config/revisions/2/restore',
      headers,
    });
    expect(restore.json()).toEqual({ version: 4 });
    await h.config.settled('hello');
    const after = await app.inject({ method: 'GET', url: '/api/v1/bots/hello/config', headers });
    expect(after.json()).toMatchObject({
      version: 4,
      guilds: { [GUILD]: { greeting: 'Oi' } },
      delivery: { appliedVersion: 4, stale: false },
    });
  });

  it('exposes guilds, health history, platform status and the test alert', async () => {
    const h = await harness();
    const built = await appFor(h);
    app = built.app;
    const headers = { cookie: built.cookie };
    expect(
      (await app.inject({ method: 'GET', url: '/api/v1/bots/hello/guilds', headers })).json(),
    ).toEqual({ guilds: [{ id: GUILD, name: 'Test', iconUrl: null }] });
    await h.store.insertHealth({
      botId: 'hello',
      checkedAt: new Date(),
      status: 'ok',
      configVersion: null,
      payload: {},
    });
    expect(
      (await app.inject({ method: 'GET', url: '/api/v1/bots/hello/health', headers })).json<{
        health: unknown[];
      }>().health,
    ).toHaveLength(1);
    expect(
      (await app.inject({ method: 'GET', url: '/api/v1/platform/status', headers })).json(),
    ).toMatchObject({ version: 'test-sha', postgres: { ok: true }, docker: { ok: true }, bots: 1 });
    expect(
      (await app.inject({ method: 'POST', url: '/api/v1/platform/alerts/test', headers })).json(),
    ).toEqual({ sent: false });
    expect(h.alerter.sent.at(-1)?.kind).toBe('test');
  });

  it('streams container logs as server-sent events', async () => {
    const h = await harness();
    const built = await appFor(h);
    app = built.app;
    h.docker.logLines.set('ctr-hello', [{ stream: 'stdout', line: '{"msg":"hi"}' }]);
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const controller = new AbortController();
    const res = await fetch(
      `http://127.0.0.1:${String(port)}/api/v1/bots/hello/logs/stream?tail=10`,
      {
        headers: { cookie: built.cookie },
        signal: controller.signal,
      },
    );
    expect(res.headers.get('content-type')).toBe('text/event-stream');
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    let text = '';
    while (!text.includes('event: log')) {
      const { value, done } = await reader.read();
      if (done) break;
      text += new TextDecoder().decode(value);
    }
    expect(text).toContain('data: {"stream":"stdout","line":"{\\"msg\\":\\"hi\\"}"}');
    controller.abort();

    // tail=0 asks for live lines only; it must not fall back to the default backlog.
    const live = new AbortController();
    const none = await fetch(
      `http://127.0.0.1:${String(port)}/api/v1/bots/hello/logs/stream?tail=0`,
      { headers: { cookie: built.cookie }, signal: live.signal },
    );
    await (none.body as ReadableStream<Uint8Array>).getReader().read();
    live.abort();
    expect(h.docker.calls).toContain('follow:ctr-hello:0');
    expect(h.docker.calls).toContain('follow:ctr-hello:10');
  });

  it('pushes the stored configuration again and records who asked', async () => {
    const h = await harness();
    const built = await appFor(h);
    app = built.app;
    const headers = { cookie: built.cookie };
    const server: FastifyInstance = built.app;
    const push = (botId: string) =>
      server.inject({ method: 'POST', url: `/api/v1/bots/${botId}/config/push`, headers });

    expect((await push('nope')).statusCode).toBe(404);
    // Nothing stored yet: the bot has no revision.
    const empty = await push('hello');
    expect(empty.statusCode).toBe(409);
    expect(empty.json<{ error: string }>().error).toBeTruthy();

    await app.inject({
      method: 'PUT',
      url: '/api/v1/bots/hello/config/global',
      headers,
      payload: { greeting: 'Howdy' },
    });
    await h.config.settled('hello');
    const pushesBefore = h.bot.pushes.length;
    const accepted = await push('hello');
    expect(accepted.statusCode).toBe(202);
    expect(accepted.json()).toEqual({ version: 1 });
    await h.config.settled('hello');
    expect(h.bot.pushes.length).toBe(pushesBefore + 1);
    expect(h.bot.pushes.at(-1)).toMatchObject({ version: 1, global: { greeting: 'Howdy' } });

    const events = await app.inject({ method: 'GET', url: '/api/v1/bots/hello/events', headers });
    const resent = events
      .json<{ events: { kind: string; payload: Record<string, unknown> }[] }>()
      .events.find((e) => e.kind === 'config.resent');
    expect(resent?.payload).toEqual({ version: 1, changedBy: '42' });
  });

  it('answers a push to a stopped bot with 202 and records its failed outcome', async () => {
    const h = await harness();
    const built = await appFor(h);
    app = built.app;
    const headers = { cookie: built.cookie };
    await app.inject({
      method: 'PUT',
      url: '/api/v1/bots/hello/config/global',
      headers,
      payload: { greeting: 'Howdy' },
    });
    await h.config.settled('hello');
    await h.supervisor.stop('hello', '42');
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/bots/hello/config/push',
      headers,
    });
    expect(res.statusCode).toBe(202);
    await h.config.settled('hello');
    const events = await app.inject({ method: 'GET', url: '/api/v1/bots/hello/events', headers });
    const kinds = events.json<{ events: { kind: string }[] }>().events.map((e) => e.kind);
    expect(kinds).toContain('config.failed');
    expect(kinds.indexOf('config.resent')).toBeGreaterThan(kinds.indexOf('config.failed'));
  });

  it('refuses to push to an unprovisioned bot', async () => {
    const h = await harness();
    h.docker.add('stray');
    await h.supervisor.refresh();
    const built = await appFor(h);
    app = built.app;
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/bots/stray/config/push',
      headers: { cookie: built.cookie },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json<{ error: string }>().error).toBeTruthy();
  });

  it('summarizes health per bucket with the worst status and boundary rules', async () => {
    const h = await harness();
    const T = new Date('2026-12-09T12:00:00Z');
    const built = await appFor(h, () => T);
    app = built.app;
    const headers = { cookie: built.cookie };
    const at = (iso: string, status: 'ok' | 'degraded' | 'unreachable' | 'starting'): void => {
      void h.store.insertHealth({
        botId: 'hello',
        checkedAt: new Date(iso),
        status,
        configVersion: null,
        payload: {},
      });
    };
    at('2026-12-09T10:59:59Z', 'unreachable'); // before the window
    at('2026-12-09T11:00:00Z', 'ok'); // boundary start, bucket 0
    at('2026-12-09T11:14:59Z', 'degraded'); // bucket 0 worst
    at('2026-12-09T11:15:00Z', 'ok'); // boundary, bucket 1
    at('2026-12-09T11:20:00Z', 'unreachable'); // bucket 1 worst
    at('2026-12-09T11:25:00Z', 'ok');
    at('2026-12-09T11:45:00Z', 'starting'); // bucket 3
    at('2026-12-09T12:00:00Z', 'unreachable'); // at now, excluded

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/health/summary?hours=1&bucketMinutes=15',
      headers,
    });
    expect(res.json()).toEqual({
      from: '2026-12-09T11:00:00.000Z',
      bucketMinutes: 15,
      bots: [{ id: 'hello', buckets: ['degraded', 'unreachable', null, 'starting'] }],
    });
  });

  it('uses 24 hours of 15-minute buckets by default and lists unprovisioned bots as null', async () => {
    const h = await harness();
    h.docker.add('stray');
    await h.supervisor.refresh();
    const built = await appFor(h, () => new Date('2026-12-09T12:00:00Z'));
    app = built.app;
    await h.store.insertHealth({
      botId: 'hello',
      checkedAt: new Date('2026-12-09T11:59:00Z'),
      status: 'ok',
      configVersion: null,
      payload: {},
    });
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/health/summary',
      headers: { cookie: built.cookie },
    });
    const body = res.json<{
      from: string;
      bucketMinutes: number;
      bots: { id: string; buckets: (string | null)[] }[];
    }>();
    expect(body.from).toBe('2026-12-08T12:00:00.000Z');
    expect(body.bucketMinutes).toBe(15);
    expect(body.bots.map((b) => b.id)).toEqual(['hello', 'stray']);
    expect(body.bots[0]?.buckets).toHaveLength(96);
    expect(body.bots[0]?.buckets.at(-1)).toBe('ok');
    expect(body.bots[0]?.buckets.filter((b) => b === null)).toHaveLength(95);
    expect(body.bots[1]?.buckets).toEqual(Array.from({ length: 96 }, () => null));
  });

  it('rejects out-of-range or malformed summary parameters', async () => {
    const h = await harness();
    const built = await appFor(h);
    app = built.app;
    const headers = { cookie: built.cookie };
    for (const query of [
      'hours=0',
      'hours=169',
      'hours=1.5',
      'hours=abc',
      'bucketMinutes=10',
      'bucketMinutes=',
      'bucketMinutes=120',
    ]) {
      const res = await app.inject({
        method: 'GET',
        url: `/api/v1/health/summary?${query}`,
        headers,
      });
      expect(res.statusCode, query).toBe(400);
      expect(res.json<{ error: string }>().error).toBeTruthy();
    }
    const max = await app.inject({
      method: 'GET',
      url: '/api/v1/health/summary?hours=168&bucketMinutes=60',
      headers,
    });
    expect(max.statusCode).toBe(200);
    expect(max.json<{ bots: { buckets: unknown[] }[] }>().bots[0]?.buckets).toHaveLength(168);
  });
});
