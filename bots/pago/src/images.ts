/**
 * The /stats and /ranking commands (docs/14-pago-images-plan.md sections 4.2,
 * 5.2, 6.1, 6.3 and 6.6). `prepareImageCommand` answers the guards, the cooldown
 * and the visibility before any defer; `runStats` and `runRanking` do the rest
 * with injected dependencies, so the tests drive every branch with fakes.
 * Nothing here rethrows once the interaction is deferred: every path ends in an
 * edit of the reply.
 */
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import {
  MessageFlags,
  PermissionFlagsBits,
  type BotContext,
  type ChatInputCommandInteraction,
  type ConfigAccessor,
  type Logger,
  type Sql,
} from '@platform/sdk';
import type { BotConfig } from './config.generated.js';
import { Cooldowns, cooldownKey } from './cooldown.js';
import { careerStats, type CareerStats, type MemberRow } from './points.js';
import { createAvatars, type AvatarTally, type Avatars } from './avatars.js';
import {
  callerIdentity,
  resolveIdentities,
  type CallerInteraction,
  type IdentitySource,
  type MemberLike,
  type UserSource,
} from './identities.js';
import {
  achievements,
  buildRankingModel,
  buildStatsModel,
  drawnRows,
  standings,
  type Identity,
  type RankingModel,
  type Settings,
  type StatsModel,
  type Standing,
} from './profile.js';
import { buildRankingEmbed, dayKey, type RankingEmbed, type RankingRow } from './ranking.js';
import type { FigureArt } from './render/figure-pick.js';
import { figureArt, loadFigureIndex } from './render/figures.js';
import { type Node, type RenderResult, RenderQueue, renderPng, type Size } from '@platform/render';
import { getFonts } from './render/fonts.js';
import { bannerSize, ProfileBanner } from './render/components/ProfileBanner.js';
import { RANKING_WIDTH, RankingTable, rankingHeight } from './render/components/RankingTable.js';
import { THEMES } from './render/tokens.js';
import { createProfileStore, type ProfileStore } from './store.js';
import {
  FALLBACK_RENDER,
  FALLBACK_SEND,
  GUILD_ONLY_TEXT,
  UNAVAILABLE_TEXT,
  cooldownText,
  rankingAlt,
  rankingContent,
  statsAlt,
  statsContent,
  type ImageKind,
} from './replies.js';

export type { ImageKind } from './replies.js';

/** Renders waiting behind the one in progress; a further call is refused (queue.ts). */
const QUEUE_WAITING = 8;
/** Member lookups in flight per caller, and the time a caller waits for all of them. */
const LOOKUP_CONCURRENCY = 4;
const LOOKUP_BUDGET_MS = 5_000;

export type FallbackReason = 'render-error' | 'no-attach-files' | 'too-large' | 'send-failed';

type Stage = 'data' | 'build' | 'render' | 'send';

/** The interaction's cached-guild view: the member and the guild's member manager. */
export interface CachedImageInteraction {
  readonly member: MemberLike;
  readonly guild: { readonly members: Extract<IdentitySource, { kind: 'guild' }>['members'] };
}

/**
 * What the handlers touch on the interaction. The real `ChatInputCommandInteraction`
 * satisfies it; the tests build fakes of it. The payload types are the subset
 * the commands send.
 */
export interface ImageInteraction extends CallerInteraction {
  readonly guildId: string | null;
  readonly createdAt: Date;
  readonly appPermissions: { has(permission: bigint): boolean } | null;
  readonly attachmentSizeLimit: number;
  readonly client: { readonly users: UserSource };
  inCachedGuild(): this is CachedImageInteraction;
  reply(options: ReplyPayload): Promise<unknown>;
  deferReply(options?: DeferPayload): Promise<unknown>;
  editReply(options: EditPayload): Promise<unknown>;
}

/** Replies never ping (pago invariant 12): the list is always empty. */
type MentionType = 'users' | 'roles' | 'everyone';

export interface ReplyPayload {
  content: string;
  flags?: number;
  allowedMentions: { parse: MentionType[] };
}

export interface DeferPayload {
  flags?: number;
}

export interface EditPayload {
  content?: string;
  embeds?: RankingEmbed[];
  files?: { attachment: Buffer; name: string; description: string }[];
  allowedMentions: { parse: MentionType[] };
}

/** What the commands read from the bot context. `BotContext<BotConfig>` satisfies it. */
export interface ImageContext {
  readonly sql: Sql | null;
  readonly config: ConfigAccessor<Settings>;
  readonly logger: Logger;
}

/** Everything the image commands take from outside: state, the renderer and the clock. */
export interface ImageDeps {
  cooldowns: Cooldowns;
  avatars: Avatars;
  queue: RenderQueue;
  profileStore: (sql: Sql) => ProfileStore;
  now: () => number;
  render: (tree: Node, size: Size) => Promise<RenderResult>;
  /** Guild-wide member lookups in flight, keyed `${guildId}:${userId}`. Emptied as they settle. */
  memberLookups: Map<string, Promise<Identity>>;
  /** Renders in flight, keyed `${guildId}:${digest}`. Emptied as they settle. */
  rankingRenders: Map<string, Promise<RenderResult>>;
  /** The figure files in index order (D-50). Empty means no figure is drawn. */
  figures: () => readonly string[];
  /** The PNG and shadows of one listed figure. Throws when it cannot be read. */
  figureArt: (file: string) => FigureArt;
}

/** Production dependencies. `index.ts` creates one at module level. */
export function createImageDeps(): ImageDeps {
  return {
    cooldowns: new Cooldowns(),
    avatars: createAvatars(),
    queue: new RenderQueue(QUEUE_WAITING),
    profileStore: createProfileStore,
    now: () => Date.now(),
    render: (tree, size) => renderPng(tree, size, getFonts()),
    memberLookups: new Map(),
    rankingRenders: new Map(),
    figures: () => loadFigureIndex(),
    figureArt,
  };
}

/**
 * The art of a figure the model picked. A figure that cannot be read is logged
 * by name and left out: the image is drawn without it (D-50).
 */
function artFor(
  file: string | null,
  deps: ImageDeps,
  logger: Logger,
  kind: ImageKind,
): FigureArt | null {
  if (file === null) return null;
  try {
    return deps.figureArt(file);
  } catch (err) {
    logger.warn('figure failed to load', { kind, file, err });
    return null;
  }
}

/** One command run after the defer: what it reads from the store and where it replies. */
export interface RunInput {
  interaction: ImageInteraction;
  logger: Logger;
  settings: Settings;
  guildId: string;
  store: ProfileStore;
  deps: ImageDeps;
}

function reply(interaction: ImageInteraction, content: string, flags?: number): Promise<unknown> {
  const payload: ReplyPayload = { content, allowedMentions: { parse: [] } };
  if (flags !== undefined) payload.flags = flags;
  return interaction.reply(payload);
}

/**
 * Steps 1 to 6 of sections 4.2 and 5.2: the guards, the cooldown and the defer.
 * Returns the guild's settings when the command should go on, or null after it
 * has replied. Every guard reply is ephemeral plain text.
 */
export async function prepareImageCommand(
  interaction: ImageInteraction,
  ctx: ImageContext,
  deps: ImageDeps,
  kind: ImageKind,
): Promise<Settings | null> {
  const guildId = interaction.guildId;
  if (guildId === null) {
    await reply(interaction, GUILD_ONLY_TEXT, MessageFlags.Ephemeral);
    return null;
  }
  if (ctx.sql === null) {
    ctx.logger.error('image command has no database', { kind });
    await reply(interaction, UNAVAILABLE_TEXT, MessageFlags.Ephemeral);
    return null;
  }
  if (ctx.config.version === null) {
    // Schema defaults: the season the operator set is unknown (D-49 (15), pago invariant 7).
    ctx.logger.warn('image command has no configuration yet', { kind });
    await reply(interaction, UNAVAILABLE_TEXT, MessageFlags.Ephemeral);
    return null;
  }
  const settings = ctx.config.forGuild(guildId);
  const now = deps.now();
  const cooldown = deps.cooldowns.check(
    cooldownKey(guildId, interaction.user.id, kind),
    settings.imageCooldownSeconds,
    now,
  );
  if (!cooldown.ok) {
    const waitSeconds = Math.max(1, Math.ceil((cooldown.until - now) / 1000));
    ctx.logger.debug('cooldown', { kind, waitSeconds });
    await reply(interaction, cooldownText(kind, cooldown.until), MessageFlags.Ephemeral);
    return null;
  }
  // Visibility is fixed here: Discord ignores a later change of the ephemeral flag.
  const ephemeral = kind === 'stats' ? settings.statsEphemeral : settings.rankingEphemeral;
  await interaction.deferReply(ephemeral ? { flags: MessageFlags.Ephemeral } : {});
  return settings;
}

/** `/stats` handler: the guards and the defer, then `runStats`. */
export async function handleStats(
  interaction: ChatInputCommandInteraction,
  ctx: BotContext<BotConfig>,
  deps: ImageDeps,
): Promise<void> {
  const settings = await prepareImageCommand(interaction, ctx, deps, 'stats');
  const guildId = interaction.guildId;
  if (settings === null || guildId === null || ctx.sql === null) return;
  await runStats({
    interaction,
    logger: ctx.logger,
    settings,
    guildId,
    store: deps.profileStore(ctx.sql),
    deps,
  });
}

/** `/ranking` handler: the guards and the defer, then `runRanking`. */
export async function handleRanking(
  interaction: ChatInputCommandInteraction,
  ctx: BotContext<BotConfig>,
  deps: ImageDeps,
): Promise<void> {
  const settings = await prepareImageCommand(interaction, ctx, deps, 'ranking');
  const guildId = interaction.guildId;
  if (settings === null || guildId === null || ctx.sql === null) return;
  await runRanking({
    interaction,
    logger: ctx.logger,
    settings,
    guildId,
    store: deps.profileStore(ctx.sql),
    deps,
  });
}

/**
 * Sends the text fallback for `reason`: the embed of `rows` under E2 or E3, with
 * `statsLine` above it for `/stats`. Never rethrows (section 6.1).
 */
export async function withFallback(
  kind: ImageKind,
  reason: FallbackReason,
  interaction: ImageInteraction,
  logger: Logger,
  settings: Settings,
  rows: readonly RankingRow[],
  statsLine?: string,
): Promise<void> {
  const line = reason === 'render-error' ? FALLBACK_RENDER : FALLBACK_SEND;
  const content = statsLine === undefined ? line : `${statsLine}\n${line}`;
  logger.warn('image fallback sent', { kind, reason });
  try {
    const embed = buildRankingEmbed(rows, settings.season, settings, interaction.createdAt);
    await interaction.editReply({
      content,
      embeds: [embed],
      allowedMentions: { parse: [] },
    });
  } catch (err) {
    // The interaction may have expired; there is nothing left to tell the member.
    logger.error('fallback failed', { kind, err });
  }
}

/** Plain text through `editReply`, for the data failure. Never rethrows. */
async function editPlain(
  interaction: ImageInteraction,
  logger: Logger,
  kind: ImageKind,
  content: string,
): Promise<void> {
  try {
    await interaction.editReply({ content, allowedMentions: { parse: [] } });
  } catch (err) {
    logger.error('fallback failed', { kind, err });
  }
}

/** Only Attach Files decides the image. Null means Discord did not say: try, and a refused send falls back. */
function canAttach(interaction: ImageInteraction): boolean {
  const permissions = interaction.appPermissions;
  return permissions === null || permissions.has(PermissionFlagsBits.AttachFiles);
}

interface Rendered {
  result: RenderResult;
  /** Time spent waiting for the queue, approximated as the wall time not spent in Satori or resvg. */
  queueMs: number;
}

/** Runs `render` through the queue and measures the wait. */
async function renderQueued(
  deps: ImageDeps,
  render: () => Promise<RenderResult>,
): Promise<Rendered> {
  const started = performance.now();
  const result = await deps.queue.run(render);
  const wall = performance.now() - started;
  return { result, queueMs: Math.max(0, wall - result.satoriMs - result.resvgMs) };
}

/** The avatar lookups of one call, counted for the log (plan 6.6). */
function newTally(): AvatarTally {
  return { cached: 0, fetched: 0, failed: 0 };
}

/** `avatars` with this call's tally bound to every fetch. */
function tallied(avatars: Avatars, tally: AvatarTally): Avatars {
  return { get: (url, signal) => avatars.get(url, signal, tally) };
}

/** One `identity fallback` warn per row that drew a fallback: ids and reasons only (plan 6.6). */
function logIdentityFallbacks(
  logger: Logger,
  kind: ImageKind,
  identities: ReadonlyMap<string, Identity>,
): void {
  for (const [userId, row] of identities) {
    if (row.fallback !== undefined) {
      logger.warn('identity fallback', { kind, userId, reason: row.fallback });
    }
  }
}

interface SendInput {
  kind: ImageKind;
  interaction: ImageInteraction;
  logger: Logger;
  settings: Settings;
  rows: readonly Standing[];
  statsLine?: string;
  content: string;
  name: string;
  alt: string;
  png: Buffer;
  log: Record<string, unknown>;
}

/**
 * Sends the PNG as the reply. A refused send gets one attempt at the text
 * fallback (section 6.1); the fallback's own failure is logged and dropped.
 */
async function send(input: SendInput): Promise<void> {
  const { kind, interaction, logger, settings, rows, statsLine, content, name, alt, png, log } =
    input;
  try {
    await interaction.editReply({
      content,
      files: [{ attachment: png, name, description: alt }],
      allowedMentions: { parse: [] },
    });
  } catch (err) {
    logger.error('image failed', { kind, stage: 'send', err });
    await withFallback(kind, 'send-failed', interaction, logger, settings, rows, statsLine);
    return;
  }
  const ephemeral = kind === 'stats' ? settings.statsEphemeral : settings.rankingEphemeral;
  logger.info('image sent', { kind, ephemeral, ...log });
}

/** The `/stats` pipeline after the defer (section 4.2, steps 7 to 17). */
export async function runStats(input: RunInput): Promise<void> {
  const { interaction, logger, settings, guildId, store, deps } = input;
  const kind: ImageKind = 'stats';
  const userId = interaction.user.id;
  const season = settings.season;

  // The day is fixed from the command's instant before anything is folded (pago invariant 35).
  const today = dayKey(interaction.createdAt, settings.timezone, settings.dayStartHour);
  const pausedDays = new Set(settings.pausedDays);

  const readStart = performance.now();
  let rows: MemberRow[];
  let all: Standing[];
  let career: CareerStats;
  try {
    const snapshot = await store.loadStatsSnapshot(guildId, season, userId);
    ({ rows } = snapshot);
    all = standings({ rows, adjustments: settings.adjustments, season, today, pausedDays });
    career = careerStats(snapshot.career, today, pausedDays);
  } catch (err) {
    logger.error('image failed', { kind, stage: 'data', err });
    await editPlain(interaction, logger, kind, UNAVAILABLE_TEXT);
    return;
  }
  const readMs = performance.now() - readStart;
  const caller = all.find((standing) => standing.userId === userId);
  const statsLine = statsContent(
    userId,
    season,
    caller,
    settings,
    achievements(career.treinos, career.bestRun),
  );

  let stage: Stage = 'build';
  let model: StatsModel;
  let rendered: Rendered;
  let identityMs: number;
  let identityFallbacks = 0;
  const tally = newTally();
  try {
    if (!canAttach(interaction)) {
      await withFallback(kind, 'no-attach-files', interaction, logger, settings, all, statsLine);
      return;
    }
    if (!interaction.inCachedGuild()) logger.warn('guild not cached', { kind });
    const identityStart = performance.now();
    const identity = await callerIdentity(interaction, tallied(deps.avatars, tally), 256);
    identityMs = performance.now() - identityStart;
    if (identity.fallback !== undefined) {
      identityFallbacks = 1;
      logger.warn('identity fallback', { kind, userId, reason: identity.fallback });
    }
    model = buildStatsModel({
      standings: all,
      callerRows: rows.filter((row) => row.userId === userId),
      career,
      today,
      pausedDays,
      userId,
      identity,
      settings,
      figures: deps.figures(),
    });
    const art = artFor(model.figure, deps, logger, kind);
    const tree = ProfileBanner(model, THEMES[settings.imageTheme], art);
    const size = bannerSize(art !== null);
    stage = 'render';
    rendered = await renderQueued(deps, () => deps.render(tree, size));
  } catch (err) {
    logger.error('image failed', { kind, stage, err });
    await withFallback(kind, 'render-error', interaction, logger, settings, all, statsLine);
    return;
  }

  const { png, satoriMs, resvgMs } = rendered.result;
  if (png.length > interaction.attachmentSizeLimit) {
    await withFallback(kind, 'too-large', interaction, logger, settings, all, statsLine);
    return;
  }
  await send({
    kind,
    interaction,
    logger,
    settings,
    rows: all,
    statsLine,
    content: statsLine,
    name: 'stats.png',
    alt: statsAlt(model, settings),
    png,
    log: {
      rows: 1,
      theme: settings.imageTheme,
      readMs,
      resolveMs: identityMs,
      satoriMs,
      resvgMs,
      queueMs: rendered.queueMs,
      pngBytes: png.length,
      identityFallbacks,
      avatarsCached: tally.cached,
      avatarsFetched: tally.fetched,
      avatarsFailed: tally.failed,
      lookupsJoined: 0,
      renderJoined: false,
    },
  });
}

/** The guild's identity source: members by REST when the guild is cached, else users only. */
function identitySource(
  interaction: ImageInteraction,
  guildId: string,
  logger: Logger,
  kind: ImageKind,
): IdentitySource {
  if (interaction.inCachedGuild()) {
    return {
      kind: 'guild',
      guildId,
      members: interaction.guild.members,
      users: interaction.client.users,
    };
  }
  logger.warn('guild not cached', { kind });
  return { kind: 'client', guildId, users: interaction.client.users };
}

/**
 * A digest of what the image would show, so equal images share one render (D-49 (13)).
 * `figure` is the figure actually drawn (null when it failed to load), not the picked one.
 */
function renderDigest(model: RankingModel, theme: string, figure: string | null): string {
  // The avatar bytes are not part of the key: avatarKey names them and is already in each row.
  const rows = model.rows.map((row) => ({ ...row, avatar: null }));
  // callerPosition only feeds the content line, not the picture, so callers below the
  // drawn rows at different positions share one render (plan 6.3).
  const image = { ...model, rows, figure };
  delete image.callerPosition;
  return createHash('sha256')
    .update(JSON.stringify({ theme, model: image }))
    .digest('hex');
}

/** The `/ranking` pipeline after the defer (section 5.2, steps 7 to 15). */
export async function runRanking(input: RunInput): Promise<void> {
  const { interaction, logger, settings, guildId, store, deps } = input;
  const kind: ImageKind = 'ranking';
  const userId = interaction.user.id;
  const season = settings.season;

  // The day is fixed from the command's instant before anything is folded (pago invariant 35).
  const today = dayKey(interaction.createdAt, settings.timezone, settings.dayStartHour);
  const pausedDays = new Set(settings.pausedDays);

  const readStart = performance.now();
  let all: Standing[];
  try {
    const rows = await store.loadSeasonRows(guildId, season);
    all = standings({ rows, adjustments: settings.adjustments, season, today, pausedDays });
  } catch (err) {
    logger.error('image failed', { kind, stage: 'data', err });
    await editPlain(interaction, logger, kind, UNAVAILABLE_TEXT);
    return;
  }
  const readMs = performance.now() - readStart;
  const drawn = drawnRows(all, settings.rankingSize);

  let stage: Stage = 'build';
  let model: RankingModel;
  let rendered: Rendered;
  let resolveMs: number;
  let renderJoined: boolean;
  const stats = { joined: 0, fallbacks: 0 };
  const tally = newTally();
  try {
    if (!canAttach(interaction)) {
      await withFallback(kind, 'no-attach-files', interaction, logger, settings, all);
      return;
    }
    const callerDrawn = drawn.some((standing) => standing.userId === userId);
    const others = drawn.filter((standing) => standing.userId !== userId).map((s) => s.userId);
    // The caller's own row comes from the interaction, never from REST.
    const avatars = tallied(deps.avatars, tally);
    const callerRow = callerDrawn ? callerIdentity(interaction, avatars, 128) : undefined;
    const resolveStart = performance.now();
    const identities = await resolveIdentities(
      identitySource(interaction, guildId, logger, kind),
      others,
      {
        concurrency: LOOKUP_CONCURRENCY,
        budgetMs: LOOKUP_BUDGET_MS,
        avatars,
        shared: deps.memberLookups,
        stats,
      },
    );
    if (callerRow !== undefined) identities.set(userId, await callerRow);
    resolveMs = performance.now() - resolveStart;
    logIdentityFallbacks(logger, kind, identities);

    model = buildRankingModel({
      all,
      drawn,
      identities,
      userId,
      settings,
      figures: deps.figures(),
    });
    const art = artFor(model.figure, deps, logger, kind);
    const size = {
      width: RANKING_WIDTH,
      height: rankingHeight(model.rows.length, model.more, model.emptyText),
    };
    const tree = RankingTable(model, THEMES[settings.imageTheme], art);
    stage = 'render';
    // Two calls whose images would be identical share one render; nothing outlives the call.
    const figure = art === null ? null : model.figure;
    const key = `${guildId}:${renderDigest(model, settings.imageTheme, figure)}`;
    const running = deps.rankingRenders.get(key);
    renderJoined = running !== undefined;
    const pending = running ?? deps.queue.run(() => deps.render(tree, size));
    if (running === undefined) {
      deps.rankingRenders.set(key, pending);
      const forget = (): void => {
        if (deps.rankingRenders.get(key) === pending) deps.rankingRenders.delete(key);
      };
      pending.then(forget, forget);
    }
    const started = performance.now();
    const result = await pending;
    const wall = performance.now() - started;
    rendered = {
      result,
      queueMs: renderJoined ? 0 : Math.max(0, wall - result.satoriMs - result.resvgMs),
    };
  } catch (err) {
    logger.error('image failed', { kind, stage, err });
    await withFallback(kind, 'render-error', interaction, logger, settings, all);
    return;
  }

  const { png, satoriMs, resvgMs } = rendered.result;
  if (png.length > interaction.attachmentSizeLimit) {
    await withFallback(kind, 'too-large', interaction, logger, settings, all);
    return;
  }
  await send({
    kind,
    interaction,
    logger,
    settings,
    rows: all,
    content: rankingContent(model.season, model.callerPosition),
    name: 'ranking.png',
    alt: rankingAlt(model, settings),
    png,
    log: {
      rows: model.rows.length,
      theme: settings.imageTheme,
      readMs,
      resolveMs,
      satoriMs,
      resvgMs,
      queueMs: rendered.queueMs,
      pngBytes: png.length,
      identityFallbacks: stats.fallbacks,
      avatarsCached: tally.cached,
      avatarsFetched: tally.fetched,
      avatarsFailed: tally.failed,
      lookupsJoined: stats.joined,
      renderJoined,
    },
  });
}
