import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import type { Client } from '@platform/sdk';
import {
  createDiscordVoicePort,
  loadVoice,
  logVoiceStartup,
  playCapMs,
  type VoiceLoader,
  type VoiceModule,
} from '../src/fechando/voice.js';
import { fakeContext, fakeWorld } from './helpers.js';

describe('playCapMs', () => {
  it('is the clip length plus 10 seconds', () => {
    expect(playCapMs(1)).toBe(11_000);
    expect(playCapMs(20)).toBe(30_000);
  });

  it('never exceeds 6 minutes', () => {
    expect(playCapMs(300)).toBe(310_000);
    expect(playCapMs(350)).toBe(6 * 60_000);
    expect(playCapMs(600)).toBe(6 * 60_000);
  });
});

/** A loader that stands in for a missing or present @discordjs/voice. */
const missing: VoiceLoader = () => Promise.resolve(null);
const present =
  (report: string): VoiceLoader =>
  () =>
    Promise.resolve({ generateDependencyReport: () => report } as unknown as VoiceModule);

describe('loadVoice', () => {
  it('loads the real library in this environment', async () => {
    const lib = await loadVoice(fakeContext().ctx.logger);
    expect(typeof lib?.joinVoiceChannel).toBe('function');
  });
});

describe('logVoiceStartup', () => {
  it('logs the report at debug and loaded: true when the library loads', async () => {
    const { ctx, logs } = fakeContext();
    await logVoiceStartup(ctx.logger, present('REPORT-TEXT'));
    expect(logs).toContainEqual({
      level: 'debug',
      msg: 'voice dependency report',
      fields: { report: 'REPORT-TEXT' },
    });
    expect(logs).toContainEqual({
      level: 'info',
      msg: 'voice dependencies',
      fields: { loaded: true },
    });
  });

  it('logs loaded: false when the library does not load, and nothing at debug', async () => {
    const { ctx, logs } = fakeContext();
    await logVoiceStartup(ctx.logger, missing);
    expect(logs).toEqual([{ level: 'info', msg: 'voice dependencies', fields: { loaded: false } }]);
  });
});

describe('createDiscordVoicePort', () => {
  it('ends a play as failed_voice without touching the gateway when the library is missing', async () => {
    const { ctx } = fakeContext();
    const port = createDiscordVoicePort(fakeWorld().client, ctx.logger, missing);
    const result = await port.play({
      guildId: 'g1',
      channelId: 'c1',
      audio: Buffer.alloc(0),
      durationSeconds: 1,
      signal: new AbortController().signal,
      hasHumans: () => true,
    });
    expect(result).toEqual({ outcome: 'failed_voice', errorName: 'VoiceUnavailable' });
  });
});

/** A connection that behaves as far as the port needs: state, destroy and the events. */
class FakeConnection extends EventEmitter {
  state: { status: string } = { status: 'ready' };
  destroyCalls = 0;
  destroyThrows = false;
  /** Runs inside subscribe, after the port has attached its listeners. */
  onSubscribe: () => void = () => undefined;

  subscribe(): void {
    this.onSubscribe();
  }

  destroy(): void {
    this.destroyCalls += 1;
    if (this.destroyThrows) throw new Error('Cannot destroy VoiceConnection');
    this.state = { status: 'destroyed' };
  }
}

/** A player whose play runs onPlay, which may end the clip. */
class FakePlayer extends EventEmitter {
  onPlay: (player: FakePlayer) => void = () => undefined;

  play(): void {
    this.onPlay(this);
  }

  stop(): void {
    return undefined;
  }
}

function fakeVoiceLib(connection: FakeConnection, player: FakePlayer): VoiceModule {
  return {
    joinVoiceChannel: () => connection,
    entersState: () => Promise.resolve(connection),
    createAudioPlayer: () => player,
    createAudioResource: () => ({}),
    StreamType: { OggOpus: 'ogg/opus' },
    AudioPlayerStatus: { Idle: 'idle', Playing: 'playing' },
    VoiceConnectionStatus: { Ready: 'ready', Destroyed: 'destroyed' },
  } as unknown as VoiceModule;
}

function fakeGatewayClient(): Client {
  const guild = { voiceAdapterCreator: () => ({}) };
  return { guilds: { cache: new Map([['g1', guild]]) } } as unknown as Client;
}

function playRequest(): Parameters<ReturnType<typeof createDiscordVoicePort>['play']>[0] {
  return {
    guildId: 'g1',
    channelId: 'c1',
    audio: Buffer.alloc(0),
    durationSeconds: 1,
    signal: new AbortController().signal,
    hasHumans: () => true,
  };
}

function namedError(name: string): Error {
  return Object.assign(new Error('the message is never logged'), { name });
}

describe('createDiscordVoicePort: the connection and its errors', () => {
  it('ends a play as failed_voice when the connection errors while the clip plays, without throwing', async () => {
    const { ctx, logs } = fakeContext();
    const connection = new FakeConnection();
    const player = new FakePlayer();
    connection.onSubscribe = () => {
      connection.emit('error', namedError('SocketError'));
    };
    const port = createDiscordVoicePort(fakeGatewayClient(), ctx.logger, () =>
      Promise.resolve(fakeVoiceLib(connection, player)),
    );
    const result = await port.play(playRequest());
    expect(result).toEqual({ outcome: 'failed_voice', errorName: 'SocketError' });
    expect(connection.destroyCalls).toBe(1);
    expect(logs).toContainEqual({
      level: 'warn',
      msg: 'fechando bar voice error',
      fields: { guildId: 'g1', error: 'SocketError' },
    });
  });

  it('clears the poll and the cap when play throws synchronously', async () => {
    vi.useFakeTimers();
    try {
      const { ctx } = fakeContext();
      const connection = new FakeConnection();
      const player = new FakePlayer();
      player.onPlay = () => {
        throw namedError('PlayError');
      };
      const port = createDiscordVoicePort(fakeGatewayClient(), ctx.logger, () =>
        Promise.resolve(fakeVoiceLib(connection, player)),
      );
      const result = port.play(playRequest());
      await vi.advanceTimersByTimeAsync(0);
      expect(await result).toEqual({ outcome: 'failed_voice', errorName: 'PlayError' });
      expect(connection.destroyCalls).toBe(1);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a late connection error after the play from throwing', async () => {
    const { ctx, logs } = fakeContext();
    const connection = new FakeConnection();
    const player = new FakePlayer();
    player.onPlay = (p) => {
      p.emit('stateChange', { status: 'playing' }, { status: 'idle' });
    };
    const port = createDiscordVoicePort(fakeGatewayClient(), ctx.logger, () =>
      Promise.resolve(fakeVoiceLib(connection, player)),
    );
    expect(await port.play(playRequest())).toEqual({ outcome: 'played' });
    expect(() => {
      connection.emit('error', namedError('UdpError'));
    }).not.toThrow();
    expect(logs.at(-1)).toEqual({
      level: 'warn',
      msg: 'fechando bar voice error',
      fields: { guildId: 'g1', error: 'UdpError' },
    });
  });

  it('does not destroy a connection the gateway already destroyed, and still resolves', async () => {
    const { ctx } = fakeContext();
    const connection = new FakeConnection();
    const player = new FakePlayer();
    connection.onSubscribe = () => {
      connection.state = { status: 'destroyed' };
      connection.emit('stateChange', { status: 'ready' }, { status: 'destroyed' });
    };
    const port = createDiscordVoicePort(fakeGatewayClient(), ctx.logger, () =>
      Promise.resolve(fakeVoiceLib(connection, player)),
    );
    expect(await port.play(playRequest())).toEqual({
      outcome: 'failed_voice',
      errorName: 'VoiceConnectionDestroyed',
    });
    expect(connection.destroyCalls).toBe(0);
  });

  it('logs a destroy that throws by name, and keeps the play result', async () => {
    const { ctx, logs } = fakeContext();
    const connection = new FakeConnection();
    connection.destroyThrows = true;
    const player = new FakePlayer();
    player.onPlay = (p) => {
      p.emit('stateChange', { status: 'playing' }, { status: 'idle' });
    };
    const port = createDiscordVoicePort(fakeGatewayClient(), ctx.logger, () =>
      Promise.resolve(fakeVoiceLib(connection, player)),
    );
    expect(await port.play(playRequest())).toEqual({ outcome: 'played' });
    expect(logs).toContainEqual({
      level: 'warn',
      msg: 'fechando bar voice leave failed',
      fields: { guildId: 'g1', error: 'Error' },
    });
  });
});
