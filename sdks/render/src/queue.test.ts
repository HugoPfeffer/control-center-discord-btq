import { describe, expect, it } from 'vitest';

import { QueueFullError, RenderQueue } from './queue.js';

describe('RenderQueue', () => {
  it('runs jobs one at a time, in arrival order', async () => {
    const queue = new RenderQueue(8);
    const log: string[] = [];
    const job =
      (name: string): (() => Promise<void>) =>
      async () => {
        log.push(`start ${name}`);
        await new Promise((resolve) => setTimeout(resolve, 5));
        log.push(`end ${name}`);
      };
    await Promise.all([queue.run(job('a')), queue.run(job('b')), queue.run(job('c'))]);
    expect(log).toEqual(['start a', 'end a', 'start b', 'end b', 'start c', 'end c']);
  });

  it('rejects with QueueFullError beyond maxWaiting', async () => {
    const queue = new RenderQueue(1);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const running = queue.run(() => gate); // running
    const waiting = queue.run(() => Promise.resolve('b')); // waiting, fills the line
    await expect(queue.run(() => Promise.resolve('c'))).rejects.toBeInstanceOf(QueueFullError);
    release();
    await expect(running).resolves.toBeUndefined();
    await expect(waiting).resolves.toBe('b');
  });

  it('keeps running after a failing job', async () => {
    const queue = new RenderQueue(4);
    const failing = queue.run(() => Promise.reject(new Error('boom')));
    const next = queue.run(() => Promise.resolve('ok'));
    await expect(failing).rejects.toThrow('boom');
    await expect(next).resolves.toBe('ok');
  });
});
