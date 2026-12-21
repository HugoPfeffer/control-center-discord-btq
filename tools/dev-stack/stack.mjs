#!/usr/bin/env node
/**
 * Local development stack: the real control plane on an in-memory store, a
 * Docker stand-in that runs the bots as real child processes, and two real
 * bots built on the SDK. No Docker and no Postgres. See tools/dev-stack/README.md.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');

const requiredBuilds = [
  join(repo, 'platform/control-plane/dist/index.js'),
  join(repo, 'sdks/typescript/dist/index.js'),
  join(repo, 'bots/hello/dist/index.js'),
  join(repo, 'bots/platform-bot/dist/index.js'),
];
if (requiredBuilds.some((p) => !existsSync(p))) {
  console.error(
    'Build first: pnpm --filter @platform/bot-hello... build && pnpm --filter @platform/bot-platform-bot build && pnpm --filter @platform/control-plane build',
  );
  process.exit(1);
}

const cp = await import('../../platform/control-plane/dist/index.js');

const PORT = Number(process.env.PORT ?? 8080);
const HOST = '127.0.0.1';
const BASE_URL = `http://${HOST}:${String(PORT)}`;
const ADMIN_ID = '100000000000000001';
const SESSION_SECRET = randomBytes(32).toString('hex');
const DASHBOARD_DIST = join(repo, 'platform/dashboard/dist');
const LINE_CAP = 5000;
const KILL_AFTER_MS = 5000;
const UNPROVISIONED_ID = 'stranger';
const API_PREFIXES = ['/api/', '/auth/', '/v1/', '/internal/', '/dev/', '/media/'];
const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const bots = [
  {
    id: 'hello',
    entry: join(repo, 'bots/hello/dist/index.js'),
    cwd: join(repo, 'bots/hello'),
    port: 18081,
  },
  {
    id: 'demo-tracker',
    entry: join(here, 'demo-bot/index.mjs'),
    cwd: join(here, 'demo-bot'),
    port: 18082,
  },
  {
    id: 'platform-bot',
    entry: join(repo, 'bots/platform-bot/dist/index.js'),
    cwd: join(repo, 'bots/platform-bot'),
    port: 18083,
  },
];
const botById = new Map(bots.map((b) => [b.id, b]));

// ---- Optional real Discord credentials ---------------------------------------
// tools/dev-stack/env/<botId>.env (gitignored) may hold DISCORD_TOKEN and
// DISCORD_APPLICATION_ID. Only those two keys are read; the token is passed to the
// child's environment only, never on a command line, and never printed.
const ENV_DIR = join(here, 'env');
const CREDENTIAL_KEYS = ['DISCORD_TOKEN', 'DISCORD_APPLICATION_ID'];

/** KEY=value lines. Blank lines and # comments are skipped; no expansion, no export prefix. */
function parseEnvText(text) {
  const values = new Map();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    const quote = value.charAt(0);
    if (value.length >= 2 && (quote === '"' || quote === "'") && value.endsWith(quote)) {
      value = value.slice(1, -1);
    }
    values.set(key, value);
  }
  return values;
}

function loadCredentials(botId) {
  const rel = `tools/dev-stack/env/${botId}.env`;
  const file = join(ENV_DIR, `${botId}.env`);
  const offline = { mode: 'offline', warning: null };
  if (!existsSync(file)) return offline;
  let values;
  try {
    values = parseEnvText(readFileSync(file, 'utf8'));
  } catch (err) {
    return {
      ...offline,
      warning: `${rel} could not be read (${err.code ?? 'error'}); running offline`,
    };
  }
  const missing = CREDENTIAL_KEYS.filter((key) => !values.get(key));
  if (missing.length > 0) {
    return {
      ...offline,
      warning: `${rel} has a missing or empty ${missing.join(' and ')}; running offline`,
    };
  }
  return {
    mode: 'discord',
    path: rel,
    token: values.get('DISCORD_TOKEN'),
    applicationId: values.get('DISCORD_APPLICATION_ID'),
    warning: null,
  };
}

const credentials = new Map(bots.map((bot) => [bot.id, loadCredentials(bot.id)]));
for (const bot of bots) {
  const creds = credentials.get(bot.id);
  if (creds.warning) console.warn(`${bot.id}: warning: ${creds.warning}`);
  console.log(
    creds.mode === 'discord'
      ? `${bot.id}: real Discord credentials from ${creds.path}`
      : `${bot.id}: offline (no Discord)`,
  );
}
const tokens = new Map(bots.map((b) => [b.id, randomBytes(32).toString('hex')]));
const portFor = (botId) => botById.get(botId)?.port ?? 0;
const containerIdFor = (botId) => `ctr-${botId}`;

const tailOf = (lines, tail) => (tail <= 0 ? [] : lines.slice(-tail));

/** A FakeDockerClient whose containers are real child processes. */
class DevDocker extends cp.FakeDockerClient {
  constructor() {
    super();
    /** containerId -> { bot, child, lines, listeners, exited } */
    this.procs = new Map();
    /** Resolve functions of every active followLogs call, so shutdown can end them. */
    this.followers = new Set();
    for (const bot of bots) {
      this.add(bot.id, 'exited');
      this.procs.set(containerIdFor(bot.id), newEntry(bot));
    }
    this.add(UNPROVISIONED_ID, 'created');
    this.procs.set(containerIdFor(UNPROVISIONED_ID), newEntry(null));
  }

  entry(containerId) {
    const e = this.procs.get(containerId);
    if (!e) throw new Error(`no such container ${containerId}`);
    return e;
  }

  isRunning(e) {
    return e.child !== null && e.child.exitCode === null && e.child.signalCode === null;
  }

  spawnBot(e) {
    const bot = e.bot;
    const containerId = containerIdFor(bot.id);
    const creds = credentials.get(bot.id);
    const real = creds?.mode === 'discord';
    const child = spawn(process.execPath, [bot.entry], {
      cwd: bot.cwd,
      env: {
        PATH: process.env.PATH ?? '',
        BOT_ID: bot.id,
        DISCORD_TOKEN: real ? creds.token : 'contract-test',
        DISCORD_APPLICATION_ID: real ? creds.applicationId : '000000000000000000',
        PLATFORM_URL: BASE_URL,
        PLATFORM_BOT_TOKEN: tokens.get(bot.id),
        PROTOCOL_PORT: String(bot.port),
        LOG_LEVEL: 'debug',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    e.child = child;
    let finished = false;
    const finish = (code) => {
      if (finished) return;
      finished = true;
      this.emit({ action: 'die', containerId, exitCode: code });
      resolveExited?.();
    };
    let resolveExited = null;
    e.exited = new Promise((resolve) => {
      resolveExited = resolve;
    });
    child.once('exit', (code) => {
      finish(code ?? 1);
    });
    child.once('error', (err) => {
      this.record(e, 'stderr', `spawn error: ${err.message}`);
      if (child.pid === undefined) finish(1);
    });
    for (const [stream, pipe] of [
      ['stdout', child.stdout],
      ['stderr', child.stderr],
    ]) {
      createInterface({ input: pipe }).on('line', (line) => {
        this.record(e, stream, line);
      });
    }
  }

  record(e, stream, line) {
    const item = { stream, line };
    e.lines.push(item);
    if (e.lines.length > LINE_CAP) e.lines.splice(0, e.lines.length - LINE_CAP);
    for (const listener of e.listeners) listener(item);
  }

  async start(containerId) {
    const e = this.entry(containerId);
    if (!e.bot || this.isRunning(e)) return;
    this.spawnBot(e);
    this.emit({ action: 'start', containerId });
  }

  async stop(containerId) {
    const e = this.entry(containerId);
    if (!e.bot || !this.isRunning(e)) return;
    const child = e.child;
    const exited = e.exited;
    child.kill('SIGTERM');
    let timer = null;
    const forced = new Promise((resolve) => {
      timer = setTimeout(() => {
        child.kill('SIGKILL');
        resolve();
      }, KILL_AFTER_MS);
    });
    await Promise.race([exited, forced]);
    if (timer) clearTimeout(timer);
    await exited;
  }

  async restart(containerId) {
    await this.stop(containerId);
    await this.start(containerId);
  }

  logs(containerId, tail) {
    return Promise.resolve(tailOf(this.entry(containerId).lines, tail));
  }

  async followLogs(containerId, tail, onLine, signal) {
    const e = this.entry(containerId);
    for (const item of tailOf(e.lines, tail)) onLine(item);
    if (signal.aborted) return;
    await new Promise((resolve) => {
      const listener = (item) => {
        onLine(item);
      };
      e.listeners.add(listener);
      const end = () => {
        e.listeners.delete(listener);
        this.followers.delete(end);
        resolve();
      };
      this.followers.add(end);
      signal.addEventListener('abort', end, { once: true });
    });
  }

  /** Ends every active followLogs call; the route then ends its response. */
  endFollows() {
    for (const end of [...this.followers]) end();
  }

  async shutdownAll() {
    await Promise.all([...this.procs.keys()].map((id) => this.stop(id)));
  }
}

function newEntry(bot) {
  return { bot, child: null, lines: [], listeners: new Set(), exited: null };
}

/** Resolves a URL path inside root; null when it escapes root. */
function resolveInside(root, urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  const target = resolve(root, '.' + decoded);
  if (target !== root && !target.startsWith(root + sep)) return null;
  return target;
}

// ---- Wiring (mirrors platform/control-plane/src/server.ts) -----------------

const docker = new DevDocker();
// Children must not outlive the stack, even on a crash.
process.on('exit', () => {
  for (const e of docker.procs.values()) {
    if (docker.isRunning(e)) e.child.kill('SIGKILL');
  }
});

const store = new cp.MemoryStore();
for (const bot of bots) {
  await store.insertBot({ id: bot.id, name: bot.id, protocolToken: tokens.get(bot.id) });
}

const logger = cp.createLogger({ level: 'info' });
const env = cp.readEnv({
  PLATFORM_DB_URL: 'memory://dev-stack',
  SESSION_SECRET,
  PLATFORM_ADMIN_DISCORD_IDS: ADMIN_ID,
  PLATFORM_VERSION: 'dev-stack',
  PUBLIC_URL: BASE_URL,
  PORT: String(PORT),
  HOST,
});
const alerter = new cp.Alerter({ webhookUrl: null, logger });
const supervisor = new cp.Supervisor({
  store,
  docker,
  alerter,
  logger,
  botProtocolPort: 8080,
  botBaseUrl: (container) => `http://${HOST}:${String(portFor(container.botId))}`,
});
const media = new cp.MediaSweeper(store, logger);
const config = new cp.ConfigService({
  store,
  clientFor: (bot) => supervisor.clientFor(bot),
  alerter,
  logger,
  afterWrite: async () => {
    await media.sweep();
  },
});
const sessions = new cp.Sessions(store);
const poller = new cp.HealthPoller({ store, supervisor, alerter, logger, intervalMs: 3000 });

// Audio uploads (D-57): a local ffmpeg when one is on PATH, else Ogg Opus passed through as is.
const { transcoder } = cp.selectTranscoder({
  image: null,
  docker,
  logger,
  ffmpegAvailable: cp.onPath('ffmpeg'),
});

const app = cp.buildApp({
  env,
  store,
  docker,
  transcoder,
  supervisor,
  config,
  alerter,
  sessions,
  oauth: null,
  logger,
});

app.get('/dev/login', async (_request, reply) => {
  const session = await sessions.create({ id: ADMIN_ID, username: 'dev' });
  reply.setCookie(cp.SESSION_COOKIE, session.id, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    expires: session.expiresAt,
  });
  return reply.redirect('/', 302);
});

app.get('/*', async (request, reply) => {
  const pathname = new URL(request.url, BASE_URL).pathname;
  if (API_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    return reply.code(404).send({ error: 'not found' });
  }
  if (!existsSync(DASHBOARD_DIST)) {
    return reply
      .code(200)
      .type('text/plain; charset=utf-8')
      .send(
        'Dashboard not built. Run: pnpm --filter @platform/dashboard build — or use the Vite dev server on :5173',
      );
  }
  const target = resolveInside(DASHBOARD_DIST, pathname);
  if (target === null) return reply.code(404).send({ error: 'not found' });
  const isFile = await stat(target).then(
    (s) => s.isFile(),
    () => false,
  );
  const file = isFile ? target : join(DASHBOARD_DIST, 'index.html');
  const body = await readFile(file);
  return reply.type(CONTENT_TYPES[extname(file)] ?? 'application/octet-stream').send(body);
});

await app.listen({ port: PORT, host: HOST });

for (const bot of bots) await docker.start(containerIdFor(bot.id));
await supervisor.refresh();
supervisor.run();
poller.start();
let refreshTimer = setInterval(() => {
  supervisor.refresh().catch((err) => {
    logger.warn('discovery refresh failed', { err });
  });
}, 5000);

console.log(`dev stack ready on ${BASE_URL}`);
console.log(
  `open ${BASE_URL}/dev/login (or http://localhost:5173/dev/login with the Vite dev server)`,
);

let stopping = false;
async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  // Hard deadline, as in server.ts: an open connection must never keep the stack alive.
  setTimeout(() => process.exit(0), 3000).unref();
  // End open log streams first, so app.close() is not waiting on them.
  docker.endFollows();
  logger.info('dev stack stopping', { signal });
  if (refreshTimer) clearInterval(refreshTimer);
  poller.stop();
  supervisor.shutdown();
  try {
    await docker.shutdownAll();
    await app.close();
    process.exit(0);
  } catch (err) {
    logger.error('shutdown failed', { err });
    process.exit(1);
  }
}
// on, not once: a second signal while stopping reaches shutdown() and does nothing.
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    void shutdown(signal);
  });
}
