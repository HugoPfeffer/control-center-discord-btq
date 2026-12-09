import { describe, expect, it } from 'vitest';
import { MemoryStore } from './memory.js';

const SINCE = new Date('2026-12-09T11:00:00Z');
const UNTIL = new Date('2026-12-09T12:00:00Z');

describe('MemoryStore.worstHealthByBucket', () => {
  it('keeps the worst status per bot and bucket and drops samples outside the window', async () => {
    const store = new MemoryStore();
    const sample = (botId: string, iso: string, status: 'ok' | 'degraded' | 'stopping') =>
      store.insertHealth({
        botId,
        checkedAt: new Date(iso),
        status,
        configVersion: null,
        payload: {},
      });
    await sample('a', '2026-12-09T10:59:00Z', 'degraded');
    await sample('a', '2026-12-09T11:00:00Z', 'ok');
    await sample('a', '2026-12-09T11:10:00Z', 'stopping');
    await sample('a', '2026-12-09T11:14:00Z', 'degraded');
    await sample('a', '2026-12-09T11:15:00Z', 'ok');
    await sample('a', '2026-12-09T12:00:00Z', 'degraded');
    await sample('b', '2026-12-09T11:45:00Z', 'ok');

    const rows = await store.worstHealthByBucket(['a', 'b'], SINCE, UNTIL, 15);
    const sorted = [...rows].sort((x, y) => x.botId.localeCompare(y.botId) || x.bucket - y.bucket);
    expect(sorted).toEqual([
      { botId: 'a', bucket: 0, status: 'degraded' },
      { botId: 'a', bucket: 1, status: 'ok' },
      { botId: 'b', bucket: 3, status: 'ok' },
    ]);
  });

  it('places a sample on a bucket boundary in the later bucket', async () => {
    const store = new MemoryStore();
    await store.insertHealth({
      botId: 'a',
      checkedAt: new Date('2026-12-09T11:30:00Z'),
      status: 'unreachable',
      configVersion: null,
      payload: {},
    });
    expect(await store.worstHealthByBucket(['a'], SINCE, UNTIL, 30)).toEqual([
      { botId: 'a', bucket: 1, status: 'unreachable' },
    ]);
  });

  it('ranks a status outside the enum as degraded, so it never hides an outage', async () => {
    const store = new MemoryStore();
    const sample = (iso: string, status: string) =>
      store.insertHealth({
        botId: 'a',
        checkedAt: new Date(iso),
        status: status as 'ok',
        configVersion: null,
        payload: {},
      });
    await sample('2026-12-09T11:01:00Z', 'unreachable');
    await sample('2026-12-09T11:02:00Z', 'broken');
    await sample('2026-12-09T11:20:00Z', 'broken');
    expect(await store.worstHealthByBucket(['a'], SINCE, UNTIL, 15)).toEqual([
      { botId: 'a', bucket: 0, status: 'unreachable' },
      { botId: 'a', bucket: 1, status: 'degraded' },
    ]);
  });

  it('reads only the bots it is asked for', async () => {
    const store = new MemoryStore();
    await store.insertHealth({
      botId: 'a',
      checkedAt: new Date('2026-12-09T11:01:00Z'),
      status: 'unreachable',
      configVersion: null,
      payload: {},
    });
    expect(await store.worstHealthByBucket([], SINCE, UNTIL, 15)).toEqual([]);
    expect(await store.worstHealthByBucket(['b'], SINCE, UNTIL, 15)).toEqual([]);
  });
});
