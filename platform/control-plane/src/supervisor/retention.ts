/** Hourly retention: health 7 days, events 30 days, expired sessions. */
import type { Store } from '../db/types.js';
import type { Logger } from '../logger.js';

export class Retention {
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly store: Store,
    private readonly logger: Logger,
    private readonly intervalMs = 60 * 60_000,
  ) {}

  start(): void {
    this.timer = setInterval(() => {
      void this.tick().catch((err: unknown) => {
        this.logger.warn('retention failed', { err });
      });
    }, this.intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(now = new Date()): Promise<void> {
    const day = 24 * 60 * 60_000;
    const health = await this.store.pruneHealth(new Date(now.getTime() - 7 * day));
    const events = await this.store.pruneEvents(new Date(now.getTime() - 30 * day));
    const sessions = await this.store.pruneSessions(now);
    if (health + events + sessions > 0)
      this.logger.info('retention pruned', { health, events, sessions });
  }
}
