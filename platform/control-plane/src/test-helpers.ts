/** Shared fixtures for unit tests: a manifest, a fake bot behind fetch, and wiring. */
import { Alerter } from './alerts/webhook.js';
import type { BotRow } from './db/types.js';
import { BotClient } from './bots/protocol-client.js';
import { MemoryStore } from './db/memory.js';
import { FakeDockerClient } from './docker/fake.js';
import { memoryLogger } from './logger.js';
import { ConfigService } from './config/service.js';
import { MediaSweeper } from './media/sweeper.js';
import { Supervisor } from './supervisor/supervisor.js';

export const GUILD = '123456789012345678';

export function helloManifest(): Record<string, unknown> {
  return {
    contractVersion: '1',
    id: 'hello',
    name: 'Hello',
    description: 'Fixture',
    version: '0.1.0',
    runtime: { language: 'typescript', sdkVersion: '0.1.0' },
    discord: { intents: ['Guilds'], installScope: 'private' },
    configSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        greeting: { 'x-scope': 'guild', type: 'string', minLength: 1, default: 'Hello' },
        mode: { 'x-scope': 'global', enum: ['quiet', 'loud'], default: 'quiet' },
      },
    },
    capabilities: { scheduler: false, guildOverrides: true },
  };
}

export interface FakeBot {
  fetchImpl: typeof fetch;
  pushes: unknown[];
  health: Record<string, unknown>;
  manifest: Record<string, unknown>;
  reachable: boolean;
  rejectPush: boolean;
  requests: string[];
}

/** A bot protocol server implemented as a fetch function. */
export function fakeBot(token: string, manifest = helloManifest()): FakeBot {
  const bot: FakeBot = {
    pushes: [],
    health: {
      status: 'ok',
      uptimeSeconds: 1,
      configVersion: null,
      discord: { connected: true, latencyMs: 10, guildCount: 1 },
      checks: {},
    },
    manifest,
    reachable: true,
    rejectPush: false,
    requests: [],
    // eslint-disable-next-line @typescript-eslint/require-await -- mirrors fetch's async signature
    fetchImpl: async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      );
      bot.requests.push(`${init?.method ?? 'GET'} ${url.pathname}`);
      if (!bot.reachable) throw new TypeError('fetch failed');
      const auth = (init?.headers as Record<string, string> | undefined)?.['authorization'];
      if (auth !== `Bearer ${token}`)
        return Response.json({ error: 'unauthorized' }, { status: 401 });
      switch (url.pathname) {
        case '/v1/manifest':
          return Response.json(bot.manifest);
        case '/v1/health':
          return Response.json(bot.health);
        case '/v1/guilds':
          return Response.json({ guilds: [{ id: GUILD, name: 'Test', iconUrl: null }] });
        case '/v1/config': {
          const body = JSON.parse(init?.body as string) as { version: number };
          if (bot.rejectPush) {
            return Response.json(
              { error: 'config rejected', reasons: [{ path: '/global', message: 'nope' }] },
              { status: 422 },
            );
          }
          bot.pushes.push(body);
          bot.health['configVersion'] = body.version;
          return Response.json({ appliedVersion: body.version });
        }
        case '/v1/shutdown':
          return Response.json({ status: 'stopping' }, { status: 202 });
        default:
          return Response.json({ error: 'not found' }, { status: 404 });
      }
    },
  };
  return bot;
}

export interface Harness {
  store: MemoryStore;
  docker: FakeDockerClient;
  alerter: Alerter;
  supervisor: Supervisor;
  config: ConfigService;
  media: MediaSweeper;
  bot: FakeBot;
  row: BotRow;
  logs: ReturnType<typeof memoryLogger>['lines'];
}

export const TOKEN = 'fixture-protocol-token-0123456789abcdef'; // trufflehog:ignore

/** A provisioned, running hello bot with its manifest already stored. */
export async function harness(
  options: { manifestStored?: boolean; now?: () => number } = {},
): Promise<Harness> {
  const store = new MemoryStore();
  const docker = new FakeDockerClient();
  const { logger, lines } = memoryLogger();
  const alerter = new Alerter({
    webhookUrl: null,
    logger,
    ...(options.now ? { now: options.now } : {}),
  });
  const bot = fakeBot(TOKEN);
  const row = await store.insertBot({
    id: 'hello',
    name: 'hello',
    protocolToken: TOKEN,
    manifest: options.manifestStored === false ? null : helloManifest(),
  });
  docker.add('hello');
  const supervisor = new Supervisor({
    store,
    docker,
    alerter,
    logger,
    botProtocolPort: 8080,
    ...(options.now ? { now: options.now } : {}),
    botBaseUrl: () => 'http://hello:8080',
    crashLoop: { threshold: 2, windowMs: 60_000 },
  });
  // Route every BotClient through the fake bot.
  const original = supervisor.clientFor.bind(supervisor);
  supervisor.clientFor = (b: BotRow): BotClient | null => {
    const c = original(b);
    return c
      ? new BotClient({
          baseUrl: 'http://hello:8080',
          token: b.protocolToken,
          fetchImpl: bot.fetchImpl,
        })
      : null;
  };
  const media = new MediaSweeper(store, logger);
  const config = new ConfigService({
    store,
    clientFor: (b) => supervisor.clientFor(b),
    alerter,
    logger,
    sleep: () => Promise.resolve(),
    retryDelaysMs: [0, 0],
    afterWrite: async () => {
      await media.sweep();
    },
  });
  await supervisor.refresh();
  return { store, docker, alerter, supervisor, config, media, bot, row, logs: lines };
}
