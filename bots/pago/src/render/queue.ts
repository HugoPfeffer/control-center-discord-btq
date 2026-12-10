/**
 * Serial render queue. Renders run one at a time so that peak memory stays
 * within the 256 MB limit (docs/14-pago-images-plan.md, section 2.8).
 */
import { setImmediate as nextTurn } from 'node:timers/promises';

/** Thrown when a job arrives while the waiting line is already full. */
export class QueueFullError extends Error {
  constructor() {
    super('render queue is full');
    this.name = 'QueueFullError';
  }
}

export class RenderQueue {
  readonly #maxWaiting: number;
  #busy = false;
  readonly #waiters: (() => void)[] = [];

  constructor(maxWaiting: number) {
    this.#maxWaiting = maxWaiting;
  }

  async run<T>(job: () => Promise<T>): Promise<T> {
    if (this.#busy && this.#waiters.length >= this.#maxWaiting) {
      throw new QueueFullError();
    }
    await this.#acquire();
    try {
      return await job();
    } finally {
      // resvg's pixmaps are native memory that V8 does not count. Their
      // finalizers run only on a later event-loop turn, so the next job
      // waits for one (section 2.8).
      (globalThis as { gc?: () => void }).gc?.();
      await nextTurn();
      this.#release();
    }
  }

  #acquire(): Promise<void> {
    if (!this.#busy) {
      this.#busy = true;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.#waiters.push(resolve);
    });
  }

  #release(): void {
    const next = this.#waiters.shift();
    if (next === undefined) {
      this.#busy = false;
    } else {
      // Hand the slot straight to the next waiter; busy stays true.
      next();
    }
  }
}
