/**
 * Bot contract test suite. See docs/02-bot-contract.md section 5 for the ten checks.
 * Run with `pnpm contract-test bots/<id>`; this module is the programmatic entry.
 * The check names are the CheckName union in report.ts.
 */
export { runContractTests, findRepoRoot, formatReport } from './runner.js';
export type { RunOptions } from './runner.js';
export type { CheckName, CheckResult, Outcome, Report } from './report.js';
export { ProtocolValidators } from './openapi.js';
export { checkConfigSchemaRules, checkFolderShape, checkManifest } from './static-checks.js';
