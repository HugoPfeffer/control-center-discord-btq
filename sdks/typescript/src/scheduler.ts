/**
 * In-process scheduled jobs. No platform cron exists. Jobs must be idempotent
 * and tolerate having been skipped while the bot was down; nothing catches up.
 */
import type { Logger } from './logger.js';

export interface ScheduledJob {
  /** Unique within the bot. Appears in log lines. */
  name: string;
  /** Interval between runs. The first run happens after one interval, not at start. */
  everyMs: number;
  run: () => Promise<void> | void;
}

export class Scheduler {
  private readonly timers = new Map<string, NodeJS.Timeout>();
  /** The promise of each job currently running. Never rejects: failures are logged inside. */
  private readonly running = new Map<string, Promise<void>>();
  private readonly jobs = new Map<string, ScheduledJob>();

  constructor(
    private readonly logger: Logger,
    private readonly setIntervalImpl: typeof setInterval = setInterval,
    private readonly clearIntervalImpl: typeof clearInterval = clearInterval,
  ) {}

  add(job: ScheduledJob): void {
    if (this.jobs.has(job.name)) throw new Error(`Duplicate scheduled job "${job.name}"`);
    if (!Number.isFinite(job.everyMs) || job.everyMs < 1000) {
      throw new Error(`Scheduled job "${job.name}" must run at most once per second`);
    }
    this.jobs.set(job.name, job);
  }

  get size(): number {
    return this.jobs.size;
  }

  start(): void {
    for (const job of this.jobs.values()) {
      if (this.timers.has(job.name)) continue;
      const timer = this.setIntervalImpl(() => {
        void this.tick(job);
      }, job.everyMs);
      this.timers.set(job.name, timer);
    }
  }

  /**
   * Clears the timers, then resolves once every job already running has
   * finished. Jobs are not cancelled.
   */
  async stop(): Promise<void> {
    for (const timer of this.timers.values()) this.clearIntervalImpl(timer);
    this.timers.clear();
    await Promise.all(this.running.values());
  }

  /** Runs one job now. Overlapping runs of the same job are skipped, not queued. */
  async tick(job: ScheduledJob): Promise<void> {
    if (this.running.has(job.name)) {
      this.logger.warn('scheduled job still running, skipping this run', { job: job.name });
      return;
    }
    const run = this.runJob(job);
    this.running.set(job.name, run);
    try {
      await run;
    } finally {
      this.running.delete(job.name);
    }
  }

  private async runJob(job: ScheduledJob): Promise<void> {
    const startedAt = Date.now();
    try {
      await job.run();
      this.logger.debug('scheduled job finished', { job: job.name, ms: Date.now() - startedAt });
    } catch (err) {
      this.logger.error('scheduled job failed', { job: job.name, err });
    }
  }
}
