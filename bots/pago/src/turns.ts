/**
 * An in-process queue of turns per key. `/pago` takes the turn of its member
 * before it awaits anything, so the calls of one member run one at a time in
 * the order they arrived: pricing reads the rows the earlier call inserted.
 * No Discord imports, so it is tested without either.
 */

export interface Turn {
  /** Resolves when the turn before this one on the same key has released. */
  readonly previous: Promise<void>;
  /** Hands the turn on. Safe to call more than once; only the first call counts. */
  release(): void;
}

export class TurnQueue {
  /** The release promise of the last turn taken per key. Deleted when that turn is released. */
  readonly #tails = new Map<string, Promise<void>>();

  /** Takes the next turn on `key`. Synchronous: the position is fixed when this returns. */
  take(key: string): Turn {
    const previous = this.#tails.get(key) ?? Promise.resolve();
    let release: () => void = () => undefined;
    const done = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = done;
    this.#tails.set(key, tail);
    let released = false;
    return {
      previous,
      release: () => {
        if (released) return;
        released = true;
        // The last turn on the key leaves no entry behind.
        if (this.#tails.get(key) === tail) this.#tails.delete(key);
        release();
      },
    };
  }

  /** Number of keys with a turn taken and not yet released. */
  get size(): number {
    return this.#tails.size;
  }
}
