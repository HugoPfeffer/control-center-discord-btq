/**
 * Runs the ten checks from docs/02-bot-contract.md section 5 against one bot
 * folder, in docker mode (build the image, run the container) or local mode
 * (run the built TypeScript bot as a child process; the non-root check is skipped).
 */
import { existsSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import {
  checkConfigPush,
  checkDatabaseSchema,
  checkEndpointsAndAuth,
  checkGracefulShutdown,
  checkSigtermShutdown,
  checkHealthLatency,
  checkLogs,
  checkServedManifest,
  checkStartWithoutControlPlane,
  type Session,
} from './dynamic-checks.js';
import {
  connect,
  dropThrowaway,
  inspectBotSchema,
  looksLikePlatformDatabase,
  migrationFiles,
  provisionThrowaway,
  type SqlClient,
  type Throwaway,
} from './database.js';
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
  /**
   * Admin URL of a Postgres where the runner creates and drops a throwaway role and
   * schema for check 10, and hands the bot the throwaway URL. Mutually exclusive with databaseUrl.
   */
  postgresAdminUrl?: string;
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
  if (options.postgresAdminUrl !== undefined && options.databaseUrl !== undefined) {
    throw new Error(
      'pass either --postgres-admin-url (the runner provisions a throwaway database) or --database-url (a ready-made one), not both',
    );
  }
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
  const repoRoot = findRepoRoot(botDir);
  let admin: SqlClient | null = null;
  let throwaway: Throwaway | null = null;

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
        ['--filter', `{./${relativeTo(repoRoot, botDir)}}...`, 'build'],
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

    let databaseUrl: string | null = options.databaseUrl ?? null;
    if (options.postgresAdminUrl !== undefined) {
      admin = connect(options.postgresAdminUrl);
      if (await looksLikePlatformDatabase(admin)) {
        // Nothing is created. The check is failed, not skipped, and the run ends here.
        results.push(
          await runCheck('database-schema-and-migrations', (ctx) => {
            ctx.fail(PLATFORM_DATABASE_REFUSAL);
          }),
        );
        return finish(botId, options.mode, results);
      }
      throwaway = await provisionThrowaway(admin, botId, options.postgresAdminUrl);
      databaseUrl = throwaway.databaseUrl;
      log(`provisioned role ${throwaway.role} and schema ${throwaway.schema}`);
    }
    const env = makeEnv(botId, port, databaseUrl);

    log(`starting ${botId} in ${options.mode} mode on port ${String(port)}`);
    const startFresh = (): BotTarget =>
      options.mode === 'docker'
        ? startDockerTarget({ image: image ?? '', env, port })
        : startLocalTarget({ botDir, env, port });
    target = startFresh();
    const session: Session = { target, env, manifest: loaded, validators, lastHealth: null };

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
        await runCheck('graceful-shutdown', async (ctx) => {
          await checkGracefulShutdown(session, ctx);
          await checkSigtermShutdown(session, ctx, startFresh);
        }),
      );
    }
    results.push(
      await runCheck('log-lines-json-no-secrets', (ctx) => {
        checkLogs(session, ctx);
      }),
    );
    // The bot has exited by now (shutdown check), so its migrations are done.
    const schemaAdmin = admin;
    const schemaThrowaway = throwaway;
    results.push(
      await runCheck('database-schema-and-migrations', async (ctx) => {
        if (schemaAdmin === null || schemaThrowaway === null) {
          throw new SkipCheck('no Postgres to provision in; pass --postgres-admin-url');
        }
        if (start.outcome === 'fail') throw new SkipCheck('bot never became healthy');
        const { role, schema } = schemaThrowaway;
        const inspection = await inspectBotSchema(schemaAdmin, role, schema);
        checkDatabaseSchema(ctx, {
          lastHealth: session.lastHealth,
          role,
          schema,
          inspection,
          files: migrationFiles(botDir),
        });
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
    if (admin !== null) {
      // A cleanup failure is reported on stderr and never replaces the report.
      if (throwaway !== null) {
        const { role, schema } = throwaway;
        await dropThrowaway(admin, role, schema).catch((err: unknown) => {
          process.stderr.write(
            `cleanup: could not drop role ${role} and schema ${schema}: ${errorText(err)}\n`,
          );
        });
      }
      await admin.end().catch((err: unknown) => {
        process.stderr.write(`cleanup: could not close the admin connection: ${errorText(err)}\n`);
      });
    }
  }

  return finish(botId, options.mode, results);
}

const PLATFORM_DATABASE_REFUSAL =
  'refusing to provision in what looks like the real platform database';

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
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
    'database-schema-and-migrations',
  ];
  results.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
  return { botId, mode, results, ok: results.every((r) => r.outcome !== 'fail') };
}

export { formatReport };
