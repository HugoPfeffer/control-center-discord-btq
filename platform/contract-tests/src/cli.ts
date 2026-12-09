#!/usr/bin/env node
/**
 * contract-test <bots/id> [--local] [--image TAG] [--postgres-admin-url URL | --database-url URL] [--no-build] [--port N]
 *
 * Default mode builds the bot image and runs the checks against the container.
 * --local runs the built TypeScript bot as a child process instead (no Docker,
 * non-root check skipped). --postgres-admin-url (or CONTRACT_TEST_POSTGRES_ADMIN_URL)
 * lets check 10 provision a throwaway role and schema. Exits 1 on any failed check.
 */
import { parseArgs, UsageError } from './args.js';
import { formatReport, runContractTests } from './runner.js';

const USAGE =
  'usage: contract-test <bots/<id>> [--local] [--image TAG] [--postgres-admin-url URL | --database-url URL] [--no-build] [--port N]\n';

let parsed: ReturnType<typeof parseArgs>;
try {
  parsed = parseArgs(process.argv.slice(2), process.env);
} catch (err) {
  if (err instanceof UsageError && err.message !== 'help requested') {
    process.stderr.write(`contract-test: ${err.message}\n`);
  }
  process.stderr.write(USAGE);
  process.exit(2);
}

runContractTests({ botDir: parsed.botDir, ...parsed.options }).then(
  (report) => {
    process.stdout.write(formatReport(report) + '\n');
    process.exit(report.ok ? 0 : 1);
  },
  (err: unknown) => {
    process.stderr.write(`contract-test: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  },
);
