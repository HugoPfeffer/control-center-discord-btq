import { describe, expect, it } from 'vitest';
import { TurnQueue } from '../src/turns.js';

/** Runs `work` in its own turn: takes the turn, waits for the earlier one, then releases in `finally`. */
async function inTurn(
  queue: TurnQueue,
  key: string,
  log: string[],
  label: string,
  work: () => Promise<void> = () => Promise.resolve(),
): Promise<void> {
  const turn = queue.take(key);
  try {
    await turn.previous;
    log.push(`start ${label}`);
    await work();
    log.push(`end ${label}`);
  } finally {
    turn.release();
  }
}

describe('TurnQueue', () => {
  it('runs the turns of one key in the order they were taken', async () => {
    const queue = new TurnQueue();
    const log: string[] = [];
    const slow = async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    };
    await Promise.all([
      inTurn(queue, 'g:u', log, 'first', slow),
      inTurn(queue, 'g:u', log, 'second'),
      inTurn(queue, 'g:u', log, 'third'),
    ]);
    expect(log).toEqual([
      'start first',
      'end first',
      'start second',
      'end second',
      'start third',
      'end third',
    ]);
  });

  it('does not make turns of different keys wait for each other', async () => {
    const queue = new TurnQueue();
    const held = queue.take('g:a');
    const log: string[] = [];
    await inTurn(queue, 'g:b', log, 'other member');
    held.release();
    expect(log).toEqual(['start other member', 'end other member']);
  });

  it('hands the turn on when a turn fails', async () => {
    const queue = new TurnQueue();
    const log: string[] = [];
    const failing = inTurn(queue, 'g:u', log, 'broken', () =>
      Promise.reject(new Error('database down')),
    );
    const next = inTurn(queue, 'g:u', log, 'next');
    await expect(failing).rejects.toThrow('database down');
    await next;
    expect(log).toEqual(['start broken', 'start next', 'end next']);
    expect(queue.size).toBe(0);
  });

  it('empties its map once the last turn is released', async () => {
    const queue = new TurnQueue();
    const log: string[] = [];
    await Promise.all([
      inTurn(queue, 'g:u', log, 'one'),
      inTurn(queue, 'g:u', log, 'two'),
      inTurn(queue, 'h:v', log, 'three'),
    ]);
    expect(queue.size).toBe(0);
  });

  it('ignores a second release of the same turn', async () => {
    const queue = new TurnQueue();
    const first = queue.take('g:u');
    const second = queue.take('g:u');
    first.release();
    first.release();
    expect(queue.size).toBe(1);
    await second.previous;
    second.release();
    expect(queue.size).toBe(0);
  });
});
