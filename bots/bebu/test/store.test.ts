import { describe, expect, it } from 'vitest';
import { foldSeconds } from '../src/store.js';
import { activityStoreContract, memoryActivityStore } from './helpers.js';

// The memory store runs the same contract as the Postgres store (store.integration.test.ts).
activityStoreContract('memory', () => Promise.resolve(memoryActivityStore()));

describe('foldSeconds', () => {
  const TZ = 'America/Sao_Paulo';

  it('folds the interval from counted_until to the instant', () => {
    expect(
      foldSeconds(new Date('2026-12-03T10:00:00Z'), new Date('2026-12-03T10:02:30Z'), TZ),
    ).toEqual([{ day: '2026-12-03', seconds: 150 }]);
  });

  it('folds nothing when the instant is not after counted_until (clock skew)', () => {
    const from = new Date('2026-12-03T10:00:00Z');
    expect(foldSeconds(from, from, TZ)).toEqual([]);
    expect(foldSeconds(from, new Date('2026-12-03T09:59:00Z'), TZ)).toEqual([]);
  });
});
