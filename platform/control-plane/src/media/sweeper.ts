/**
 * Deletes uploaded images no configuration needs (D-48). Runs after every
 * configuration write and on the hourly retention tick.
 */
import type { Store } from '../db/types.js';
import type { Logger } from '../logger.js';
import { referencedMediaIds } from './media.js';

/** An image no current configuration has referenced is kept this long after its upload. */
export const MEDIA_ABANDONED_AFTER_MS = 24 * 60 * 60_000;

export class MediaSweeper {
  private running: Promise<number | null> | null = null;
  private queued: Promise<number | null> | null = null;

  constructor(
    private readonly store: Store,
    private readonly logger: Logger,
  ) {}

  /**
   * Marks every image a current configuration (global or guild, any bot) references
   * as used, and deletes every other image that was used or is older than 24 hours.
   * Resolves to the number deleted, or null when the sweep failed; never rejects.
   * Concurrent calls coalesce into the sweep in flight plus one more, which reads
   * the configurations when it starts.
   */
  sweep(now?: Date): Promise<number | null> {
    if (!this.running) {
      const run = this.run(now ?? new Date()).finally(() => {
        this.running = null;
      });
      this.running = run;
      return run;
    }
    if (this.queued) return this.queued;
    const next = this.running.then(() => {
      this.queued = null;
      return this.sweep(now);
    });
    this.queued = next;
    return next;
  }

  private async run(now: Date): Promise<number | null> {
    try {
      const referenced = new Set<string>();
      for (const bot of await this.store.listBots()) {
        for (const row of await this.store.getConfigCurrent(bot.id))
          referencedMediaIds(row.document, referenced);
      }
      const deleted = await this.store.sweepMedia(
        [...referenced],
        new Date(now.getTime() - MEDIA_ABANDONED_AFTER_MS),
      );
      if (deleted > 0) this.logger.info('media swept', { deleted });
      return deleted;
    } catch (err) {
      this.logger.warn('media sweep failed', { err });
      return null;
    }
  }
}
