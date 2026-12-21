import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SocketDockerClient } from '../docker/client.js';
import { FakeDockerEngine } from '../docker/fake-engine.js';
import { FakeDockerClient } from '../docker/fake.js';
import { memoryLogger, type Logger } from '../logger.js';
import { oggOpus } from './ogg-test-helpers.js';
import {
  DockerTranscoder,
  FFMPEG_ARGS,
  LocalFfmpegTranscoder,
  OpusPassthroughTranscoder,
  TRANSCODE_STDOUT_LIMIT,
  TRANSCODER_LABEL,
  TranscodeError,
  TranscodeQueue,
  onPath,
  removeLeftoverTranscoders,
  selectTranscoder,
  transcoderContainerBody,
  type TranscodeErrorCode,
} from './transcoder.js';

const fixture = (name: string): Buffer =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
const MP3 = fixture('sine-1s.mp3');
const OPUS = fixture('sine-1s-opus.ogg');
const IMAGE = 'localhost/platform-transcoder:test';

/** Rejects with the TranscodeError code, or resolves to undefined when none was thrown. */
async function codeOf(promise: Promise<unknown>): Promise<TranscodeErrorCode | 'resolved'> {
  try {
    await promise;
    return 'resolved';
  } catch (err) {
    if (err instanceof TranscodeError) return err.code;
    throw err;
  }
}

describe('TranscodeQueue', () => {
  it('runs one task at a time, in arrival order', async () => {
    const queue = new TranscodeQueue(4);
    const order: string[] = [];
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = queue.run(async () => {
      order.push('first start');
      await gate;
      order.push('first end');
      return 1;
    });
    const second = queue.run(() => {
      order.push('second');
      return Promise.resolve(2);
    });
    release();
    expect(await Promise.all([first, second])).toEqual([1, 2]);
    expect(order).toEqual(['first start', 'first end', 'second']);
  });

  it('refuses the request past four waiting, at once, as unavailable', async () => {
    const queue = new TranscodeQueue(4);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const running = [0, 1, 2, 3, 4].map(() => queue.run(() => gate));
    await expect(queue.run(() => Promise.resolve(0))).rejects.toMatchObject({
      code: 'unavailable',
    });
    release();
    await expect(Promise.all(running)).resolves.toHaveLength(5);
    // The slot is free again once the queue drains.
    await expect(queue.run(() => Promise.resolve('again'))).resolves.toBe('again');
  });
});

describe('OpusPassthroughTranscoder', () => {
  it('returns Ogg Opus unchanged with its duration', async () => {
    const out = await new OpusPassthroughTranscoder().transcode(OPUS);
    expect(out.bytes.equals(OPUS)).toBe(true);
    expect(out.durationSeconds).toBeCloseTo(1, 1);
  });

  it('answers unavailable for anything it cannot pass through', async () => {
    const t = new OpusPassthroughTranscoder();
    expect(await codeOf(t.transcode(MP3))).toBe('unavailable');
    expect(await codeOf(t.transcode(fixture('sine-1s-vorbis.ogg')))).toBe('unavailable');
  });

  it('applies the five-minute rule to Ogg Opus it passes', async () => {
    const long = oggOpus(BigInt(301 * 48_000 + 312));
    expect(await codeOf(new OpusPassthroughTranscoder().transcode(long))).toBe('too_long');
  });
});

describe('transcoderContainerBody', () => {
  it('names the fixed command and the hardening of D-57', () => {
    const body = transcoderContainerBody(IMAGE);
    expect(body).toMatchObject({
      Image: IMAGE,
      Cmd: FFMPEG_ARGS,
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
    });
  });

  it('keeps the ffmpeg arguments of the plan exactly', () => {
    expect(FFMPEG_ARGS.join(' ')).toBe(
      '-hide_banner -loglevel error -i pipe:0 -map 0:a:0 -vn -sn -dn -map_metadata -1 -t 301 -af loudnorm=I=-16:TP=-1.5:LRA=11 -ar 48000 -ac 2 -c:a libopus -b:a 96k -application audio -fflags +bitexact -flags:a +bitexact -f ogg pipe:1',
    );
  });
});

describe('DockerTranscoder against a fake Docker Engine', () => {
  let engine: FakeDockerEngine;
  let docker: SocketDockerClient;

  beforeEach(async () => {
    engine = await FakeDockerEngine.start();
    docker = new SocketDockerClient(engine.socketPath);
  });

  afterEach(async () => {
    await engine.close();
  });

  function transcoder(
    options: { timeoutMs?: number; queue?: TranscodeQueue; logger?: Logger } = {},
  ): DockerTranscoder {
    return new DockerTranscoder({
      docker,
      image: IMAGE,
      logger: memoryLogger().logger,
      ...options,
    });
  }

  it('creates the hardened container, streams the input and returns the Ogg Opus output', async () => {
    engine.scenario = { stdout: OPUS, exitCode: 0 };
    const out = await transcoder().transcode(MP3);

    expect(out.bytes.equals(OPUS)).toBe(true);
    expect(out.durationSeconds).toBeCloseTo(1, 1);
    expect(engine.inputs).toHaveLength(1);
    expect(engine.inputs[0]?.equals(MP3)).toBe(true);

    expect(engine.created).toHaveLength(1);
    const body = engine.created[0] ?? {};
    expect(body['Cmd']).toEqual(FFMPEG_ARGS);
    expect(body['Image']).toBe(IMAGE);
    expect(body['User']).toBe('65534:65534');
    expect(body['NetworkDisabled']).toBe(true);
    expect(body['Labels']).toEqual({ [TRANSCODER_LABEL]: '1' });
    expect(body['HostConfig']).toMatchObject({
      NetworkMode: 'none',
      ReadonlyRootfs: true,
      Memory: 268_435_456,
      PidsLimit: 64,
      CapDrop: ['ALL'],
    });
    // The container is removed in the finally, whatever happened.
    expect(engine.removedIds).toEqual([engine.createdIds()[0]]);
  });

  it('answers invalid when ffmpeg exits non-zero, logs its stderr, and still removes the container', async () => {
    engine.scenario = { stdout: Buffer.alloc(0), stderr: 'Invalid data found', exitCode: 183 };
    const log = memoryLogger();
    expect(await codeOf(transcoder({ logger: log.logger }).transcode(MP3))).toBe('invalid');
    const warn = log.lines.find((line) => line['msg'] === 'transcoder exited with an error');
    expect(warn).toMatchObject({ exitCode: 183 });
    expect(String(warn?.['detail'])).toContain('Invalid data found');
    expect(engine.removedIds).toHaveLength(1);
    expect(engine.killedIds).toHaveLength(0);
  });

  // ffmpeg stops reading stdin at its five-minute cut, or at a file it rejects, while the
  // control plane is still writing a large upload. Docker then drops the socket.
  const LARGE_INPUT = Buffer.concat([MP3, Buffer.alloc(4 * 1024 * 1024, 0x55)]);

  it('answers too_long when ffmpeg stops early after a clip past five minutes, and removes the container', async () => {
    engine.scenario = {
      stdout: oggOpus(BigInt(301 * 48_000 + 312)),
      exitCode: 0,
      closeEarly: true,
    };
    expect(await codeOf(transcoder().transcode(LARGE_INPUT))).toBe('too_long');
    expect(engine.createdIds()).toHaveLength(1);
    expect(engine.removedIds).toEqual(engine.createdIds());
  });

  it('answers invalid when ffmpeg rejects a large file early, and removes the container', async () => {
    engine.scenario = {
      stdout: Buffer.alloc(0),
      stderr: 'Invalid data',
      exitCode: 183,
      closeEarly: true,
    };
    expect(await codeOf(transcoder().transcode(LARGE_INPUT))).toBe('invalid');
    expect(engine.createdIds()).toHaveLength(1);
    expect(engine.removedIds).toEqual(engine.createdIds());
  });

  it('answers invalid for output that is not Ogg Opus', async () => {
    engine.scenario = { stdout: Buffer.from('not ogg at all'), exitCode: 0 };
    expect(await codeOf(transcoder().transcode(MP3))).toBe('invalid');
  });

  it('answers too_long for a clip over five minutes', async () => {
    engine.scenario = { stdout: oggOpus(BigInt(301 * 48_000 + 312)), exitCode: 0 };
    expect(await codeOf(transcoder().transcode(MP3))).toBe('too_long');
  });

  it('answers invalid for output over 16 MiB', async () => {
    engine.scenario = { stdout: Buffer.alloc(TRANSCODE_STDOUT_LIMIT + 1), exitCode: 0 };
    expect(await codeOf(transcoder().transcode(MP3))).toBe('invalid');
    expect(engine.removedIds).toHaveLength(1);
  });

  it('answers unavailable when the image is missing (404 on create)', async () => {
    engine.missingImages.add(IMAGE);
    expect(await codeOf(transcoder().transcode(MP3))).toBe('unavailable');
    expect(engine.created).toHaveLength(0);
  });

  it('times out, kills and removes the container, and answers timeout', async () => {
    engine.scenario = { stdout: Buffer.alloc(0), exitCode: 0, hang: true };
    expect(await codeOf(transcoder({ timeoutMs: 200 }).transcode(MP3))).toBe('timeout');
    expect(engine.killedIds).toEqual(engine.createdIds());
    expect(engine.removedIds).toEqual(engine.createdIds());
  });

  it('refuses the sixth conversion at once and runs the other five in turn', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    engine.scenario = { stdout: OPUS, exitCode: 0, gate };
    const t = transcoder();
    const runs = [1, 2, 3, 4, 5].map(() => t.transcode(MP3));
    expect(await codeOf(t.transcode(MP3))).toBe('unavailable');
    release();
    const results = await Promise.all(runs);
    expect(results).toHaveLength(5);
    expect(engine.created).toHaveLength(5);
  });

  it('removes leftover transcoder containers at startup, and only those', async () => {
    engine.leftovers.push({ id: 'a1b2c3d4', label: TRANSCODER_LABEL });
    const logger = memoryLogger();
    await removeLeftoverTranscoders(docker, logger.logger);
    expect(engine.removedIds).toEqual(['a1b2c3d4']);
    expect(logger.lines.some((l) => l['msg'] === 'removed leftover transcoder containers')).toBe(
      true,
    );
  });

  it('keeps the control plane up when Docker cannot list the leftovers', async () => {
    const broken = new FakeDockerClient();
    broken.removeContainersWithLabel = () => Promise.reject(new Error('socket gone'));
    const logger = memoryLogger();
    await expect(removeLeftoverTranscoders(broken, logger.logger)).resolves.toBeUndefined();
    expect(
      logger.lines.some((l) => l['msg'] === 'could not remove leftover transcoder containers'),
    ).toBe(true);
  });
});

describe('LocalFfmpegTranscoder', () => {
  it('answers unavailable when ffmpeg is not on PATH', async () => {
    const saved = process.env['PATH'];
    process.env['PATH'] = '';
    try {
      const t = new LocalFfmpegTranscoder({ logger: memoryLogger().logger });
      expect(await codeOf(t.transcode(MP3))).toBe('unavailable');
    } finally {
      process.env['PATH'] = saved;
    }
  });

  describe.skipIf(!onPath('ffmpeg'))('with ffmpeg on PATH', () => {
    it('converts mp3 to Ogg Opus with the shared arguments', async () => {
      const out = await new LocalFfmpegTranscoder({ logger: memoryLogger().logger }).transcode(MP3);
      expect(out.durationSeconds).toBeCloseTo(1, 0);
      expect(readOggOpusHead(out.bytes)).toBe(true);
    });

    it('answers invalid for input ffmpeg cannot read', async () => {
      const t = new LocalFfmpegTranscoder({ logger: memoryLogger().logger });
      expect(await codeOf(t.transcode(Buffer.from('garbage garbage garbage')))).toBe('invalid');
    });
  });
});

function readOggOpusHead(bytes: Buffer): boolean {
  return bytes.subarray(0, 4).toString('ascii') === 'OggS' && bytes.includes('OpusHead');
}

describe('onPath and selectTranscoder', () => {
  it('finds an executable in a PATH directory and nothing else', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cp-path-'));
    try {
      const exe = join(dir, 'cp-fake-tool');
      writeFileSync(exe, '#!/bin/sh\n');
      chmodSync(exe, 0o755);
      writeFileSync(join(dir, 'cp-not-executable'), '');
      expect(onPath('cp-fake-tool', dir)).toBe(true);
      expect(onPath('cp-not-executable', dir)).toBe(false);
      expect(onPath('cp-missing', dir)).toBe(false);
      expect(onPath('cp-fake-tool', '')).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('chooses the Docker transcoder when an image is set, whatever ffmpeg is', () => {
    const chosen = selectTranscoder({
      image: IMAGE,
      docker: new FakeDockerClient(),
      logger: memoryLogger().logger,
      ffmpegAvailable: true,
    });
    expect(chosen.kind).toBe('docker');
    expect(chosen.transcoder).toBeInstanceOf(DockerTranscoder);
  });

  it('chooses ffmpeg from PATH without an image, and passthrough without either', () => {
    const logger = memoryLogger();
    const withFfmpeg = selectTranscoder({
      image: null,
      docker: new FakeDockerClient(),
      logger: logger.logger,
      ffmpegAvailable: true,
    });
    expect(withFfmpeg.kind).toBe('ffmpeg');
    expect(withFfmpeg.transcoder).toBeInstanceOf(LocalFfmpegTranscoder);
    const bare = selectTranscoder({
      image: null,
      docker: new FakeDockerClient(),
      logger: logger.logger,
      ffmpegAvailable: false,
    });
    expect(bare.kind).toBe('passthrough');
    expect(bare.transcoder).toBeInstanceOf(OpusPassthroughTranscoder);
    expect(logger.lines.map((l) => l['transcoder'])).toEqual(['ffmpeg', 'passthrough']);
  });
});

describe('the TranscodeError contract', () => {
  it('carries its code and names itself', () => {
    const err = new TranscodeError('timeout', 'slow');
    expect(err.code).toBe('timeout');
    expect(err.name).toBe('TranscodeError');
    expect(err).toBeInstanceOf(Error);
  });
});

/**
 * A real conversion through a Docker-compatible socket (podman or Docker) and the
 * built transcoder image. Skipped unless both variables are set:
 *   TRANSCODER_TEST_SOCKET=/run/.../podman.sock TRANSCODER_TEST_IMAGE=localhost/platform-transcoder:dev
 */
const realSocket = process.env['TRANSCODER_TEST_SOCKET'];
const realImage = process.env['TRANSCODER_TEST_IMAGE'];
describe.skipIf(!realSocket || !realImage)('DockerTranscoder against a real engine', () => {
  it('converts sine-1s.mp3 to about one second of Ogg Opus in the transcoder image', async () => {
    const transcoder = new DockerTranscoder({
      docker: new SocketDockerClient(realSocket ?? ''),
      image: realImage ?? '',
      logger: memoryLogger().logger,
    });
    const out = await transcoder.transcode(MP3);
    expect(out.bytes.subarray(0, 4).toString('ascii')).toBe('OggS');
    expect(out.bytes.includes('OpusHead')).toBe(true);
    expect(out.durationSeconds).toBeCloseTo(1, 0);
  }, 60_000);

  it('answers invalid for bytes the image cannot read', async () => {
    const transcoder = new DockerTranscoder({
      docker: new SocketDockerClient(realSocket ?? ''),
      image: realImage ?? '',
      logger: memoryLogger().logger,
    });
    expect(await codeOf(transcoder.transcode(Buffer.from('not audio at all')))).toBe('invalid');
  }, 60_000);
});
