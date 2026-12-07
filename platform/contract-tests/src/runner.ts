/**
 * Runs the nine checks from docs/02-bot-contract.md section 5 against one bot
 * folder, in docker mode (build the image, run the container) or local mode
 * (run the built TypeScript bot as a child process; the non-root check is skipped).
 */
import { existsSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import {
  checkConfigPush,
  checkEndpointsAndAuth,
  checkGracefulShutdown,
  checkHealthLatency,
  checkLogs,
  checkServedManifest,
  checkStartWithoutControlPlane,
  type Session,
} from './dynamic-checks.js';
import { ProtocolValidators } from './openapi.js';
import { formatReport, runCheck, SkipCheck, type CheckResult, type Report } from './report.js';
import { checkFolderShape, checkManifest, type LoadedManifest } from './static-checks.js';
import {
  commandExists,
  freePort,
  makeEnv,
  run,
  startDockerTarget,
  startLocalTarget,
  type BotTarget,
} from './target.js';

export interface RunOptions {
  botDir: string;
  mode: 'docker' | 'local';
  /** Use an already built image instead of building one. Docker mode only. */
  image?: string;
  /** Skip `pnpm build` in local mode. */
  noBuild?: boolean;
  /** Postgres URL handed to the bot as DATABASE_URL. Optional: a bot may have no database. */
  databaseUrl?: string;
  /** Port the bot listens on. Docker mode always uses 8080 on the host network. */
  port?: number;
  log?: (line: string) => void;
}

export function findRepoRoot(start: string): string {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`pnpm-workspace.yaml not found above ${start}`);
    dir = parent;
  }
}

export async function runContractTests(options: RunOptions): Promise<Report> {
  const botDir = resolve(options.botDir);
  const log = options.log ?? ((line: string) => process.stderr.write(line + '\n'));
  const validators = new ProtocolValidators();
  const results: CheckResult[] = [];
  const holder: { manifest: LoadedManifest | null } = { manifest: null };

  results.push(
    await runCheck('manifest-file-valid', (ctx) => {
      holder.manifest = checkManifest(botDir, validators, ctx);
    }),
  );
  if (holder.manifest === null) {
    return finish(basename(botDir), options.mode, results);
  }
  const loaded: LoadedManifest = holder.manifest;
  const botId = loaded.id;

  // Image or process preparation.
  let image = options.image;
  let target: BotTarget | null = null;
  const port = options.mode === 'docker' ? 8080 : (options.port ?? (await freePort()));
  const env = makeEnv(botId, port, options.databaseUrl ?? null);
  const repoRoot = findRepoRoot(botDir);

  try {
    if (options.mode === 'docker') {
      if (!(await commandExists('docker'))) {
        throw new Error('docker is not available; use --local to run the built bot as a process');
      }
      if (!image) {
        image = `platform-contract-test/${botId}:${String(Date.now())}`;
        log(`building ${image} from ${botDir}/Dockerfile`);
        const build = await run('docker', [
          'build',
          '-q',
          '-f',
          join(botDir, 'Dockerfile'),
          '-t',
          image,
          repoRoot,
        ]);
        if (build.code !== 0) throw new Error(`docker build failed:\n${build.stderr.slice(-2000)}`);
      }
    } else if (!options.noBuild) {
      log(`building ${botId} and its dependencies`);
      const build = await run(
        'pnpm',
        ['--filter', `./${relativeTo(repoRoot, botDir)}...`, 'build'],
        repoRoot,
      );
      if (build.code !== 0)
        throw new Error(
          `pnpm build failed:\n${build.stderr.slice(-2000)}${build.stdout.slice(-2000)}`,
        );
    }

    results.push(
      await runCheck('image-non-root-and-folder-shape', async (ctx) => {
        checkFolderShape(botDir, ctx);
        if (options.mode !== 'docker' || !image) {
          ctx.note('non-root check skipped in local mode');
          return;
        }
        const inspect = await run('docker', [
          'image',
          'inspect',
          '--format',
          '{{index .Config.Labels "platform.bot.id"}}|{{.Config.User}}',
          image,
        ]);
        const [label, user] = inspect.stdout.trim().split('|');
        ctx.assert(
          label === botId,
          `image label platform.bot.id is "${label ?? ''}", expected "${botId}"`,
        );
        ctx.assert(
          Boolean(user) && user !== 'root' && user !== '0',
          `image USER is "${user ?? ''}"; it must not run as root`,
        );
        const id = await run('docker', ['run', '--rm', '--entrypoint', 'id', image, '-u']);
        ctx.assert(
          id.code === 0 && id.stdout.trim() !== '0',
          `container runs as uid ${id.stdout.trim() || '?'}; expected non-root`,
        );
      }),
    );

    log(`starting ${botId} in ${options.mode} mode on port ${String(port)}`);
    target =
      options.mode === 'docker'
        ? startDockerTarget({ image: image ?? '', env, port })
        : startLocalTarget({ botDir, env, port });
    const session: Session = { target, env, manifest: loaded, validators };

    const start = await runCheck('start-without-control-plane', (ctx) =>
      checkStartWithoutControlPlane(session, ctx),
    );
    results.push(start);
    if (start.outcome === 'fail') {
      for (const name of [
        'protocol-endpoints-and-auth',
        'served-manifest-equals-file',
        'config-push-ack-and-reject',
        'health-latency-under-load',
        'graceful-shutdown',
      ] as const) {
        results.push(
          await runCheck(name, () => {
            throw new SkipCheck('bot never became healthy');
          }),
        );
      }
    } else {
      results.push(
        await runCheck('protocol-endpoints-and-auth', (ctx) => checkEndpointsAndAuth(session, ctx)),
      );
      results.push(
        await runCheck('served-manifest-equals-file', (ctx) => checkServedManifest(session, ctx)),
      );
      results.push(
        await runCheck('config-push-ack-and-reject', (ctx) => checkConfigPush(session, ctx)),
      );
      results.push(
        await runCheck('health-latency-under-load', (ctx) => checkHealthLatency(session, ctx)),
      );
      results.push(
        await runCheck('graceful-shutdown', (ctx) => checkGracefulShutdown(session, ctx)),
      );
    }
    results.push(
      await runCheck('log-lines-json-no-secrets', (ctx) => {
        checkLogs(session, ctx);
      }),
    );
  } catch (err) {
    results.push(
      await runCheck('start-without-control-plane', () => {
        throw err;
      }),
    );
  } finally {
    await target?.kill().catch(() => undefined);
    if (options.mode === 'docker' && image && !options.image) {
      await run('docker', ['image', 'rm', '-f', image]).catch(() => undefined);
    }
  }

  return finish(botId, options.mode, results);
}

function relativeTo(root: string, dir: string): string {
  return dir.startsWith(root) ? dir.slice(root.length + 1) : dir;
}

function finish(botId: string, mode: 'docker' | 'local', results: CheckResult[]): Report {
  const order = [
    'manifest-file-valid',
    'served-manifest-equals-file',
    'protocol-endpoints-and-auth',
    'health-latency-under-load',
    'config-push-ack-and-reject',
    'start-without-control-plane',
    'graceful-shutdown',
    'log-lines-json-no-secrets',
    'image-non-root-and-folder-shape',
  ];
  results.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
  return { botId, mode, results, ok: results.every((r) => r.outcome !== 'fail') };
}

export { formatReport };
