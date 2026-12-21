import {
  MessageFlags,
  createMediaFetcher,
  type ChatInputCommandInteraction,
  type Logger,
  type Sql,
} from '@platform/sdk';
import { beforeAll, describe, expect, it, vi, type Mock } from 'vitest';
import { Cooldowns } from '../src/cooldown.js';
import { createAvatars, type Avatars } from '../src/avatars.js';
import type { BotConfig } from '../src/config.generated.js';
import {
  handleRanking,
  handleStats,
  prepareImageCommand,
  runRanking,
  runStats,
  withFallback,
  type ImageDeps,
  type ImageInteraction,
  type RunInput,
} from '../src/images.js';
import { runPago } from '../src/pago.js';
import type { Settings } from '../src/profile.js';
import { RenderQueue } from '@platform/render';
import { rankingHeight } from '../src/render/components/RankingTable.js';
import type { Node } from '@platform/render';
import type { RenderResult, Size } from '@platform/render';
import {
  ALT_LIMIT,
  clipAlt,
  FALLBACK_RENDER,
  FALLBACK_SEND,
  GUILD_ONLY_TEXT,
  UNAVAILABLE_TEXT,
} from '../src/replies.js';
import type { ProfileStore } from '../src/store.js';
import { figurePick, type FigureArt } from '../src/render/figure-pick.js';
import { manifestConfig, memoryStore, placeholderArt, type MemoryStore } from './helpers.js';

const GUILD = '100000000000000001';
const OTHER_GUILD = '100000000000000002';
const SEASON = 1;
/** 2026-12-08 12:00 UTC is 09:00 in São Paulo, so the day is 2026-12-08. */
const CREATED = new Date('2026-12-08T12:00:00Z');
const DAY = '2026-12-08';
const YESTERDAY = '2026-12-07';

/** A 1x1 PNG: a valid image the fake renderer can return. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

const NAMES: Record<string, string> = {
  u1: 'Ana',
  u2: 'Bruno',
  u3: 'Carla',
  u4: 'Diego',
  u9: 'Elisa',
};

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

function memberFor(id: string) {
  return {
    displayName: NAMES[id] ?? 'Sem nome',
    user: { id, username: `user${id}` },
    displayAvatarURL: () => `https://cdn.example/${id}.png`,
  };
}

interface FakeOptions {
  guildId?: string | null;
  userId?: string;
  cached?: boolean;
  /** Attach Files: true, false, or null (appPermissions unknown). */
  attach?: boolean | null;
  limit?: number;
  createdAt?: Date;
  memberFetch?: Mock;
}

/** The interaction the commands touch, as a structural fake. */
function fakeInteraction(options: FakeOptions = {}) {
  const userId = options.userId ?? 'u1';
  const reply = vi.fn((_payload: unknown) => Promise.resolve(undefined));
  const deferReply = vi.fn((_payload?: unknown) => Promise.resolve(undefined));
  const editReply = vi.fn((_payload: unknown) => Promise.resolve(undefined));
  const memberFetch =
    options.memberFetch ??
    vi.fn(async (query: { user: string; force: true }) => {
      await delay(5);
      return memberFor(query.user);
    });
  const usersFetch = vi.fn(async (id: string) => {
    await delay(5);
    return {
      id,
      username: `user${id}`,
      globalName: null,
      displayAvatarURL: () => 'https://cdn.example/x.png',
    };
  });
  const attach = options.attach === undefined ? true : options.attach;
  const appPermissions = attach === null ? null : { has: () => attach };
  const cached = options.cached ?? true;
  const fake = {
    guildId: options.guildId === undefined ? GUILD : options.guildId,
    user: {
      id: userId,
      username: `user${userId}`,
      globalName: null,
      displayAvatarURL: () => 'https://cdn.example/u.png',
    },
    member: memberFor(userId),
    createdAt: options.createdAt ?? CREATED,
    appPermissions,
    attachmentSizeLimit: options.limit ?? 8 * 1024 * 1024,
    client: { users: { fetch: usersFetch } },
    guild: { members: { fetch: memberFetch } },
    inCachedGuild: () => cached,
    reply,
    deferReply,
    editReply,
  };
  return {
    interaction: fake as unknown as ImageInteraction,
    reply,
    deferReply,
    editReply,
    memberFetch,
    usersFetch,
  };
}

function fakeLogger() {
  const spies = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const logger = { ...spies, child: (): unknown => logger } as unknown as Logger;
  return { logger, spies };
}

/** Configuration through the SDK, as the control plane delivers it (version 1). */
async function configured(guilds: Record<string, Partial<BotConfig>> = {}) {
  const config = await manifestConfig();
  const pushed = config.validate({ version: 1, global: {}, guilds });
  if (!pushed.ok) throw new Error(JSON.stringify(pushed.reasons));
  await config.apply(pushed.payload);
  return config;
}

function fakeDeps(store: ProfileStore) {
  const render = vi.fn(async (_tree: Node, _size: Size): Promise<RenderResult> => {
    await delay(1);
    return { png: PNG, satoriMs: 2, resvgMs: 3 };
  });
  const avatars: Avatars = { get: vi.fn(() => Promise.resolve(null)) };
  const deps: ImageDeps = {
    cooldowns: new Cooldowns(),
    avatars,
    queue: new RenderQueue(8),
    profileStore: () => store,
    now: () => CREATED.getTime(),
    render,
    memberLookups: new Map(),
    rankingRenders: new Map(),
    figures: () => [],
    figureArt: () => {
      throw new Error('no figures in this test');
    },
  };
  return { deps, render };
}

/**
 * Each check-in is one row: user, day and points. Priced as a weekend-rest
 * run at x1 with no penalty, which is what the defaults give a plain check-in.
 */
async function seed(store: MemoryStore, rows: [string, string, number?][], guildId = GUILD) {
  for (const [userId, day, points = 1] of rows) {
    await store.recordCheckin(guildId, SEASON, userId, day, {
      points,
      multiplier: 1,
      atRisk: 0,
      restMask: 96,
    });
  }
}

function runInput(
  store: MemoryStore,
  deps: ImageDeps,
  settings: Settings,
  interaction: ImageInteraction,
  logger: Logger,
  guildId = GUILD,
): RunInput {
  return { interaction, logger, settings, guildId, store, deps };
}

/** Every reply and edit a fake sent, for the checks that apply to all of them. */
function sentPayloads(fake: { reply: Mock; editReply: Mock }): Record<string, unknown>[] {
  return [...fake.reply.mock.calls, ...fake.editReply.mock.calls].map(
    (call) => call[0] as Record<string, unknown>,
  );
}

function expectNoPings(fake: { reply: Mock; editReply: Mock }): void {
  for (const payload of sentPayloads(fake)) {
    expect(payload['allowedMentions']).toEqual({ parse: [] });
  }
}

describe('prepareImageCommand guards', () => {
  it('answers a command outside a guild with an ephemeral plain text reply, before any defer', async () => {
    const { logger } = fakeLogger();
    const store = memoryStore();
    const { deps } = fakeDeps(store);
    const fake = fakeInteraction({ guildId: null });
    const settings = await prepareImageCommand(
      fake.interaction,
      { sql: {} as unknown as Sql, config: await configured(), logger },
      deps,
      'stats',
    );
    expect(settings).toBeNull();
    expect(fake.deferReply).not.toHaveBeenCalled();
    expect(fake.reply).toHaveBeenCalledWith({
      content: GUILD_ONLY_TEXT,
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
  });

  it('refuses without a database and logs an error', async () => {
    const { logger, spies } = fakeLogger();
    const { deps } = fakeDeps(memoryStore());
    const fake = fakeInteraction();
    const settings = await prepareImageCommand(
      fake.interaction,
      { sql: null, config: await configured(), logger },
      deps,
      'ranking',
    );
    expect(settings).toBeNull();
    expect(spies.error).toHaveBeenCalled();
    expect(fake.deferReply).not.toHaveBeenCalled();
    expect(fake.reply.mock.calls[0]?.[0]).toMatchObject({
      content: UNAVAILABLE_TEXT,
      flags: MessageFlags.Ephemeral,
    });
  });

  it('refuses while config.version is null, as /pago does', async () => {
    const { logger, spies } = fakeLogger();
    const { deps } = fakeDeps(memoryStore());
    const fake = fakeInteraction();
    const config = await manifestConfig();
    const settings = await prepareImageCommand(
      fake.interaction,
      { sql: {} as unknown as Sql, config, logger },
      deps,
      'stats',
    );
    expect(settings).toBeNull();
    expect(config.version).toBeNull();
    expect(spies.warn).toHaveBeenCalledWith('image command has no configuration yet', {
      kind: 'stats',
    });
    expect(fake.deferReply).not.toHaveBeenCalled();
    expect(fake.reply.mock.calls[0]?.[0]).toMatchObject({ content: UNAVAILABLE_TEXT });
  });

  it('answers a second call inside the cooldown ephemerally with the relative time, and does not defer', async () => {
    const { logger, spies } = fakeLogger();
    const { deps } = fakeDeps(memoryStore());
    const config = await configured();
    const ctx = { sql: {} as unknown as Sql, config, logger };
    const first = fakeInteraction();
    expect(await prepareImageCommand(first.interaction, ctx, deps, 'ranking')).not.toBeNull();
    expect(first.deferReply).toHaveBeenCalledTimes(1);

    const second = fakeInteraction();
    expect(await prepareImageCommand(second.interaction, ctx, deps, 'ranking')).toBeNull();
    expect(second.deferReply).not.toHaveBeenCalled();
    // Default imageCooldownSeconds is 10; the wait ends 10 s after the first call.
    const until = Math.ceil((CREATED.getTime() + 10_000) / 1000);
    expect(second.reply.mock.calls[0]?.[0]).toEqual({
      content: `Você pode usar /ranking de novo <t:${String(until)}:R>.`,
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
    expect(spies.debug).toHaveBeenCalledWith('cooldown', { kind: 'ranking', waitSeconds: 10 });
  });

  it('keeps the cooldown per member and per command', async () => {
    const { logger } = fakeLogger();
    const { deps } = fakeDeps(memoryStore());
    const ctx = { sql: {} as unknown as Sql, config: await configured(), logger };
    expect(
      await prepareImageCommand(fakeInteraction().interaction, ctx, deps, 'stats'),
    ).not.toBeNull();
    expect(
      await prepareImageCommand(fakeInteraction({ userId: 'u2' }).interaction, ctx, deps, 'stats'),
    ).not.toBeNull();
    expect(
      await prepareImageCommand(fakeInteraction().interaction, ctx, deps, 'ranking'),
    ).not.toBeNull();
  });

  it('defers ephemerally exactly when the guild field is true, read from that guild on each call', async () => {
    const { logger } = fakeLogger();
    const { deps } = fakeDeps(memoryStore());
    const config = await configured({
      [GUILD]: { statsEphemeral: true, rankingEphemeral: false, imageCooldownSeconds: 0 },
      [OTHER_GUILD]: { statsEphemeral: false, rankingEphemeral: true, imageCooldownSeconds: 0 },
    });
    const ctx = { sql: {} as unknown as Sql, config, logger };

    const stats = fakeInteraction({ guildId: GUILD });
    await prepareImageCommand(stats.interaction, ctx, deps, 'stats');
    expect(stats.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });

    const ranking = fakeInteraction({ guildId: GUILD });
    await prepareImageCommand(ranking.interaction, ctx, deps, 'ranking');
    expect(ranking.deferReply).toHaveBeenCalledWith({});

    const otherStats = fakeInteraction({ guildId: OTHER_GUILD });
    await prepareImageCommand(otherStats.interaction, ctx, deps, 'stats');
    expect(otherStats.deferReply).toHaveBeenCalledWith({});

    const otherRanking = fakeInteraction({ guildId: OTHER_GUILD });
    await prepareImageCommand(otherRanking.interaction, ctx, deps, 'ranking');
    expect(otherRanking.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
  });

  it('applies a configuration change to the next call', async () => {
    const { logger } = fakeLogger();
    const { deps } = fakeDeps(memoryStore());
    const config = await configured({
      [GUILD]: { statsEphemeral: false, imageCooldownSeconds: 0 },
    });
    const ctx = { sql: {} as unknown as Sql, config, logger };
    const before = fakeInteraction();
    await prepareImageCommand(before.interaction, ctx, deps, 'stats');
    expect(before.deferReply).toHaveBeenCalledWith({});

    const pushed = config.validate({
      version: 2,
      global: {},
      guilds: { [GUILD]: { statsEphemeral: true, imageCooldownSeconds: 0 } },
    });
    if (!pushed.ok) throw new Error('config rejected');
    await config.apply(pushed.payload);
    const after = fakeInteraction();
    await prepareImageCommand(after.interaction, ctx, deps, 'stats');
    expect(after.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
  });
});

describe('handlers', () => {
  it('handleStats runs the guards, defers and edits with the banner', async () => {
    const store = memoryStore();
    await seed(store, [
      ['u1', YESTERDAY],
      ['u1', DAY],
    ]);
    const { deps } = fakeDeps(store);
    const { logger } = fakeLogger();
    const fake = fakeInteraction();
    await handleStats(
      fake.interaction as unknown as ChatInputCommandInteraction,
      {
        botId: 'pago',
        logger,
        config: await configured(),
        sql: {} as unknown as Sql,
        manifest: {} as never,
        media: createMediaFetcher({ platformUrl: 'http://platform.invalid' }),
      },
      deps,
    );
    expect(fake.deferReply).toHaveBeenCalledTimes(1);
    const payload = fake.editReply.mock.calls[0]?.[0] as { files: { name: string }[] };
    expect(payload.files[0]?.name).toBe('stats.png');
  });

  it('handleRanking uses the ranking cooldown key and edits with ranking.png', async () => {
    const store = memoryStore();
    await seed(store, [['u1', DAY]]);
    const { deps } = fakeDeps(store);
    const { logger } = fakeLogger();
    const fake = fakeInteraction();
    await handleRanking(
      fake.interaction as unknown as ChatInputCommandInteraction,
      {
        botId: 'pago',
        logger,
        config: await configured(),
        sql: {} as unknown as Sql,
        manifest: {} as never,
        media: createMediaFetcher({ platformUrl: 'http://platform.invalid' }),
      },
      deps,
    );
    const payload = fake.editReply.mock.calls[0]?.[0] as { files: { name: string }[] };
    expect(payload.files[0]?.name).toBe('ranking.png');
  });
});

describe('runStats', () => {
  it('replies with the banner, the content line and alt text, and no mention', async () => {
    const store = memoryStore();
    await seed(store, [
      ['u1', YESTERDAY],
      ['u1', DAY],
      ['u2', DAY],
    ]);
    const { deps, render } = fakeDeps(store);
    const { logger, spies } = fakeLogger();
    const fake = fakeInteraction();
    await runStats(runInput(store, deps, await settingsOf(), fake.interaction, logger));
    expect(render).toHaveBeenCalledTimes(1);
    const payload = fake.editReply.mock.calls[0]?.[0] as {
      content: string;
      files: { attachment: Buffer; name: string; description: string }[];
      allowedMentions: unknown;
    };
    expect(payload.content).toBe('<@u1> · 1º no ranking da temporada 1 · 2 pontos');
    expect(payload.files[0]?.attachment).toBe(PNG);
    const alt = payload.files[0]?.description ?? '';
    expect(alt.length).toBeLessThanOrEqual(ALT_LIMIT);
    expect(alt).toMatch(/^Cartão de Ana na temporada 1\. 1º no ranking, 2 pontos, 2 treinos\./);
    expect(alt).toContain('Sequência atual: 2 treinos, 1 ponto por treino.');
    expect(alt).toMatch(
      /Semana: [^,]+ (?:pago|sem treino|pendente)(?:, [^,]+ (?:pago|sem treino|pendente)){6}\./,
    );
    expect(alt).not.toContain('Conquistas');
    expect(payload.allowedMentions).toEqual({ parse: [] });
    expect(spies.info).toHaveBeenCalledWith(
      'image sent',
      expect.objectContaining({ kind: 'stats', ephemeral: false }),
    );
    // Names never reach the logs (contract section 3).
    expect(JSON.stringify(spies.info.mock.calls)).not.toContain('Ana');
  });

  it('states an unranked caller in the content line and leaves the position out of the alt', async () => {
    const store = memoryStore();
    await seed(store, [['u2', DAY]]);
    const { deps } = fakeDeps(store);
    const { logger } = fakeLogger();
    const fake = fakeInteraction({ userId: 'u9' });
    await runStats(runInput(store, deps, await settingsOf(), fake.interaction, logger));
    const payload = fake.editReply.mock.calls[0]?.[0] as {
      content: string;
      files: { description: string }[];
    };
    expect(payload.content).toBe('<@u9> ainda não está no ranking da temporada 1.');
    expect(payload.files[0]?.description).not.toContain('no ranking,');
  });

  it('names the achievements that were reached', async () => {
    const store = memoryStore();
    // Nine consecutive days up to yesterday, then today: ten check-ins, a streak of ten.
    const run: [string, string][] = [];
    for (let offset = 9; offset >= 1; offset -= 1) {
      const day = new Date(CREATED.getTime() - offset * 86_400_000).toISOString().slice(0, 10);
      run.push(['u1', day]);
    }
    run.push(['u1', DAY]);
    await seed(store, run);
    const { deps } = fakeDeps(store);
    const { logger } = fakeLogger();
    const fake = fakeInteraction();
    await runStats(runInput(store, deps, await settingsOf(), fake.interaction, logger));
    const payload = fake.editReply.mock.calls[0]?.[0] as {
      content: string;
      files: { description: string }[];
    };
    // The content line names the badges too, with the same wording as the alt text.
    // After a ranked head the badges follow the line's own ' · ' separator.
    expect(payload.content).toMatch(
      / · \d+ pontos · Conquistas: 10 treinos \(bronze\), sequência máxima de 7 \(bronze\)\.$/,
    );
    // Target at 10 treinos (bronze), diamond at a best run of 7 (bronze): the thresholds reached, not the counts.
    expect(payload.files[0]?.description).toContain(
      'Conquistas: 10 treinos (bronze), sequência máxima de 7 (bronze).',
    );
    // The record is the career's: the run of ten and the ten treinos, over every season.
    expect(payload.files[0]?.description).toContain(
      'Recorde: 10 treinos seguidos. 10 treinos em todas as temporadas.',
    );
    expect(payload.files[0]?.description).toContain(
      'Sequência atual: 10 treinos, 1 ponto por treino.',
    );
  });

  it('falls back to E2 with the statistics line when the render throws', async () => {
    const store = memoryStore();
    await seed(store, [['u1', DAY]]);
    const { deps, render } = fakeDeps(store);
    render.mockRejectedValueOnce(new Error('satori broke'));
    const { logger, spies } = fakeLogger();
    const fake = fakeInteraction();
    await runStats(runInput(store, deps, await settingsOf(), fake.interaction, logger));
    const payload = fake.editReply.mock.calls[0]?.[0] as {
      content: string;
      embeds: { description: string }[];
      files?: unknown;
    };
    expect(payload.content).toBe(
      `<@u1> · 1º no ranking da temporada 1 · 1 ponto\n${FALLBACK_RENDER}`,
    );
    expect(payload.files).toBeUndefined();
    expect(payload.embeds[0]?.description).toContain('<@u1>');
    expect(spies.error).toHaveBeenCalledWith(
      'image failed',
      expect.objectContaining({ kind: 'stats', stage: 'render' }),
    );
    expectNoPings(fake);
  });

  it('sends the text fallback without rendering when Attach Files is missing', async () => {
    const store = memoryStore();
    await seed(store, [['u1', DAY]]);
    const { deps, render } = fakeDeps(store);
    const { logger, spies } = fakeLogger();
    const fake = fakeInteraction({ attach: false });
    await runStats(runInput(store, deps, await settingsOf(), fake.interaction, logger));
    expect(render).not.toHaveBeenCalled();
    const payload = fake.editReply.mock.calls[0]?.[0] as { content: string };
    expect(payload.content).toContain(FALLBACK_SEND);
    expect(spies.warn).toHaveBeenCalledWith('image fallback sent', {
      kind: 'stats',
      reason: 'no-attach-files',
    });
  });

  it('sends the image when appPermissions is unknown (null)', async () => {
    const store = memoryStore();
    await seed(store, [['u1', DAY]]);
    const { deps, render } = fakeDeps(store);
    const { logger } = fakeLogger();
    const fake = fakeInteraction({ attach: null });
    await runStats(runInput(store, deps, await settingsOf(), fake.interaction, logger));
    expect(render).toHaveBeenCalledTimes(1);
    expect((fake.editReply.mock.calls[0]?.[0] as { files?: unknown }).files).toBeDefined();
  });

  it('falls back to E3 when the PNG is above the attachment size limit', async () => {
    const store = memoryStore();
    await seed(store, [['u1', DAY]]);
    const { deps } = fakeDeps(store);
    const { logger, spies } = fakeLogger();
    const fake = fakeInteraction({ limit: PNG.length - 1 });
    await runStats(runInput(store, deps, await settingsOf(), fake.interaction, logger));
    const payload = fake.editReply.mock.calls[0]?.[0] as { content: string; files?: unknown };
    expect(payload.content).toContain(FALLBACK_SEND);
    expect(payload.files).toBeUndefined();
    expect(spies.warn).toHaveBeenCalledWith('image fallback sent', {
      kind: 'stats',
      reason: 'too-large',
    });
  });

  it('retries once at E3 when sending the image fails', async () => {
    const store = memoryStore();
    await seed(store, [['u1', DAY]]);
    const { deps } = fakeDeps(store);
    const { logger, spies } = fakeLogger();
    const fake = fakeInteraction();
    fake.editReply.mockRejectedValueOnce(Object.assign(new Error('too large'), { code: 40005 }));
    await runStats(runInput(store, deps, await settingsOf(), fake.interaction, logger));
    expect(fake.editReply).toHaveBeenCalledTimes(2);
    const second = fake.editReply.mock.calls[1]?.[0] as { content: string; files?: unknown };
    expect(second.content).toContain(FALLBACK_SEND);
    expect(second.files).toBeUndefined();
    expect(spies.error).toHaveBeenCalledWith(
      'image failed',
      expect.objectContaining({ kind: 'stats', stage: 'send' }),
    );
  });

  it('replies with plain text and renders nothing when the data read fails', async () => {
    const store = memoryStore();
    vi.spyOn(store, 'loadStatsSnapshot').mockRejectedValueOnce(new Error('connection lost'));
    const { deps, render } = fakeDeps(store);
    const { logger, spies } = fakeLogger();
    const fake = fakeInteraction();
    await runStats(runInput(store, deps, await settingsOf(), fake.interaction, logger));
    expect(render).not.toHaveBeenCalled();
    expect(fake.editReply.mock.calls[0]?.[0]).toEqual({
      content: UNAVAILABLE_TEXT,
      allowedMentions: { parse: [] },
    });
    expect(spies.error).toHaveBeenCalledWith(
      'image failed',
      expect.objectContaining({ kind: 'stats', stage: 'data' }),
    );
  });
});

describe('runRanking', () => {
  it('replies with the image, a content line, alt text and no mention', async () => {
    const store = memoryStore();
    await seed(store, [
      ['u1', DAY],
      ['u2', DAY],
      ['u2', YESTERDAY],
      ['u3', DAY, 3],
    ]);
    const { deps, render } = fakeDeps(store);
    const { logger, spies } = fakeLogger();
    const fake = fakeInteraction();
    await runRanking(runInput(store, deps, await settingsOf(), fake.interaction, logger));
    expect(render).toHaveBeenCalledTimes(1);
    const payload = fake.editReply.mock.calls[0]?.[0] as {
      content: string;
      files: { attachment: Buffer; name: string; description: string }[];
      allowedMentions: unknown;
    };
    expect(payload.content).toBe('Ranking da temporada 1.');
    expect(payload.files[0]?.name).toBe('ranking.png');
    // Check-ins differ from points, so each entry carries both.
    expect(payload.files[0]?.description).toBe(
      'Ranking da temporada 1. 1º Carla, 3 pontos, 1 treino. 2º Bruno, 2 pontos, 2 treinos. 3º Ana, 1 ponto, 1 treino.',
    );
    expect(payload.allowedMentions).toEqual({ parse: [] });
    expect(spies.info).toHaveBeenCalledWith(
      'image sent',
      expect.objectContaining({ kind: 'ranking', rows: 3 }),
    );
    expect(JSON.stringify(spies.info.mock.calls)).not.toContain('Carla');
    expectNoPings(fake);
  });

  it('adds the caller position to the content line when the caller is ranked below the drawn rows', async () => {
    const store = memoryStore();
    await seed(store, [
      ['u2', DAY, 3],
      ['u1', DAY],
    ]);
    const { deps } = fakeDeps(store);
    const { logger } = fakeLogger();
    const config = await configured({ [GUILD]: { rankingSize: 1, imageCooldownSeconds: 0 } });
    const fake = fakeInteraction({ userId: 'u1' });
    await runRanking(runInput(store, deps, config.forGuild(GUILD), fake.interaction, logger));
    const payload = fake.editReply.mock.calls[0]?.[0] as {
      content: string;
      files: { description: string }[];
    };
    expect(payload.content).toBe('Ranking da temporada 1. Você está em 2º lugar.');
    expect(payload.files[0]?.description).toContain('… E mais 1 participante.');
  });

  it('describes an empty season with the empty ranking text', async () => {
    const store = memoryStore();
    const { deps, render } = fakeDeps(store);
    const { logger } = fakeLogger();
    const fake = fakeInteraction();
    await runRanking(runInput(store, deps, await settingsOf(), fake.interaction, logger));
    expect(render).toHaveBeenCalledTimes(1);
    const payload = fake.editReply.mock.calls[0]?.[0] as { files: { description: string }[] };
    expect(payload.files[0]?.description).toBe(
      'Ranking da temporada 1. Ninguém pagou o treino ainda.',
    );
  });

  it('adds check-ins to the alt text when points and check-ins differ', async () => {
    const store = memoryStore();
    await seed(store, [
      ['u1', DAY, 2],
      ['u1', YESTERDAY, 2],
    ]);
    const { deps } = fakeDeps(store);
    const { logger } = fakeLogger();
    const fake = fakeInteraction();
    await runRanking(runInput(store, deps, await settingsOf(), fake.interaction, logger));
    const payload = fake.editReply.mock.calls[0]?.[0] as { files: { description: string }[] };
    expect(payload.files[0]?.description).toBe(
      'Ranking da temporada 1. 1º Ana, 4 pontos, 2 treinos.',
    );
  });

  it('falls back to E2 with an embed built from the read rows when the render throws', async () => {
    const store = memoryStore();
    await seed(store, [
      ['u1', DAY],
      ['u2', DAY],
    ]);
    const { deps, render } = fakeDeps(store);
    render.mockRejectedValueOnce(new Error('resvg broke'));
    const { logger, spies } = fakeLogger();
    const fake = fakeInteraction();
    await runRanking(runInput(store, deps, await settingsOf(), fake.interaction, logger));
    const payload = fake.editReply.mock.calls[0]?.[0] as {
      content: string;
      embeds: { description: string }[];
      files?: unknown;
    };
    expect(payload.content).toBe(FALLBACK_RENDER);
    expect(payload.embeds[0]?.description).toBe('🥇 <@u1> — **1 ponto**\n🥇 <@u2> — **1 ponto**');
    expect(payload.files).toBeUndefined();
    expect(spies.error).toHaveBeenCalledWith(
      'image failed',
      expect.objectContaining({ kind: 'ranking', stage: 'render' }),
    );
    expectNoPings(fake);
  });

  it('falls back to E3 without rendering when Attach Files is missing', async () => {
    const store = memoryStore();
    await seed(store, [['u1', DAY]]);
    const { deps, render } = fakeDeps(store);
    const { logger } = fakeLogger();
    const fake = fakeInteraction({ attach: false });
    await runRanking(runInput(store, deps, await settingsOf(), fake.interaction, logger));
    expect(render).not.toHaveBeenCalled();
    expect((fake.editReply.mock.calls[0]?.[0] as { content: string }).content).toBe(FALLBACK_SEND);
  });

  it('replies with plain text when the data read fails', async () => {
    const store = memoryStore();
    vi.spyOn(store, 'loadSeasonRows').mockRejectedValueOnce(new Error('boom'));
    const { deps, render } = fakeDeps(store);
    const { logger } = fakeLogger();
    const fake = fakeInteraction();
    await runRanking(runInput(store, deps, await settingsOf(), fake.interaction, logger));
    expect(render).not.toHaveBeenCalled();
    expect(fake.editReply.mock.calls[0]?.[0]).toEqual({
      content: UNAVAILABLE_TEXT,
      allowedMentions: { parse: [] },
    });
  });

  it('keeps the alt text within 1024 UTF-16 units with many long names', async () => {
    const store = memoryStore();
    const names = Array.from({ length: 10 }, (_, index) => String(index));
    for (const id of names) NAMES[`m${id}`] = 'Nome'.repeat(60);
    await seed(
      store,
      names.map((id) => [`m${id}`, DAY] as [string, string]),
    );
    const { deps } = fakeDeps(store);
    const { logger } = fakeLogger();
    const fake = fakeInteraction();
    await runRanking(runInput(store, deps, await settingsOf(), fake.interaction, logger));
    const payload = fake.editReply.mock.calls[0]?.[0] as { files: { description: string }[] };
    const alt = payload.files[0]?.description ?? '';
    expect(alt.length).toBeLessThanOrEqual(ALT_LIMIT);
    expect(alt.endsWith('…')).toBe(true);
  });

  it('reports a guild that is not cached and still resolves the rows through users', async () => {
    const store = memoryStore();
    await seed(store, [
      ['u1', DAY],
      ['u2', DAY],
    ]);
    const { deps } = fakeDeps(store);
    const { logger, spies } = fakeLogger();
    const fake = fakeInteraction({ cached: false });
    await runRanking(runInput(store, deps, await settingsOf(), fake.interaction, logger));
    expect(spies.warn).toHaveBeenCalledWith('guild not cached', { kind: 'ranking' });
    expect(fake.memberFetch).not.toHaveBeenCalled();
    expect(fake.usersFetch).toHaveBeenCalledWith('u2', { force: true });
    expect(fake.editReply).toHaveBeenCalledTimes(1);
  });

  it('reads the store once per call and never writes to it', async () => {
    const store = memoryStore();
    await seed(store, [
      ['u1', YESTERDAY],
      ['u2', DAY],
    ]);
    const before = await store.loadSeasonRows(GUILD, SEASON);
    const { deps } = fakeDeps(store);
    const { logger } = fakeLogger();
    const stats = fakeInteraction();
    await runStats(runInput(store, deps, await settingsOf(), stats.interaction, logger));
    const ranking = fakeInteraction();
    await runRanking(runInput(store, deps, await settingsOf(), ranking.interaction, logger));
    expect(await store.loadSeasonRows(GUILD, SEASON)).toEqual(before);
    // /pago still counts afterwards: the store is unchanged by the image commands.
    const settings = await settingsOf();
    const pago = await runPago({ store, guildId: GUILD, userId: 'u1', now: CREATED, settings });
    expect(pago.counted).toBe(true);
  });

  it('shows a /pago that committed before the second of two concurrent calls, but not in the first', async () => {
    const store = memoryStore();
    await seed(store, [
      ['u1', DAY],
      ['u2', DAY],
    ]);
    const settings = await settingsOf();
    const { deps, render } = fakeDeps(store);
    const { logger } = fakeLogger();
    const first = fakeInteraction({ userId: 'u1' });
    const firstRun = runRanking(runInput(store, deps, settings, first.interaction, logger));
    // The first call has already read the totals; a member checks in now.
    await runPago({ store, guildId: GUILD, userId: 'u4', now: CREATED, settings });
    const second = fakeInteraction({ userId: 'u1' });
    const secondRun = runRanking(runInput(store, deps, settings, second.interaction, logger));
    await Promise.all([firstRun, secondRun]);
    const firstAlt = (first.editReply.mock.calls[0]?.[0] as { files: { description: string }[] })
      .files[0]?.description;
    const secondAlt = (second.editReply.mock.calls[0]?.[0] as { files: { description: string }[] })
      .files[0]?.description;
    expect(firstAlt).not.toContain('Diego');
    expect(secondAlt).toContain('Diego');
    expect(render).toHaveBeenCalledTimes(2);
  });

  it('shares member lookups and one render between two concurrent calls with equal models', async () => {
    const store = memoryStore();
    await seed(store, [
      ['u1', DAY],
      ['u2', DAY],
      ['u3', YESTERDAY],
    ]);
    const settings = await settingsOf();
    const { deps, render } = fakeDeps(store);
    const readSpy = vi.spyOn(store, 'loadSeasonRows');
    const { logger } = fakeLogger();
    const sharedFetch = vi.fn(async (query: { user: string; force: true }) => {
      await delay(10);
      return memberFor(query.user);
    });
    // Both callers are the same member, so their models are equal.
    const a = fakeInteraction({ userId: 'u1', memberFetch: sharedFetch });
    const b = fakeInteraction({ userId: 'u1', memberFetch: sharedFetch });
    await Promise.all([
      runRanking(runInput(store, deps, settings, a.interaction, logger)),
      runRanking(runInput(store, deps, settings, b.interaction, logger)),
    ]);
    expect(readSpy).toHaveBeenCalledTimes(2);
    // One REST lookup per other member, the caller's own row never from REST.
    expect(sharedFetch.mock.calls.map((call) => call[0].user).sort()).toEqual(['u2', 'u3']);
    expect(render).toHaveBeenCalledTimes(1);
    expect(a.editReply).toHaveBeenCalledTimes(1);
    expect(b.editReply).toHaveBeenCalledTimes(1);
  });

  it('shares one render between two callers below the drawn rows at different positions', async () => {
    const store = memoryStore();
    await seed(store, [
      ['u1', DAY, 3],
      ['u2', DAY, 2],
      ['u3', YESTERDAY, 1],
    ]);
    const { deps, render } = fakeDeps(store);
    const { logger } = fakeLogger();
    const config = await configured({ [GUILD]: { rankingSize: 1, imageCooldownSeconds: 0 } });
    const settings = config.forGuild(GUILD);
    const sharedFetch = vi.fn(async (query: { user: string; force: true }) => {
      await delay(10);
      return memberFor(query.user);
    });
    // The drawn row is u1 for both callers; u2 (position 2) and u3 (position 3) differ only in the content line.
    const a = fakeInteraction({ userId: 'u2', memberFetch: sharedFetch });
    const b = fakeInteraction({ userId: 'u3', memberFetch: sharedFetch });
    await Promise.all([
      runRanking(runInput(store, deps, settings, a.interaction, logger)),
      runRanking(runInput(store, deps, settings, b.interaction, logger)),
    ]);
    expect(render).toHaveBeenCalledTimes(1);
    expect(a.editReply).toHaveBeenCalledTimes(1);
    expect(b.editReply).toHaveBeenCalledTimes(1);
    const contents = [a.editReply, b.editReply].map(
      (fn) => (fn.mock.calls[0]?.[0] as { content: string }).content,
    );
    expect(contents[0]).toContain('2º lugar');
    expect(contents[1]).toContain('3º lugar');
  });

  it('logs one identity fallback per row with its id and reason, and the avatar counts on image sent', async () => {
    const store = memoryStore();
    await seed(store, [
      ['u1', DAY, 2],
      ['u2', DAY, 1],
    ]);
    const { deps } = fakeDeps(store);
    // The real cache, with a fetch that answers 404: the caller's avatar counts as failed.
    const notFound = vi.fn(() => Promise.resolve(new Response(null, { status: 404 })));
    deps.avatars = createAvatars({ fetch: notFound as unknown as typeof fetch });
    const { logger, spies } = fakeLogger();
    const config = await configured({ [GUILD]: { rankingSize: 2, imageCooldownSeconds: 0 } });
    const failing = vi.fn(async () => {
      await delay(1);
      throw new Error('boom');
    });
    const fake = fakeInteraction({ userId: 'u1', memberFetch: failing });
    await runRanking(runInput(store, deps, config.forGuild(GUILD), fake.interaction, logger));
    expect(spies.warn).toHaveBeenCalledWith('identity fallback', {
      kind: 'ranking',
      userId: 'u2',
      reason: 'error',
    });
    // The caller's avatar is the one fetch; the stub returns null, so it counts as failed.
    const sent = spies.info.mock.calls.find((call) => call[0] === 'image sent');
    expect(sent?.[1]).toMatchObject({ avatarsCached: 0, avatarsFetched: 0, avatarsFailed: 1 });
  });
});

describe('withFallback', () => {
  it('never rethrows, even when the fallback edit fails', async () => {
    const { logger, spies } = fakeLogger();
    const fake = fakeInteraction();
    fake.editReply.mockRejectedValueOnce(new Error('expired'));
    await expect(
      withFallback('ranking', 'send-failed', fake.interaction, logger, await settingsOf(), []),
    ).resolves.toBeUndefined();
    expect(spies.error).toHaveBeenCalledWith(
      'fallback failed',
      expect.objectContaining({ kind: 'ranking' }),
    );
  });

  it('builds the E3 reply with the statistics line above it', async () => {
    const { logger } = fakeLogger();
    const fake = fakeInteraction();
    await withFallback(
      'stats',
      'too-large',
      fake.interaction,
      logger,
      await settingsOf(),
      [],
      'linha',
    );
    expect(fake.editReply.mock.calls[0]?.[0]).toMatchObject({
      content: `linha\n${FALLBACK_SEND}`,
      allowedMentions: { parse: [] },
    });
  });
});

describe('clipAlt', () => {
  it('never splits a surrogate pair and stays within the limit', () => {
    const text = `${'a'.repeat(1022)}😀b`;
    const clipped = clipAlt(text);
    expect(clipped.length).toBeLessThanOrEqual(ALT_LIMIT);
    expect(clipped.endsWith('…')).toBe(true);
    expect(/[\uD800-\uDBFF]$/u.test(clipped.slice(0, -1))).toBe(false);
  });

  it('returns short text unchanged', () => {
    expect(clipAlt('curto')).toBe('curto');
  });
});

/** The settings the default configuration gives a guild with no overrides. */
async function settingsOf(): Promise<Settings> {
  return (await configured()).forGuild(GUILD);
}

describe('figures in the images', () => {
  const FILES = ['one.png', 'two.png'];
  let art: FigureArt;
  beforeAll(async () => {
    art = await placeholderArt();
  });
  const marker = (): string => art.figure.slice(200, 260);

  /** Gives the fake deps a figure index and a loader that returns the placeholder. */
  function withFigures(
    deps: ImageDeps,
    files: readonly string[],
    load: (file: string) => FigureArt = () => art,
  ) {
    deps.figures = () => files;
    deps.figureArt = vi.fn(load);
  }

  it('draws the banner without a figure when showFigure is off, and reads no art', async () => {
    const store = memoryStore();
    await seed(store, [['u1', DAY]]);
    const { deps, render } = fakeDeps(store);
    withFigures(deps, FILES);
    const { logger } = fakeLogger();
    const fake = fakeInteraction();
    const config = await configured({ [GUILD]: { showFigure: false } });
    await runStats(runInput(store, deps, config.forGuild(GUILD), fake.interaction, logger));
    expect(render.mock.calls[0]?.[1]).toEqual({ width: 960, height: 416 });
    expect(deps.figureArt).not.toHaveBeenCalled();
  });

  it("draws the caller's figure on /stats at 960 × 528", async () => {
    const store = memoryStore();
    await seed(store, [['u1', DAY]]);
    const { deps, render } = fakeDeps(store);
    withFigures(deps, FILES);
    const { logger } = fakeLogger();
    const fake = fakeInteraction();
    await runStats(runInput(store, deps, await settingsOf(), fake.interaction, logger));
    expect(deps.figureArt).toHaveBeenCalledWith(figurePick('u1', FILES));
    expect(render.mock.calls[0]?.[1]).toEqual({ width: 960, height: 528 });
    expect(JSON.stringify(render.mock.calls[0]?.[0])).toContain(marker());
  });

  it("draws the season leader's figure on /ranking", async () => {
    const store = memoryStore();
    await seed(store, [
      ['u1', DAY],
      ['u2', DAY],
      ['u2', YESTERDAY],
      ['u3', DAY, 3],
    ]);
    const { deps, render } = fakeDeps(store);
    // Three files: with two, the caller and the leader happen to pick the same one.
    const three = ['one.png', 'two.png', 'three.png'];
    expect(figurePick('u1', three)).not.toBe(figurePick('u3', three));
    withFigures(deps, three);
    const { logger } = fakeLogger();
    const fake = fakeInteraction();
    await runRanking(runInput(store, deps, await settingsOf(), fake.interaction, logger));
    // u3 has three points and leads the season; the caller (u1) must not decide the figure.
    expect(deps.figureArt).toHaveBeenCalledWith(figurePick('u3', three));
    expect(deps.figureArt).not.toHaveBeenCalledWith(figurePick('u1', three));
    expect(render.mock.calls[0]?.[1]).toEqual({ width: 960, height: rankingHeight(3, 0) });
    expect(JSON.stringify(render.mock.calls[0]?.[0])).toContain(marker());
  });

  it('draws no figure while the index is empty', async () => {
    const store = memoryStore();
    await seed(store, [['u1', DAY]]);
    const { deps, render } = fakeDeps(store);
    withFigures(deps, []);
    const { logger } = fakeLogger();
    const fake = fakeInteraction();
    await runStats(runInput(store, deps, await settingsOf(), fake.interaction, logger));
    expect(deps.figureArt).not.toHaveBeenCalled();
    expect(render.mock.calls[0]?.[1]).toEqual({ width: 960, height: 416 });
  });

  it('draws without the figure and warns with its file name when it cannot be read', async () => {
    const store = memoryStore();
    await seed(store, [['u1', DAY]]);
    const { deps, render } = fakeDeps(store);
    withFigures(deps, FILES, () => {
      throw new Error('ENOENT');
    });
    const { logger, spies } = fakeLogger();
    const fake = fakeInteraction();
    await runStats(runInput(store, deps, await settingsOf(), fake.interaction, logger));
    expect(render.mock.calls[0]?.[1]).toEqual({ width: 960, height: 416 });
    expect(spies.warn).toHaveBeenCalledWith(
      'figure failed to load',
      expect.objectContaining({ kind: 'stats', file: figurePick('u1', FILES) }),
    );
    expect(JSON.stringify(spies.warn.mock.calls)).not.toContain('Ana');
  });
});
