/**
 * The Fechando Bar routine (docs/18-bebu-fechando-bar-plan.md, "The routine", R1, R8, R13).
 * It decides, in order, what one run does: the settings, the guild snapshot, the channel, the
 * clip, the fetch, the play, the record. Every side effect comes in through FechandoDeps, so the
 * tests drive it with fakes: no Discord, no Postgres, no network, and no real clock.
 */
import type { ConfigSnapshot, Logger } from '@platform/sdk';
import type { BotConfig } from '../config.generated.js';
import { chooseChannel, humansIn, type GuildSnapshot } from './choose.js';
import { orderCandidates, type FechandoClip } from './clips.js';
import { oggOpusDuration } from './ogg.js';
import { dueDates, localDate } from './schedule.js';
import type { ActivityStore } from '../store.js';
import type { FechandoOutcome } from '../types.js';

export type RunMode = 'scheduled' | 'test';

/** One run: scheduled for a local date, or a test run for the date it happens on. */
export interface RunRequest {
  mode: RunMode;
  /** Local date (YYYY-MM-DD, the guild's timezone) the run is for. Clip rules match this date. */
  date: string;
}

/** The settings a run reads, fresh at its start (scenario 11). */
export type FechandoSettings = Pick<
  BotConfig,
  'fechandoBarWatched' | 'fechandoBarClips' | 'fechandoBarSelection'
>;

/** What the voice port is asked to play. */
export interface VoicePlayRequest {
  guildId: string;
  channelId: string;
  /** Ogg Opus bytes, played as they are (D-57). */
  audio: Buffer;
  durationSeconds: number;
  signal: AbortSignal;
  /** Asked every second while the clip plays. False ends the play. */
  hasHumans(): boolean;
}

export type VoicePlayOutcome =
  'played' | 'stopped_empty_channel' | 'stopped_cap' | 'stopped_shutdown' | 'failed_voice';

export interface VoicePlayResult {
  outcome: VoicePlayOutcome;
  /** The error's name, when the outcome is failed_voice. Never the message. */
  errorName?: string;
}

/** The voice connection, behind a port so the routine runs without Discord. voice.ts is the real one. */
export interface VoicePort {
  play(request: VoicePlayRequest): Promise<VoicePlayResult>;
}

export interface FechandoDeps {
  settings(guildId: string): FechandoSettings;
  /** The guild as the gateway cache has it now, or undefined when the guild is not cached. */
  snapshot(guildId: string): GuildSnapshot | undefined;
  store: Pick<ActivityStore, 'recordOutcome'>;
  /** Fetches a clip's bytes from the platform, rejecting on any failure (the SDK's media.fetch). */
  fetchMedia(url: string, signal: AbortSignal): Promise<Buffer>;
  voice: VoicePort;
  now(): Date;
  random: () => number;
  logger: Logger;
}

/** The guilds whose run is active now. One run per guild, in this process. */
const active = new Set<string>();

const EMPTY_SNAPSHOT: GuildSnapshot = { channels: [], botVoiceChannelId: null };

function errorName(err: unknown): string {
  return err instanceof Error ? err.name : 'unknown';
}

/** Outcome of the steps before the record, with what the log and the record need. */
interface Attempt {
  outcome: FechandoOutcome;
  channelId?: string;
  clipName?: string;
  errorName?: string;
  reason?: string;
}

/**
 * Runs one Fechando Bar run for a guild and records how it ended. Never rejects: every
 * failure is an outcome. A test run that finds the guild busy writes nothing (R1).
 */
export async function runFechandoBar(
  deps: FechandoDeps,
  guildId: string,
  request: RunRequest,
  signal: AbortSignal = new AbortController().signal,
): Promise<FechandoOutcome> {
  const started = deps.now().getTime();
  if (active.has(guildId)) {
    report(deps, guildId, request, { outcome: 'skipped_busy' }, started);
    return 'skipped_busy';
  }
  active.add(guildId);
  try {
    const attempt = await attemptRun(deps, guildId, request, signal);
    report(deps, guildId, request, attempt, started);
    return attempt.outcome;
  } finally {
    active.delete(guildId);
  }
}

async function attemptRun(
  deps: FechandoDeps,
  guildId: string,
  request: RunRequest,
  signal: AbortSignal,
): Promise<Attempt> {
  const settings = deps.settings(guildId);
  if (settings.fechandoBarWatched.length === 0) {
    return { outcome: 'skipped_no_watched_configured' };
  }
  const snapshot = deps.snapshot(guildId);
  if (!snapshot) return { outcome: 'skipped_no_watched_in_voice', reason: 'guild_not_cached' };
  // bebu plays nothing else, and the guild lock rules out a live run, so a voice presence here is a
  // leftover (a leave lost while the gateway was down). Joining moves bebu, and the run leaves at the end.
  if (snapshot.botVoiceChannelId !== null) {
    deps.logger.info('fechando bar stale voice presence', { guildId });
  }

  const choice = chooseChannel(snapshot, new Set(settings.fechandoBarWatched));
  if ('skip' in choice) return { outcome: 'skipped_no_watched_in_voice' };
  const { channelId } = choice;

  const candidates = orderCandidates(
    settings.fechandoBarClips,
    settings.fechandoBarSelection,
    request.date,
    deps.random,
  );
  if (candidates.length === 0) return { outcome: 'skipped_no_audio', channelId };

  const found = await firstPlayable(deps, guildId, candidates, signal);
  if (!found) {
    return signal.aborted
      ? { outcome: 'stopped_shutdown', channelId }
      : { outcome: 'failed_clip_missing', channelId };
  }
  if (signal.aborted) return { outcome: 'stopped_shutdown', channelId, clipName: found.clip.name };

  let result: VoicePlayResult;
  try {
    result = await deps.voice.play({
      guildId,
      channelId,
      audio: found.audio,
      durationSeconds: found.durationSeconds,
      signal,
      hasHumans: () => humansIn(deps.snapshot(guildId) ?? EMPTY_SNAPSHOT, channelId) > 0,
    });
  } catch (err) {
    // A port that rejects is a port bug, not a crash: the run still gets its log line and its row.
    return {
      outcome: 'failed_voice',
      channelId,
      clipName: found.clip.name,
      errorName: errorName(err),
    };
  }
  const attempt: Attempt = { outcome: result.outcome, channelId, clipName: found.clip.name };
  if (result.errorName !== undefined) attempt.errorName = result.errorName;
  return attempt;
}

/**
 * The first candidate whose bytes arrive and parse as Ogg Opus (R13). A clip that is gone or
 * unreadable is logged by name and skipped; the next candidate is tried.
 */
async function firstPlayable(
  deps: FechandoDeps,
  guildId: string,
  candidates: readonly FechandoClip[],
  signal: AbortSignal,
): Promise<{ clip: FechandoClip; audio: Buffer; durationSeconds: number } | undefined> {
  for (const clip of candidates) {
    if (signal.aborted) return undefined;
    try {
      const audio = await deps.fetchMedia(clip.audio, signal);
      const durationSeconds = oggOpusDuration(audio);
      if (durationSeconds !== null) return { clip, audio, durationSeconds };
      deps.logger.warn('fechando bar clip unreadable', { guildId, clip: clip.name });
    } catch (err) {
      deps.logger.warn('fechando bar clip unavailable', {
        guildId,
        clip: clip.name,
        error: errorName(err),
      });
    }
  }
  return undefined;
}

/**
 * The run's log line and its record. A test run that was busy writes nothing (R1). A store
 * failure is logged by name and never thrown, so the run ends as it ended.
 */
function report(
  deps: FechandoDeps,
  guildId: string,
  request: RunRequest,
  attempt: Attempt,
  started: number,
): void {
  const fields: Record<string, unknown> = {
    guildId,
    mode: request.mode,
    date: request.date,
    outcome: attempt.outcome,
    durationMs: deps.now().getTime() - started,
  };
  if (attempt.channelId !== undefined) fields['channelId'] = attempt.channelId;
  if (attempt.clipName !== undefined) fields['clip'] = attempt.clipName;
  if (attempt.reason !== undefined) fields['reason'] = attempt.reason;
  if (attempt.errorName !== undefined) fields['error'] = attempt.errorName;
  deps.logger.info('fechando bar run', fields);

  if (request.mode === 'test' && attempt.outcome === 'skipped_busy') return;
  deps.store
    .recordOutcome(guildId, {
      at: deps.now(),
      outcome: attempt.outcome,
      clipName: attempt.clipName ?? null,
    })
    .catch((err: unknown) => {
      deps.logger.error('fechando bar record failed', { guildId, error: errorName(err) });
    });
}

// ------------------------------------------------------------------ scheduling

/** The settings the due check reads. */
export type DueSettings = Pick<
  BotConfig,
  'fechandoBarEnabled' | 'fechandoBarTime' | 'fechandoBarWatched' | 'timezone'
>;

export interface DueDeps {
  guildIds(): readonly string[];
  settings(guildId: string): DueSettings;
  /** Claims a scheduled date for one guild. True means this caller owns the run. */
  claim(guildId: string, date: string): Promise<boolean>;
  start(guildId: string, request: RunRequest): void;
  now(): Date;
  logger: Logger;
}

/**
 * The 30 s job's body: for each guild with the switch on and a watched list, starts a
 * scheduled run for each due date that this call claims. A claim is made before the run
 * starts, so a restart or a second tick never plays the same date twice (R8, D-59).
 */
export async function startDueRuns(deps: DueDeps): Promise<string[]> {
  const now = deps.now();
  const started: string[] = [];
  for (const guildId of deps.guildIds()) {
    const settings = deps.settings(guildId);
    if (!settings.fechandoBarEnabled || settings.fechandoBarWatched.length === 0) continue;
    for (const date of dueDates(now, settings.fechandoBarTime, settings.timezone)) {
      try {
        if (!(await deps.claim(guildId, date))) continue;
      } catch (err) {
        deps.logger.error('fechando bar claim failed', { guildId, error: errorName(err) });
        continue;
      }
      deps.start(guildId, { mode: 'scheduled', date });
      started.push(`${guildId}:${date}`);
    }
  }
  return started;
}

/** The test-run value of one guild as a config document resolves it (R1): its override, else the global value. */
export function testRunOf(snapshot: ConfigSnapshot<BotConfig>, guildId: string): number {
  return snapshot.guilds[guildId]?.fechandoBarTestRun ?? snapshot.global.fechandoBarTestRun;
}

/**
 * The guilds whose resolved test-run value differs between two documents. Only a live push
 * calls onConfigChange, so startup never reaches this (the SDK applies the startup document
 * before it registers the listener). A guild whose value stays the same never fires.
 *
 * A previous document with version null is the schema defaults: the startup fetch failed and no
 * push has been applied yet. The first push after that is the control plane catching up (it
 * pushes what the bots missed), not a change, so nothing fires for it (R1).
 */
export function testRunChanges(
  previous: ConfigSnapshot<BotConfig>,
  next: ConfigSnapshot<BotConfig>,
  guildIds: readonly string[],
): string[] {
  if (previous.version === null) return [];
  return guildIds.filter((guildId) => testRunOf(previous, guildId) !== testRunOf(next, guildId));
}

/** What a test run needs from the bot: the guild's timezone, the clock and the start. */
export interface TestRunDeps {
  timezone(guildId: string): string;
  now(): Date;
  start(guildId: string, request: RunRequest): void;
}

/**
 * The onConfigChange body: starts one test run for each guild whose test-run value changed, for
 * the date it is on in that guild's timezone. Returns the guilds it started.
 */
export function startTestRuns(
  previous: ConfigSnapshot<BotConfig>,
  next: ConfigSnapshot<BotConfig>,
  guildIds: readonly string[],
  deps: TestRunDeps,
): string[] {
  const changed = testRunChanges(previous, next, guildIds);
  for (const guildId of changed) {
    const date = localDate(deps.now(), deps.timezone(guildId));
    deps.start(guildId, { mode: 'test', date });
  }
  return changed;
}

// ----------------------------------------------------------------- run tracking

export interface RunSet {
  /** Starts a task detached and tracked. The task receives the signal that abortAll fires. */
  start(task: (signal: AbortSignal) => Promise<unknown>): void;
  /** Fires the signal of every running task. */
  abortAll(): void;
  /** Resolves true when every tracked task has settled, false when `timeoutMs` passes first. */
  settle(timeoutMs: number): Promise<boolean>;
}

/** The runs in flight, so shutdown can abort them and wait a bounded time (the onShutdown hook). */
export function createRunSet(): RunSet {
  const controllers = new Set<AbortController>();
  const tasks = new Set<Promise<unknown>>();
  return {
    start(task) {
      const controller = new AbortController();
      controllers.add(controller);
      const running: Promise<unknown> = task(controller.signal)
        .catch(() => undefined)
        .finally(() => {
          controllers.delete(controller);
          tasks.delete(running);
        });
      tasks.add(running);
    },
    abortAll() {
      for (const controller of controllers) controller.abort();
    },
    async settle(timeoutMs) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<false>((resolve) => {
        timer = setTimeout(() => {
          resolve(false);
        }, timeoutMs);
      });
      const done = Promise.allSettled([...tasks]).then(() => true as const);
      try {
        return await Promise.race([done, timeout]);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
