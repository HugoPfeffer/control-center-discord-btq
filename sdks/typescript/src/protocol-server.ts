/**
 * The HTTP side of the bot contract: five endpoints on port 8080, every request
 * authenticated with the bot's PLATFORM_BOT_TOKEN. See platform/protocol/bot.openapi.yaml.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import Fastify, {
  type FastifyError,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from 'fastify';
import type { Logger } from './logger.js';
import type {
  BotManifest,
  ConfigApplied,
  ConfigRejected,
  GuildList,
  Health,
  ProtocolError,
  ShutdownAccepted,
} from './protocol.js';

export type PushConfigResult =
  { status: 200; body: ConfigApplied } | { status: 422; body: ConfigRejected };

export interface ProtocolHandlers {
  manifest(): BotManifest;
  health(): Health;
  guilds(): GuildList;
  pushConfig(body: unknown): Promise<PushConfigResult>;
  /** Must return promptly; the actual shutdown runs after the 202 is sent. */
  shutdown(): void;
}

export interface ProtocolServerOptions {
  token: string;
  handlers: ProtocolHandlers;
  logger: Logger;
}

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

export function bearerMatches(header: string | undefined, token: string): boolean {
  if (header === undefined) return false;
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  if (!match) return false;
  return timingSafeEqual(digest(match[1] ?? ''), digest(token));
}

export function buildProtocolServer(options: ProtocolServerOptions): FastifyInstance {
  const { token, handlers, logger } = options;
  const expected = digest(token);
  const app = Fastify({ logger: false, forceCloseConnections: 'idle' });

  app.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    const header = request.headers.authorization;
    const match = header === undefined ? null : /^Bearer\s+(\S+)$/i.exec(header);
    if (!match || !timingSafeEqual(digest(match[1] ?? ''), expected)) {
      const body: ProtocolError = { error: 'unauthorized' };
      await reply.code(401).send(body);
    }
  });

  app.setErrorHandler(async (error: FastifyError, request, reply) => {
    const status = typeof error.statusCode === 'number' ? error.statusCode : 500;
    if (status >= 500) {
      logger.error('protocol request failed', {
        method: request.method,
        url: request.url,
        err: error,
      });
    }
    const body: ProtocolError = { error: status >= 500 ? 'internal error' : error.message };
    await reply.code(status).send(body);
  });

  app.setNotFoundHandler(async (_request, reply) => {
    const body: ProtocolError = { error: 'not found' };
    await reply.code(404).send(body);
  });

  app.get('/v1/manifest', () => handlers.manifest());
  app.get('/v1/health', () => handlers.health());
  app.get('/v1/guilds', () => handlers.guilds());

  app.post('/v1/config', async (request, reply) => {
    const result = await handlers.pushConfig(request.body);
    return reply.code(result.status).send(result.body);
  });

  app.post('/v1/shutdown', async (_request, reply) => {
    const body: ShutdownAccepted = { status: 'stopping' };
    await reply.code(202).send(body);
    setImmediate(() => {
      handlers.shutdown();
    });
  });

  return app;
}

export interface RunningProtocolServer {
  port: number;
  close(): Promise<void>;
}

export async function startProtocolServer(
  options: ProtocolServerOptions & { port: number; host?: string },
): Promise<RunningProtocolServer> {
  const app = buildProtocolServer(options);
  await app.listen({ port: options.port, host: options.host ?? '0.0.0.0' });
  const address = app.server.address();
  return {
    port: typeof address === 'object' && address !== null ? address.port : options.port,
    close: () => app.close(),
  };
}
