/**
 * The two image commands (docs/17-bebu-plan.md, Commands, steps 1 to 8). The
 * guards and the defer come first (`prepareImageCommand`), then the read, the
 * names, the render in the shared queue and the send. Every path after the
 * defer ends in an edit of the reply; nothing rethrows. Dependencies are
 * injected, so the tests drive every branch with fakes.
 */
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
import {
  QueueFullError,
  renderPng,
  RenderQueue,
  type Node,
  type RenderResult,
  type Size,
} from '@platform/render';
import type { BotConfig } from './config.generated.js';
import { Cooldowns, cooldownKey } from './cooldown.js';
import { getFonts, leaderboardTree, profileTree, SCALE } from './render/index.js';
import { createPgStore } from './store.js';
import { periodWindow } from './period.js';
import {
  buildLeaderboard,
  buildProfile,
  drawnUserIds,
  leaderboardAlt,
  leaderboardFallback,
  profileAlt,
  profileFallback,
  rankMembers,
} from './model.js';
import { resolveNames, type GuildLike, NAME_OPTIONS } from './names.js';
import {
  clipAlt,
  cooldownText,
  EMPTY_GUILD_TEXT,
  fallbackText,
  GUILD_ONLY_TEXT,
  memberWithoutActivityText,
  UNAVAILABLE_TEXT,
  type CommandKind,
  type EmbedData,
} from './replies.js';
import type {
  ActivityReader,
  ActivityTotals,
  LeaderboardModel,
  PeriodWindow,
  ProfileModel,
} from './types.js';

export type { CommandKind } from './replies.js';

/** Renders waiting behind the one in progress; a further call is refused (queue.ts). */
const QUEUE_WAITING = 8;

export type FallbackReason =
  'render-error' | 'queue-full' | 'no-attach-files' | 'too-large' | 'send-failed';

/** The interaction's cached guild, once narrowed by inCachedGuild(). */
export interface CachedImageInteraction {
  readonly guild: GuildLike;
}

/** The subset of the interaction the commands touch. The real one satisfies it; tests fake it. */
export interface ImageInteraction {
  readonly user: { readonly id: string };
  readonly guildId: string | null;
  readonly createdAt: Date;
  readonly appPermissions: { has(permission: bigint): boolean } | null;
  readonly attachmentSizeLimit: number;
  readonly options: { getUser(name: string): { readonly id: string } | null };
  inCachedGuild(): this is CachedImageInteraction;
  reply(options: ReplyPayload): Promise<unknown>;
  deferReply(): Promise<unknown>;
  editReply(options: EditPayload): Promise<unknown>;
}

/** Replies never ping anyone: the list of mention types is always empty. */
type MentionType = 'users' | 'roles' | 'everyone';

export interface ReplyPayload {
  content: string;
  flags?: number;
  allowedMentions: { parse: MentionType[] };
}

export interface EditPayload {
  content?: string;
  embeds?: EmbedData[];
  files?: { attachment: Buffer; name: string; description: string }[];
  allowedMentions: { parse: MentionType[] };
}

/** What the commands read from the bot context. `BotContext<BotConfig>` satisfies it. */
export interface ImageContext {
  readonly sql: Sql | null;
  readonly config: ConfigAccessor<BotConfig>;
  readonly logger: Logger;
}

/** Everything the image commands take from outside: state, the renderer and the clock. */
export interface ImageDeps {
  cooldowns: Cooldowns;
  queue: RenderQueue;
  now: () => number;
  /** Builds the activity reader for one connection. Defaults to the Postgres store. */
  store: (sql: Sql) => ActivityReader;
  render: (tree: Node, size: Size) => Promise<RenderResult>;
}

/** Production dependencies. `index.ts` creates one at module level. */
export function createImageDeps(): ImageDeps {
  return {
    cooldowns: new Cooldowns(),
    queue: new RenderQueue(QUEUE_WAITING),
    now: () => Date.now(),
    store: createPgStore,
    render: (tree, size) => renderPng(tree, size, getFonts(), { scale: SCALE }),
  };
}

function reply(interaction: ImageInteraction, content: string, flags?: number): Promise<unknown> {
  const payload: ReplyPayload = { content, allowedMentions: { parse: [] } };
  if (flags !== undefined) payload.flags = flags;
  return interaction.reply(payload);
}

/** Plain text through editReply. Never rethrows. */
async function editPlain(
  interaction: ImageInteraction,
  logger: Logger,
  kind: CommandKind,
  content: string,
): Promise<void> {
  try {
    await interaction.editReply({ content, allowedMentions: { parse: [] } });
  } catch (err) {
    logger.error('fallback failed', { kind, error: errorName(err) });
  }
}

/** The name of an error, the only part of it that is logged (no messages, no content). */
export function errorName(err: unknown): string {
  return err instanceof Error ? err.name : 'unknown';
}

/** The guild a name lookup can use: only a cached guild has a member manager. */
function guildOf(
  interaction: ImageInteraction,
  logger: Logger,
  kind: CommandKind,
): GuildLike | null {
  if (interaction.inCachedGuild()) return interaction.guild;
  logger.warn('guild not cached', { kind });
  return null;
}

/** Only Attach Files decides the image. Null means Discord did not say: try, and a refused send falls back. */
function canAttach(interaction: ImageInteraction): boolean {
  const permissions = interaction.appPermissions;
  return permissions === null || permissions.has(PermissionFlagsBits.AttachFiles);
}

/**
 * Steps 1 and 2: the guards, the cooldown and the public defer. Returns the
 * guild's settings when the command goes on, or null after it has replied.
 * Every guard reply is ephemeral plain text, sent before the defer.
 */
export async function prepareImageCommand(
  interaction: ImageInteraction,
  ctx: ImageContext,
  deps: ImageDeps,
  kind: CommandKind,
): Promise<BotConfig | null> {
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
    // Schema defaults: the operator's settings have not been applied yet.
    ctx.logger.warn('image command has no configuration yet', { kind });
    await reply(interaction, UNAVAILABLE_TEXT, MessageFlags.Ephemeral);
    return null;
  }
  const settings = ctx.config.forGuild(guildId);
  const now = deps.now();
  const cooldown = deps.cooldowns.check(
    cooldownKey(guildId, interaction.user.id, kind),
    settings.cooldownSeconds,
    now,
  );
  if (!cooldown.ok) {
    ctx.logger.debug('cooldown', { kind });
    await reply(interaction, cooldownText(kind, cooldown.until), MessageFlags.Ephemeral);
    return null;
  }
  // Public, as the plan asks: the image is the answer everyone reads.
  await interaction.deferReply();
  return settings;
}

/** `/btq-leaderboard`: the guards and the defer, then `runLeaderboard`. */
export async function handleLeaderboard(
  interaction: ChatInputCommandInteraction,
  ctx: BotContext<BotConfig>,
  deps: ImageDeps,
): Promise<void> {
  await runCommand(interaction, ctx, deps, 'leaderboard');
}

/** `/btq-profile`: the guards and the defer, then `runProfile`. */
export async function handleProfile(
  interaction: ChatInputCommandInteraction,
  ctx: BotContext<BotConfig>,
  deps: ImageDeps,
): Promise<void> {
  await runCommand(interaction, ctx, deps, 'profile');
}

async function runCommand(
  interaction: ImageInteraction,
  ctx: ImageContext,
  deps: ImageDeps,
  kind: CommandKind,
): Promise<void> {
  const settings = await prepareImageCommand(interaction, ctx, deps, kind);
  const guildId = interaction.guildId;
  if (settings === null || guildId === null || ctx.sql === null) return;
  try {
    const base = {
      interaction,
      logger: ctx.logger,
      settings,
      guildId,
      store: deps.store(ctx.sql),
      deps,
    };
    if (kind === 'leaderboard') await runLeaderboard(base);
    else await runProfile(base);
  } catch (err) {
    // A safety net: the steps below never reject on their own, so this is a bug if it runs.
    ctx.logger.error('image failed', { kind, stage: 'build', error: errorName(err) });
    await editPlain(interaction, ctx.logger, kind, UNAVAILABLE_TEXT);
  }
}

/** What both commands need after the guards. */
export interface RunInput {
  interaction: ImageInteraction;
  logger: Logger;
  settings: BotConfig;
  guildId: string;
  store: ActivityReader;
  deps: ImageDeps;
}

/** Reads the totals of the guild for the period. Null after a plain reply when the read fails. */
async function readTotals(
  input: RunInput,
  kind: CommandKind,
  window: PeriodWindow,
): Promise<ActivityTotals[] | null> {
  try {
    return await input.store.loadGuildActivity(input.guildId, window);
  } catch (err) {
    input.logger.error('image failed', { kind, stage: 'data', error: errorName(err) });
    await editPlain(input.interaction, input.logger, kind, UNAVAILABLE_TEXT);
    return null;
  }
}

/** Times `task` in milliseconds, rounded to a whole number for the log. */
async function timed<T>(task: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const started = performance.now();
  const value = await task();
  return { value, ms: Math.round(performance.now() - started) };
}

/** The `/btq-leaderboard` pipeline after the defer. */
export async function runLeaderboard(input: RunInput): Promise<void> {
  const { interaction, logger, settings } = input;
  const kind: CommandKind = 'leaderboard';
  const callerId = interaction.user.id;
  const window = periodWindow(interaction.createdAt, settings.timezone);

  const read = await timed(() => readTotals(input, kind, window));
  if (read.value === null) return;
  const ranked = rankMembers(read.value, settings.rankBy);
  if (ranked.length === 0) {
    logger.info('image empty', { kind });
    await editPlain(interaction, logger, kind, EMPTY_GUILD_TEXT);
    return;
  }

  const ids = drawnUserIds(ranked, callerId);
  const names = await timed(() =>
    resolveNames(guildOf(interaction, logger, kind), ids, NAME_OPTIONS),
  );
  const model: LeaderboardModel = buildLeaderboard(
    ranked,
    settings.rankBy,
    callerId,
    names.value,
    window,
  );

  await deliver({
    kind,
    interaction,
    logger,
    deps: input.deps,
    fileName: 'ranking.png',
    alt: leaderboardAlt(model),
    draw: () => leaderboardTree(model),
    fallback: leaderboardFallback(model),
    log: { rows: model.rows.length, readMs: read.ms, resolveMs: names.ms },
  });
}

/** The `/btq-profile` pipeline after the defer. The member is the option's, or the caller. */
export async function runProfile(input: RunInput): Promise<void> {
  const { interaction, logger, settings } = input;
  const kind: CommandKind = 'profile';
  const window = periodWindow(interaction.createdAt, settings.timezone);
  const targetId = interaction.options.getUser('membro')?.id ?? interaction.user.id;

  const read = await timed(() => readTotals(input, kind, window));
  if (read.value === null) return;
  const ranked = rankMembers(read.value, settings.rankBy);

  const names = await timed(() =>
    resolveNames(guildOf(interaction, logger, kind), [targetId], NAME_OPTIONS),
  );
  const name = names.value.get(targetId) ?? 'MEMBRO';
  const model: ProfileModel | null = buildProfile(ranked, settings.rankBy, targetId, name, window);
  if (model === null) {
    logger.info('image empty', { kind });
    await editPlain(interaction, logger, kind, memberWithoutActivityText(name));
    return;
  }

  await deliver({
    kind,
    interaction,
    logger,
    deps: input.deps,
    fileName: 'perfil.png',
    alt: profileAlt(model),
    draw: () => profileTree(model),
    fallback: profileFallback(model),
    log: { position: model.position, readMs: read.ms, resolveMs: names.ms },
  });
}

interface Delivery {
  kind: CommandKind;
  interaction: ImageInteraction;
  logger: Logger;
  deps: ImageDeps;
  fileName: string;
  alt: string;
  draw: () => { tree: Node; size: Size };
  fallback: EmbedData;
  log: Record<string, unknown>;
}

/** Render through the queue, then the attachment (steps 5 to 8). Never rethrows. */
async function deliver(d: Delivery): Promise<void> {
  const { kind, interaction, logger, deps } = d;
  if (!canAttach(interaction)) {
    await sendFallback(d, 'no-attach-files');
    return;
  }

  let rendered: { result: RenderResult; queueMs: number };
  try {
    const { tree, size } = d.draw();
    const started = performance.now();
    const result = await deps.queue.run(() => deps.render(tree, size));
    const wall = performance.now() - started;
    rendered = {
      result,
      queueMs: Math.max(0, Math.round(wall - result.satoriMs - result.resvgMs)),
    };
  } catch (err) {
    const reason: FallbackReason = err instanceof QueueFullError ? 'queue-full' : 'render-error';
    logger.error('image failed', { kind, stage: 'render', error: errorName(err) });
    await sendFallback(d, reason);
    return;
  }

  const { png, satoriMs, resvgMs } = rendered.result;
  if (png.length > interaction.attachmentSizeLimit) {
    await sendFallback(d, 'too-large');
    return;
  }

  try {
    await interaction.editReply({
      files: [{ attachment: png, name: d.fileName, description: clipAlt(d.alt) }],
      allowedMentions: { parse: [] },
    });
  } catch (err) {
    logger.error('image failed', { kind, stage: 'send', error: errorName(err) });
    await sendFallback(d, 'send-failed');
    return;
  }
  logger.info('image sent', {
    kind,
    ...d.log,
    satoriMs: Math.round(satoriMs),
    resvgMs: Math.round(resvgMs),
    queueMs: rendered.queueMs,
    pngBytes: png.length,
  });
}

/** The text fallback of section 6, with the reason logged by name. Never rethrows. */
async function sendFallback(d: Delivery, reason: FallbackReason): Promise<void> {
  const { kind, interaction, logger } = d;
  logger.warn('image fallback sent', { kind, reason });
  try {
    await interaction.editReply({
      content: fallbackText(kind, reason),
      embeds: [d.fallback],
      allowedMentions: { parse: [] },
    });
  } catch (err) {
    logger.error('fallback failed', { kind, error: errorName(err) });
  }
}
