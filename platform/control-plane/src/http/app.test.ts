import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { Sessions, SESSION_COOKIE } from '../auth/sessions.js';
import { readEnv } from '../env.js';
import { memoryLogger } from '../logger.js';
import { GUILD, harness, helloManifest, TOKEN, type Harness } from '../test-helpers.js';
import { readFileSync } from 'node:fs';
import { MEDIA_MAX_BYTES, MEDIA_MAX_BYTES_AUDIO, readOggOpus } from '../media/media.js';
import {
  TranscodeError,
  type TranscodeErrorCode,
  type TranscodeResult,
  type Transcoder,
} from '../media/transcoder.js';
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
  options: { transcoder?: Transcoder; logger?: ReturnType<typeof memoryLogger>['logger'] } = {},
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
    logger: options.logger ?? memoryLogger().logger,
    ...(now ? { now } : {}),
    ...(options.transcoder ? { transcoder: options.transcoder } : {}),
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

describe('uploaded images (D-48)', () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
  const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46]);
  const GIF = Buffer.from('GIF89a\x01\x00\x01\x00', 'latin1');
  const WEBP = Buffer.concat([
    Buffer.from('RIFF'),
    Buffer.from([4, 0, 0, 0]),
    Buffer.from('WEBPVP8 '),
  ]);
  const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
  interface Upload {
    id: string;
    url: string;
    contentType: string;
    size: number;
  }

  async function upload(
    cookie: string | null,
    payload: Buffer | string,
    contentType: string | null = 'application/octet-stream',
  ): Promise<Awaited<ReturnType<FastifyInstance['inject']>>> {
    if (!app) throw new Error('app not built');
    const headers: Record<string, string> = {};
    if (cookie) headers['cookie'] = cookie;
    if (contentType) headers['content-type'] = contentType;
    return app.inject({ method: 'POST', url: '/api/v1/media', headers, payload });
  }

  it('requires a session to upload', async () => {
    const h = await harness();
    ({ app } = await appFor(h));
    const res = await upload(null, PNG, 'image/png');
    expect(res.statusCode).toBe(401);
    expect(h.store.media.size).toBe(0);
  });

  it('stores each accepted type by its bytes and answers its public url', async () => {
    const h = await harness();
    const built = await appFor(h);
    app = built.app;
    const cases: [Buffer, string, string, string][] = [
      [PNG, 'image/png', 'image/png', 'png'],
      [JPEG, 'image/jpeg', 'image/jpeg', 'jpg'],
      [GIF, 'application/octet-stream', 'image/gif', 'gif'],
      // The header only has to be accepted; the type comes from the bytes.
      [WEBP, 'image/png', 'image/webp', 'webp'],
    ];
    for (const [bytes, header, type, ext] of cases) {
      const res = await upload(built.cookie, bytes, header);
      expect(res.statusCode, type).toBe(201);
      const id = sha(bytes);
      expect(res.json<Upload>()).toEqual({
        id,
        url: `http://localhost:8080/media/${id}.${ext}`,
        contentType: type,
        size: bytes.length,
      });
      expect((await h.store.getMedia(id))?.contentType).toBe(type);
    }
    const events = (await h.store.listEvents(null, 10)).filter((e) => e.kind === 'media.uploaded');
    expect(events).toHaveLength(4);
    expect(events[0]?.payload).toMatchObject({ actor: '42' });
  });

  it('accepts 5 MiB and answers 413 above it', async () => {
    const h = await harness();
    const built = await appFor(h);
    app = built.app;
    const atLimit = Buffer.concat([PNG, Buffer.alloc(MEDIA_MAX_BYTES - PNG.length)]);
    expect((await upload(built.cookie, atLimit, 'image/png')).statusCode).toBe(201);
    const over = Buffer.concat([atLimit, Buffer.alloc(1)]);
    const res = await upload(built.cookie, over, 'image/png');
    expect(res.statusCode).toBe(413);
    expect(res.json<{ error: string }>().error).toBe(
      'the image is larger than 5 MiB (5242880 bytes)',
    );
    expect(h.store.media.size).toBe(1);
  });

  it('answers 415 for SVG, an empty body and types it does not accept', async () => {
    const h = await harness();
    const built = await appFor(h);
    app = built.app;
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
    const cases: [Buffer | string, string | null][] = [
      [svg, 'application/octet-stream'],
      [svg, 'image/svg+xml'],
      [Buffer.alloc(0), 'image/png'],
      [Buffer.alloc(0), null],
      [PNG, null],
      [PNG, 'text/plain'],
      ['{"a":1}', 'application/json'],
      [PNG, 'multipart/form-data; boundary=x'],
    ];
    for (const [payload, contentType] of cases) {
      const res = await upload(built.cookie, payload, contentType);
      expect(res.statusCode, String(contentType)).toBe(415);
      expect(res.json<{ error: string }>().error).toBe(
        'the body must be a PNG, JPEG, GIF, WebP, MP3, Ogg or WAV file',
      );
    }
    expect(h.store.media.size).toBe(0);
  });

  it('passes other upload failures to the app error handler', async () => {
    const h = await harness();
    const built = await appFor(h);
    app = built.app;
    h.store.insertMedia = () => Promise.reject(new Error('db down'));
    const res = await upload(built.cookie, PNG, 'image/png');
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: 'internal error' });
  });

  it('serves an image publicly with the D-48 headers, for GET and HEAD', async () => {
    const h = await harness();
    const built = await appFor(h);
    app = built.app;
    const { url } = (await upload(built.cookie, GIF)).json<Upload>();
    const path = new URL(url).pathname;
    const headers = {
      'content-type': 'image/gif',
      'cache-control': 'public, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
    };
    const get = await app.inject({ method: 'GET', url: path });
    expect(get.statusCode).toBe(200);
    expect(get.headers).toMatchObject(headers);
    expect(get.rawPayload.equals(GIF)).toBe(true);
    const head = await app.inject({ method: 'HEAD', url: path });
    expect(head.statusCode).toBe(200);
    expect(head.headers).toMatchObject(headers);
    expect(head.headers['content-length']).toBe(String(GIF.length));
    expect(head.rawPayload.length).toBe(0);
  });

  it('answers 404 for a malformed, unknown or mismatched name', async () => {
    const h = await harness();
    const built = await appFor(h);
    app = built.app;
    const { id } = (await upload(built.cookie, PNG)).json<Upload>();
    for (const file of [
      `${id}.jpg`,
      `${id}.PNG`,
      `${id.toUpperCase()}.png`,
      `${id}.jpeg`,
      id,
      `${id.slice(1)}.png`,
      `${'f'.repeat(64)}.png`,
      '..%2Fpackage.json',
    ]) {
      const res = await app.inject({ method: 'GET', url: `/media/${file}` });
      expect(res.statusCode, file).toBe(404);
      expect(res.json()).toEqual({ error: 'not found' });
      expect(res.headers['cache-control']).toBeUndefined();
    }
    expect((await app.inject({ method: 'GET', url: '/media/' })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/media/${id}.png` })).statusCode).toBe(200);
  });

  it('deletes an image as soon as a saved configuration replaces it', async () => {
    const h = await harness();
    const built = await appFor(h);
    app = built.app;
    const headers = { cookie: built.cookie };
    const first = (await upload(built.cookie, PNG)).json<Upload>();
    const second = (await upload(built.cookie, JPEG)).json<Upload>();
    const save = async (greeting: string): Promise<void> => {
      const res = await app?.inject({
        method: 'PUT',
        url: '/api/v1/bots/hello/config/global',
        headers,
        payload: { greeting, mode: 'quiet' },
      });
      expect(res?.statusCode).toBe(200);
    };
    const status = async (url: string): Promise<number | undefined> =>
      (await app?.inject({ method: 'GET', url: new URL(url).pathname }))?.statusCode;

    await save(first.url);
    // The second upload is not referenced yet, but it is less than 24 hours old.
    expect(await status(first.url)).toBe(200);
    expect(await status(second.url)).toBe(200);
    expect((await h.store.getMedia(first.id))?.used).toBe(true);

    await save(second.url);
    expect(await status(first.url)).toBe(404);
    expect(await status(second.url)).toBe(200);

    // A guild override referencing the image keeps it; removing the override deletes it.
    const third = (await upload(built.cookie, GIF)).json<Upload>();
    const put = await app.inject({
      method: 'PUT',
      url: `/api/v1/bots/hello/config/guilds/${GUILD}`,
      headers,
      payload: { greeting: third.url },
    });
    expect(put.statusCode).toBe(200);
    expect((await h.store.getMedia(third.id))?.used).toBe(true);
    const removed = await app.inject({
      method: 'DELETE',
      url: `/api/v1/bots/hello/config/guilds/${GUILD}`,
      headers,
    });
    expect(removed.statusCode).toBe(200);
    expect(await status(third.url)).toBe(404);
    expect(await status(second.url)).toBe(200);
    await h.config.settled('hello');
  });

  it('sweeps after a restore, deleting the image the restored revision replaces', async () => {
    const h = await harness();
    const built = await appFor(h);
    app = built.app;
    const headers = { cookie: built.cookie };
    const save = async (greeting: string): Promise<number> => {
      const res = await app?.inject({
        method: 'PUT',
        url: '/api/v1/bots/hello/config/global',
        headers,
        payload: { greeting, mode: 'quiet' },
      });
      expect(res?.statusCode).toBe(200);
      return res?.json<{ version: number }>().version ?? 0;
    };
    const status = async (url: string): Promise<number | undefined> =>
      (await app?.inject({ method: 'GET', url: new URL(url).pathname }))?.statusCode;

    const first = (await upload(built.cookie, PNG)).json<Upload>();
    const v1 = await save(first.url);
    const second = (await upload(built.cookie, JPEG)).json<Upload>();
    await save(second.url);
    expect(await status(first.url)).toBe(404);

    // Restoring v1 points at the first image again, so upload its bytes again first.
    expect((await upload(built.cookie, PNG)).statusCode).toBe(201);
    const restore = await app.inject({
      method: 'POST',
      url: `/api/v1/bots/hello/config/revisions/${String(v1)}/restore`,
      headers,
    });
    expect(restore.statusCode).toBe(200);
    expect(await status(second.url)).toBe(404);
    expect(await status(first.url)).toBe(200);
    expect((await h.store.getMedia(first.id))?.used).toBe(true);
    await h.config.settled('hello');
  });

  it('never fails a configuration write when the sweep fails', async () => {
    const h = await harness();
    const built = await appFor(h);
    app = built.app;
    h.store.sweepMedia = () => Promise.reject(new Error('db down'));
    const res = await app.inject({
      method: 'PUT',
      url: '/api/v1/bots/hello/config/global',
      headers: { cookie: built.cookie },
      payload: { greeting: 'Hi', mode: 'quiet' },
    });
    expect(res.statusCode).toBe(200);
    expect(h.logs.some((l) => l['msg'] === 'media sweep failed')).toBe(true);
    await h.config.settled('hello');
  });
});

/** A transcoder stub: records each input and answers what the test set. */
class StubTranscoder implements Transcoder {
  readonly inputs: Buffer[] = [];
  next: () => Promise<TranscodeResult>;
  constructor() {
    this.next = () => Promise.resolve({ bytes: OPUS, durationSeconds: 1 });
  }
  transcode(input: Buffer): Promise<TranscodeResult> {
    this.inputs.push(input);
    return this.next();
  }
  failWith(code: TranscodeErrorCode): void {
    this.next = () => Promise.reject(new TranscodeError(code, code));
  }
}

const audio = (name: string): Buffer =>
  readFileSync(new URL(`../media/fixtures/${name}`, import.meta.url));
const OPUS = audio('sine-1s-opus.ogg');
const MP3 = audio('sine-1s.mp3');
const WAV = audio('sine-1s.wav');
const ID3_BYTES = Buffer.concat([
  Buffer.from('ID3\x04\x00\x00\x00\x00\x00\x00', 'latin1'),
  Buffer.alloc(16),
]);

describe('uploaded audio (D-57)', () => {
  const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
  const AUDIO_TOO_LARGE = 'the audio file is larger than 10 MiB (10485760 bytes)';
  const IMAGE_TOO_LARGE = 'the image is larger than 5 MiB (5242880 bytes)';

  async function upload(
    cookie: string,
    payload: Buffer,
    contentType: string,
  ): Promise<Awaited<ReturnType<FastifyInstance['inject']>>> {
    if (!app) throw new Error('app not built');
    return app.inject({
      method: 'POST',
      url: '/api/v1/media',
      headers: { cookie, 'content-type': contentType },
      payload,
    });
  }

  it('converts an mp3 and answers the Ogg Opus clip with its duration', async () => {
    const h = await harness();
    const stub = new StubTranscoder();
    const built = await appFor(h, undefined, { transcoder: stub });
    app = built.app;
    const res = await upload(built.cookie, MP3, 'audio/mpeg');
    expect(res.statusCode).toBe(201);
    const id = sha(OPUS);
    expect(res.json()).toEqual({
      id,
      url: `http://localhost:8080/media/${id}.ogg`,
      contentType: 'audio/ogg',
      size: OPUS.length,
      durationSeconds: 1,
    });
    expect(stub.inputs[0]?.equals(MP3)).toBe(true);
    const row = await h.store.getMedia(id);
    expect(row?.contentType).toBe('audio/ogg');
    expect(row?.bytes.equals(OPUS)).toBe(true);
    const event = (await h.store.listEvents(null, 10)).find((e) => e.kind === 'media.uploaded');
    expect(event?.payload).toMatchObject({ id, contentType: 'audio/ogg', durationSeconds: 1 });
  });

  it('serves the stored clip at a .ogg url with the D-48 headers and audio/ogg', async () => {
    const h = await harness();
    const built = await appFor(h, undefined, { transcoder: new StubTranscoder() });
    app = built.app;
    const { url } = (await upload(built.cookie, MP3, 'audio/mpeg')).json<{ url: string }>();
    const res = await app.inject({ method: 'GET', url: new URL(url).pathname });
    expect(res.statusCode).toBe(200);
    expect(res.headers).toMatchObject({
      'content-type': 'audio/ogg',
      'cache-control': 'public, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
    });
    expect(res.rawPayload.equals(OPUS)).toBe(true);
    expect(readOggOpus(res.rawPayload)?.durationSeconds).toBeCloseTo(1, 1);
  });

  it('reads the type from the bytes for wav, ogg and video/mpeg headers', async () => {
    const h = await harness();
    const stub = new StubTranscoder();
    const built = await appFor(h, undefined, { transcoder: stub });
    app = built.app;
    expect((await upload(built.cookie, WAV, 'audio/wav')).statusCode).toBe(201);
    expect((await upload(built.cookie, OPUS, 'application/octet-stream')).statusCode).toBe(201);
    expect((await upload(built.cookie, MP3, 'video/mpeg')).statusCode).toBe(201);
    expect(stub.inputs).toHaveLength(3);
  });

  it('answers 413 with the audio message for a body over 10 MiB, without converting it', async () => {
    const h = await harness();
    const stub = new StubTranscoder();
    const built = await appFor(h, undefined, { transcoder: stub });
    app = built.app;
    const over = Buffer.concat([ID3_BYTES, Buffer.alloc(MEDIA_MAX_BYTES_AUDIO)]);
    const res = await upload(built.cookie, over, 'audio/mpeg');
    expect(res.statusCode).toBe(413);
    expect(res.json()).toEqual({ error: AUDIO_TOO_LARGE });
    expect(stub.inputs).toHaveLength(0);
  });

  it('answers 413 with the image message for an image between 5 and 10 MiB', async () => {
    const h = await harness();
    const built = await appFor(h, undefined, { transcoder: new StubTranscoder() });
    app = built.app;
    const big = Buffer.concat([PNG, Buffer.alloc(MEDIA_MAX_BYTES - PNG.length + 1)]);
    const res = await upload(built.cookie, big, 'image/png');
    expect(res.statusCode).toBe(413);
    expect(res.json()).toEqual({ error: IMAGE_TOO_LARGE });
    expect(h.store.media.size).toBe(0);
  });

  it('answers 422 for a clip longer than five minutes, and stores nothing', async () => {
    const h = await harness();
    const stub = new StubTranscoder();
    stub.failWith('too_long');
    const built = await appFor(h, undefined, { transcoder: stub });
    app = built.app;
    const res = await upload(built.cookie, MP3, 'audio/mpeg');
    expect(res.statusCode).toBe(422);
    expect(res.json()).toEqual({ error: 'Clip is longer than 5 minutes.' });
    expect(h.store.media.size).toBe(0);
  });

  it('answers 422 for audio that cannot be converted', async () => {
    const h = await harness();
    const stub = new StubTranscoder();
    stub.failWith('invalid');
    const built = await appFor(h, undefined, { transcoder: stub });
    app = built.app;
    const res = await upload(built.cookie, ID3_BYTES, 'audio/mpeg');
    expect(res.statusCode).toBe(422);
    expect(res.json()).toEqual({ error: 'Could not convert this audio file.' });
  });

  it('answers 503 when the transcoder is unavailable or times out', async () => {
    const h = await harness();
    const stub = new StubTranscoder();
    const built = await appFor(h, undefined, { transcoder: stub });
    app = built.app;
    for (const code of ['unavailable', 'timeout'] as const) {
      stub.failWith(code);
      const res = await upload(built.cookie, MP3, 'audio/mpeg');
      expect(res.statusCode, code).toBe(503);
      expect(res.json()).toEqual({ error: 'Audio conversion is unavailable.' });
    }
    expect(h.store.media.size).toBe(0);
  });

  it('passes an error that is not a TranscodeError to the app error handler', async () => {
    const h = await harness();
    const stub = new StubTranscoder();
    stub.next = () => Promise.reject(new Error('bug'));
    const built = await appFor(h, undefined, { transcoder: stub });
    app = built.app;
    const res = await upload(built.cookie, MP3, 'audio/mpeg');
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: 'internal error' });
  });

  it('logs a failed conversion by name and code, never with the file bytes', async () => {
    const h = await harness();
    const stub = new StubTranscoder();
    stub.failWith('too_long');
    const logger = memoryLogger();
    const built = await appFor(h, undefined, { transcoder: stub, logger: logger.logger });
    app = built.app;
    await upload(built.cookie, MP3, 'audio/mpeg');
    const line = logger.lines.find((l) => l['msg'] === 'audio conversion failed');
    expect(line).toMatchObject({ code: 'too_long', err: 'TranscodeError' });
    expect(JSON.stringify(logger.lines)).not.toContain(MP3.subarray(0, 16).toString('base64'));
  });

  it('answers 415 for a body that is none of the accepted types, whatever the header', async () => {
    const h = await harness();
    const stub = new StubTranscoder();
    const built = await appFor(h, undefined, { transcoder: stub });
    app = built.app;
    const res = await upload(built.cookie, Buffer.from('plain text, not audio'), 'audio/mpeg');
    expect(res.statusCode).toBe(415);
    expect(stub.inputs).toHaveLength(0);
  });

  it('keeps a clip while a configuration references it, and deletes it once none does', async () => {
    const h = await harness();
    const built = await appFor(h, undefined, { transcoder: new StubTranscoder() });
    app = built.app;
    const { url } = (await upload(built.cookie, MP3, 'audio/mpeg')).json<{ url: string }>();
    const id = sha(OPUS);
    await h.store.writeConfig('hello', GUILD, { clip: url }, 'op');
    expect(await h.media.sweep()).toBe(0);
    expect(h.store.media.get(id)?.used).toBe(true);
    await h.store.writeConfig('hello', GUILD, {}, 'op');
    expect(await h.media.sweep()).toBe(1);
    expect(h.store.media.has(id)).toBe(false);
  });
});
