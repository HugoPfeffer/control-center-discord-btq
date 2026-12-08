/**
 * Bot contract test suite. See docs/02-bot-contract.md section 5 for the ten checks.
 * Run with `pnpm contract-test bots/<id>`; this module is the programmatic entry.
 */
export const CONTRACT_VERSION = '1';

export const CHECKS = [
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
] as const;

export { runContractTests, findRepoRoot, formatReport } from './runner.js';
export type { RunOptions } from './runner.js';
export type { CheckName, CheckResult, Outcome, Report } from './report.js';
export { ProtocolValidators } from './openapi.js';
export { checkConfigSchemaRules, checkFolderShape, checkManifest } from './static-checks.js';
