import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureLogger } from './fixtures.test-helper.js';
import { createLogger } from './logger.js';
import { Scheduler } from './scheduler.js';

describe('Scheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs jobs on their interval and stops cleanly', async () => {
    const { write } = captureLogger();
    const scheduler = new Scheduler(createLogger({ botId: 'x', write }));
    const run = vi.fn();
    scheduler.add({ name: 'tick', everyMs: 1000, run });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(3500);
    expect(run).toHaveBeenCalledTimes(3);
    await scheduler.stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('skips overlapping runs and logs failures without stopping', async () => {
    const { lines, write } = captureLogger();
    const scheduler = new Scheduler(createLogger({ botId: 'x', level: 'debug', write }));
    let resolveFirst: (() => void) | undefined;
    const run = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockImplementationOnce(() => Promise.reject(new Error('kaboom')))
      .mockResolvedValue(undefined);
    const job = { name: 'slow', everyMs: 1000, run };
    scheduler.add(job);

    const first = scheduler.tick(job);
    await scheduler.tick(job); // skipped: first still running
    expect(run).toHaveBeenCalledTimes(1);
    expect(lines.some((l) => l['msg'] === 'scheduled job still running, skipping this run')).toBe(
      true,
    );
    resolveFirst?.();
    await first;

    await scheduler.tick(job); // rejects
    expect(lines.some((l) => l['msg'] === 'scheduled job failed')).toBe(true);
    await scheduler.tick(job); // fine again
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('rejects duplicate names and sub-second intervals', () => {
    const { write } = captureLogger();
    const scheduler = new Scheduler(createLogger({ botId: 'x', write }));
    scheduler.add({ name: 'a', everyMs: 1000, run: () => undefined });
    expect(() => {
      scheduler.add({ name: 'a', everyMs: 1000, run: () => undefined });
    }).toThrow(/Duplicate/);
    expect(() => {
      scheduler.add({ name: 'b', everyMs: 10, run: () => undefined });
    }).toThrow(/once per second/);
  });

  it('stop clears the timers and resolves only once a running job has finished', async () => {
    const { write } = captureLogger();
    const scheduler = new Scheduler(createLogger({ botId: 'x', write }));
    const release = Promise.withResolvers<undefined>();
    const run = vi.fn(() => release.promise);
    scheduler.add({ name: 'checkpoint', everyMs: 1000, run });
    scheduler.start();
    const job = scheduler.tick({ name: 'checkpoint', everyMs: 1000, run });
    expect(run).toHaveBeenCalledOnce();

    let stopped = false;
    const stopping = scheduler.stop().then(() => {
      stopped = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(stopped).toBe(false);

    release.resolve(undefined);
    await job;
    await stopping;
    expect(stopped).toBe(true);

    await vi.advanceTimersByTimeAsync(5000);
    expect(run).toHaveBeenCalledOnce();
  });
});
