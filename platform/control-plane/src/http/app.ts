/**
 * The HTTP surface: the bot-facing contract endpoint, the loopback smoke
 * endpoints, Discord login, the public uploaded images under /media (D-48), and
 * the dashboard API under /api/v1 (openapi/dashboard.openapi.yaml). Every
 * mutating API call writes an event row with the acting user.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import cookie from '@fastify/cookie';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import type { Alerter } from '../alerts/webhook.js';
import type { DiscordOAuth } from '../auth/oauth.js';
import { SESSION_COOKIE, type Sessions } from '../auth/sessions.js';
import { ConfigError, type ConfigService } from '../config/service.js';
import type { DockerClient } from '../docker/client.js';
import type { HealthStatus, SessionRow, Store } from '../db/types.js';
import type { ControlPlaneEnv } from '../env.js';
import type { Logger } from '../logger.js';
import {
  isImageType,
  MEDIA_FILE,
  MEDIA_MAX_BYTES,
  MEDIA_MAX_BYTES_AUDIO,
  MEDIA_UPLOAD_CONTENT_TYPES,
  mediaExtension,
  sniffMedia,
} from '../media/media.js';
import {
  OpusPassthroughTranscoder,
  TranscodeError,
  type TranscodeResult,
  type Transcoder,
} from '../media/transcoder.js';
import { SupervisorError, type Supervisor } from '../supervisor/supervisor.js';
import { botView } from './views.js';

export interface AppDeps {
  env: ControlPlaneEnv;
  store: Store;
  docker: DockerClient;
  supervisor: Supervisor;
  config: ConfigService;
  alerter: Alerter;
  sessions: Sessions;
  oauth: DiscordOAuth | null;
  logger: Logger;
  startedAt?: Date;
  /** The clock for time-windowed answers. Tests pass a fixed one. */
  now?: () => Date;
  /** Converts audio uploads (D-57). Defaults to the passthrough, which needs no Docker or ffmpeg. */
  transcoder?: Transcoder;
}

declare module 'fastify' {
  interface FastifyRequest {
    session: SessionRow | null;
  }
}

const STATE_COOKIE = 'platform_oauth';
const BOT_ID = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const BUCKET_MINUTES = [5, 15, 30, 60] as const;
const MEDIA_TOO_LARGE = `the image is larger than 5 MiB (${String(MEDIA_MAX_BYTES)} bytes)`;
const AUDIO_TOO_LARGE = `the audio file is larger than 10 MiB (${String(MEDIA_MAX_BYTES_AUDIO)} bytes)`;
const MEDIA_UNSUPPORTED = 'the body must be a PNG, JPEG, GIF, WebP, MP3, Ogg or WAV file';
const AUDIO_TOO_LONG = 'Clip is longer than 5 minutes.';
const AUDIO_INVALID = 'Could not convert this audio file.';
const AUDIO_UNAVAILABLE = 'Audio conversion is unavailable.';
/** Headers on every served image (D-48). The bytes never change for a name. */
const MEDIA_HEADERS = {
  'cache-control': 'public, max-age=31536000, immutable',
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'; sandbox",
} as const;

/** Parses an integer query parameter. Absent means the default; anything else must be in range. */
function intQuery(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (raw === undefined) return fallback;
  const n = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(n) || n < min || n > max)
    throw new ConfigError(400, `expected an integer from ${String(min)} to ${String(max)}`);
  return n;
}

function digest(s: string): Buffer {
  return createHash('sha256').update(s).digest();
}

function isLocalOrPrivate(ip: string): boolean {
  const v4 = ip.replace(/^::ffff:/, '');
  if (v4 === '127.0.0.1' || ip === '::1') return true;
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(v4);
}

export function buildApp(deps: AppDeps): FastifyInstance {
  const { env, store, supervisor, config, alerter, sessions, logger } = deps;
  const transcoder = deps.transcoder ?? new OpusPassthroughTranscoder();
  const startedAt = deps.startedAt ?? new Date();
  const now = deps.now ?? ((): Date => new Date());
  const secure = env.publicUrl.startsWith('https://');
  const app = Fastify({ logger: false, trustProxy: true, forceCloseConnections: 'idle' });
  void app.register(cookie);
  app.decorateRequest('session', null);

  app.setErrorHandler(
    async (error: Error & { statusCode?: number; validation?: unknown }, request, reply) => {
      if (error instanceof ConfigError) {
        return reply.code(error.status).send({ error: error.message, details: error.errors });
      }
      if (error instanceof SupervisorError)
        return reply.code(error.status).send({ error: error.message });
      const status = typeof error.statusCode === 'number' ? error.statusCode : 500;
      if (status >= 500)
        logger.error('request failed', { method: request.method, url: request.url, err: error });
      return reply.code(status).send({ error: status >= 500 ? 'internal error' : error.message });
    },
  );
  app.setNotFoundHandler(async (_req, reply) => reply.code(404).send({ error: 'not found' }));

  // ---- Public and loopback -------------------------------------------------

  app.get('/healthz', async () => {
    const dbOk = await store.ping();
    let dockerOk = true;
    try {
      await deps.docker.info();
    } catch {
      dockerOk = false;
    }
    return { status: dbOk && dockerOk ? 'ok' : 'degraded', version: env.version };
  });

  app.get('/internal/smoke', async (request, reply) => {
    if (!isLocalOrPrivate(request.ip)) return reply.code(404).send({ error: 'not found' });
    const bots = [];
    for (const rt of supervisor.list()) {
      const health = await store.latestHealth(rt.id);
      const delivery = await store.getDelivery(rt.id);
      const containerStarted = rt.container?.startedAt;
      bots.push({
        id: rt.id,
        state: rt.row ? rt.row.state : 'unprovisioned',
        containerState: rt.container?.state ?? null,
        health:
          health && containerStarted && health.checkedAt >= containerStarted ? health.status : null,
        appliedConfigVersion: delivery?.appliedVersion ?? null,
      });
    }
    return {
      version: env.version,
      uptimeSeconds: Math.floor((Date.now() - startedAt.getTime()) / 1000),
      bots,
    };
  });

  // Public: Discord fetches embed images without a cookie (D-48).
  app.get<{ Params: { file: string } }>('/media/:file', async (request, reply) => {
    const match = MEDIA_FILE.exec(request.params.file);
    const row = match?.[1] ? await store.getMedia(match[1]) : null;
    if (!row || mediaExtension(row.contentType) !== match?.[2])
      return reply.code(404).send({ error: 'not found' });
    return reply.headers(MEDIA_HEADERS).type(row.contentType).send(row.bytes);
  });

  // ---- Bot-facing contract endpoint -----------------------------------------

  app.get<{ Params: { id: string } }>('/v1/bots/:id/config', async (request, reply) => {
    const header = request.headers.authorization;
    const match = header === undefined ? null : /^Bearer\s+(\S+)$/i.exec(header);
    const bot = BOT_ID.test(request.params.id) ? await store.getBot(request.params.id) : null;
    if (!bot) return reply.code(404).send({ error: 'not found' });
    const given = match?.[1] ?? '';
    if (!timingSafeEqual(digest(given), digest(bot.protocolToken))) {
      return reply.code(401).send({ error: 'unauthorized' });
    }
    // A bot asks once, at startup, and serves its manifest before it asks. Read
    // that manifest first, so the answer follows the schema of the release that
    // is asking and not of the one that ran before it.
    await supervisor.refresh();
    try {
      return await config.effectivePayload(bot.id);
    } catch (err) {
      if (err instanceof ConfigError && err.status === 409) {
        // Existing SDKs retry temporary unavailability within the startup window.
        return reply.code(503).send({ error: 'waiting for bot manifest' });
      }
      throw err;
    }
  });

  // ---- Login ---------------------------------------------------------------

  const login = async (_request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (!deps.oauth) {
      await reply.code(503).send({ error: 'login is not configured (DISCORD_CLIENT_ID/SECRET)' });
      return;
    }
    const nonce = deps.oauth.newNonce();
    void reply.setCookie(STATE_COOKIE, nonce, {
      httpOnly: true,
      sameSite: 'lax',
      secure,
      path: '/auth',
      maxAge: 600,
    });
    await reply.redirect(deps.oauth.authorizeUrl(deps.oauth.stateFor(nonce)), 302);
  };
  app.get('/auth/login', login);
  app.post('/auth/login', login);

  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>(
    '/auth/callback',
    async (request, reply) => {
      if (!deps.oauth) return reply.code(503).send({ error: 'login is not configured' });
      const nonce = request.cookies[STATE_COOKIE];
      void reply.clearCookie(STATE_COOKIE, { path: '/auth' });
      if (request.query.error)
        return reply.code(400).send({ error: `discord: ${request.query.error}` });
      if (!request.query.code || !deps.oauth.stateMatches(nonce, request.query.state)) {
        return reply.code(400).send({ error: 'invalid oauth state' });
      }
      const user = await deps.oauth.exchangeCode(request.query.code);
      if (!env.adminDiscordIds.has(user.id)) {
        await store.insertEvent(null, 'login.denied', {
          discordUserId: user.id,
          username: user.username,
        });
        logger.warn('login denied', { discordUserId: user.id });
        return reply
          .code(403)
          .type('text/html')
          .send(
            `<!doctype html><title>Control Center</title><h1>403</h1><p>Discord user ${user.id} is not on the operator allowlist.</p>`,
          );
      }
      const session = await sessions.create(user);
      await store.insertEvent(null, 'login', { discordUserId: user.id, username: user.username });
      void reply.setCookie(SESSION_COOKIE, session.id, {
        httpOnly: true,
        sameSite: 'lax',
        secure,
        path: '/',
        expires: session.expiresAt,
      });
      return reply.redirect('/', 302);
    },
  );

  app.post('/auth/logout', async (request, reply) => {
    await sessions.destroy(request.cookies[SESSION_COOKIE]);
    void reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return reply.code(204).send();
  });

  // ---- Dashboard API -------------------------------------------------------

  app.register(
    // eslint-disable-next-line @typescript-eslint/require-await -- fastify plugins are async by convention
    async (api) => {
      api.addHook('onRequest', async (request, reply) => {
        const session = await sessions.resolve(request.cookies[SESSION_COOKIE]);
        // The allowlist is checked on every request, not only at login. Removing an id from
        // PLATFORM_ADMIN_DISCORD_IDS and restarting therefore ends that user's sessions.
        const allowed = session !== null && env.adminDiscordIds.has(session.discordUserId);
        request.session = allowed ? session : null;
        if (session && !allowed) await sessions.destroy(session.id);
        if (!request.session) await reply.code(401).send({ error: 'unauthorized' });
      });
      const actor = (request: FastifyRequest): string =>
        request.session?.discordUserId ?? 'unknown';
      const requireBot = (id: string): string => {
        if (!BOT_ID.test(id) || !supervisor.get(id))
          throw new SupervisorError(404, `unknown bot "${id}"`);
        return id;
      };
      const view = async (id: string): Promise<ReturnType<typeof botView>> => {
        const rt = supervisor.get(id);
        if (!rt) throw new SupervisorError(404, `unknown bot "${id}"`);
        const [health, delivery, version] = await Promise.all([
          store.latestHealth(id),
          store.getDelivery(id),
          rt.row ? config.latestVersion(id) : Promise.resolve(0),
        ]);
        return botView(rt, health, delivery, version);
      };

      api.get('/me', (request) => ({
        discordUserId: request.session?.discordUserId,
        username: request.session?.discordUsername,
        expiresAt: request.session?.expiresAt.toISOString(),
      }));

      api.get('/bots', async () => ({
        bots: await Promise.all(supervisor.list().map((rt) => view(rt.id))),
      }));
      api.get<{ Params: { id: string } }>('/bots/:id', async (request) =>
        view(requireBot(request.params.id)),
      );

      for (const action of ['start', 'stop', 'restart'] as const) {
        api.post<{ Params: { id: string } }>(`/bots/:id/${action}`, async (request) => {
          const id = requireBot(request.params.id);
          await supervisor[action](id, actor(request));
          return view(id);
        });
      }

      api.get<{ Params: { id: string }; Querystring: { since?: string } }>(
        '/bots/:id/health',
        async (request) => {
          const id = requireBot(request.params.id);
          const since = request.query.since
            ? new Date(request.query.since)
            : new Date(Date.now() - 24 * 60 * 60_000);
          if (Number.isNaN(since.getTime()))
            throw new ConfigError(400, 'since must be an ISO date');
          const rows = await store.listHealth(id, since);
          return {
            health: rows.map((r) => ({
              checkedAt: r.checkedAt.toISOString(),
              status: r.status,
              configVersion: r.configVersion,
              payload: r.payload,
            })),
          };
        },
      );

      api.get<{ Params: { id: string } }>('/bots/:id/guilds', async (request, reply) => {
        const id = requireBot(request.params.id);
        const rt = supervisor.get(id);
        const client = rt?.row ? supervisor.clientFor(rt.row) : null;
        if (!client) return reply.code(503).send({ error: 'bot is not running', guilds: [] });
        try {
          return await client.guilds();
        } catch (err) {
          return reply
            .code(503)
            .send({ error: err instanceof Error ? err.message : String(err), guilds: [] });
        }
      });

      api.get<{ Params: { id: string }; Querystring: { limit?: string } }>(
        '/bots/:id/events',
        async (request) => {
          const id = requireBot(request.params.id);
          const limit = Math.min(500, Math.max(1, Number(request.query.limit ?? '100') || 100));
          const rows = await store.listEvents(id, limit);
          return {
            events: rows.map((e) => ({
              id: e.id,
              kind: e.kind,
              payload: e.payload,
              occurredAt: e.occurredAt.toISOString(),
            })),
          };
        },
      );

      api.get<{ Params: { id: string } }>('/bots/:id/config', async (request) =>
        config.view(requireBot(request.params.id)),
      );
      api.put<{ Params: { id: string }; Body: unknown }>(
        '/bots/:id/config/global',
        async (request) => {
          const id = requireBot(request.params.id);
          const version = await config.putGlobal(id, request.body, actor(request));
          return { version };
        },
      );
      api.put<{ Params: { id: string; guildId: string }; Body: unknown }>(
        '/bots/:id/config/guilds/:guildId',
        async (request) => {
          const id = requireBot(request.params.id);
          const version = await config.putGuild(
            id,
            request.params.guildId,
            request.body,
            actor(request),
          );
          return { version };
        },
      );
      api.delete<{ Params: { id: string; guildId: string } }>(
        '/bots/:id/config/guilds/:guildId',
        async (request) => {
          const id = requireBot(request.params.id);
          const version = await config.deleteGuild(id, request.params.guildId, actor(request));
          return { version };
        },
      );
      api.post<{ Params: { id: string } }>('/bots/:id/config/push', async (request, reply) => {
        const id = requireBot(request.params.id);
        const rt = supervisor.get(id);
        if (!rt?.row) throw new ConfigError(409, `bot "${id}" is not provisioned`);
        const version = await config.latestVersion(id);
        if (version === 0)
          throw new ConfigError(409, 'nothing stored yet; save a configuration first');
        // The Discord user id, as config.saved and bot.stop record it.
        await store.insertEvent(id, 'config.resent', { version, changedBy: actor(request) });
        // The push runs in the background; its outcome is recorded as config.applied or config.failed.
        config.push(id).catch((err: unknown) => {
          logger.error('config push failed to start', { botId: id, err });
        });
        return reply.code(202).send({ version });
      });
      api.get<{ Params: { id: string } }>('/bots/:id/config/revisions', async (request) => {
        const id = requireBot(request.params.id);
        const rows = await config.revisions(id);
        return {
          revisions: rows.map((r) => ({
            version: r.version,
            guildId: r.guildId,
            document: r.document,
            changedBy: r.changedBy,
            changedAt: r.changedAt.toISOString(),
          })),
        };
      });
      api.post<{ Params: { id: string; version: string } }>(
        '/bots/:id/config/revisions/:version/restore',
        async (request) => {
          const id = requireBot(request.params.id);
          const from = Number(request.params.version);
          if (!Number.isInteger(from) || from < 1)
            throw new ConfigError(400, 'version must be a positive integer');
          const version = await config.restore(id, from, actor(request));
          return { version };
        },
      );

      api.get<{ Params: { id: string }; Querystring: { tail?: string } }>(
        '/bots/:id/logs/stream',
        async (request, reply) => {
          const id = requireBot(request.params.id);
          const rt = supervisor.get(id);
          if (!rt?.container) throw new SupervisorError(409, 'bot has no container');
          // tail=0 is meaningful (no backlog, live lines only), so do not let it fall back to the default.
          const requested = Number(request.query.tail ?? '200');
          const tail = Number.isFinite(requested)
            ? Math.min(2000, Math.max(0, Math.trunc(requested)))
            : 200;
          reply.hijack();
          const raw = reply.raw;
          raw.writeHead(200, {
            'content-type': 'text/event-stream',
            'cache-control': 'no-cache',
            connection: 'keep-alive',
            'x-accel-buffering': 'no',
          });
          raw.write(': connected\n\n');
          const abort = new AbortController();
          const keepalive = setInterval(() => {
            raw.write(': ping\n\n');
          }, 15_000);
          request.raw.on('close', () => {
            clearInterval(keepalive);
            abort.abort();
          });
          try {
            await deps.docker.followLogs(
              rt.container.id,
              tail,
              (line) => {
                raw.write(`event: log\ndata: ${JSON.stringify(line)}\n\n`);
              },
              abort.signal,
            );
          } catch (err) {
            raw.write(
              `event: error\ndata: ${JSON.stringify({ error: err instanceof Error ? err.message : String(err) })}\n\n`,
            );
          } finally {
            clearInterval(keepalive);
            raw.end();
          }
        },
      );

      api.get<{ Querystring: { hours?: string; bucketMinutes?: string } }>(
        '/health/summary',
        async (request) => {
          const hours = intQuery(request.query.hours, 24, 1, 168);
          const bucketMinutes = intQuery(request.query.bucketMinutes, 15, 5, 60);
          if (!(BUCKET_MINUTES as readonly number[]).includes(bucketMinutes))
            throw new ConfigError(400, 'bucketMinutes must be one of 5, 15, 30, 60');
          const until = now();
          const from = new Date(until.getTime() - hours * 3_600_000);
          const count = (hours * 60) / bucketMinutes;
          const empty = (): (HealthStatus | null)[] => Array.from({ length: count }, () => null);
          const byBot = new Map<string, (HealthStatus | null)[]>();
          // An unprovisioned bot has no samples by definition, so only provisioned ids are queried.
          const provisioned = supervisor.list().flatMap((rt) => (rt.row ? [rt.id] : []));
          for (const w of await store.worstHealthByBucket(
            provisioned,
            from,
            until,
            bucketMinutes,
          )) {
            const buckets = byBot.get(w.botId) ?? empty();
            if (w.bucket >= 0 && w.bucket < count) buckets[w.bucket] = w.status;
            byBot.set(w.botId, buckets);
          }
          return {
            from: from.toISOString(),
            bucketMinutes,
            // Same order as GET /bots. An unprovisioned bot has no samples by definition.
            bots: supervisor.list().map((rt) => ({
              id: rt.id,
              buckets: rt.row ? (byBot.get(rt.id) ?? empty()) : empty(),
            })),
          };
        },
      );

      // The raw file is the body (D-48, D-57). Only this route reads one, so the parsers are
      // scoped to it: the accepted types become a Buffer and every other type answers 415.
      api.register(
        // eslint-disable-next-line @typescript-eslint/require-await -- fastify plugins are async by convention
        async (upload) => {
          upload.removeAllContentTypeParsers();
          upload.addContentTypeParser(
            [...MEDIA_UPLOAD_CONTENT_TYPES],
            { parseAs: 'buffer', bodyLimit: MEDIA_MAX_BYTES_AUDIO },
            (_request, body, done) => {
              done(null, body);
            },
          );
          // Fastify rejects a body over the limit or of another type before the handler runs.
          // Answer those in the words of this route; anything else goes to the app's handler.
          // The limit is the larger one, so the words follow the header: an image says so.
          upload.setErrorHandler(async (error: Error & { code?: string }, request, reply) => {
            if (error.code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
              const image = (request.headers['content-type'] ?? '').startsWith('image/');
              return reply.code(413).send({ error: image ? MEDIA_TOO_LARGE : AUDIO_TOO_LARGE });
            }
            if (error.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE')
              return reply.code(415).send({ error: MEDIA_UNSUPPORTED });
            throw error;
          });
          // Stores one file by the SHA-256 of its bytes and answers 201 with its public URL.
          const storeMedia = async (
            request: FastifyRequest,
            reply: FastifyReply,
            bytes: Buffer,
            contentType: string,
            ext: string,
            extra: { durationSeconds?: number },
          ): Promise<FastifyReply> => {
            const id = createHash('sha256').update(bytes).digest('hex');
            await store.insertMedia({ id, contentType, bytes }, now());
            await store.insertEvent(null, 'media.uploaded', {
              id,
              contentType,
              size: bytes.length,
              actor: actor(request),
              ...extra,
            });
            return reply.code(201).send({
              id,
              url: `${env.publicUrl}/media/${id}.${ext}`,
              contentType,
              size: bytes.length,
              ...extra,
            });
          };

          upload.post('/media', async (request, reply) => {
            const body = request.body;
            const sniffed = Buffer.isBuffer(body) ? sniffMedia(body) : null;
            if (!Buffer.isBuffer(body) || !sniffed) {
              return reply.code(415).send({ error: MEDIA_UNSUPPORTED });
            }
            if (isImageType(sniffed)) {
              if (body.length > MEDIA_MAX_BYTES)
                return reply.code(413).send({ error: MEDIA_TOO_LARGE });
              const ext = mediaExtension(sniffed);
              if (!ext) return reply.code(415).send({ error: MEDIA_UNSUPPORTED });
              return storeMedia(request, reply, body, sniffed, ext, {});
            }
            let converted: TranscodeResult;
            try {
              converted = await transcoder.transcode(body);
            } catch (err) {
              if (!(err instanceof TranscodeError)) throw err;
              // Logged by name and code only; the file bytes never reach the log.
              logger.warn('audio conversion failed', { code: err.code, err: err.name });
              if (err.code === 'too_long') return reply.code(422).send({ error: AUDIO_TOO_LONG });
              if (err.code === 'invalid') return reply.code(422).send({ error: AUDIO_INVALID });
              return reply.code(503).send({ error: AUDIO_UNAVAILABLE });
            }
            return storeMedia(request, reply, converted.bytes, 'audio/ogg', 'ogg', {
              durationSeconds: converted.durationSeconds,
            });
          });
        },
      );

      api.get('/platform/status', async () => {
        const dbOk = await store.ping();
        let docker: { ok: boolean; serverVersion?: string; containersRunning?: number } = {
          ok: false,
        };
        try {
          docker = { ok: true, ...(await deps.docker.info()) };
        } catch {
          // reported as not ok
        }
        return {
          version: env.version,
          startedAt: startedAt.toISOString(),
          postgres: { ok: dbOk },
          docker,
          alertWebhookConfigured: env.alertWebhookUrl !== null,
          adminDiscordIds: [...env.adminDiscordIds],
          bots: supervisor.list().length,
        };
      });
      api.post('/platform/alerts/test', async (request) => {
        const sent = await alerter.send({
          kind: 'test',
          botId: null,
          title: 'Test alert',
          lines: [`sent by ${actor(request)} from Control Center`],
        });
        await store.insertEvent(null, 'alert.test', { actor: actor(request), sent });
        return { sent };
      });
      api.get<{ Querystring: { limit?: string } }>('/platform/events', async (request) => {
        const limit = Math.min(500, Math.max(1, Number(request.query.limit ?? '100') || 100));
        const rows = await store.listEvents(null, limit);
        return {
          events: rows.map((e) => ({
            id: e.id,
            botId: e.botId,
            kind: e.kind,
            payload: e.payload,
            occurredAt: e.occurredAt.toISOString(),
          })),
        };
      });
    },
    { prefix: '/api/v1' },
  );

  return app;
}
