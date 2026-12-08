#!/usr/bin/env node
/**
 * contract-test <bots/id> [--local] [--image TAG] [--postgres-admin-url URL | --database-url URL] [--no-build] [--port N]
 *
 * Default mode builds the bot image and runs the checks against the container.
 * --local runs the built TypeScript bot as a child process instead (no Docker,
 * non-root check skipped). --postgres-admin-url (or CONTRACT_TEST_POSTGRES_ADMIN_URL)
 * lets check 10 provision a throwaway role and schema. Exits 1 on any failed check.
 */
import { formatReport, runContractTests, type RunOptions } from './runner.js';

function usage(): never {
  process.stderr.write(
    'usage: contract-test <bots/<id>> [--local] [--image TAG] [--postgres-admin-url URL | --database-url URL] [--no-build] [--port N]\n',
  );
  process.exit(2);
}

const args = process.argv.slice(2);
let botDir: string | undefined;
const options: Omit<RunOptions, 'botDir'> = { mode: 'docker' };
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i] ?? '';
  switch (arg) {
    case '--local':
      options.mode = 'local';
      break;
    case '--image':
      options.image = args[++i] ?? usage();
      break;
    case '--database-url':
      options.databaseUrl = args[++i] ?? usage();
      break;
    case '--postgres-admin-url':
      options.postgresAdminUrl = args[++i] ?? usage();
      break;
    case '--no-build':
      options.noBuild = true;
      break;
    case '--port':
      options.port = Number(args[++i] ?? usage());
      break;
    case '-h':
    case '--help':
      usage();
      break;
    default:
      if (arg.startsWith('-') || botDir !== undefined) usage();
      botDir = arg;
  }
}
if (botDir === undefined) usage();
const envAdminUrl = process.env['CONTRACT_TEST_POSTGRES_ADMIN_URL'];
if (options.postgresAdminUrl === undefined && envAdminUrl !== undefined && envAdminUrl !== '') {
  options.postgresAdminUrl = envAdminUrl;
}

runContractTests({ botDir, ...options }).then(
  (report) => {
    process.stdout.write(formatReport(report) + '\n');
    process.exit(report.ok ? 0 : 1);
  },
  (err: unknown) => {
    process.stderr.write(`contract-test: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  },
);
