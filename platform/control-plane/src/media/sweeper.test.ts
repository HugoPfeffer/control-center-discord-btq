import { describe, expect, it } from 'vitest';
import { MemoryStore } from '../db/memory.js';
import { GLOBAL_GUILD } from '../db/types.js';
import { memoryLogger } from '../logger.js';
import { Retention } from '../supervisor/retention.js';
import { GUILD } from '../test-helpers.js';
import { MediaSweeper } from './sweeper.js';

const T0 = new Date('2026-12-10T12:00:00Z');
const HOUR = 60 * 60_000;
const at = (hours: number): Date => new Date(T0.getTime() + hours * HOUR);
const BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const id = (c: string): string => c.repeat(64);
const url = (c: string): string => `https://cc.example.com/media/${id(c)}.png`;

async function storeWithBot(): Promise<MemoryStore> {
  const store = new MemoryStore();
  await store.insertBot({ id: 'pago', name: 'pago', protocolToken: 't' });
  return store;
}

describe('MemoryStore media', () => {
  it('stores bytes once per id and restarts their 24 hours on a second upload', async () => {
    const store = new MemoryStore();
    await store.insertMedia({ id: id('a'), contentType: 'image/png', bytes: BYTES }, T0);
    await store.sweepMedia([id('a')], at(-24));
    expect((await store.getMedia(id('a')))?.used).toBe(true);
    await store.insertMedia({ id: id('a'), contentType: 'image/png', bytes: BYTES }, at(5));
    const row = await store.getMedia(id('a'));
    expect(row).toMatchObject({ contentType: 'image/png', size: 8, createdAt: at(5), used: false });
    expect(row?.bytes.equals(BYTES)).toBe(true);
    expect(store.media.size).toBe(1);
  });

  it('keeps referenced images, marks them used, and deletes by the 24-hour and used rules', async () => {
    const store = new MemoryStore();
    for (const c of ['a', 'b', 'c', 'd'])
      await store.insertMedia({ id: id(c), contentType: 'image/png', bytes: BYTES }, T0);
    // a stays referenced; b was referenced once; c and d never were.
    expect(await store.sweepMedia([id('a'), id('b')], at(-24))).toBe(0);
    await store.insertMedia({ id: id('d'), contentType: 'image/png', bytes: BYTES }, at(23));
    // One hour later: b is no longer referenced and goes at once; c and d are within 24 hours.
    expect(await store.sweepMedia([id('a')], at(1 - 24))).toBe(1);
    expect([...store.media.keys()].sort()).toEqual([id('a'), id('c'), id('d')]);
    expect(store.media.get(id('a'))?.used).toBe(true);
    expect(store.media.get(id('c'))?.used).toBe(false);
    // 24 hours and a minute after the upload, c is gone; d was uploaded again at 23 hours.
    expect(await store.sweepMedia([id('a')], new Date(at(24).getTime() + 60_000 - 24 * HOUR))).toBe(
      1,
    );
    expect([...store.media.keys()].sort()).toEqual([id('a'), id('d')]);
  });
});

describe('MediaSweeper', () => {
  it('collects references from every bot and every current document', async () => {
    const store = await storeWithBot();
    await store.insertBot({ id: 'hello', name: 'hello', protocolToken: 't' });
    for (const c of ['a', 'b', 'c'])
      await store.insertMedia({ id: id(c), contentType: 'image/png', bytes: BYTES }, T0);
    await store.writeConfig('pago', GLOBAL_GUILD, { embed: { imageUrl: url('a') } }, 'op');
    await store.writeConfig('hello', GUILD, { greeting: `hi ${url('b')}` }, 'op');
    const { logger } = memoryLogger();
    const sweeper = new MediaSweeper(store, logger);
    expect(await sweeper.sweep(at(25))).toBe(1);
    expect([...store.media.keys()].sort()).toEqual([id('a'), id('b')]);
    expect(store.media.get(id('a'))?.used).toBe(true);
    expect(store.media.get(id('b'))?.used).toBe(true);
  });

  it('deletes an image once a write stops referencing it', async () => {
    const store = await storeWithBot();
    const sweeper = new MediaSweeper(store, memoryLogger().logger);
    await store.insertMedia({ id: id('a'), contentType: 'image/png', bytes: BYTES }, T0);
    await store.insertMedia({ id: id('b'), contentType: 'image/png', bytes: BYTES }, T0);
    await store.writeConfig('pago', GLOBAL_GUILD, { imageUrl: url('a') }, 'op');
    expect(await sweeper.sweep(at(1))).toBe(0);
    await store.writeConfig('pago', GLOBAL_GUILD, { imageUrl: url('b') }, 'op');
    expect(await sweeper.sweep(at(1))).toBe(1);
    expect([...store.media.keys()]).toEqual([id('b')]);
  });

  it('logs a failed sweep and resolves to null', async () => {
    const store = await storeWithBot();
    store.listBots = () => Promise.reject(new Error('db down'));
    const { logger, lines } = memoryLogger();
    const sweeper = new MediaSweeper(store, logger);
    await expect(sweeper.sweep(T0)).resolves.toBeNull();
    expect(lines.some((l) => l['msg'] === 'media sweep failed' && l['level'] === 'warn')).toBe(
      true,
    );
  });

  it('runs one sweep at a time and coalesces callers into one follow-up', async () => {
    const store = await storeWithBot();
    let calls = 0;
    let active = 0;
    let maxActive = 0;
    const original = store.sweepMedia.bind(store);
    store.sweepMedia = async (ids, before) => {
      calls += 1;
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 5));
      active -= 1;
      return original(ids, before);
    };
    const sweeper = new MediaSweeper(store, memoryLogger().logger);
    await Promise.all([sweeper.sweep(T0), sweeper.sweep(T0), sweeper.sweep(T0), sweeper.sweep(T0)]);
    expect(maxActive).toBe(1);
    expect(calls).toBe(2);
    await sweeper.sweep(T0);
    expect(calls).toBe(3);
  });

  it('sweeps on the retention tick even when a prune fails', async () => {
    const store = await storeWithBot();
    await store.insertMedia({ id: id('a'), contentType: 'image/png', bytes: BYTES }, T0);
    const { logger } = memoryLogger();
    store.pruneEvents = () => Promise.reject(new Error('db down'));
    const retention = new Retention(store, logger, new MediaSweeper(store, logger));
    await expect(retention.tick(at(25))).rejects.toThrow('db down');
    expect(store.media.size).toBe(0);
  });

  it('runs on the retention tick', async () => {
    const store = await storeWithBot();
    await store.insertMedia({ id: id('a'), contentType: 'image/png', bytes: BYTES }, T0);
    const { logger } = memoryLogger();
    const retention = new Retention(store, logger, new MediaSweeper(store, logger));
    await retention.tick(at(23));
    expect(store.media.size).toBe(1);
    await retention.tick(at(25));
    expect(store.media.size).toBe(0);
  });
});
