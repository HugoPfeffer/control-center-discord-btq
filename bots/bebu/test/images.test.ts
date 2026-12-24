import {
  PermissionFlagsBits,
  type ChatInputCommandInteraction,
  type Logger,
  type Sql,
} from '@platform/sdk';
import { QueueFullError, RenderQueue } from '@platform/render';
import { describe, expect, it, vi } from 'vitest';
import type { BotConfig } from '../src/config.generated.js';
import { Cooldowns } from '../src/cooldown.js';
import {
  handleLeaderboard,
  handleProfile,
  type ImageContext,
  type ImageDeps,
} from '../src/images.js';
import { ALT_LIMIT, EMPTY_GUILD_TEXT, GUILD_ONLY_TEXT, UNAVAILABLE_TEXT } from '../src/replies.js';
import type { ActivityReader, ActivityTotals } from '../src/types.js';

const GUILD = '100000000000000001';
/** 2026-12-18 12:00 UTC is 09:00 in São Paulo: the day is 2026-12-18. */
const CREATED = new Date('2026-12-18T12:00:00Z');
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const HOUR = 3600;

const NAMES: Record<string, string> = {
  u1: 'Ana Ribeiro',
  u2: 'Bruno Costa',
  u3: 'Carla Lima',
  u4: 'Diego Mota',
};

/** Four members with activity (u1 first, u2 second) and one member with no row (u3 in the names only). */
const TOTALS: ActivityTotals[] = [
  {
    userId: 'u1',
    voiceTotal: 3 * HOUR + 120,
    messagesTotal: 40,
    voiceMonth: 3600,
    messagesMonth: 9,
    mutedTotal: 0,
    mutedMonth: 0,
    firstDay: '2026-01-01',
  },
  {
    userId: 'u2',
    voiceTotal: 2 * HOUR,
    messagesTotal: 90,
    voiceMonth: 0,
    messagesMonth: 0,
    mutedTotal: 0,
    mutedMonth: 0,
    firstDay: '2026-01-01',
  },
  {
    userId: 'u4',
    voiceTotal: 60,
    messagesTotal: 2,
    voiceMonth: 60,
    messagesMonth: 2,
    mutedTotal: 0,
    mutedMonth: 0,
    firstDay: '2026-01-01',
  },
];

const ZERO_TOTALS: ActivityTotals = {
  userId: 'u1',
  voiceTotal: 0,
  messagesTotal: 0,
  voiceMonth: 0,
  messagesMonth: 0,
  mutedTotal: 0,
  mutedMonth: 0,
  firstDay: '2026-01-01',
};

interface Logged {
  level: 'debug' | 'info' | 'warn' | 'error';
  msg: string;
  fields?: Record<string, unknown>;
}

function fakeLogger(): { logger: Logger; logs: Logged[] } {
  const logs: Logged[] = [];
  const write =
    (level: Logged['level']) =>
    (msg: string, fields?: Record<string, unknown>): void => {
      logs.push({ level, msg, ...(fields ? { fields } : {}) });
    };
  const logger = {
    debug: write('debug'),
    info: write('info'),
    warn: write('warn'),
    error: write('error'),
    child() {
      return logger;
    },
  };
  return { logger, logs };
}

interface InteractionOptions {
  guildId?: string | null;
  userId?: string;
  cached?: boolean;
  attach?: boolean | null;
  limit?: number;
  membro?: string | null;
}

/** The interaction the commands touch. Every call is recorded in `order`, so tests can check the sequence. */
function fakeInteraction(options: InteractionOptions = {}) {
  const order: string[] = [];
  const reply = vi.fn((_payload: unknown) => {
    order.push('reply');
    return Promise.resolve(undefined);
  });
  const deferReply = vi.fn((_payload?: unknown) => {
    order.push('defer');
    return Promise.resolve(undefined);
  });
  const editReply = vi.fn((_payload: unknown) => {
    order.push('edit');
    return Promise.resolve(undefined);
  });
  const memberFetch = vi.fn((query: { user: string; force: true }) => {
    const displayName = NAMES[query.user];
    if (displayName === undefined) {
      return Promise.reject(Object.assign(new Error('Unknown Member'), { code: 10007 }));
    }
    return Promise.resolve({
      displayName,
      user: { id: query.user, username: `user${query.user}` },
    });
  });
  const usersFetch = vi.fn((id: string) =>
    Promise.resolve({ username: `user${id}`, globalName: null }),
  );
  const attach = options.attach === undefined ? true : options.attach;
  const cached = options.cached ?? true;
  const membro = options.membro ?? null;
  const fake = {
    guildId: options.guildId === undefined ? GUILD : options.guildId,
    user: { id: options.userId ?? 'u1' },
    createdAt: CREATED,
    appPermissions:
      attach === null
        ? null
        : { has: (p: bigint) => p === PermissionFlagsBits.AttachFiles && attach },
    attachmentSizeLimit: options.limit ?? 8 * 1024 * 1024,
    options: {
      getUser: (name: string) => (name === 'membro' && membro !== null ? { id: membro } : null),
    },
    guild: { members: { fetch: memberFetch }, client: { users: { fetch: usersFetch } } },
    inCachedGuild: () => cached,
    reply,
    deferReply,
    editReply,
  };
  return {
    interaction: fake as unknown as ChatInputCommandInteraction,
    reply,
    deferReply,
    editReply,
    memberFetch,
    usersFetch,
    order,
  };
}

interface ContextOptions {
  sql?: boolean;
  version?: number | null;
  rankBy?: BotConfig['rankBy'];
  cooldownSeconds?: number;
  logger?: Logger;
}

function fakeContext(options: ContextOptions = {}) {
  const { logger, logs } = options.logger
    ? { logger: options.logger, logs: [] as Logged[] }
    : fakeLogger();
  const settings: BotConfig = {
    rankBy: options.rankBy ?? 'voiceTotal',
    cooldownSeconds: options.cooldownSeconds ?? 10,
    timezone: 'America/Sao_Paulo',
    controlCenterUrl: '',
    fechandoBarEnabled: false,
    fechandoBarTime: '02:00',
    fechandoBarWatched: [],
    fechandoBarTestRun: 0,
    fechandoBarSelection: 'random',
    fechandoBarClips: [],
  };
  const ctx: ImageContext = {
    sql: options.sql === false ? null : ({} as Sql),
    config: {
      version: options.version === undefined ? 1 : options.version,
      global: settings,
      forGuild: () => settings,
    },
    logger,
  };
  return { ctx, logs };
}

interface DepsOptions {
  totals?: ActivityTotals[];
  readError?: boolean;
  renderError?: boolean;
  queueFull?: boolean;
  order?: string[];
}

function fakeDeps(options: DepsOptions = {}) {
  let nowMs = CREATED.getTime();
  const order = options.order ?? [];
  const loadGuildActivity = vi.fn((_guildId: string, _window: unknown) => {
    order.push('read');
    if (options.readError) return Promise.reject(new Error('database down'));
    return Promise.resolve(options.totals ?? TOTALS);
  });
  const reader: ActivityReader = { loadGuildActivity };
  const render = vi.fn((_tree: unknown, _size: unknown) => {
    if (options.renderError) return Promise.reject(new Error('satori broke'));
    return Promise.resolve({ png: PNG, satoriMs: 4, resvgMs: 2 });
  });
  const queue = options.queueFull
    ? ({ run: () => Promise.reject(new QueueFullError()) } as unknown as RenderQueue)
    : new RenderQueue(8);
  const deps: ImageDeps = {
    cooldowns: new Cooldowns(),
    queue,
    now: () => nowMs,
    store: () => reader,
    render,
  };
  return {
    deps,
    loadGuildActivity,
    render,
    advance(ms: number) {
      nowMs += ms;
    },
  };
}

/** Every payload the bot sends must hold no mentions. */
function expectNoMentions(calls: readonly (readonly unknown[])[]): void {
  for (const [payload] of calls) {
    expect((payload as { allowedMentions?: unknown }).allowedMentions).toEqual({ parse: [] });
  }
}

/** Log lines carry ids and timings only: no display name may appear in any field. */
function expectNoNamesInLogs(logs: Logged[]): void {
  const text = JSON.stringify(logs);
  for (const name of Object.values(NAMES)) expect(text).not.toContain(name);
}

describe('guards before the defer', () => {
  it('answers outside a guild ephemerally, with no defer and no read', async () => {
    const { interaction, reply, deferReply } = fakeInteraction({ guildId: null });
    const { ctx } = fakeContext();
    const { deps, loadGuildActivity } = fakeDeps();
    await handleLeaderboard(interaction, ctx as never, deps);
    expect(reply).toHaveBeenCalledWith({
      content: GUILD_ONLY_TEXT,
      flags: 64,
      allowedMentions: { parse: [] },
    });
    expect(deferReply).not.toHaveBeenCalled();
    expect(loadGuildActivity).not.toHaveBeenCalled();
  });

  it('answers without a database, logging the error, and never defers', async () => {
    const { interaction, reply, deferReply } = fakeInteraction();
    const { ctx, logs } = fakeContext({ sql: false });
    const { deps } = fakeDeps();
    await handleLeaderboard(interaction, { ...ctx, logger: ctx.logger } as never, deps);
    expect(reply.mock.calls[0]?.[0]).toMatchObject({ content: UNAVAILABLE_TEXT, flags: 64 });
    expect(deferReply).not.toHaveBeenCalled();
    expect(logs).toEqual([
      { level: 'error', msg: 'image command has no database', fields: { kind: 'leaderboard' } },
    ]);
  });

  it('answers while the configuration is still on schema defaults', async () => {
    const { interaction, reply, deferReply } = fakeInteraction();
    const { ctx } = fakeContext({ version: null });
    const { deps } = fakeDeps();
    await handleProfile(interaction, ctx as never, deps);
    expect(reply.mock.calls[0]?.[0]).toMatchObject({ content: UNAVAILABLE_TEXT, flags: 64 });
    expect(deferReply).not.toHaveBeenCalled();
  });

  it('refuses a second call inside the cooldown with a relative timestamp, then allows it', async () => {
    const { interaction, reply, deferReply } = fakeInteraction();
    const { ctx } = fakeContext({ cooldownSeconds: 10 });
    const deps = fakeDeps();
    await handleLeaderboard(interaction, ctx as never, deps.deps);
    expect(deferReply).toHaveBeenCalledTimes(1);

    deps.advance(4_000);
    await handleLeaderboard(interaction, ctx as never, deps.deps);
    expect(deferReply).toHaveBeenCalledTimes(1);
    const refusal = reply.mock.calls[0]?.[0] as { content: string; flags: number };
    expect(refusal.flags).toBe(64);
    expect(refusal.content).toMatch(/^Você pode usar \/btq-leaderboard de novo <t:\d+:R>\.$/);

    deps.advance(7_000);
    await handleLeaderboard(interaction, ctx as never, deps.deps);
    expect(deferReply).toHaveBeenCalledTimes(2);
  });

  it('keeps the cooldown per command, so a profile does not wait for the leaderboard', async () => {
    const { interaction, reply, deferReply } = fakeInteraction();
    const { ctx } = fakeContext({ cooldownSeconds: 10 });
    const deps = fakeDeps();
    await handleLeaderboard(interaction, ctx as never, deps.deps);
    await handleProfile(interaction, ctx as never, deps.deps);
    expect(deferReply).toHaveBeenCalledTimes(2);
    expect(reply).not.toHaveBeenCalled();
  });

  it('turns the cooldown off at zero seconds', async () => {
    const { interaction, deferReply } = fakeInteraction();
    const { ctx } = fakeContext({ cooldownSeconds: 0 });
    const deps = fakeDeps();
    await handleLeaderboard(interaction, ctx as never, deps.deps);
    await handleLeaderboard(interaction, ctx as never, deps.deps);
    expect(deferReply).toHaveBeenCalledTimes(2);
  });
});

describe('/btq-leaderboard', () => {
  it('defers publicly before the read, then edits the reply with the image', async () => {
    const order: string[] = [];
    const { interaction, deferReply, editReply } = fakeInteraction();
    const { ctx } = fakeContext();
    const deps = fakeDeps({ order });
    await handleLeaderboard(interaction, ctx as never, deps.deps);
    expect(deferReply).toHaveBeenCalledWith();
    expect(order).toEqual(['read']);
    const payload = editReply.mock.calls[0]?.[0] as {
      files: { attachment: Buffer; name: string; description: string }[];
      allowedMentions: { parse: string[] };
    };
    expect(payload.files).toHaveLength(1);
    expect(payload.files[0]?.name).toBe('ranking.png');
    expect(payload.files[0]?.attachment).toBe(PNG);
    expect(payload.files[0]?.description).toBe(
      'Ranking de voz: 1º Ana Ribeiro 3h, 2º Bruno Costa 2h, 3º Diego Mota 1min.',
    );
    expect(payload.files[0]?.description).not.toContain('undefined');
    expect(payload.allowedMentions).toEqual({ parse: [] });
    expect(deferReply.mock.invocationCallOrder[0]).toBeLessThan(
      deps.loadGuildActivity.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('sends the plain empty-guild text when nobody has activity', async () => {
    const { interaction, editReply } = fakeInteraction();
    const { ctx } = fakeContext();
    const deps = fakeDeps({ totals: [] });
    await handleLeaderboard(interaction, ctx as never, deps.deps);
    expect(editReply).toHaveBeenCalledWith({
      content: EMPTY_GUILD_TEXT,
      allowedMentions: { parse: [] },
    });
    expect(deps.render).not.toHaveBeenCalled();
  });

  it('sends the plain unavailable text when the read fails, and does not rethrow', async () => {
    const { interaction, editReply } = fakeInteraction();
    const { ctx, logs } = fakeContext();
    const deps = fakeDeps({ readError: true });
    await expect(handleLeaderboard(interaction, ctx as never, deps.deps)).resolves.toBeUndefined();
    expect(editReply).toHaveBeenCalledWith({
      content: UNAVAILABLE_TEXT,
      allowedMentions: { parse: [] },
    });
    expect(logs.some((l) => l.msg === 'image failed' && l.fields?.['stage'] === 'data')).toBe(true);
  });

  it('looks up names only for the drawn rows and the caller', async () => {
    const totals: ActivityTotals[] = Array.from({ length: 10 }, (_, i) => ({
      userId: `m${String(i)}`,
      voiceTotal: (100 - i) * HOUR,
      messagesTotal: 0,
      voiceMonth: 0,
      messagesMonth: 0,
      mutedTotal: 0,
      mutedMonth: 0,
      firstDay: '2026-01-01',
    }));
    const { interaction, memberFetch } = fakeInteraction({ userId: 'm9' });
    // Names for m0..m9 are not in the fake's table, so they fall back; only the ids matter here.
    const { ctx } = fakeContext();
    const deps = fakeDeps({ totals });
    await handleLeaderboard(interaction, ctx as never, deps.deps);
    const asked = memberFetch.mock.calls.map(([query]) => query.user).sort();
    expect(asked).toEqual(['m0', 'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm9']);
  });

  it('looks up and names a muted member who is outside the ranking', async () => {
    const totals: ActivityTotals[] = [
      ...TOTALS,
      { ...ZERO_TOTALS, userId: 'u3', mutedTotal: 5 * HOUR },
    ];
    const { interaction, editReply } = fakeInteraction();
    const { ctx, logs } = fakeContext();
    const deps = fakeDeps({ totals });
    await handleLeaderboard(interaction, ctx as never, deps.deps);
    const payload = editReply.mock.calls.at(-1)?.[0] as { files: { description: string }[] };
    expect(payload.files[0]?.description).toMatch(/ Tempo mutado: 1º Carla Lima 5h\.$/);
    expect(logs.find((l) => l.msg === 'image sent')?.fields).toMatchObject({
      rows: 3,
      mutedRows: 1,
    });
    expectNoNamesInLogs(logs);
  });

  it('draws the image when the only activity is muted time', async () => {
    const { interaction, editReply } = fakeInteraction();
    const { ctx } = fakeContext();
    const deps = fakeDeps({ totals: [{ ...ZERO_TOTALS, userId: 'u3', mutedTotal: HOUR }] });
    await handleLeaderboard(interaction, ctx as never, deps.deps);
    expect(deps.render).toHaveBeenCalledTimes(1);
    expect(editReply.mock.calls.at(-1)?.[0]).toHaveProperty('files');
  });

  it('falls back to the text embed when the render fails, with the reason logged', async () => {
    const { interaction, editReply } = fakeInteraction();
    const { ctx, logs } = fakeContext();
    const deps = fakeDeps({ renderError: true });
    await handleLeaderboard(interaction, ctx as never, deps.deps);
    const payload = editReply.mock.calls.at(-1)?.[0] as {
      content: string;
      embeds: { title: string; color: number }[];
    };
    expect(payload.content).toBe('Não consegui gerar a imagem agora. Segue o ranking em texto.');
    expect(payload.embeds[0]?.title).toBe('Ranking de voz');
    expect(payload.embeds[0]?.color).toBe(0xe09a2b);
    expect(logs.find((l) => l.msg === 'image fallback sent')?.fields).toEqual({
      kind: 'leaderboard',
      reason: 'render-error',
    });
    expectNoMentions(editReply.mock.calls);
  });

  it('falls back with the queue-full reason when the render queue refuses the job', async () => {
    const { interaction, editReply } = fakeInteraction();
    const { ctx, logs } = fakeContext();
    const deps = fakeDeps({ queueFull: true });
    await handleLeaderboard(interaction, ctx as never, deps.deps);
    expect(logs.find((l) => l.msg === 'image fallback sent')?.fields?.['reason']).toBe(
      'queue-full',
    );
    const last = editReply.mock.calls.at(-1) as [{ content: string }] | undefined;
    expect(last?.[0].content).toContain('gerar a imagem');
  });

  it('falls back without rendering when Attach Files is missing', async () => {
    const { interaction, editReply } = fakeInteraction({ attach: false });
    const { ctx, logs } = fakeContext();
    const deps = fakeDeps();
    await handleLeaderboard(interaction, ctx as never, deps.deps);
    expect(deps.render).not.toHaveBeenCalled();
    expect(logs.find((l) => l.msg === 'image fallback sent')?.fields?.['reason']).toBe(
      'no-attach-files',
    );
    expect(editReply.mock.calls.at(-1)?.[0]).toMatchObject({
      content: 'Não tenho permissão para anexar imagens aqui. Segue o ranking em texto.',
    });
  });

  it('tries to send when Discord does not say whether Attach Files is granted', async () => {
    const { interaction, editReply } = fakeInteraction({ attach: null });
    const { ctx } = fakeContext();
    const deps = fakeDeps();
    await handleLeaderboard(interaction, ctx as never, deps.deps);
    expect(deps.render).toHaveBeenCalledTimes(1);
    expect(editReply.mock.calls.at(-1)?.[0]).toHaveProperty('files');
  });

  it('falls back when the image is larger than the attachment limit', async () => {
    const { interaction, editReply } = fakeInteraction({ limit: 10 });
    const { ctx, logs } = fakeContext();
    const deps = fakeDeps();
    await handleLeaderboard(interaction, ctx as never, deps.deps);
    expect(logs.find((l) => l.msg === 'image fallback sent')?.fields?.['reason']).toBe('too-large');
    expect(editReply.mock.calls.at(-1)?.[0]).toHaveProperty('embeds');
  });

  it('falls back once when the send is refused, and the fallback itself failing is logged, not thrown', async () => {
    const { interaction, editReply } = fakeInteraction();
    editReply.mockImplementationOnce(() => Promise.reject(new Error('interaction expired')));
    const { ctx, logs } = fakeContext({ cooldownSeconds: 0 });
    const deps = fakeDeps();
    await handleLeaderboard(interaction, ctx as never, deps.deps);
    expect(editReply).toHaveBeenCalledTimes(2);
    expect(logs.find((l) => l.msg === 'image fallback sent')?.fields?.['reason']).toBe(
      'send-failed',
    );

    editReply.mockImplementation(() => Promise.reject(new Error('still expired')));
    await expect(handleLeaderboard(interaction, ctx as never, deps.deps)).resolves.toBeUndefined();
    expect(logs.some((l) => l.msg === 'fallback failed')).toBe(true);
  });

  it('logs the timings and the byte size of the image sent, and no names', async () => {
    const { interaction } = fakeInteraction();
    const { ctx, logs } = fakeContext();
    const deps = fakeDeps();
    await handleLeaderboard(interaction, ctx as never, deps.deps);
    const sent = logs.find((l) => l.msg === 'image sent');
    expect(sent?.fields).toMatchObject({
      kind: 'leaderboard',
      pngBytes: PNG.length,
      satoriMs: 4,
      resvgMs: 2,
    });
    expectNoNamesInLogs(logs);
  });

  it('keeps every payload free of mentions', async () => {
    const { interaction, reply, editReply } = fakeInteraction();
    const { ctx } = fakeContext({ cooldownSeconds: 10 });
    const deps = fakeDeps();
    await handleLeaderboard(interaction, ctx as never, deps.deps);
    await handleLeaderboard(interaction, ctx as never, deps.deps);
    expectNoMentions(reply.mock.calls);
    expectNoMentions(editReply.mock.calls);
  });

  it('keeps the alt text within the Discord limit, ending in an ellipsis when eight rows are drawn', async () => {
    const long = 'Nome comprido '.repeat(10);
    const totals: ActivityTotals[] = Array.from({ length: 9 }, (_, i) => ({
      userId: `x${String(i)}`,
      voiceTotal: (100 - i) * HOUR,
      messagesTotal: 0,
      voiceMonth: 0,
      messagesMonth: 0,
      mutedTotal: 0,
      mutedMonth: 0,
      firstDay: '2026-01-01',
    }));
    const { interaction, memberFetch, editReply } = fakeInteraction({ userId: 'x0' });
    memberFetch.mockImplementation((query: { user: string; force: true }) =>
      Promise.resolve({
        displayName: `${long}${query.user}`,
        user: { id: query.user, username: 'u' },
      }),
    );
    const { ctx } = fakeContext();
    const deps = fakeDeps({ totals });
    await handleLeaderboard(interaction, ctx as never, deps.deps);
    const payload = editReply.mock.calls.at(-1)?.[0] as { files: { description: string }[] };
    const alt = payload.files[0]?.description ?? '';
    expect(alt.length).toBeLessThanOrEqual(ALT_LIMIT);
    expect(alt.endsWith('…')).toBe(true);
  });

  it('reports a bug in the command as a plain text reply rather than rethrowing', async () => {
    const { interaction, editReply } = fakeInteraction();
    const { ctx, logs } = fakeContext();
    const deps = fakeDeps();
    deps.deps.store = () => {
      throw new Error('store factory broke');
    };
    await expect(handleLeaderboard(interaction, ctx as never, deps.deps)).resolves.toBeUndefined();
    expect(editReply).toHaveBeenCalledWith({
      content: UNAVAILABLE_TEXT,
      allowedMentions: { parse: [] },
    });
    expect(logs.some((l) => l.msg === 'image failed' && l.fields?.['stage'] === 'build')).toBe(
      true,
    );
  });
});

describe('/btq-profile', () => {
  it('draws the caller when no member is given', async () => {
    const { interaction, editReply } = fakeInteraction({ userId: 'u1' });
    const { ctx } = fakeContext();
    const deps = fakeDeps();
    await handleProfile(interaction, ctx as never, deps.deps);
    const payload = editReply.mock.calls.at(-1)?.[0] as {
      files: { name: string; description: string }[];
    };
    expect(payload.files[0]?.name).toBe('perfil.png');
    expect(payload.files[0]?.description).toMatch(/^Perfil de Ana Ribeiro: 1º lugar,/);
  });

  it('draws another member through the membro option', async () => {
    const { interaction, editReply } = fakeInteraction({ userId: 'u1', membro: 'u2' });
    const { ctx } = fakeContext();
    const deps = fakeDeps();
    await handleProfile(interaction, ctx as never, deps.deps);
    const payload = editReply.mock.calls.at(-1)?.[0] as { files: { description: string }[] };
    expect(payload.files[0]?.description).toMatch(/^Perfil de Bruno Costa: 2º lugar,/);
  });

  it('replies with the no-activity text for a member with no row, without an image', async () => {
    const { interaction, editReply } = fakeInteraction({ userId: 'u1', membro: 'u3' });
    const { ctx } = fakeContext();
    const deps = fakeDeps();
    await handleProfile(interaction, ctx as never, deps.deps);
    expect(editReply).toHaveBeenLastCalledWith({
      content: '**Carla Lima** ainda não tem movimento registrado.',
      allowedMentions: { parse: [] },
    });
    expect(deps.render).not.toHaveBeenCalled();
  });

  it('replies with the no-activity text for a member whose numbers are all zero', async () => {
    const totals: ActivityTotals[] = [
      {
        userId: 'u1',
        voiceTotal: 0,
        messagesTotal: 0,
        voiceMonth: 0,
        messagesMonth: 0,
        mutedTotal: 0,
        mutedMonth: 0,
        firstDay: '2026-01-01',
      },
    ];
    const { interaction, editReply } = fakeInteraction({ userId: 'u1' });
    const { ctx } = fakeContext();
    const deps = fakeDeps({ totals });
    await handleProfile(interaction, ctx as never, deps.deps);
    expect(editReply).toHaveBeenLastCalledWith({
      content: '**Ana Ribeiro** ainda não tem movimento registrado.',
      allowedMentions: { parse: [] },
    });
  });

  it('draws a card without a position for a member with only muted time', async () => {
    const totals: ActivityTotals[] = [
      ...TOTALS,
      { ...ZERO_TOTALS, userId: 'u3', mutedTotal: 5 * HOUR },
    ];
    const { interaction, editReply } = fakeInteraction({ userId: 'u1', membro: 'u3' });
    const { ctx } = fakeContext();
    const deps = fakeDeps({ totals });
    await handleProfile(interaction, ctx as never, deps.deps);
    const payload = editReply.mock.calls.at(-1)?.[0] as { files: { description: string }[] };
    expect(payload.files[0]?.description).toMatch(/^Perfil de Carla Lima: fora do ranking,/);
  });

  it('falls back to the card as an embed when the render fails', async () => {
    const { interaction, editReply } = fakeInteraction({ userId: 'u1' });
    const { ctx, logs } = fakeContext();
    const deps = fakeDeps({ renderError: true });
    await handleProfile(interaction, ctx as never, deps.deps);
    const payload = editReply.mock.calls.at(-1)?.[0] as {
      content: string;
      embeds: { title: string }[];
    };
    expect(payload.content).toBe('Não consegui gerar a imagem agora. Segue o cartão em texto.');
    expect(payload.embeds[0]?.title).toBe('Perfil de Ana Ribeiro');
    expect(logs.find((l) => l.msg === 'image fallback sent')?.fields).toEqual({
      kind: 'profile',
      reason: 'render-error',
    });
  });

  it('defers publicly and keeps the alt text within the limit', async () => {
    const { interaction, deferReply, editReply } = fakeInteraction({ userId: 'u1' });
    const { ctx } = fakeContext();
    const deps = fakeDeps();
    await handleProfile(interaction, ctx as never, deps.deps);
    expect(deferReply).toHaveBeenCalledWith();
    const payload = editReply.mock.calls.at(-1)?.[0] as { files: { description: string }[] };
    expect(payload.files[0]?.description.length).toBeLessThanOrEqual(ALT_LIMIT);
  });

  it('logs the position and timings, never the names', async () => {
    const { interaction } = fakeInteraction({ userId: 'u1' });
    const { ctx, logs } = fakeContext();
    const deps = fakeDeps();
    await handleProfile(interaction, ctx as never, deps.deps);
    expect(logs.find((l) => l.msg === 'image sent')?.fields).toMatchObject({
      kind: 'profile',
      position: 1,
    });
    expectNoNamesInLogs(logs);
  });

  it('uses MEMBRO for the name when the guild is not cached', async () => {
    const { interaction, editReply } = fakeInteraction({ userId: 'u1', cached: false });
    const { ctx } = fakeContext();
    const deps = fakeDeps();
    await handleProfile(interaction, ctx as never, deps.deps);
    const payload = editReply.mock.calls.at(-1)?.[0] as { files: { description: string }[] };
    expect(payload.files[0]?.description).toMatch(/^Perfil de MEMBRO: 1º lugar,/);
  });
});

describe('the shared render queue', () => {
  it('runs renders one at a time through the queue in deps', async () => {
    const { interaction } = fakeInteraction();
    const { ctx } = fakeContext();
    const queue = new RenderQueue(8);
    const run = vi.spyOn(queue, 'run');
    const deps = fakeDeps();
    await handleLeaderboard(interaction, ctx as never, { ...deps.deps, queue });
    expect(run).toHaveBeenCalledTimes(1);
  });
});
