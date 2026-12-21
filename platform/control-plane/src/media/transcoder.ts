/**
 * Converts an uploaded audio file to Ogg Opus (D-57). Three implementations share
 * one contract: the Docker one runs the platform/transcoder image as a short-lived
 * container; the local one runs ffmpeg from PATH; the passthrough one accepts only
 * Ogg Opus already and exists so the dev stack works without ffmpeg.
 */
import { accessSync, constants } from 'node:fs';
import { delimiter, join } from 'node:path';
import { spawn } from 'node:child_process';
import { OutputLimitError, type DockerClient } from '../docker/client.js';
import type { Logger } from '../logger.js';
import { MEDIA_MAX_SECONDS, readOggOpus } from './media.js';

export interface TranscodeResult {
  /** Ogg Opus. */
  bytes: Buffer;
  durationSeconds: number;
}

export type TranscodeErrorCode = 'invalid' | 'too_long' | 'unavailable' | 'timeout';

/** A conversion that did not produce a clip. The code decides the HTTP answer. */
export class TranscodeError extends Error {
  override readonly name = 'TranscodeError';
  constructor(
    readonly code: TranscodeErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export interface Transcoder {
  /** Converts one audio file. Rejects with TranscodeError { code: 'invalid' | 'too_long' | 'unavailable' | 'timeout' }. */
  transcode(input: Buffer, signal?: AbortSignal): Promise<TranscodeResult>;
}

/**
 * The ffmpeg arguments, identical in every implementation. The image's entrypoint is
 * ffmpeg, so these are its whole command line. `-t 301` bounds the work; the parsed
 * duration decides the five-minute rule.
 */
export const FFMPEG_ARGS: readonly string[] = [
  '-hide_banner',
  '-loglevel',
  'error',
  '-i',
  'pipe:0',
  '-map',
  '0:a:0',
  '-vn',
  '-sn',
  '-dn',
  '-map_metadata',
  '-1',
  '-t',
  '301',
  '-af',
  'loudnorm=I=-16:TP=-1.5:LRA=11',
  '-ar',
  '48000',
  '-ac',
  '2',
  '-c:a',
  'libopus',
  '-b:a',
  '96k',
  '-application',
  'audio',
  '-fflags',
  '+bitexact',
  '-flags:a',
  '+bitexact',
  '-f',
  'ogg',
  'pipe:1',
];

export const TRANSCODE_TIMEOUT_MS = 30_000;
/** Output beyond this is not a clip the control plane could have made. */
export const TRANSCODE_STDOUT_LIMIT = 16 * 1024 * 1024;
/** Diagnostics only: stderr is kept to this many bytes and never shown to a user. */
export const TRANSCODE_STDERR_LIMIT = 64 * 1024;
/** Conversions waiting behind the one running. A request past this is unavailable. */
export const TRANSCODE_MAX_WAITING = 4;
/** The label on every transcoder container, so a crash mid-upload leaves nothing behind. */
export const TRANSCODER_LABEL = 'platform.transcoder';

/** The shared rule for a conversion's output: Ogg Opus, and at most five minutes. */
function finishConversion(bytes: Buffer): TranscodeResult {
  const info = readOggOpus(bytes);
  if (!info) throw new TranscodeError('invalid', 'the converted file is not Ogg Opus');
  if (info.durationSeconds > MEDIA_MAX_SECONDS) {
    throw new TranscodeError('too_long', `the clip is longer than ${String(MEDIA_MAX_SECONDS)} s`);
  }
  return { bytes, durationSeconds: info.durationSeconds };
}

/**
 * One conversion at a time. A request that finds the running one and
 * TRANSCODE_MAX_WAITING others already waiting is refused as unavailable at once.
 */
export class TranscodeQueue {
  private busy = false;
  private readonly waiting: (() => void)[] = [];

  constructor(private readonly maxWaiting = TRANSCODE_MAX_WAITING) {}

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.busy) {
      if (this.waiting.length >= this.maxWaiting) {
        throw new TranscodeError('unavailable', 'the transcoder is busy');
      }
      await new Promise<void>((resolve) => {
        this.waiting.push(resolve);
      });
    } else {
      this.busy = true;
    }
    try {
      return await task();
    } finally {
      // Hand the slot straight to the next waiter; busy stays true for it.
      const next = this.waiting.shift();
      if (next) next();
      else this.busy = false;
    }
  }
}

/** The Engine create body for one conversion: no network, read-only root, least privilege (D-57). */
export function transcoderContainerBody(image: string): Record<string, unknown> {
  return {
    Image: image,
    Cmd: [...FFMPEG_ARGS],
    User: '65534:65534',
    AttachStdin: true,
    AttachStdout: true,
    AttachStderr: true,
    OpenStdin: true,
    StdinOnce: true,
    Tty: false,
    NetworkDisabled: true,
    Labels: { [TRANSCODER_LABEL]: '1' },
    HostConfig: {
      NetworkMode: 'none',
      ReadonlyRootfs: true,
      Memory: 268_435_456,
      MemorySwap: 268_435_456,
      NanoCpus: 1_000_000_000,
      PidsLimit: 64,
      CapDrop: ['ALL'],
      SecurityOpt: ['no-new-privileges'],
      AutoRemove: false,
      Tmpfs: { '/tmp': 'size=16m' },
    },
  };
}

export interface DockerTranscoderOptions {
  docker: DockerClient;
  image: string;
  logger: Logger;
  timeoutMs?: number;
  queue?: TranscodeQueue;
}

/** Runs the transcoder image as a one-shot container per conversion (D-57). */
export class DockerTranscoder implements Transcoder {
  private readonly queue: TranscodeQueue;
  private readonly timeoutMs: number;

  constructor(private readonly options: DockerTranscoderOptions) {
    this.queue = options.queue ?? new TranscodeQueue();
    this.timeoutMs = options.timeoutMs ?? TRANSCODE_TIMEOUT_MS;
  }

  transcode(input: Buffer, signal?: AbortSignal): Promise<TranscodeResult> {
    return this.queue.run(() => this.convert(input, signal));
  }

  private async convert(input: Buffer, signal?: AbortSignal): Promise<TranscodeResult> {
    const { docker, logger } = this.options;
    let id: string;
    try {
      id = await docker.createContainer(transcoderContainerBody(this.options.image));
    } catch (err) {
      // A missing image answers 404 here; any other failure means Docker cannot run it now.
      logger.warn('transcoder container not created', { err });
      throw new TranscodeError('unavailable', 'the transcoder container could not be created');
    }

    // One controller covers the attach, the wait and the timeout, so all three stop together.
    // The timeout is the abort reason, so the catch can tell it from a cancel.
    const stop = new AbortController();
    const timeout = new TranscodeError('timeout', 'the conversion took longer than 30 s');
    const timer = setTimeout(() => {
      stop.abort(timeout);
    }, this.timeoutMs);
    const cancel = (): void => {
      stop.abort();
    };
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      const { stdout, stderr } = await docker.attachAndStart(id, input, {
        stdoutLimit: TRANSCODE_STDOUT_LIMIT,
        stderrLimit: TRANSCODE_STDERR_LIMIT,
        signal: stop.signal,
      });
      const exitCode = await docker.waitContainer(id, stop.signal);
      if (exitCode !== 0) {
        // stderr holds ffmpeg's diagnostics, never file bytes, so it is safe to log.
        logger.warn('transcoder exited with an error', { exitCode, detail: stderr });
        throw new TranscodeError('invalid', `ffmpeg exited with ${String(exitCode)}`);
      }
      return finishConversion(stdout);
    } catch (err) {
      if (err instanceof TranscodeError) throw err;
      if (stop.signal.reason === timeout) throw timeout;
      if (signal?.aborted === true) {
        throw new TranscodeError('unavailable', 'the conversion was cancelled');
      }
      if (err instanceof OutputLimitError) throw new TranscodeError('invalid', err.message);
      logger.warn('transcoder container failed', { err });
      throw new TranscodeError('unavailable', 'the transcoder container failed');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      if (stop.signal.aborted) {
        await docker.killContainer(id).catch((err: unknown) => {
          logger.warn('transcoder kill failed', { err });
        });
      }
      await docker.removeContainer(id).catch((err: unknown) => {
        logger.warn('transcoder container not removed', { err });
      });
    }
  }
}

export interface LocalFfmpegOptions {
  logger: Logger;
  timeoutMs?: number;
  queue?: TranscodeQueue;
}

/** Runs ffmpeg from PATH with the same arguments and limits as the image (dev and tests). */
export class LocalFfmpegTranscoder implements Transcoder {
  private readonly queue: TranscodeQueue;
  private readonly timeoutMs: number;

  constructor(private readonly options: LocalFfmpegOptions) {
    this.queue = options.queue ?? new TranscodeQueue();
    this.timeoutMs = options.timeoutMs ?? TRANSCODE_TIMEOUT_MS;
  }

  transcode(input: Buffer, signal?: AbortSignal): Promise<TranscodeResult> {
    return this.queue.run(() => this.convert(input, signal));
  }

  private convert(input: Buffer, signal?: AbortSignal): Promise<TranscodeResult> {
    return new Promise((resolve, reject) => {
      const child = spawn('ffmpeg', FFMPEG_ARGS, { stdio: ['pipe', 'pipe', 'pipe'] });
      const out: Buffer[] = [];
      let outBytes = 0;
      let errBytes = 0;
      const err: Buffer[] = [];
      let settled = false;
      let timedOut = false;
      let overflow = false;
      const finish = (fn: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
        fn();
      };
      const kill = (): void => {
        child.kill('SIGKILL');
      };
      const timer = setTimeout(() => {
        timedOut = true;
        kill();
      }, this.timeoutMs);
      const cancel = (): void => {
        kill();
      };
      signal?.addEventListener('abort', cancel, { once: true });

      child.on('error', (cause: NodeJS.ErrnoException) => {
        finish(() => {
          reject(
            new TranscodeError(
              'unavailable',
              cause.code === 'ENOENT' ? 'ffmpeg is not on PATH' : 'ffmpeg could not start',
            ),
          );
        });
      });
      // A process that exits early closes its stdin; writing to it then is not an error we act on.
      child.stdin.on('error', () => undefined);
      child.stdin.end(input);
      child.stdout.on('data', (chunk: Buffer) => {
        outBytes += chunk.length;
        if (outBytes > TRANSCODE_STDOUT_LIMIT) {
          overflow = true;
          kill();
          return;
        }
        out.push(chunk);
      });
      child.stderr.on('data', (chunk: Buffer) => {
        if (errBytes < TRANSCODE_STDERR_LIMIT) err.push(chunk);
        errBytes += chunk.length;
      });
      child.on('close', (code) => {
        finish(() => {
          if (timedOut)
            reject(new TranscodeError('timeout', 'the conversion took longer than 30 s'));
          else if (signal?.aborted)
            reject(new TranscodeError('unavailable', 'the conversion was cancelled'));
          else if (overflow)
            reject(new TranscodeError('invalid', 'transcoder output is too large'));
          else if (code !== 0) {
            const detail = Buffer.concat(err).subarray(0, TRANSCODE_STDERR_LIMIT).toString('utf8');
            this.options.logger.warn('ffmpeg exited with an error', { exitCode: code, detail });
            reject(new TranscodeError('invalid', `ffmpeg exited with ${String(code)}`));
          } else {
            try {
              resolve(finishConversion(Buffer.concat(out)));
            } catch (cause) {
              reject(cause instanceof Error ? cause : new Error(String(cause)));
            }
          }
        });
      });
    });
  }
}

/**
 * Accepts only Ogg Opus, which it returns unchanged (dev stack without ffmpeg). Anything
 * else is unavailable, since this implementation cannot convert it.
 */
export class OpusPassthroughTranscoder implements Transcoder {
  // eslint-disable-next-line @typescript-eslint/require-await -- the contract is async; this one has no I/O
  async transcode(input: Buffer): Promise<TranscodeResult> {
    if (!readOggOpus(input)) {
      throw new TranscodeError(
        'unavailable',
        'no transcoder is configured; only Ogg Opus can be uploaded here',
      );
    }
    return finishConversion(input);
  }
}

/** Whether an executable named `command` is on PATH. */
export function onPath(command: string, pathValue = process.env['PATH'] ?? ''): boolean {
  return pathValue
    .split(delimiter)
    .filter((dir) => dir.length > 0)
    .some((dir) => {
      try {
        accessSync(join(dir, command), constants.X_OK);
        return true;
      } catch {
        return false;
      }
    });
}

export type TranscoderKind = 'docker' | 'ffmpeg' | 'passthrough';

export interface SelectTranscoderOptions {
  /** TRANSCODER_IMAGE; set means the Docker transcoder. */
  image: string | null;
  docker: DockerClient;
  logger: Logger;
  ffmpegAvailable: boolean;
}

/** Chooses the implementation from the environment and logs which one (D-57). */
export function selectTranscoder(options: SelectTranscoderOptions): {
  kind: TranscoderKind;
  transcoder: Transcoder;
} {
  const { image, docker, logger, ffmpegAvailable } = options;
  let kind: TranscoderKind;
  let transcoder: Transcoder;
  if (image !== null) {
    kind = 'docker';
    transcoder = new DockerTranscoder({ docker, image, logger });
  } else if (ffmpegAvailable) {
    kind = 'ffmpeg';
    transcoder = new LocalFfmpegTranscoder({ logger });
  } else {
    kind = 'passthrough';
    transcoder = new OpusPassthroughTranscoder();
  }
  logger.info('audio transcoder selected', { transcoder: kind, image });
  return { kind, transcoder };
}

/** Removes transcoder containers left behind by a crash mid-upload (D-57). Never throws. */
export async function removeLeftoverTranscoders(
  docker: DockerClient,
  logger: Logger,
): Promise<void> {
  try {
    const removed = await docker.removeContainersWithLabel(TRANSCODER_LABEL);
    if (removed > 0) logger.info('removed leftover transcoder containers', { removed });
  } catch (err) {
    logger.warn('could not remove leftover transcoder containers', { err });
  }
}
