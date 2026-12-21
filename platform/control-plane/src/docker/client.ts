/**
 * The slice of the Docker Engine API the control plane uses, over the unix
 * socket, with no dependency. Containers are found by the platform.bot.id label.
 * Log streams are demultiplexed from Docker's 8-byte frame format.
 */
import { Agent, request as httpRequest, type IncomingMessage } from 'node:http';
import type { Socket } from 'node:net';

export interface ContainerSummary {
  id: string;
  /** Container name without the leading slash. */
  name: string;
  botId: string;
  /** Compose service name when started by compose, else the container name. */
  service: string;
  state: 'running' | 'exited' | 'created' | 'restarting' | 'paused' | 'dead' | 'removing';
  image: string;
  startedAt: Date | null;
  exitCode: number | null;
}

export interface DockerEvent {
  /** Docker action name: start, die, stop, kill, restart, destroy, and others. */
  action: string;
  containerId: string;
  botId: string | null;
  exitCode: number | null;
  time: Date;
}

export interface LogLine {
  stream: 'stdout' | 'stderr';
  line: string;
}

export interface DockerInfo {
  serverVersion: string;
  containersRunning: number;
}

export interface DockerClient {
  listBotContainers(): Promise<ContainerSummary[]>;
  start(containerId: string): Promise<void>;
  stop(containerId: string, timeoutSeconds?: number): Promise<void>;
  restart(containerId: string, timeoutSeconds?: number): Promise<void>;
  /** Last `tail` lines, no follow. */
  logs(containerId: string, tail: number): Promise<LogLine[]>;
  /** Follows logs until the signal aborts. Calls onLine for each line. */
  followLogs(
    containerId: string,
    tail: number,
    onLine: (line: LogLine) => void,
    signal: AbortSignal,
  ): Promise<void>;
  /** Streams container events for labelled containers until the signal aborts. */
  events(onEvent: (event: DockerEvent) => void, signal: AbortSignal): Promise<void>;
  info(): Promise<DockerInfo>;
  /** Creates a container from an Engine create body, without starting it. Returns its id. */
  createContainer(body: Record<string, unknown>): Promise<string>;
  /**
   * Attaches stdin, stdout and stderr, starts the container, writes `input` and closes
   * stdin so the process sees end of file. Resolves when the output stream ends.
   */
  attachAndStart(containerId: string, input: Buffer, options: AttachOptions): Promise<AttachResult>;
  /** Waits for the container to exit and returns its exit code. */
  waitContainer(containerId: string, signal?: AbortSignal): Promise<number>;
  killContainer(containerId: string): Promise<void>;
  /** Force-removes a container. A container that is already gone is not an error. */
  removeContainer(containerId: string): Promise<void>;
  /** Force-removes every container carrying the label. Returns how many were removed. */
  removeContainersWithLabel(label: string): Promise<number>;
}

export interface AttachOptions {
  /** Output beyond this many stdout bytes fails the attach with OutputLimitError. */
  stdoutLimit: number;
  /** Stderr beyond this many bytes is dropped; it is for diagnostics only. */
  stderrLimit: number;
  signal?: AbortSignal;
}

export interface AttachResult {
  stdout: Buffer;
  stderr: string;
}

export class OutputLimitError extends Error {
  override readonly name = 'OutputLimitError';
}

export const BOT_LABEL = 'platform.bot.id';
const API = '/v1.44';

export class DockerError extends Error {
  override readonly name = 'DockerError';
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

interface RawContainer {
  Id: string;
  Names: string[];
  Image: string;
  State: string;
  Labels: Record<string, string>;
}

interface RawInspect {
  State: { StartedAt: string; ExitCode: number; Status: string };
}

interface RawEvent {
  Type: string;
  Action: string;
  Actor: { ID: string; Attributes: Record<string, string> };
  timeNano: number;
}

export class SocketDockerClient implements DockerClient {
  /** Own agent: Node's global agent times out idle sockets after 5 s, which kills event and log streams. */
  private readonly agent = new Agent({ keepAlive: true, timeout: 0 });

  constructor(private readonly socketPath: string) {}

  private request(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    options: { signal?: AbortSignal; timeoutMs?: number; body?: unknown } = {},
  ): Promise<IncomingMessage> {
    return new Promise((resolve, reject) => {
      const req = httpRequest(
        {
          socketPath: this.socketPath,
          agent: this.agent,
          method,
          path: `${API}${path}`,
          headers: { host: 'docker', 'content-type': 'application/json' },
          signal: options.signal,
          // 0 disables the inactivity timer; streams stay open until aborted.
          timeout: options.timeoutMs ?? 0,
        },
        resolve,
      );
      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy(new DockerError(`docker request timed out: ${method} ${path}`, 0));
      });
      req.end(options.body === undefined ? undefined : JSON.stringify(options.body));
    });
  }

  private async json<T>(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    okStatuses = [200, 204],
    options: { body?: unknown; signal?: AbortSignal; timeoutMs?: number } = {},
  ): Promise<T> {
    const res = await this.request(method, path, {
      timeoutMs: options.timeoutMs ?? 30_000,
      ...(options.body === undefined ? {} : { body: options.body }),
      ...(options.signal ? { signal: options.signal } : {}),
    });
    const body = await readAll(res);
    if (!okStatuses.includes(res.statusCode ?? 0)) {
      let message = body.toString('utf8');
      try {
        message = (JSON.parse(message) as { message?: string }).message ?? message;
      } catch {
        // plain text
      }
      throw new DockerError(
        `docker ${method} ${path}: ${String(res.statusCode ?? 0)} ${message}`,
        res.statusCode ?? 0,
      );
    }
    return body.length > 0 ? (JSON.parse(body.toString('utf8')) as T) : (undefined as T);
  }

  async listBotContainers(): Promise<ContainerSummary[]> {
    const filters = encodeURIComponent(JSON.stringify({ label: [BOT_LABEL] }));
    const raw = await this.json<RawContainer[]>(
      'GET',
      `/containers/json?all=true&filters=${filters}`,
    );
    const out: ContainerSummary[] = [];
    for (const c of raw) {
      const inspect = await this.json<RawInspect>('GET', `/containers/${c.Id}/json`).catch(
        (err: unknown) => {
          // A Compose recreation can remove this container between list and inspect.
          if (err instanceof DockerError && err.status === 404) return null;
          throw err;
        },
      );
      if (!inspect) continue;
      const name = (c.Names[0] ?? c.Id).replace(/^\//, '');
      const startedAt = new Date(inspect.State.StartedAt);
      out.push({
        id: c.Id,
        name,
        botId: c.Labels[BOT_LABEL] ?? '',
        service: c.Labels['com.docker.compose.service'] ?? name,
        state: c.State as ContainerSummary['state'],
        image: c.Image,
        startedAt: Number.isNaN(startedAt.getTime()) || startedAt.getTime() <= 0 ? null : startedAt,
        exitCode: c.State === 'exited' ? inspect.State.ExitCode : null,
      });
    }
    return out;
  }

  async start(containerId: string): Promise<void> {
    await this.json('POST', `/containers/${containerId}/start`, [204, 304]);
  }
  async stop(containerId: string, timeoutSeconds = 10): Promise<void> {
    await this.json(
      'POST',
      `/containers/${containerId}/stop?t=${String(timeoutSeconds)}`,
      [204, 304],
    );
  }
  async restart(containerId: string, timeoutSeconds = 10): Promise<void> {
    await this.json(
      'POST',
      `/containers/${containerId}/restart?t=${String(timeoutSeconds)}`,
      [204],
    );
  }

  async logs(containerId: string, tail: number): Promise<LogLine[]> {
    const res = await this.request(
      'GET',
      `/containers/${containerId}/logs?stdout=true&stderr=true&tail=${String(tail)}`,
      { timeoutMs: 30_000 },
    );
    if (res.statusCode !== 200) {
      throw new DockerError(`docker logs: ${String(res.statusCode)}`, res.statusCode ?? 0);
    }
    const lines: LogLine[] = [];
    const demux = new Demuxer((l) => lines.push(l));
    for await (const chunk of res) demux.push(chunk as Buffer);
    demux.flush();
    return lines;
  }

  async followLogs(
    containerId: string,
    tail: number,
    onLine: (line: LogLine) => void,
    signal: AbortSignal,
  ): Promise<void> {
    const res = await this.request(
      'GET',
      `/containers/${containerId}/logs?stdout=true&stderr=true&follow=true&tail=${String(tail)}`,
      { signal },
    );
    if (res.statusCode !== 200) {
      throw new DockerError(`docker logs: ${String(res.statusCode)}`, res.statusCode ?? 0);
    }
    const demux = new Demuxer(onLine);
    try {
      for await (const chunk of res) demux.push(chunk as Buffer);
    } catch (err) {
      if (!signal.aborted) throw err;
    }
    demux.flush();
  }

  async events(onEvent: (event: DockerEvent) => void, signal: AbortSignal): Promise<void> {
    const filters = encodeURIComponent(JSON.stringify({ type: ['container'], label: [BOT_LABEL] }));
    const res = await this.request('GET', `/events?filters=${filters}`, { signal });
    if (res.statusCode !== 200) {
      throw new DockerError(`docker events: ${String(res.statusCode)}`, res.statusCode ?? 0);
    }
    let buffer = '';
    try {
      for await (const chunk of res) {
        buffer += (chunk as Buffer).toString('utf8');
        let nl = buffer.indexOf('\n');
        while (nl >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (line.length > 0) {
            const raw = JSON.parse(line) as RawEvent;
            onEvent(toEvent(raw));
          }
          nl = buffer.indexOf('\n');
        }
      }
    } catch (err) {
      if (!signal.aborted) throw err;
    }
  }

  async createContainer(body: Record<string, unknown>): Promise<string> {
    const raw = await this.json<{ Id: string }>('POST', '/containers/create', [201], { body });
    return raw.Id;
  }

  attachAndStart(
    containerId: string,
    input: Buffer,
    options: AttachOptions,
  ): Promise<AttachResult> {
    // A hijacked attach: Docker answers 101 and the same socket then carries the process's
    // stdin (ours) and its multiplexed stdout and stderr (theirs). Attach before start, so
    // no output is missed; write the input and half-close, so the process sees end of file.
    return new Promise((resolve, reject) => {
      let settled = false;
      let socket: Socket | null = null;
      const fail = (err: Error): void => {
        if (settled) return;
        settled = true;
        socket?.destroy();
        reject(err);
      };
      const req = httpRequest({
        socketPath: this.socketPath,
        agent: false,
        method: 'POST',
        path: `${API}/containers/${containerId}/attach?stream=1&stdin=1&stdout=1&stderr=1`,
        headers: { host: 'docker', connection: 'Upgrade', upgrade: 'tcp' },
        signal: options.signal,
      });
      req.on('error', fail);
      // After the upgrade the request no longer reports its abort, so the signal is listened to here.
      options.signal?.addEventListener(
        'abort',
        () => {
          fail(new Error('attach aborted'));
        },
        { once: true },
      );
      req.on('response', (res) => {
        void readAll(res).then((body) => {
          fail(
            new DockerError(
              `docker attach: ${String(res.statusCode ?? 0)} ${body.toString('utf8')}`,
              res.statusCode ?? 0,
            ),
          );
        });
      });
      req.on('upgrade', (_res, upgraded: Socket, head: Buffer) => {
        socket = upgraded;
        const frames = new FrameDecoder();
        const stdout: Buffer[] = [];
        const stderr: Buffer[] = [];
        let stdoutBytes = 0;
        let stderrBytes = 0;
        const onFrame = (stream: 'stdout' | 'stderr', payload: Buffer): void => {
          if (stream === 'stdout') {
            stdoutBytes += payload.length;
            if (stdoutBytes > options.stdoutLimit) {
              fail(
                new OutputLimitError(
                  `transcoder output is over ${String(options.stdoutLimit)} bytes`,
                ),
              );
              return;
            }
            stdout.push(payload);
          } else if (stderrBytes < options.stderrLimit) {
            stderr.push(payload);
            stderrBytes += payload.length;
          }
        };
        upgraded.on('data', (chunk: Buffer) => {
          if (!settled) frames.push(chunk, onFrame);
        });
        upgraded.on('error', (err: NodeJS.ErrnoException) => {
          // ffmpeg may stop reading stdin before the input is written (a clip past the
          // five-minute cut, or a file it rejects early). Docker then closes the socket,
          // so the write fails with EPIPE or ECONNRESET. That is the end of the stream,
          // not a failure of the attach: the exit code and the output decide the outcome.
          if (err.code === 'EPIPE' || err.code === 'ECONNRESET') {
            upgraded.destroy();
            return;
          }
          fail(err);
        });
        upgraded.on('close', () => {
          if (settled) return;
          settled = true;
          resolve({
            stdout: Buffer.concat(stdout),
            stderr: Buffer.concat(stderr).subarray(0, options.stderrLimit).toString('utf8'),
          });
        });
        if (head.length > 0) frames.push(head, onFrame);
        this.json('POST', `/containers/${containerId}/start`, [204, 304])
          .then(() => {
            upgraded.end(input);
            return undefined;
          })
          .catch((err: unknown) => {
            fail(err instanceof Error ? err : new Error(String(err)));
          });
      });
      req.end();
    });
  }

  async waitContainer(containerId: string, signal?: AbortSignal): Promise<number> {
    // No request timeout: a conversion is bounded by the caller's signal, not by this client.
    const raw = await this.json<{ StatusCode: number }>(
      'POST',
      `/containers/${containerId}/wait`,
      [200],
      { timeoutMs: 0, ...(signal ? { signal } : {}) },
    );
    return raw.StatusCode;
  }

  async killContainer(containerId: string): Promise<void> {
    // 409 means it is not running any more, which is what a kill wanted.
    await this.json('POST', `/containers/${containerId}/kill`, [204, 409]);
  }

  async removeContainer(containerId: string): Promise<void> {
    await this.json('DELETE', `/containers/${containerId}?force=1`, [204, 404]);
  }

  async removeContainersWithLabel(label: string): Promise<number> {
    const filters = encodeURIComponent(JSON.stringify({ label: [label] }));
    const raw = await this.json<RawContainer[]>(
      'GET',
      `/containers/json?all=true&filters=${filters}`,
    );
    for (const c of raw) await this.removeContainer(c.Id);
    return raw.length;
  }

  async info(): Promise<DockerInfo> {
    const raw = await this.json<{ ServerVersion: string; ContainersRunning: number }>(
      'GET',
      '/info',
    );
    return { serverVersion: raw.ServerVersion, containersRunning: raw.ContainersRunning };
  }
}

function toEvent(raw: RawEvent): DockerEvent {
  const exit = raw.Actor.Attributes['exitCode'];
  return {
    action: raw.Action,
    containerId: raw.Actor.ID,
    botId: raw.Actor.Attributes[BOT_LABEL] ?? null,
    exitCode: exit === undefined ? null : Number(exit),
    time: new Date(Math.floor(raw.timeNano / 1_000_000)),
  };
}

function readAll(res: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    res.on('data', (c: Buffer) => chunks.push(c));
    res.on('end', () => {
      resolve(Buffer.concat(chunks));
    });
    res.on('error', reject);
  });
}

/**
 * Docker multiplexes stdout and stderr as frames: 1 byte stream type, 3 zero
 * bytes, 4 byte big-endian length, then payload. Frames may split anything, so
 * the bytes are kept until a whole frame has arrived.
 */
export class FrameDecoder {
  private buffer: Buffer = Buffer.alloc(0);

  push(chunk: Buffer, onFrame: (stream: 'stdout' | 'stderr', payload: Buffer) => void): void {
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
    for (;;) {
      if (this.buffer.length < 8) return;
      const type = this.buffer[0];
      const length = this.buffer.readUInt32BE(4);
      if (this.buffer.length < 8 + length) return;
      const payload = this.buffer.subarray(8, 8 + length);
      this.buffer = this.buffer.subarray(8 + length);
      onFrame(type === 2 ? 'stderr' : 'stdout', payload);
    }
  }
}

/** Splits the frames of a log stream into lines, per stream. */
export class Demuxer {
  private readonly frames = new FrameDecoder();
  private partial: Record<'stdout' | 'stderr', string> = { stdout: '', stderr: '' };

  constructor(private readonly onLine: (line: LogLine) => void) {}

  push(chunk: Buffer): void {
    this.frames.push(chunk, (stream, payload) => {
      const text = this.partial[stream] + payload.toString('utf8');
      const parts = text.split('\n');
      this.partial[stream] = parts.pop() ?? '';
      for (const line of parts) this.onLine({ stream, line });
    });
  }

  flush(): void {
    for (const stream of ['stdout', 'stderr'] as const) {
      if (this.partial[stream].length > 0) {
        this.onLine({ stream, line: this.partial[stream] });
        this.partial[stream] = '';
      }
    }
  }
}
