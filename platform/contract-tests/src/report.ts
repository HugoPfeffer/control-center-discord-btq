export type CheckName =
  | 'manifest-file-valid'
  | 'served-manifest-equals-file'
  | 'protocol-endpoints-and-auth'
  | 'health-latency-under-load'
  | 'config-push-ack-and-reject'
  | 'start-without-control-plane'
  | 'graceful-shutdown'
  | 'log-lines-json-no-secrets'
  | 'image-non-root-and-folder-shape'
  | 'database-schema-and-migrations';

export type Outcome = 'pass' | 'fail' | 'skip';

export interface CheckResult {
  name: CheckName;
  outcome: Outcome;
  /** Failures and notes, one per line. */
  details: string[];
  warnings: string[];
  durationMs: number;
}

export interface Report {
  botId: string;
  mode: 'docker' | 'local';
  results: CheckResult[];
  ok: boolean;
}

/** Accumulates problems during one check; thrown values become failures too. */
export class CheckContext {
  readonly failures: string[] = [];
  readonly warnings: string[] = [];
  readonly notes: string[] = [];

  fail(message: string): void {
    this.failures.push(message);
  }

  warn(message: string): void {
    this.warnings.push(message);
  }

  note(message: string): void {
    this.notes.push(message);
  }

  assert(condition: unknown, message: string): boolean {
    if (!condition) this.failures.push(message);
    return Boolean(condition);
  }
}

export class SkipCheck extends Error {
  override readonly name = 'SkipCheck';
}

export async function runCheck(
  name: CheckName,
  fn: (ctx: CheckContext) => Promise<void> | void,
): Promise<CheckResult> {
  const ctx = new CheckContext();
  const started = performance.now();
  let skipped = false;
  try {
    await fn(ctx);
  } catch (err) {
    if (err instanceof SkipCheck) {
      skipped = true;
      ctx.note(err.message);
    } else {
      ctx.fail(`threw: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const outcome: Outcome = skipped ? 'skip' : ctx.failures.length > 0 ? 'fail' : 'pass';
  return {
    name,
    outcome,
    details: [...ctx.failures, ...ctx.notes],
    warnings: ctx.warnings,
    durationMs: Math.round(performance.now() - started),
  };
}

export function formatReport(report: Report): string {
  const lines: string[] = [];
  lines.push(`Contract tests for bot "${report.botId}" (${report.mode} mode)`);
  lines.push('');
  for (const r of report.results) {
    const tag = r.outcome === 'pass' ? 'PASS' : r.outcome === 'fail' ? 'FAIL' : 'SKIP';
    lines.push(`${tag}  ${r.name}  (${String(r.durationMs)} ms)`);
    for (const d of r.details) lines.push(`      ${r.outcome === 'fail' ? 'x' : '-'} ${d}`);
    for (const w of r.warnings) lines.push(`      ! ${w}`);
  }
  lines.push('');
  const failed = report.results.filter((r) => r.outcome === 'fail').length;
  const skipped = report.results.filter((r) => r.outcome === 'skip').length;
  const passed = report.results.length - failed - skipped;
  lines.push(
    report.ok
      ? `OK: ${String(passed)} passed${skipped > 0 ? `, ${String(skipped)} skipped` : ''}`
      : `FAILED: ${String(failed)} of ${String(report.results.length)} checks failed`,
  );
  return lines.join('\n');
}
