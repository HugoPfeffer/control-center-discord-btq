/** Hourly retention: health 7 days, events 30 days, expired sessions, unneeded images (D-48). */
import type { Store } from '../db/types.js';
import type { Logger } from '../logger.js';
import type { MediaSweeper } from '../media/sweeper.js';

export class Retention {
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly store: Store,
    private readonly logger: Logger,
    private readonly media: MediaSweeper | null = null,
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
    try {
      const health = await this.store.pruneHealth(new Date(now.getTime() - 7 * day));
      const events = await this.store.pruneEvents(new Date(now.getTime() - 30 * day));
      const sessions = await this.store.pruneSessions(now);
      if (health + events + sessions > 0)
        this.logger.info('retention pruned', { health, events, sessions });
    } finally {
      // Runs even when a prune failed. Logs its own outcome and never rejects.
      await this.media?.sweep(now);
    }
  }
}
