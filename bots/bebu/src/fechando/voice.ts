/**
 * The real VoicePort, on @discordjs/voice 0.19.2 (D-59). The only place that plays audio. A
 * direct dependency of bebu, the recorded exception to "bots import discord.js only through the
 * SDK": only bebu plays audio. DAVE needs no option here: joinVoiceChannel negotiates it by default.
 *
 * The library is loaded on first use, never at import: it loads the DAVE native binding when it
 * is evaluated, and a missing binding must end a run as failed_voice, not stop the bot at boot.
 */
import { Readable } from 'node:stream';
import type * as VoiceLib from '@discordjs/voice';
import type { Client, Logger } from '@platform/sdk';
import type { VoicePlayRequest, VoicePlayResult, VoicePort } from './routine.js';

/** The library's module namespace, typed through the type-only import above. */
export type VoiceModule = typeof VoiceLib;
/** Resolves the voice library, or null when its dependencies do not load. */
export type VoiceLoader = () => Promise<VoiceModule | null>;

/** How long the connection may take to become Ready before the play fails (R6 risks). */
export const READY_TIMEOUT_MS = 15_000;
/** How often the channel is checked for humans while the clip plays. */
export const EMPTY_POLL_MS = 1_000;
const CAP_EXTRA_MS = 10_000;
const CAP_MAX_MS = 6 * 60_000;

let voiceModule: Promise<VoiceModule | null> | undefined;

/**
 * Loads @discordjs/voice once. A failure is logged by name and resolves null, so the callers
 * decide what it means: a play ends as failed_voice and the startup line reports loaded: false.
 */
export function loadVoice(logger: Logger): Promise<VoiceModule | null> {
  voiceModule ??= import('@discordjs/voice').catch((err: unknown) => {
    logger.error('voice dependencies failed to load', { error: errorName(err) });
    return null;
  });
  return voiceModule;
}

/** The longest a play may last: the clip's length plus 10 s, and never more than 6 minutes. */
export function playCapMs(durationSeconds: number): number {
  return Math.min(durationSeconds * 1000 + CAP_EXTRA_MS, CAP_MAX_MS);
}

/**
 * The startup report: once the library has loaded, its dependency report at debug and one info
 * line saying the voice dependencies loaded; when they did not, the info line says loaded: false.
 */
export async function logVoiceStartup(
  logger: Logger,
  load: VoiceLoader = () => loadVoice(logger),
): Promise<void> {
  const lib = await load();
  if (!lib) {
    logger.info('voice dependencies', { loaded: false });
    return;
  }
  logger.debug('voice dependency report', { report: lib.generateDependencyReport() });
  logger.info('voice dependencies', { loaded: true });
}

function isAborted(signal: AbortSignal): boolean {
  return signal.aborted;
}

function errorName(err: unknown): string {
  return err instanceof Error ? err.name : 'unknown';
}

/** The VoicePort over the gateway client: joins, plays, always leaves. */
export function createDiscordVoicePort(
  client: Client,
  logger: Logger,
  load: VoiceLoader = () => loadVoice(logger),
): VoicePort {
  return {
    async play(request: VoicePlayRequest): Promise<VoicePlayResult> {
      const lib = await load();
      if (!lib) return { outcome: 'failed_voice', errorName: 'VoiceUnavailable' };
      const guild = client.guilds.cache.get(request.guildId);
      if (!guild) return { outcome: 'failed_voice', errorName: 'GuildUnavailable' };
      if (request.signal.aborted) return { outcome: 'stopped_shutdown' };

      let connection: VoiceLib.VoiceConnection | undefined;
      try {
        connection = lib.joinVoiceChannel({
          channelId: request.channelId,
          guildId: request.guildId,
          adapterCreator: guild.voiceAdapterCreator,
          selfDeaf: true,
        });
        // @discordjs/voice emits 'error' with no guard: without a listener a socket error throws
        // out of the gateway callback and takes the process down. Kept until the destroy below.
        connection.on('error', (err: Error) => {
          logger.warn('fechando bar voice error', { guildId: request.guildId, error: err.name });
        });
        const ready = AbortSignal.any([request.signal, AbortSignal.timeout(READY_TIMEOUT_MS)]);
        try {
          await lib.entersState(connection, lib.VoiceConnectionStatus.Ready, ready);
        } catch (err) {
          // Read through a function: the signal changed while we awaited, which the narrowing above cannot see.
          if (isAborted(request.signal)) return { outcome: 'stopped_shutdown' };
          return { outcome: 'failed_voice', errorName: errorName(err) };
        }
        return await playOn(lib, connection, request);
      } catch (err) {
        logger.warn('fechando bar voice failed', {
          guildId: request.guildId,
          error: errorName(err),
        });
        return { outcome: 'failed_voice', errorName: errorName(err) };
      } finally {
        leave(lib, connection, logger, request.guildId);
      }
    },
  };
}

/**
 * Leaves the channel. A connection the gateway already destroyed (a shard disconnect destroys it
 * from the adapter) is skipped, and a destroy that still throws is logged by name: the play's
 * result is never replaced by a leave error.
 */
function leave(
  lib: VoiceModule,
  connection: VoiceLib.VoiceConnection | undefined,
  logger: Logger,
  guildId: string,
): void {
  if (!connection || connection.state.status === lib.VoiceConnectionStatus.Destroyed) return;
  try {
    connection.destroy();
  } catch (err) {
    logger.warn('fechando bar voice leave failed', { guildId, error: errorName(err) });
  }
}

/**
 * Plays the clip on a Ready connection until it ends, the channel empties, the cap passes or
 * the run is aborted. Resolves once, and removes every listener it added.
 */
function playOn(
  lib: VoiceModule,
  connection: VoiceLib.VoiceConnection,
  request: VoicePlayRequest,
): Promise<VoicePlayResult> {
  return new Promise<VoicePlayResult>((resolve) => {
    const player: VoiceLib.AudioPlayer = lib.createAudioPlayer();
    const finish = (result: VoicePlayResult): void => {
      clearInterval(poll);
      clearTimeout(cap);
      request.signal.removeEventListener('abort', onAbort);
      player.removeListener('stateChange', onState);
      player.removeListener('error', onError);
      connection.removeListener('stateChange', onConnection);
      connection.removeListener('error', onConnError);
      player.stop(true);
      resolve(result);
    };
    const onAbort = (): void => {
      finish({ outcome: 'stopped_shutdown' });
    };
    const onError = (error: Error): void => {
      finish({ outcome: 'failed_voice', errorName: error.name });
    };
    const onState = (
      oldState: { status: VoiceLib.AudioPlayerStatus },
      newState: { status: VoiceLib.AudioPlayerStatus },
    ): void => {
      if (
        newState.status === lib.AudioPlayerStatus.Idle &&
        oldState.status !== lib.AudioPlayerStatus.Idle
      ) {
        finish({ outcome: 'played' });
      }
    };
    const onConnError = (error: Error): void => {
      finish({ outcome: 'failed_voice', errorName: error.name });
    };
    const onConnection = (
      _oldState: { status: VoiceLib.VoiceConnectionStatus },
      newState: { status: VoiceLib.VoiceConnectionStatus },
    ): void => {
      if (newState.status === lib.VoiceConnectionStatus.Destroyed) {
        finish({ outcome: 'failed_voice', errorName: 'VoiceConnectionDestroyed' });
      }
    };

    const poll = setInterval(() => {
      if (!request.hasHumans()) finish({ outcome: 'stopped_empty_channel' });
    }, EMPTY_POLL_MS);
    const cap = setTimeout(() => {
      finish({ outcome: 'stopped_cap' });
    }, playCapMs(request.durationSeconds));
    request.signal.addEventListener('abort', onAbort);
    if (isAborted(request.signal)) {
      onAbort();
      return;
    }
    player.on('stateChange', onState);
    player.on('error', onError);
    connection.on('stateChange', onConnection);
    connection.on('error', onConnError);

    // A synchronous throw here must still clear the poll and the cap through finish().
    try {
      connection.subscribe(player);
      // The bytes are already Ogg Opus (D-57): no inline volume and no encoder.
      player.play(
        lib.createAudioResource(Readable.from(request.audio), {
          inputType: lib.StreamType.OggOpus,
        }),
      );
    } catch (error) {
      finish({
        outcome: 'failed_voice',
        errorName: error instanceof Error ? error.name : 'Error',
      });
    }
  });
}
