/**
 * Checks that talk to a running bot. Each takes the shared Session so they can
 * run in a fixed order: the bot must reach degraded before anything else, and
 * shutdown comes last.
 */
import { compareMigrations, type SchemaInspection } from './database.js';
import type { ProtocolValidators, SchemaName } from './openapi.js';
import type { CheckContext } from './report.js';
import type { LoadedManifest } from './static-checks.js';
import type { BotTarget, TargetEnv } from './target.js';

export interface Session {
  target: BotTarget;
  env: TargetEnv;
  manifest: LoadedManifest;
  validators: ProtocolValidators;
  /** Body of the most recent GET /v1/health that answered 200; null until one has. */
  lastHealth: unknown;
}

interface HttpResult {
  status: number;
  body: unknown;
  ms: number;
}

async function call(
  session: Session,
  method: 'GET' | 'POST',
  path: string,
  options: { auth?: boolean | string; body?: unknown; timeoutMs?: number } = {},
): Promise<HttpResult> {
  const headers: Record<string, string> = { accept: 'application/json' };
  const auth = options.auth ?? true;
  if (auth === true) headers['authorization'] = `Bearer ${session.env.PLATFORM_BOT_TOKEN}`;
  else if (typeof auth === 'string') headers['authorization'] = auth;
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  const init: RequestInit = {
    method,
    headers,
    signal: AbortSignal.timeout(options.timeoutMs ?? 5000),
  };
  if (options.body !== undefined) init.body = JSON.stringify(options.body);
  const started = performance.now();
  const response = await fetch(`${session.target.baseUrl}${path}`, init);
  const text = await response.text();
  let body: unknown = text;
  try {
    body = text.length > 0 ? JSON.parse(text) : null;
  } catch {
    // keep the text
  }
  return { status: response.status, body, ms: performance.now() - started };
}

function shape(
  session: Session,
  ctx: CheckContext,
  name: SchemaName,
  value: unknown,
  where: string,
): void {
  for (const problem of session.validators.problems(name, value)) {
    ctx.fail(`${where}: ${problem}`);
  }
}

function health(body: unknown): {
  status?: string;
  configVersion?: unknown;
  checks?: Record<string, string>;
  discord?: { connected?: boolean };
} {
  return typeof body === 'object' && body !== null ? body : {};
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** Check 6: health answers while starting and reaches degraded within 60 s with no control plane. */
export async function checkStartWithoutControlPlane(
  session: Session,
  ctx: CheckContext,
): Promise<void> {
  const startedAt = Date.now();
  const deadline = startedAt + 60_000;
  let firstAnswerAt: number | null = null;
  let last: HttpResult | null = null;
  while (Date.now() < deadline) {
    const exit = await session.target.waitForExit(0);
    if (exit !== null) {
      ctx.fail(`bot exited with code ${String(exit)} before becoming healthy`);
      for (const line of session.target.stderr.slice(-5)) ctx.note(`stderr: ${line}`);
      return;
    }
    try {
      last = await call(session, 'GET', '/v1/health', { timeoutMs: 1000 });
      firstAnswerAt ??= Date.now();
      const h = health(last.body);
      if (last.status === 200 && h.status === 'degraded') break;
    } catch {
      // not listening yet
    }
    await sleep(250);
  }
  if (last?.status !== 200) {
    ctx.fail('GET /v1/health never answered 200 within 60 s');
    return;
  }
  session.lastHealth = last.body;
  const h = health(last.body);
  shape(session, ctx, 'Health', last.body, 'GET /v1/health');
  ctx.assert(
    h.status === 'degraded',
    `expected status "degraded" without a control plane, got "${String(h.status)}"`,
  );
  ctx.assert(
    h.configVersion === null,
    `expected configVersion null before any config, got ${JSON.stringify(h.configVersion)}`,
  );
  ctx.assert(
    h.discord?.connected === false,
    'expected discord.connected false in contract-test mode',
  );
  ctx.assert(
    h.checks?.['config'] === 'fail',
    'expected checks.config "fail" when the control plane is unreachable',
  );
  if (firstAnswerAt !== null) {
    ctx.note(
      `health answered after ${String(firstAnswerAt - startedAt)} ms, degraded after ${String(Date.now() - startedAt)} ms`,
    );
  }
}

/** Check 3: every endpoint exists, rejects missing and wrong bearer tokens, returns documented shapes. */
export async function checkEndpointsAndAuth(session: Session, ctx: CheckContext): Promise<void> {
  const routes: ['GET' | 'POST', string][] = [
    ['GET', '/v1/manifest'],
    ['GET', '/v1/health'],
    ['GET', '/v1/guilds'],
    ['POST', '/v1/config'],
    ['POST', '/v1/shutdown'],
  ];
  for (const [method, path] of routes) {
    const none = await call(session, method, path, {
      auth: false,
      body: method === 'POST' ? {} : undefined,
    });
    ctx.assert(
      none.status === 401,
      `${method} ${path} without token: expected 401, got ${String(none.status)}`,
    );
    if (none.status === 401) shape(session, ctx, 'Error', none.body, `${method} ${path} 401 body`);
    const wrong = await call(session, method, path, {
      auth: `Bearer ${session.env.PLATFORM_BOT_TOKEN}x`,
      body: method === 'POST' ? {} : undefined,
    });
    ctx.assert(
      wrong.status === 401,
      `${method} ${path} with wrong token: expected 401, got ${String(wrong.status)}`,
    );
  }

  const h = await call(session, 'GET', '/v1/health');
  ctx.assert(h.status === 200, `GET /v1/health: expected 200, got ${String(h.status)}`);
  shape(session, ctx, 'Health', h.body, 'GET /v1/health');

  const g = await call(session, 'GET', '/v1/guilds');
  ctx.assert(g.status === 200, `GET /v1/guilds: expected 200, got ${String(g.status)}`);
  shape(session, ctx, 'GuildList', g.body, 'GET /v1/guilds');

  const m = await call(session, 'GET', '/v1/manifest');
  ctx.assert(m.status === 200, `GET /v1/manifest: expected 200, got ${String(m.status)}`);
  for (const problem of session.validators.problems('Manifest', m.body)) {
    ctx.fail(`GET /v1/manifest: ${problem}`);
  }

  const unknown = await call(session, 'GET', '/v1/does-not-exist');
  ctx.assert(
    unknown.status === 404,
    `GET /v1/does-not-exist: expected 404, got ${String(unknown.status)}`,
  );
}

/** Check 2: the served manifest equals the file in the repository. */
export async function checkServedManifest(session: Session, ctx: CheckContext): Promise<void> {
  const served = await call(session, 'GET', '/v1/manifest');
  ctx.assert(served.status === 200, `GET /v1/manifest: expected 200, got ${String(served.status)}`);
  const same = JSON.stringify(served.body) === JSON.stringify(session.manifest.value);
  if (!same) {
    ctx.fail('served manifest differs from bots/<id>/bot.manifest.json');
    const a = JSON.stringify(session.manifest.value);
    const b = JSON.stringify(served.body);
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
    ctx.note(
      `first difference at offset ${String(i)}: file "${a.slice(i, i + 60)}" vs served "${b.slice(i, i + 60)}"`,
    );
  }
}

function defaultsPayload(session: Session, version: number): unknown {
  const props = session.manifest.configSchema['properties'];
  const global: Record<string, unknown> = {};
  if (typeof props === 'object' && props !== null) {
    for (const [name, prop] of Object.entries(props as Record<string, Record<string, unknown>>)) {
      if (prop['default'] !== undefined) global[name] = prop['default'];
    }
  }
  return { version, global, guilds: {} };
}

/** Check 5: a valid push is acknowledged and visible in health; an invalid one is a 422 that changes nothing. */
export async function checkConfigPush(session: Session, ctx: CheckContext): Promise<void> {
  const before = health((await call(session, 'GET', '/v1/health')).body);
  const version = typeof before.configVersion === 'number' ? before.configVersion + 1 : 1;

  const ok = await call(session, 'POST', '/v1/config', { body: defaultsPayload(session, version) });
  ctx.assert(
    ok.status === 200,
    `valid POST /v1/config: expected 200, got ${String(ok.status)} ${JSON.stringify(ok.body)}`,
  );
  if (ok.status === 200) {
    shape(session, ctx, 'ConfigApplied', ok.body, 'POST /v1/config 200 body');
    const applied = (ok.body as { appliedVersion?: unknown }).appliedVersion;
    ctx.assert(
      applied === version,
      `appliedVersion: expected ${String(version)}, got ${JSON.stringify(applied)}`,
    );
  }
  const afterHttp = await call(session, 'GET', '/v1/health');
  session.lastHealth = afterHttp.body;
  const after = health(afterHttp.body);
  ctx.assert(
    after.configVersion === version,
    `health.configVersion after push: expected ${String(version)}, got ${JSON.stringify(after.configVersion)}`,
  );
  ctx.assert(
    after.checks?.['config'] === 'ok',
    'checks.config should be "ok" after a successful push',
  );

  const invalid = [
    { version: version + 1, global: { __notAField__: 1 }, guilds: {} },
    { version: 'seven', global: {}, guilds: {} },
    { version: version + 1, global: {}, guilds: { notASnowflake: {} } },
    'not an object',
  ];
  for (const body of invalid) {
    const bad = await call(session, 'POST', '/v1/config', { body });
    ctx.assert(
      bad.status === 422 || bad.status === 400,
      `invalid POST /v1/config ${JSON.stringify(body).slice(0, 50)}: expected 422, got ${String(bad.status)}`,
    );
    if (bad.status === 422)
      shape(session, ctx, 'ConfigRejected', bad.body, 'POST /v1/config 422 body');
  }
  const unchanged = health((await call(session, 'GET', '/v1/health')).body);
  ctx.assert(
    unchanged.configVersion === version,
    `health.configVersion after rejected pushes: expected ${String(version)}, got ${JSON.stringify(unchanged.configVersion)}`,
  );
}

/** Check 4: health answers within 1 s while config pushes are in flight. */
export async function checkHealthLatency(session: Session, ctx: CheckContext): Promise<void> {
  const before = health((await call(session, 'GET', '/v1/health')).body);
  let version = typeof before.configVersion === 'number' ? before.configVersion + 1 : 1;
  const pushes: Promise<HttpResult>[] = [];
  for (let i = 0; i < 25; i += 1) {
    pushes.push(call(session, 'POST', '/v1/config', { body: defaultsPayload(session, version) }));
    version += 1;
  }
  const healths: Promise<HttpResult>[] = [];
  for (let i = 0; i < 10; i += 1) {
    healths.push(call(session, 'GET', '/v1/health', { timeoutMs: 2000 }));
  }
  const results = await Promise.allSettled([...pushes, ...healths]);
  const healthResults = results.slice(pushes.length);
  let worst = 0;
  for (const r of healthResults) {
    if (r.status === 'rejected') {
      ctx.fail(`GET /v1/health failed under load: ${String(r.reason)}`);
      continue;
    }
    worst = Math.max(worst, r.value.ms);
    ctx.assert(
      r.value.status === 200,
      `GET /v1/health under load: expected 200, got ${String(r.value.status)}`,
    );
  }
  ctx.assert(
    worst < 1000,
    `GET /v1/health took ${String(Math.round(worst))} ms under load; the contract says under 1 s`,
  );
  ctx.note(`worst health latency under 25 concurrent pushes: ${String(Math.round(worst))} ms`);
}

/** Check 8: stdout is JSON lines with the required fields and no secrets. */
export function checkLogs(session: Session, ctx: CheckContext): void {
  const lines = session.target.stdout;
  ctx.assert(lines.length > 0, 'bot wrote nothing to stdout');
  const required = ['ts', 'level', 'msg', 'botId'];
  let bad = 0;
  for (const line of lines) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      bad += 1;
      if (bad <= 3) ctx.fail(`stdout line is not JSON: ${line.slice(0, 120)}`);
      continue;
    }
    if (typeof parsed !== 'object' || parsed === null) {
      bad += 1;
      if (bad <= 3) ctx.fail(`stdout line is not an object: ${line.slice(0, 120)}`);
      continue;
    }
    const record = parsed as Record<string, unknown>;
    const missing = required.filter((k) => record[k] === undefined);
    if (missing.length > 0) {
      bad += 1;
      if (bad <= 3) ctx.fail(`log line missing ${missing.join(', ')}: ${line.slice(0, 120)}`);
    }
    if (record['botId'] !== session.env.BOT_ID) {
      bad += 1;
      if (bad <= 3)
        ctx.fail(
          `log line botId is ${JSON.stringify(record['botId'])}, expected "${session.env.BOT_ID}"`,
        );
    }
    for (const [name, secret] of [
      ['PLATFORM_BOT_TOKEN', session.env.PLATFORM_BOT_TOKEN],
      ['DISCORD_TOKEN', session.env.DISCORD_TOKEN],
      ['DATABASE_URL', session.env.DATABASE_URL ?? ''],
    ] as const) {
      if (secret.length >= 8 && line.includes(secret)) {
        ctx.fail(`log line contains the value of ${name}`);
      }
    }
  }
  if (bad > 3) ctx.fail(`${String(bad - 3)} more malformed log lines`);
  ctx.note(`${String(lines.length)} log lines checked`);
}

/** Check 7: POST /v1/shutdown answers 202 and the process exits 0 within 10 s. */
export async function checkGracefulShutdown(session: Session, ctx: CheckContext): Promise<void> {
  const res = await call(session, 'POST', '/v1/shutdown');
  ctx.assert(res.status === 202, `POST /v1/shutdown: expected 202, got ${String(res.status)}`);
  if (res.status === 202)
    shape(session, ctx, 'ShutdownAccepted', res.body, 'POST /v1/shutdown body');
  const started = Date.now();
  const code = await session.target.waitForExit(10_000);
  const ms = Date.now() - started;
  if (code === null) {
    ctx.fail('bot did not exit within 10 s of POST /v1/shutdown');
    await session.target.kill();
    return;
  }
  ctx.assert(code === 0, `exit code after shutdown: expected 0, got ${String(code)}`);
  ctx.note(`exited ${String(code)} after ${String(ms)} ms`);
}

/**
 * Check 7, second half: a SIGTERM that arrives while the bot is still starting
 * (its config fetch is retrying) must also end with exit 0 within 10 s. The check
 * starts a fresh copy of the bot, waits until its protocol server answers, then
 * sends SIGTERM. The copy is always killed when the check ends.
 */
export async function checkSigtermShutdown(
  session: Session,
  ctx: CheckContext,
  startFresh: () => BotTarget,
): Promise<void> {
  const target = startFresh();
  const fresh: Session = { ...session, target, lastHealth: null };
  try {
    const deadline = Date.now() + 10_000;
    let answered = false;
    while (!answered && Date.now() < deadline) {
      try {
        await call(fresh, 'GET', '/v1/health', { timeoutMs: 1000 });
        answered = true;
      } catch {
        await sleep(100);
      }
    }
    if (!answered) {
      ctx.fail('bot did not answer GET /v1/health within 10 s of start');
      return;
    }
    await target.terminate();
    const code = await target.waitForExit(10_000);
    if (code === null) {
      ctx.fail('bot did not exit within 10 s of SIGTERM sent during startup');
      return;
    }
    ctx.assert(
      code === 0,
      `exit code after SIGTERM during startup: expected 0, got ${String(code)}`,
    );
    if (code === 0) ctx.note('SIGTERM during startup: exited 0');
  } finally {
    await target.kill();
  }
}

export interface SchemaCheckInput {
  /** Body of the last health snapshot taken during the run (Session.lastHealth). */
  lastHealth: unknown;
  role: string;
  schema: string;
  inspection: SchemaInspection;
  /** Migration file names on disk, from migrationFiles(). */
  files: readonly string[];
}

/** Check 10 assertions, given what the runner read from Postgres after the bot exited. */
export function checkDatabaseSchema(ctx: CheckContext, input: SchemaCheckInput): void {
  const { lastHealth, role, schema, inspection, files } = input;
  if (lastHealth === null) {
    ctx.fail('no health snapshot was taken during the run');
  }
  const database = health(lastHealth).checks?.['database'];
  ctx.assert(
    database === 'ok',
    `health checks.database: expected "ok" in the last health snapshot, got ${JSON.stringify(database ?? null)}`,
  );
  ctx.assert(inspection.migrationsTable, `table _migrations does not exist in schema "${schema}"`);
  const cmp = compareMigrations(files, inspection.recorded);
  for (const name of cmp.missing) {
    ctx.fail(`migration file ${name} is not recorded in ${schema}._migrations`);
  }
  for (const name of cmp.unexpected) {
    ctx.fail(`${schema}._migrations records ${name}, which is not in migrations/`);
  }
  for (const name of cmp.duplicated) {
    ctx.fail(`${schema}._migrations records ${name} more than once`);
  }
  for (const table of inspection.strayTables) {
    ctx.fail(`role ${role} owns table ${table}, outside its schema`);
  }
  ctx.note(
    `${String(inspection.recorded.length)} migration files recorded in ${schema}._migrations`,
  );
}
