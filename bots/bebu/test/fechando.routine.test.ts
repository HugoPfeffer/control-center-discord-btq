import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ConfigSnapshot } from '@platform/sdk';
import type { BotConfig } from '../src/config.generated.js';
import type {
  BotPermissions,
  ChannelFacts,
  GuildSnapshot,
  MemberFacts,
} from '../src/fechando/choose.js';
import type { FechandoClip } from '../src/fechando/clips.js';
import {
  createRunSet,
  runFechandoBar,
  startDueRuns,
  testRunChanges,
  type FechandoDeps,
  type DueSettings,
  type FechandoSettings,
  type RunRequest,
  type VoicePlayRequest,
  type VoicePlayResult,
} from '../src/fechando/routine.js';
import { memoryActivityStore } from './helpers.js';
import { fakeClock, fakeContext } from './helpers.js';
import type { ActivityStore } from '../src/store.js';

const FIXTURE = readFileSync(new URL('./fixtures/sine-1s-opus.ogg', import.meta.url));
const SAO_PAULO = 'America/Sao_Paulo';
const WATCHED_ID = '10000000000000001';
const OTHER_ID = '10000000000000002';
const URL_PORTA = `https://bebu.example/media/${'a'.repeat(64)}.ogg`;
const URL_SINO = `https://bebu.example/media/${'b'.repeat(64)}.ogg`;

const ALL: BotPermissions = { view: true, connect: true, speak: true, moveMembers: false };
const human = (userId: string): MemberFacts => ({ userId, isBot: false });
const channel = (
  id: string,
  members: MemberFacts[],
  over: Partial<ChannelFacts> = {},
): ChannelFacts => ({
  id,
  kind: 'voice',
  isAfk: false,
  categoryPosition: null,
  position: 0,
  userLimit: 0,
  bot: ALL,
  members,
  ...over,
});
const guild = (
  channels: ChannelFacts[],
  botVoiceChannelId: string | null = null,
): GuildSnapshot => ({
  channels,
  botVoiceChannelId,
});

const clip = (name: string, audio: string, over: Partial<FechandoClip> = {}): FechandoClip => ({
  name,
  enabled: true,
  audio,
  weekdays: [],
  weeksOfMonth: [],
  ...over,
});

const settingsWith = (over: Partial<FechandoSettings> = {}): FechandoSettings => ({
  fechandoBarWatched: [WATCHED_ID],
  fechandoBarClips: [clip('porta', URL_PORTA)],
  fechandoBarSelection: 'random',
  ...over,
});

/** An error with a name, the way a failed media fetch arrives. */
function namedError(name: string): Error {
  return Object.assign(new Error('the message is never logged'), { name });
}

interface World {
  deps: FechandoDeps;
  store: ActivityStore;
  logs: ReturnType<typeof fakeContext>['logs'];
  voiceCalls: VoicePlayRequest[];
  fetched: string[];
  clock: ReturnType<typeof fakeClock>;
  setGuild(snapshot: GuildSnapshot | undefined): void;
  setSettings(settings: FechandoSettings): void;
  setMedia(url: string, value: Buffer | Error): void;
  setVoice(play: (req: VoicePlayRequest) => Promise<VoicePlayResult>): void;
}

/** A world with one guild, a memory store, a fake voice port and fake media. */
function world(
  opts: { snapshot?: GuildSnapshot | undefined; settings?: FechandoSettings } = {},
): World {
  const { ctx, logs } = fakeContext();
  const store = memoryActivityStore();
  const clock = fakeClock('2026-12-03T05:00:00Z');
  const voiceCalls: VoicePlayRequest[] = [];
  const fetched: string[] = [];
  const media = new Map<string, Buffer | Error>([
    [URL_PORTA, FIXTURE],
    [URL_SINO, FIXTURE],
  ]);
  let guildSnap: GuildSnapshot | undefined =
    opts.snapshot ?? guild([channel('c1', [human(WATCHED_ID)])]);
  let settings = opts.settings ?? settingsWith();
  let play: (req: VoicePlayRequest) => Promise<VoicePlayResult> = () =>
    Promise.resolve({ outcome: 'played' });

  const deps: FechandoDeps = {
    settings: () => settings,
    snapshot: () => guildSnap,
    store,
    fetchMedia: (url) => {
      fetched.push(url);
      const value = media.get(url) ?? namedError('NotFound');
      return value instanceof Error ? Promise.reject(value) : Promise.resolve(value);
    },
    voice: {
      play: (req) => {
        voiceCalls.push(req);
        return play(req);
      },
    },
    now: clock.now,
    // 0.99 makes the Fisher-Yates shuffle the identity, so candidates are tried in list order.
    random: () => 0.99,
    logger: ctx.logger,
  };
  return {
    deps,
    store,
    logs,
    voiceCalls,
    fetched,
    clock,
    setGuild: (snapshot) => {
      guildSnap = snapshot;
    },
    setSettings: (next) => {
      settings = next;
    },
    setMedia: (url, value) => {
      media.set(url, value);
    },
    setVoice: (next) => {
      play = next;
    },
  };
}

const SCHEDULED: RunRequest = { mode: 'scheduled', date: '2026-12-03' };
const TEST: RunRequest = { mode: 'test', date: '2026-12-03' };

describe('runFechandoBar: the channel and the clip', () => {
  it('plays the clip in the channel with the most watched members, and records it', async () => {
    const w = world({
      settings: settingsWith({ fechandoBarWatched: [WATCHED_ID, OTHER_ID] }),
      snapshot: guild([
        channel('c-one', [human(WATCHED_ID), human('x1'), human('x2')]),
        channel('c-two', [human(WATCHED_ID), human(OTHER_ID)]),
      ]),
    });
    const outcome = await runFechandoBar(w.deps, 'g1', SCHEDULED);
    expect(outcome).toBe('played');
    expect(w.voiceCalls).toHaveLength(1);
    expect(w.voiceCalls[0]).toMatchObject({ guildId: 'g1', channelId: 'c-two' });
    expect(w.voiceCalls[0]?.audio.equals(FIXTURE)).toBe(true);
    expect(w.voiceCalls[0]?.durationSeconds).toBeCloseTo(1, 1);
    expect(await w.store.readFechandoRun('g1')).toEqual({
      lastScheduledDate: null,
      lastRunAt: new Date('2026-12-03T05:00:00Z'),
      lastOutcome: 'played',
      lastClip: 'porta',
    });
    expect(w.logs.at(-1)).toMatchObject({
      msg: 'fechando bar run',
      fields: { outcome: 'played', channelId: 'c-two', clip: 'porta', mode: 'scheduled' },
    });
  });

  it('plays the next clip when the first one is gone (R13)', async () => {
    const w = world({
      settings: settingsWith({
        fechandoBarClips: [clip('gone', URL_SINO), clip('porta', URL_PORTA)],
      }),
    });
    w.setMedia(URL_SINO, namedError('MediaFetchError'));
    expect(await runFechandoBar(w.deps, 'g1', SCHEDULED)).toBe('played');
    expect((await w.store.readFechandoRun('g1'))?.lastClip).toBe('porta');
    expect(
      w.logs.some(
        (l) => l.msg === 'fechando bar clip unavailable' && l.fields?.['clip'] === 'gone',
      ),
    ).toBe(true);
  });
});

describe('runFechandoBar: skips', () => {
  it('skips with no fetch and no voice when the watched list is empty', async () => {
    const w = world({ settings: settingsWith({ fechandoBarWatched: [] }) });
    expect(await runFechandoBar(w.deps, 'g1', SCHEDULED)).toBe('skipped_no_watched_configured');
    expect(w.fetched).toEqual([]);
    expect(w.voiceCalls).toEqual([]);
    expect((await w.store.readFechandoRun('g1'))?.lastOutcome).toBe(
      'skipped_no_watched_configured',
    );
  });

  it('plays over a stale voice presence of bebu, since no run of its own holds the guild', async () => {
    const w = world({ snapshot: guild([channel('c1', [human(WATCHED_ID)])], 'c-stale') });
    expect(await runFechandoBar(w.deps, 'g1', SCHEDULED)).toBe('played');
    expect(w.voiceCalls).toHaveLength(1);
    expect(w.logs).toContainEqual({
      level: 'info',
      msg: 'fechando bar stale voice presence',
      fields: { guildId: 'g1' },
    });
  });

  it('skips when no watched member is in voice', async () => {
    const w = world({ snapshot: guild([channel('c1', [human(OTHER_ID)])]) });
    expect(await runFechandoBar(w.deps, 'g1', SCHEDULED)).toBe('skipped_no_watched_in_voice');
    expect(w.fetched).toEqual([]);
  });

  it('skips with no audio when no clip is enabled', async () => {
    const w = world({
      settings: settingsWith({ fechandoBarClips: [clip('off', URL_PORTA, { enabled: false })] }),
    });
    expect(await runFechandoBar(w.deps, 'g1', SCHEDULED)).toBe('skipped_no_audio');
    expect(w.fetched).toEqual([]);
    expect(w.voiceCalls).toEqual([]);
  });

  it('skips when the guild is no longer in the cache', async () => {
    const w = world({ snapshot: undefined });
    w.setGuild(undefined);
    expect(await runFechandoBar(w.deps, 'g1', SCHEDULED)).toBe('skipped_no_watched_in_voice');
  });
});

describe('runFechandoBar: missing clips (R13)', () => {
  it('fails with failed_clip_missing when every clip is gone', async () => {
    const w = world({
      settings: settingsWith({ fechandoBarClips: [clip('a', URL_PORTA), clip('b', URL_SINO)] }),
    });
    w.setMedia(URL_PORTA, namedError('NotFound'));
    w.setMedia(URL_SINO, namedError('NotFound'));
    expect(await runFechandoBar(w.deps, 'g1', SCHEDULED)).toBe('failed_clip_missing');
    expect(w.voiceCalls).toEqual([]);
    expect([...w.fetched].sort()).toEqual([URL_PORTA, URL_SINO].sort());
  });

  it('treats bytes that are not Ogg Opus as unreadable and tries the next clip', async () => {
    const w = world({
      settings: settingsWith({ fechandoBarClips: [clip('bad', URL_PORTA), clip('ok', URL_SINO)] }),
    });
    w.setMedia(URL_PORTA, Buffer.from('not audio at all'));
    expect(await runFechandoBar(w.deps, 'g1', SCHEDULED)).toBe('played');
    expect((await w.store.readFechandoRun('g1'))?.lastClip).toBe('ok');
  });
});

describe('runFechandoBar: how the voice play ends', () => {
  it.each([
    ['stopped_empty_channel', {}],
    ['stopped_cap', {}],
    ['failed_voice', { errorName: 'VoiceConnectionDestroyed' }],
  ] as const)('records %s as the outcome', async (outcome, extra) => {
    const w = world();
    w.setVoice(() => Promise.resolve({ outcome, ...extra }));
    expect(await runFechandoBar(w.deps, 'g1', SCHEDULED)).toBe(outcome);
    expect((await w.store.readFechandoRun('g1'))?.lastOutcome).toBe(outcome);
    const line = w.logs.at(-1);
    expect(line?.fields?.['outcome']).toBe(outcome);
  });

  it('records a voice port that rejects as failed_voice, with its log line and row', async () => {
    const w = world();
    w.setVoice(() => Promise.reject(namedError('PortBug')));
    expect(await runFechandoBar(w.deps, 'g1', SCHEDULED)).toBe('failed_voice');
    expect((await w.store.readFechandoRun('g1'))?.lastOutcome).toBe('failed_voice');
    expect(w.logs.at(-1)).toMatchObject({
      msg: 'fechando bar run',
      fields: { outcome: 'failed_voice', error: 'PortBug', clip: 'porta' },
    });
  });

  it('logs a failed play by error name only', async () => {
    const w = world();
    w.setVoice(() => Promise.resolve({ outcome: 'failed_voice', errorName: 'AbortError' }));
    await runFechandoBar(w.deps, 'g1', SCHEDULED);
    expect(w.logs.at(-1)?.fields?.['error']).toBe('AbortError');
  });

  it('reports hasHumans from the live snapshot, so an emptied channel is noticed', async () => {
    const w = world();
    const answers: boolean[] = [];
    w.setVoice((req) => {
      answers.push(req.hasHumans());
      w.setGuild(guild([channel('c1', [])]));
      answers.push(req.hasHumans());
      return Promise.resolve({ outcome: 'stopped_empty_channel' });
    });
    await runFechandoBar(w.deps, 'g1', SCHEDULED);
    expect(answers).toEqual([true, false]);
  });

  it('stops with stopped_shutdown when aborted while it plays', async () => {
    const w = world();
    const controller = new AbortController();
    w.setVoice(
      (req) =>
        new Promise((resolve) => {
          req.signal.addEventListener('abort', () => {
            resolve({ outcome: 'stopped_shutdown' });
          });
        }),
    );
    const run = runFechandoBar(w.deps, 'g1', SCHEDULED, controller.signal);
    controller.abort();
    expect(await run).toBe('stopped_shutdown');
    expect((await w.store.readFechandoRun('g1'))?.lastOutcome).toBe('stopped_shutdown');
  });

  it('never joins when the run was aborted before it fetched', async () => {
    const w = world();
    const controller = new AbortController();
    controller.abort();
    expect(await runFechandoBar(w.deps, 'g1', SCHEDULED, controller.signal)).toBe(
      'stopped_shutdown',
    );
    expect(w.voiceCalls).toEqual([]);
  });
});

describe('runFechandoBar: the lock, fresh config, and the record', () => {
  it('ends a second run of a busy guild as skipped_busy, recording only the scheduled one', async () => {
    const w = world();
    let release: (result: VoicePlayResult) => void = () => undefined;
    w.setVoice(() => new Promise<VoicePlayResult>((resolve) => (release = resolve)));

    const first = runFechandoBar(w.deps, 'g-busy', SCHEDULED);
    await Promise.resolve();
    await Promise.resolve();
    expect(await runFechandoBar(w.deps, 'g-busy', TEST)).toBe('skipped_busy');
    expect((await w.store.readFechandoRun('g-busy'))?.lastOutcome ?? null).toBeNull();

    expect(await runFechandoBar(w.deps, 'g-busy', SCHEDULED)).toBe('skipped_busy');
    expect((await w.store.readFechandoRun('g-busy'))?.lastOutcome).toBe('skipped_busy');

    release({ outcome: 'played' });
    expect(await first).toBe('played');
    expect((await w.store.readFechandoRun('g-busy'))?.lastOutcome).toBe('played');
  });

  it('frees the lock when a run ends, so the next run plays', async () => {
    const w = world();
    expect(await runFechandoBar(w.deps, 'g-free', SCHEDULED)).toBe('played');
    expect(await runFechandoBar(w.deps, 'g-free', SCHEDULED)).toBe('played');
  });

  it('reads the settings fresh on every run (scenario 11)', async () => {
    const w = world();
    expect(await runFechandoBar(w.deps, 'g1', SCHEDULED)).toBe('played');
    w.setSettings(settingsWith({ fechandoBarWatched: [OTHER_ID] }));
    expect(await runFechandoBar(w.deps, 'g1', SCHEDULED)).toBe('skipped_no_watched_in_voice');
  });

  it('keeps the run outcome when the store fails, and logs the error by name', async () => {
    const w = world();
    const failing = {
      ...w.store,
      recordOutcome: () => Promise.reject(namedError('ConnectionError')),
    };
    const deps = { ...w.deps, store: failing };
    expect(await runFechandoBar(deps, 'g1', SCHEDULED)).toBe('played');
    await Promise.resolve();
    expect(
      w.logs.some(
        (l) => l.msg === 'fechando bar record failed' && l.fields?.['error'] === 'ConnectionError',
      ),
    ).toBe(true);
  });

  it('plays a test run without touching the claimed date', async () => {
    const w = world();
    await w.store.claimScheduledRun('g1', '2026-12-02');
    expect(await runFechandoBar(w.deps, 'g1', TEST)).toBe('played');
    expect(await w.store.readFechandoRun('g1')).toMatchObject({
      lastScheduledDate: '2026-12-02',
      lastOutcome: 'played',
    });
  });

  it('keeps watched member ids and member names out of every log line', async () => {
    const w = world();
    await runFechandoBar(w.deps, 'g1', SCHEDULED);
    const text = JSON.stringify(w.logs);
    expect(text).not.toContain(WATCHED_ID);
    expect(text).not.toContain(OTHER_ID);
  });
});

// ------------------------------------------------------------- scheduling

const SCHEDULE_SETTINGS: DueSettings = {
  fechandoBarEnabled: true,
  fechandoBarTime: '02:00',
  fechandoBarWatched: [WATCHED_ID],
  timezone: SAO_PAULO,
};

describe('startDueRuns', () => {
  it('starts a scheduled run once, and a second instance does not replay the claim (scenario 12)', async () => {
    const store = memoryActivityStore();
    const { ctx } = fakeContext();
    const starts: { guildId: string; request: RunRequest }[] = [];
    const deps = (now: string) => ({
      guildIds: () => ['g1'],
      settings: () => SCHEDULE_SETTINGS,
      claim: (guildId: string, date: string) => store.claimScheduledRun(guildId, date),
      start: (guildId: string, request: RunRequest) => starts.push({ guildId, request }),
      now: () => new Date(now),
      logger: ctx.logger,
    });
    expect(await startDueRuns(deps('2026-12-03T05:00:30Z'))).toEqual(['g1:2026-12-03']);
    // A new service instance, the same store, a tick 30 s later: the claim persists.
    expect(await startDueRuns(deps('2026-12-03T05:01:00Z'))).toEqual([]);
    expect(starts).toEqual([{ guildId: 'g1', request: { mode: 'scheduled', date: '2026-12-03' } }]);
  });

  it('starts nothing when the switch is off or the watched list is empty', async () => {
    const { ctx } = fakeContext();
    const started: string[] = [];
    const base = {
      guildIds: () => ['off', 'empty'],
      claim: () => Promise.resolve(true),
      start: (guildId: string) => started.push(guildId),
      now: () => new Date('2026-12-03T05:00:30Z'),
      logger: ctx.logger,
    };
    await startDueRuns({
      ...base,
      settings: (guildId) =>
        guildId === 'off'
          ? { ...SCHEDULE_SETTINGS, fechandoBarEnabled: false }
          : { ...SCHEDULE_SETTINGS, fechandoBarWatched: [] },
    });
    expect(started).toEqual([]);
  });

  it('starts nothing, and logs by name, when the claim fails', async () => {
    const { ctx, logs } = fakeContext();
    const started: string[] = [];
    await startDueRuns({
      guildIds: () => ['g1'],
      settings: () => SCHEDULE_SETTINGS,
      claim: () => Promise.reject(namedError('ConnectionError')),
      start: (guildId) => started.push(guildId),
      now: () => new Date('2026-12-03T05:00:30Z'),
      logger: ctx.logger,
    });
    expect(started).toEqual([]);
    expect(logs.at(-1)).toMatchObject({
      msg: 'fechando bar claim failed',
      fields: { error: 'ConnectionError' },
    });
  });

  it('fires once in the Lisbon spring gap, at the transition instant (scenario 13)', async () => {
    const store = memoryActivityStore();
    const { ctx } = fakeContext();
    const run = (now: string) =>
      startDueRuns({
        guildIds: () => ['g1'],
        settings: () => ({
          ...SCHEDULE_SETTINGS,
          fechandoBarTime: '01:30',
          timezone: 'Europe/Lisbon',
        }),
        claim: (guildId, date) => store.claimScheduledRun(guildId, date),
        start: () => undefined,
        now: () => new Date(now),
        logger: ctx.logger,
      });
    expect(await run('2026-03-29T01:00:00Z')).toEqual(['g1:2026-03-29']);
    expect(await run('2026-03-29T01:02:00Z')).toEqual([]);
  });

  it('fires once on the autumn repeat (scenario 13)', async () => {
    const store = memoryActivityStore();
    const { ctx } = fakeContext();
    const run = (now: string) =>
      startDueRuns({
        guildIds: () => ['g1'],
        settings: () => ({
          ...SCHEDULE_SETTINGS,
          fechandoBarTime: '01:30',
          timezone: 'Europe/Lisbon',
        }),
        claim: (guildId, date) => store.claimScheduledRun(guildId, date),
        start: () => undefined,
        now: () => new Date(now),
        logger: ctx.logger,
      });
    expect(await run('2026-10-25T00:30:00Z')).toEqual(['g1:2026-10-25']);
    expect(await run('2026-10-25T01:30:00Z')).toEqual([]);
  });

  it('does not start a run after the 5 minutes, so nothing catches up', async () => {
    const { ctx } = fakeContext();
    const started = await startDueRuns({
      guildIds: () => ['g1'],
      settings: () => SCHEDULE_SETTINGS,
      claim: () => Promise.resolve(true),
      start: () => undefined,
      now: () => new Date('2026-12-03T05:05:00Z'),
      logger: ctx.logger,
    });
    expect(started).toEqual([]);
  });
});

// ------------------------------------------------------------ test runs (R1)

/** A config document with the given guild overrides (and the global values the test does not read). */
function doc(
  global: number,
  guilds: Record<string, { fechandoBarTestRun: number; fechandoBarEnabled?: boolean }> = {},
): ConfigSnapshot<BotConfig> {
  return {
    version: 1,
    global: { fechandoBarTestRun: global } as unknown as BotConfig,
    guilds,
  };
}

describe('test runs (R1)', () => {
  it('never fires when the same value arrives again (same value never fires)', () => {
    const before = doc(0, { g1: { fechandoBarTestRun: 3 } });
    expect(testRunChanges(before, doc(0, { g1: { fechandoBarTestRun: 3 } }), ['g1'])).toEqual([]);
  });

  it('fires for the guild whose value changed, and only that guild', () => {
    const before = doc(0, { g1: { fechandoBarTestRun: 3 } });
    const after = doc(0, { g1: { fechandoBarTestRun: 4 }, g2: { fechandoBarTestRun: 0 } });
    expect(testRunChanges(before, after, ['g1', 'g2'])).toEqual(['g1']);
  });

  it('fires when a restored revision brings back another number', () => {
    expect(testRunChanges(doc(0, { g1: { fechandoBarTestRun: 9 } }), doc(0), ['g1'])).toEqual([
      'g1',
    ]);
  });

  it('resolves a guild without an override through the global value', () => {
    expect(testRunChanges(doc(0), doc(7), ['g1'])).toEqual(['g1']);
    expect(testRunChanges(doc(7), doc(7), ['g1'])).toEqual([]);
  });

  it('a first push after schedule defaults (the startup fetch failed) fires nothing', () => {
    // The control plane's catch-up push counts as the first live value, not a change (R1).
    const defaults: ConfigSnapshot<BotConfig> = {
      version: null,
      global: {} as BotConfig,
      guilds: {},
    };
    expect(testRunChanges(defaults, doc(0, { g1: { fechandoBarTestRun: 3 } }), ['g1'])).toEqual([]);
  });

  it('fires a changed value once and ignores fechandoBarEnabled', async () => {
    // The switch is off: the value still fires (a test run has no switch).
    const changed = testRunChanges(
      doc(0, { g1: { fechandoBarTestRun: 1, fechandoBarEnabled: false } }),
      doc(0, { g1: { fechandoBarTestRun: 2, fechandoBarEnabled: false } }),
      ['g1'],
    );
    expect(changed).toEqual(['g1']);
    const w = world({ settings: settingsWith() });
    expect(await runFechandoBar(w.deps, 'g1', TEST)).toBe('played');
    // The next identical push changes nothing, so nothing fires.
    expect(
      testRunChanges(
        doc(0, { g1: { fechandoBarTestRun: 2, fechandoBarEnabled: false } }),
        doc(0, { g1: { fechandoBarTestRun: 2, fechandoBarEnabled: false } }),
        ['g1'],
      ),
    ).toEqual([]);
  });
});

// --------------------------------------------------------------- run tracking

describe('createRunSet', () => {
  it('settles true when every started run finishes in time', async () => {
    const runs = createRunSet();
    let done = false;
    runs.start(async () => {
      await Promise.resolve();
      done = true;
    });
    expect(await runs.settle(1_000)).toBe(true);
    expect(done).toBe(true);
  });

  it('aborts every running task and settles false when one does not stop in time', async () => {
    const runs = createRunSet();
    const signals: AbortSignal[] = [];
    runs.start((signal) => {
      signals.push(signal);
      return new Promise(() => undefined);
    });
    runs.abortAll();
    expect(signals.map((s) => s.aborted)).toEqual([true]);
    expect(await runs.settle(10)).toBe(false);
  });
});
