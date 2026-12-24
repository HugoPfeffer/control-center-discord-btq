import { describe, expect, it } from 'vitest';
import type { BotContext, Sql } from '@platform/sdk';
import type { BotConfig } from '../src/config.generated.js';
import { createActivityService } from '../src/activity.js';
import type { ActivityStore } from '../src/store.js';
import type { PeriodWindow } from '../src/types.js';
import {
  fakeClock,
  fakeContext,
  fakeMessage,
  fakeWorld,
  memoryActivityStore,
  type FakeContext,
  type FakeWorld,
  type MoveOptions,
} from './helpers.js';

const WINDOW: PeriodWindow = {
  today: '2026-12-31',
  monthFrom: '2026-12-01',
  monthTo: '2026-12-30',
};

interface Harness {
  world: FakeWorld;
  store: ActivityStore;
  clock: ReturnType<typeof fakeClock>;
  fake: FakeContext;
  ctx: BotContext<BotConfig>;
  svc: ReturnType<typeof createActivityService>;
  totals(
    guildId?: string,
  ): Promise<Map<string, { voice: number; muted: number; messages: number }>>;
  sessions(guildId?: string): ReturnType<ActivityStore['listSessions']>;
}

/** A service over the memory store, with one guild ("g1", AFK channel "afk") and the clock at 10:00Z on 3 Dec. */
function harness(
  store: ActivityStore = memoryActivityStore(),
  start = '2026-12-03T10:00:00Z',
): Harness {
  const world = fakeWorld();
  world.addGuild('g1', 'afk');
  const clock = fakeClock(start);
  const fake = fakeContext({ database: true });
  const svc = createActivityService({ store: () => store, now: clock.now });
  return {
    world,
    store,
    clock,
    fake,
    ctx: fake.ctx,
    svc,
    async totals(guildId = 'g1') {
      const rows = await store.loadGuildActivity(guildId, WINDOW);
      return new Map(
        rows.map((r) => [
          r.userId,
          { voice: r.voiceTotal, muted: r.mutedTotal, messages: r.messagesTotal },
        ]),
      );
    },
    sessions(guildId) {
      return store.listSessions(guildId);
    },
  };
}

/** Applies a voice move the way discord.js does: the world changes, then the event fires. */
async function voice(
  h: Harness,
  userId: string,
  channelId: string | null,
  opts: MoveOptions = {},
): Promise<void> {
  const { before, after } = h.world.move('g1', userId, channelId, opts);
  await h.svc.onVoiceState(h.ctx, before, after);
}

describe('startup reconcile (onReady)', () => {
  it('drops stale sessions without counting the downtime and opens sessions for members in voice', async () => {
    const h = harness();
    await h.store.setVoice('g1', 'stale', 'active', new Date('2026-12-03T08:00:00Z'), 'UTC');
    h.world.move('g1', 'alice', 'voice-1');
    h.world.move('g1', 'bob', 'afk');
    h.world.move('g1', 'bot', 'voice-1', { bot: true });

    await h.svc.onReady(h.ctx, h.world.client);

    expect(await h.sessions('g1')).toEqual([
      {
        guildId: 'g1',
        userId: 'alice',
        countedUntil: new Date('2026-12-03T10:00:00Z'),
        muted: false,
      },
    ]);
    expect((await h.totals()).has('stale')).toBe(false);

    h.clock.set('2026-12-03T10:05:00Z');
    await h.svc.flushAll(h.ctx);
    expect((await h.totals()).get('alice')?.voice).toBe(300);
    expect((await h.totals()).has('bob')).toBe(false);
    expect((await h.totals()).has('bot')).toBe(false);
  });
});

describe('voice events (onVoiceState)', () => {
  it('opens on join, keeps on move, folds on leave and counts only the time in channels', async () => {
    const h = harness();
    h.world.client.ready = true;
    await h.svc.onReady(h.ctx, h.world.client);

    await voice(h, 'alice', 'voice-1'); // 10:00 join
    h.clock.set('2026-12-03T10:02:00Z');
    await voice(h, 'alice', 'voice-2'); // move between counting channels: nothing
    h.clock.set('2026-12-03T10:04:00Z');
    await voice(h, 'alice', 'afk'); // to the AFK channel: close, 240 s
    h.clock.set('2026-12-03T10:06:00Z');
    await voice(h, 'alice', 'voice-2'); // back: open
    h.clock.set('2026-12-03T10:09:00Z');
    await voice(h, 'alice', null); // leave: close, 180 s

    expect((await h.totals()).get('alice')?.voice).toBe(420);
    expect(await h.sessions('g1')).toEqual([]);
  });

  it('never opens a session for a bot', async () => {
    const h = harness();
    h.world.client.ready = true;
    await voice(h, 'robot', 'voice-1', { bot: true });
    expect(await h.sessions('g1')).toEqual([]);
  });

  it('does not count time in the AFK channel', async () => {
    const h = harness();
    h.world.client.ready = true;
    await voice(h, 'alice', 'afk');
    h.clock.set('2026-12-03T10:30:00Z');
    await voice(h, 'alice', null);
    expect((await h.totals()).has('alice')).toBe(false);
  });
});

describe('muted time (D-61)', () => {
  const minute = (n: number): string => `2026-12-03T10:${String(n).padStart(2, '0')}:00Z`;

  it('moves the time between the two counts as the member mutes and unmutes', async () => {
    const h = harness();
    h.world.client.ready = true;
    await voice(h, 'alice', 'voice-1'); // 10:00 join
    h.clock.set(minute(5));
    await voice(h, 'alice', 'voice-1', { selfMute: true }); // 5 min of voice
    h.clock.set(minute(15));
    await voice(h, 'alice', 'voice-2', { selfMute: true }); // moves muted: nothing changes
    h.clock.set(minute(25));
    await voice(h, 'alice', 'voice-2'); // 20 min muted
    h.clock.set(minute(26));
    await voice(h, 'alice', null); // 1 min of voice
    expect((await h.totals()).get('alice')).toMatchObject({ voice: 360, muted: 1200 });
    expect(await h.sessions('g1')).toEqual([]);
  });

  it.each(['selfMute', 'selfDeaf', 'serverMute', 'serverDeaf'] as const)(
    'counts a member who joins with %s as muted from the start',
    async (flag) => {
      const h = harness();
      h.world.client.ready = true;
      await voice(h, 'alice', 'voice-1', { [flag]: true });
      h.clock.set(minute(3));
      await voice(h, 'alice', null);
      expect((await h.totals()).get('alice')).toMatchObject({ voice: 0, muted: 180 });
    },
  );

  it('keeps muted time through the checkpoint, the shutdown flush and a restart', async () => {
    const store = memoryActivityStore();
    const first = harness(store);
    first.world.client.ready = true;
    await first.svc.onReady(first.ctx, first.world.client);
    await voice(first, 'alice', 'voice-1', { selfDeaf: true });
    first.clock.set(minute(1));
    await first.svc.checkpoint(first.ctx);
    first.clock.set(minute(2));
    await first.svc.flushAll(first.ctx);
    expect((await first.totals()).get('alice')).toMatchObject({ voice: 0, muted: 120 });

    const second = harness(store, minute(30)); // 28 min down: not counted
    second.world.client.ready = true;
    second.world.move('g1', 'alice', 'voice-1', { selfDeaf: true });
    await second.svc.onReady(second.ctx, second.world.client);
    second.clock.set(minute(31));
    await second.svc.checkpoint(second.ctx);
    expect((await second.totals()).get('alice')).toMatchObject({ voice: 0, muted: 180 });
  });

  it('stops counting when a muted member goes to the AFK channel', async () => {
    const h = harness();
    h.world.client.ready = true;
    await voice(h, 'alice', 'voice-1', { selfMute: true });
    h.clock.set(minute(2));
    await voice(h, 'alice', 'afk', { selfMute: true });
    h.clock.set(minute(20));
    await voice(h, 'alice', null);
    expect((await h.totals()).get('alice')).toMatchObject({ voice: 0, muted: 120 });
  });

  it('counts a member alone in a channel as voice while unmuted', async () => {
    const h = harness();
    h.world.client.ready = true;
    await voice(h, 'alice', 'voice-1');
    h.clock.set(minute(2));
    await voice(h, 'alice', null);
    expect((await h.totals()).get('alice')).toMatchObject({ voice: 120, muted: 0 });
  });

  it('gives a mute missed in an outage to the state before it, then counts right from there', async () => {
    const h = harness();
    h.world.client.ready = true;
    await h.svc.onReady(h.ctx, h.world.client);
    await voice(h, 'alice', 'voice-1');
    h.svc.onGatewayDown();
    h.world.move('g1', 'alice', 'voice-1', { selfMute: true }); // no event reaches bebu
    h.clock.set(minute(10));
    await h.svc.reconcileLive(h.ctx);
    h.clock.set(minute(11));
    await h.svc.checkpoint(h.ctx);
    expect((await h.totals()).get('alice')).toMatchObject({ voice: 600, muted: 60 });
  });

  it('counts a failed write as the state before it, and is right again from the next checkpoint', async () => {
    const memory = memoryActivityStore();
    let failing = false;
    const h = harness({
      ...memory,
      setVoice: (...args) =>
        failing ? Promise.reject(new Error('database down')) : memory.setVoice(...args),
    });
    h.world.client.ready = true;
    await h.svc.onReady(h.ctx, h.world.client);
    await voice(h, 'alice', 'voice-1');
    failing = true;
    await voice(h, 'alice', 'voice-1', { selfMute: true });
    failing = false;
    h.clock.set(minute(1));
    await h.svc.checkpoint(h.ctx);
    expect((await h.sessions('g1'))[0]?.muted).toBe(true);
    h.clock.set(minute(3));
    await h.svc.checkpoint(h.ctx);
    expect((await h.totals()).get('alice')).toMatchObject({ voice: 60, muted: 120 });
    expect(h.fake.logs.map((l) => l.msg)).toEqual(['activity voice update failed']);
  });

  it('does not undo an unmute that lands while a checkpoint is visiting other members', async () => {
    const memory = memoryActivityStore();
    let duringAlice: (() => void) | undefined;
    const h = harness({
      ...memory,
      setVoice: async (...args) => {
        await memory.setVoice(...args);
        if (args[1] === 'alice') {
          duringAlice?.();
          duringAlice = undefined;
        }
      },
    });
    h.world.client.ready = true;
    await h.svc.onReady(h.ctx, h.world.client);
    await voice(h, 'alice', 'voice-1');
    await voice(h, 'bob', 'voice-1', { selfMute: true });
    let event: Promise<void> | undefined;
    // The checkpoint has already listed bob as muted when his unmute arrives.
    duringAlice = () => {
      event = voice(h, 'bob', 'voice-1');
    };
    h.clock.set(minute(1));
    await h.svc.checkpoint(h.ctx);
    await event;
    expect((await h.sessions('g1')).find((s) => s.userId === 'bob')?.muted).toBe(false);
  });
});

describe('live reconcile (checkpoint, reconcileLive)', () => {
  it('folds elapsed time, closes members who left without an event, and opens members whose event was missed', async () => {
    const h = harness();
    h.world.client.ready = true;
    await h.svc.onReady(h.ctx, h.world.client);
    await voice(h, 'alice', 'voice-1'); // 10:00, with its event
    h.world.move('g1', 'carol', 'voice-1'); // 10:00, event missed

    h.clock.set('2026-12-03T10:01:00Z');
    await h.svc.checkpoint(h.ctx); // carol is opened at 10:01; alice folds 60 s
    h.clock.set('2026-12-03T10:03:00Z');
    await h.svc.reconcileLive(h.ctx); // folds to 10:03

    h.world.move('g1', 'alice', null); // alice leaves, event missed
    h.clock.set('2026-12-03T10:04:00Z');
    await h.svc.checkpoint(h.ctx); // alice closed at 10:04

    // alice: 10:00 to 10:04. carol: 10:01 to 10:04 (opened at the first checkpoint).
    expect((await h.totals()).get('alice')?.voice).toBe(240);
    expect((await h.totals()).get('carol')?.voice).toBe(180);
    expect(await h.sessions('g1')).toEqual([
      {
        guildId: 'g1',
        userId: 'carol',
        countedUntil: new Date('2026-12-03T10:04:00Z'),
        muted: false,
      },
    ]);
  });

  it('does nothing while the client is not ready', async () => {
    const h = harness();
    h.world.client.ready = false;
    await h.svc.onReady(h.ctx, h.world.client);
    h.world.move('g1', 'alice', 'voice-1');
    await h.svc.checkpoint(h.ctx);
    await h.svc.reconcileLive(h.ctx);
    expect(await h.sessions('g1')).toEqual([]);
  });

  it('does nothing before the client is known, even when ready is set', async () => {
    const h = harness();
    h.world.client.ready = true;
    h.world.move('g1', 'alice', 'voice-1');
    await h.svc.checkpoint(h.ctx);
    expect(await h.sessions('g1')).toEqual([]);
  });

  it('keeps running for the other guilds when one guild fails, and logs its id only', async () => {
    const h = harness();
    h.world.addGuild('g2');
    h.world.client.ready = true;
    h.world.move('g1', 'alice', 'voice-1');
    h.world.move('g2', 'bea', 'voice-9');
    const failing: ActivityStore = {
      ...h.store,
      listSessions: async (guildId) => {
        if (guildId === 'g2') throw new Error('database said no');
        return h.store.listSessions(guildId);
      },
    };
    const svc = createActivityService({ store: () => failing, now: h.clock.now });
    await svc.onReady(h.ctx, h.world.client);
    await expect(svc.checkpoint(h.ctx)).resolves.toBeUndefined();
    expect(await h.sessions('g1')).toHaveLength(1);
    const errors = h.fake.logs
      .filter((l) => l.level === 'error')
      .map((l) => ({ msg: l.msg, guildId: l.fields?.['guildId'] }));
    expect(errors).toEqual([{ msg: 'activity reconcile failed', guildId: 'g2' }]);
  });
});

describe('crash recovery', () => {
  it('neither double counts nor counts downtime after a crash', async () => {
    const store = memoryActivityStore();
    const first = harness(store, '2026-12-03T10:00:00Z');
    first.world.client.ready = true;
    await first.svc.onReady(first.ctx, first.world.client);
    await voice(first, 'alice', 'voice-1'); // 10:00 open
    first.clock.set('2026-12-03T10:01:00Z');
    await first.svc.checkpoint(first.ctx); // folds 60 s
    // The process dies here: no flush, no onShutdown. The world keeps alice in voice.

    const second = harness(store, '2026-12-03T11:00:00Z');
    second.world.client.ready = true;
    second.world.move('g1', 'alice', 'voice-1');
    await second.svc.onReady(second.ctx, second.world.client); // 11:00: downtime is not counted
    second.clock.set('2026-12-03T11:02:00Z');
    await second.svc.flushAll(second.ctx);

    expect((await second.totals()).get('alice')?.voice).toBe(60 + 120);
  });

  it('loses the time since the last fold when a crash comes before any checkpoint', async () => {
    const store = memoryActivityStore();
    const first = harness(store, '2026-12-03T10:00:00Z');
    first.world.client.ready = true;
    await voice(first, 'alice', 'voice-1');
    first.clock.set('2026-12-03T10:00:50Z'); // crash 50 s after the join, no checkpoint ran

    const second = harness(store, '2026-12-03T11:00:00Z');
    second.world.client.ready = true;
    second.world.move('g1', 'alice', 'voice-1');
    await second.svc.onReady(second.ctx, second.world.client);
    expect((await second.totals()).get('alice')).toBeUndefined();
  });
});

describe('graceful shutdown (flushAll)', () => {
  it('folds every open session to now and keeps them open for the next start to drop', async () => {
    const h = harness();
    h.world.client.ready = true;
    await voice(h, 'alice', 'voice-1');
    h.clock.set('2026-12-03T10:00:45Z');
    await h.svc.flushAll(h.ctx);
    expect((await h.totals()).get('alice')?.voice).toBe(45);
    expect(await h.sessions('g1')).toEqual([
      {
        guildId: 'g1',
        userId: 'alice',
        countedUntil: new Date('2026-12-03T10:00:45Z'),
        muted: false,
      },
    ]);
  });
});

describe('message counts (onMessage)', () => {
  it('counts a member message once and ignores the filtered authors', async () => {
    const h = harness();
    await h.svc.onMessage(
      h.ctx,
      fakeMessage({ guildId: 'g1', authorId: 'alice', content: 'segredo' }),
    );
    await h.svc.onMessage(h.ctx, fakeMessage({ guildId: 'g1', authorId: 'bot', bot: true }));
    await h.svc.onMessage(
      h.ctx,
      fakeMessage({ guildId: 'g1', authorId: 'hook', webhookId: 'wh-1' }),
    );
    await h.svc.onMessage(h.ctx, fakeMessage({ guildId: 'g1', authorId: 'sys', system: true }));
    await h.svc.onMessage(
      h.ctx,
      fakeMessage({ guildId: 'g1', authorId: 'bebu-self', selfId: 'bebu-self' }),
    );
    await h.svc.onMessage(h.ctx, fakeMessage({ guildId: null, authorId: 'dm-user' }));

    const totals = await h.totals();
    expect([...totals.keys()]).toEqual(['alice']);
    expect(totals.get('alice')?.messages).toBe(1);
  });

  it('files the message under the day in the guild timezone', async () => {
    const h = harness(memoryActivityStore(), '2026-12-03T02:30:00Z'); // 23:30 on 2 Dec in São Paulo
    await h.svc.onMessage(h.ctx, fakeMessage({ guildId: 'g1', authorId: 'alice' }));
    const rows = await h.store.loadGuildActivity('g1', {
      today: '2026-12-03',
      monthFrom: '2026-12-02',
      monthTo: '2026-12-02',
    });
    expect(rows[0]).toMatchObject({ messagesTotal: 1, messagesMonth: 1 });
  });

  it('never writes message content to the log', async () => {
    const failing: ActivityStore = {
      ...memoryActivityStore(),
      addMessage: () => Promise.reject(new Error('nope')),
    };
    const h = harness(failing);
    await expect(
      h.svc.onMessage(
        h.ctx,
        fakeMessage({ guildId: 'g1', authorId: 'alice', content: 'segredo-do-canal' }),
      ),
    ).resolves.toBeUndefined();
    expect(JSON.stringify(h.fake.logs)).not.toContain('segredo-do-canal');
    expect(h.fake.logs.map((l) => l.msg)).toEqual(['activity message failed']);
  });
});

describe('without a database (ctx.sql is null)', () => {
  it('does nothing, never builds a store, and warns once', async () => {
    let built = 0;
    const fake = fakeContext({ database: false });
    const world = fakeWorld();
    world.addGuild('g1', 'afk');
    world.client.ready = true;
    const svc = createActivityService({
      store: (_sql: Sql) => {
        built += 1;
        throw new Error('should not be called');
      },
    });
    const { before, after } = world.move('g1', 'alice', 'voice-1');
    await svc.onReady(fake.ctx, world.client);
    await svc.onVoiceState(fake.ctx, before, after);
    await svc.onMessage(fake.ctx, fakeMessage({ guildId: 'g1', authorId: 'alice' }));
    await svc.checkpoint(fake.ctx);
    await svc.reconcileLive(fake.ctx);
    await svc.flushAll(fake.ctx);

    expect(built).toBe(0);
    expect(fake.logs.filter((l) => l.msg === 'activity store unavailable')).toHaveLength(1);
  });
});

describe('startup reconcile that failed', () => {
  // Bob's session is left over from the last run, last folded at 08:00; bebu was down 08:00-11:00
  // and restarts at 11:00 (the service's boot time). The startup drop fails once.
  function restarted(): { h: Harness; memory: ActivityStore } {
    const memory = memoryActivityStore();
    let failures = 1;
    const flaky: ActivityStore = {
      ...memory,
      dropStaleSessions: (guildId) => {
        if (failures > 0) {
          failures -= 1;
          return Promise.reject(new Error('database down'));
        }
        return memory.dropStaleSessions(guildId);
      },
    };
    const h = harness(flaky, '2026-12-03T11:00:00Z');
    return { h, memory };
  }

  async function startWithStaleBob(h: Harness, memory: ActivityStore, bobInVoice: boolean) {
    await memory.setVoice('g1', 'bob', 'active', new Date('2026-12-03T08:00:00Z'), 'UTC');
    h.world.client.ready = true;
    if (bobInVoice) h.world.move('g1', 'bob', 'voice-1');
    await h.svc.onReady(h.ctx, h.world.client); // the drop fails here
    expect(h.fake.logs.some((l) => l.msg === 'activity startup failed')).toBe(true);
  }

  it('closes a leftover session whose member is gone without counting anything', async () => {
    const { h, memory } = restarted();
    await startWithStaleBob(h, memory, false);
    h.clock.set('2026-12-03T11:01:00Z');
    await h.svc.checkpoint(h.ctx);
    expect((await h.totals()).has('bob')).toBe(false);
    expect(await h.sessions('g1')).toEqual([]);
  });

  it('counts a member still in voice from the restart, never from before it', async () => {
    const { h, memory } = restarted();
    await startWithStaleBob(h, memory, true);
    h.clock.set('2026-12-03T11:01:00Z');
    await h.svc.checkpoint(h.ctx);
    expect((await h.totals()).get('bob')?.voice).toBe(60);
  });

  it('counts a member who muted during the downtime as muted from the restart', async () => {
    const memory = memoryActivityStore();
    let up = false;
    const flaky: ActivityStore = {
      ...memory,
      dropStaleSessions: (guildId) =>
        up ? memory.dropStaleSessions(guildId) : Promise.reject(new Error('database down')),
      setVoice: (...args) =>
        up ? memory.setVoice(...args) : Promise.reject(new Error('database down')),
    };
    const h = harness(flaky, '2026-12-03T11:00:00Z');
    await memory.setVoice('g1', 'bob', 'active', new Date('2026-12-03T08:00:00Z'), 'UTC');
    h.world.client.ready = true;
    h.world.move('g1', 'bob', 'voice-1', { selfMute: true });
    await h.svc.onReady(h.ctx, h.world.client);
    up = true;
    h.clock.set('2026-12-03T11:01:00Z');
    await h.svc.checkpoint(h.ctx);
    expect((await h.totals()).get('bob')).toMatchObject({ voice: 0, muted: 60 });
  });

  it('a leave event before any checkpoint counts only the time since the restart', async () => {
    const { h, memory } = restarted();
    await startWithStaleBob(h, memory, true);
    h.clock.set('2026-12-03T11:00:30Z');
    await voice(h, 'bob', null);
    expect((await h.totals()).get('bob')?.voice).toBe(30);
    expect(await h.sessions('g1')).toEqual([]);
  });

  it('a shutdown before any checkpoint counts only the time since the restart', async () => {
    const { h, memory } = restarted();
    await startWithStaleBob(h, memory, true);
    h.clock.set('2026-12-03T11:00:30Z');
    await h.svc.flushAll(h.ctx);
    expect((await h.totals()).get('bob')?.voice).toBe(30);
  });
});

describe('guilds the bot is no longer in', () => {
  it('drops their sessions without folding, and never folds the absence on re-add', async () => {
    const h = harness();
    h.world.client.ready = true;
    await h.svc.onReady(h.ctx, h.world.client);
    // g2 is not in the client's cache, but a session for it is stored.
    await h.store.setVoice('g2', 'alice', 'active', new Date('2026-12-03T10:00:00Z'), 'UTC');
    h.clock.set('2026-12-03T10:30:00Z');
    await h.svc.checkpoint(h.ctx);
    expect(await h.sessions('g2')).toEqual([]);
    expect((await h.totals('g2')).has('alice')).toBe(false);

    h.world.addGuild('g2');
    h.world.move('g2', 'alice', 'voice-9');
    h.clock.set('2026-12-03T10:31:00Z');
    await h.svc.reconcileLive(h.ctx);
    expect((await h.totals('g2')).has('alice')).toBe(false);
    expect((await h.sessions('g2')).map((s) => s.userId)).toEqual(['alice']);
  });
});

describe('gateway outages', () => {
  it('folds nothing while the gateway is down, and folds the gap once it is back', async () => {
    const h = harness();
    h.world.client.ready = true;
    await h.svc.onReady(h.ctx, h.world.client);
    await voice(h, 'alice', 'voice-1'); // 10:00
    h.clock.set('2026-12-03T10:01:00Z');
    expect(h.svc.isGatewayDown()).toBe(false);
    h.svc.onGatewayDown();
    expect(h.svc.isGatewayDown()).toBe(true);
    h.clock.set('2026-12-03T10:05:00Z');
    await h.svc.checkpoint(h.ctx);
    expect((await h.totals()).has('alice')).toBe(false);
    expect(await h.sessions('g1')).toEqual([
      {
        guildId: 'g1',
        userId: 'alice',
        countedUntil: new Date('2026-12-03T10:00:00Z'),
        muted: false,
      },
    ]);

    await h.svc.reconcileLive(h.ctx); // shardResume: the gap is folded for members still counting
    expect(h.svc.isGatewayDown()).toBe(false);
    expect((await h.totals()).get('alice')?.voice).toBe(300);
  });
});
