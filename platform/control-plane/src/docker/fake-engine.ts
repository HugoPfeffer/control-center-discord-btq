/**
 * A fake Docker Engine on a temporary unix socket, for tests of the real socket
 * client. It implements the calls a one-shot container needs: create, the hijacked
 * attach (101 Upgrade, multiplexed frames), start, wait, kill, delete and a label
 * list. Each create body is recorded so a test can assert the hardening fields.
 */
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** What the next container does. `hang` runs until killed; `gate` holds its exit. */
export interface EngineScenario {
  stdout: Buffer;
  stderr?: string;
  exitCode: number;
  hang?: boolean;
  gate?: Promise<void>;
  /**
   * Like ffmpeg stopping at its five-minute cut: the output is written and the socket is
   * dropped without reading stdin to its end, so the client's remaining writes fail.
   */
  closeEarly?: boolean;
}

interface Container {
  id: string;
  body: Record<string, unknown>;
  socket: Socket | null;
  stdin: Buffer[];
  scenario: EngineScenario;
  exit: Promise<number>;
  finish: (code: number) => void;
}

const API_PREFIX = '/v1.44';

export class FakeDockerEngine {
  readonly created: Record<string, unknown>[] = [];
  readonly killedIds: string[] = [];
  readonly removedIds: string[] = [];
  readonly missingImages = new Set<string>();
  /** Containers that already exist with a label, as a crash would leave them. */
  readonly leftovers: { id: string; label: string }[] = [];
  /** The stdin each container read to end of file, in start order. */
  readonly inputs: Buffer[] = [];
  scenario: EngineScenario = { stdout: Buffer.alloc(0), exitCode: 0 };
  readonly socketPath: string;
  private readonly containers = new Map<string, Container>();
  private readonly ids: string[] = [];
  /** Every attached socket, so close can end them even after their container is removed. */
  private readonly sockets = new Set<Socket>();
  private readonly server: Server;
  private readonly dir: string;

  private constructor(dir: string, server: Server) {
    this.dir = dir;
    this.server = server;
    this.socketPath = join(dir, 'docker.sock');
  }

  static async start(): Promise<FakeDockerEngine> {
    // The directory is short on purpose: unix socket paths are limited to about 108 bytes.
    const dir = mkdtempSync(join(tmpdir(), 'cp-engine-'));
    const server = createServer();
    const engine = new FakeDockerEngine(dir, server);
    server.on('request', (req, res) => {
      void engine.route(req, res);
    });
    server.on('upgrade', (req, socket) => {
      if (socket instanceof Socket) engine.attach(req, socket);
      else socket.destroy();
    });
    await new Promise<void>((resolve) => {
      server.listen(engine.socketPath, resolve);
    });
    return engine;
  }

  async close(): Promise<void> {
    for (const c of this.containers.values()) c.finish(137);
    for (const socket of this.sockets) socket.destroy();
    await new Promise<void>((resolve) => {
      this.server.close(() => {
        resolve();
      });
      this.server.closeAllConnections();
    });
    rmSync(this.dir, { recursive: true, force: true });
  }

  /** Ids of the containers created so far, in creation order. */
  createdIds(): string[] {
    return [...this.ids];
  }

  private async route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://docker');
    const path = url.pathname.startsWith(API_PREFIX)
      ? url.pathname.slice(API_PREFIX.length)
      : url.pathname;
    const raw = await readBody(req);
    const json = raw.length > 0 ? (JSON.parse(raw.toString('utf8')) as unknown) : undefined;
    const method = req.method ?? 'GET';

    if (method === 'POST' && path === '/containers/create') {
      const body = json as Record<string, unknown>;
      const image = String(body['Image']);
      if (this.missingImages.has(image)) {
        send(res, 404, { message: `No such image: ${image}` });
        return;
      }
      this.created.push(body);
      const id = randomBytes(32).toString('hex');
      this.ids.push(id);
      let finish: (code: number) => void = () => undefined;
      const exit = new Promise<number>((resolve) => {
        finish = resolve;
      });
      this.containers.set(id, {
        id,
        body,
        socket: null,
        stdin: [],
        scenario: this.scenario,
        exit,
        finish,
      });
      send(res, 201, { Id: id, Warnings: [] });
      return;
    }

    const match = /^\/containers\/([0-9a-f]+)\/(start|wait|kill)$/.exec(path);
    if (method === 'POST' && match) {
      const c = this.containers.get(match[1] ?? '');
      if (!c) {
        send(res, 404, { message: 'No such container' });
        return;
      }
      if (match[2] === 'start') {
        this.run(c);
        res.writeHead(204).end();
        return;
      }
      if (match[2] === 'wait') {
        const code = await c.exit;
        send(res, 200, { StatusCode: code });
        return;
      }
      this.killedIds.push(c.id);
      c.finish(137);
      res.writeHead(204).end();
      return;
    }

    const removal = /^\/containers\/([0-9a-f]+)$/.exec(path);
    if (method === 'DELETE' && removal) {
      const id = removal[1] ?? '';
      this.removedIds.push(id);
      this.containers.delete(id);
      res.writeHead(204).end();
      return;
    }

    if (method === 'GET' && path === '/containers/json') {
      const filters = JSON.parse(url.searchParams.get('filters') ?? '{}') as {
        label?: string[];
      };
      const label = filters.label?.[0]?.split('=')[0] ?? '';
      send(
        res,
        200,
        this.leftovers.filter((l) => l.label === label).map((l) => ({ Id: l.id, Labels: {} })),
      );
      return;
    }

    send(res, 404, { message: `unhandled ${method} ${path}` });
    return;
  }

  /** The hijacked attach: 101, then the container's stdin is the socket's incoming bytes. */
  private attach(req: IncomingMessage, socket: Socket): void {
    const match = /\/containers\/([0-9a-f]+)\/attach/.exec(req.url ?? '');
    const c = match?.[1] ? this.containers.get(match[1]) : undefined;
    if (!c) {
      socket.end('HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\n\r\n');
      return;
    }
    socket.write('HTTP/1.1 101 UPGRADED\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n');
    c.socket = socket;
    this.sockets.add(socket);
    socket.on('data', (chunk: Buffer) => {
      c.stdin.push(chunk);
    });
    socket.on('error', () => undefined);
  }

  /** Runs the container after start: read stdin to end of file, then write its output. */
  private run(c: Container): void {
    const socket = c.socket;
    if (!socket) return;
    c.scenario = this.scenario;
    if (c.scenario.hang) return;
    if (c.scenario.closeEarly) {
      const { stdout, stderr, exitCode } = c.scenario;
      const frames = [frameBuffer(1, stdout)];
      if (stderr) frames.push(frameBuffer(2, Buffer.from(stderr, 'utf8')));
      // Drop the socket only after the output is flushed, so the client keeps what was written.
      socket.write(Buffer.concat(frames), () => {
        socket.destroy();
      });
      c.finish(exitCode);
      return;
    }
    const readInput = new Promise<void>((resolve) => {
      if (socket.readableEnded) resolve();
      else
        socket.on('end', () => {
          resolve();
        });
    });
    void readInput.then(async () => {
      const { stdout, stderr, exitCode, gate } = c.scenario;
      this.inputs.push(Buffer.concat(c.stdin));
      writeFrames(socket, 1, stdout);
      if (stderr) writeFrames(socket, 2, Buffer.from(stderr, 'utf8'));
      if (gate) await gate;
      socket.end();
      c.finish(exitCode);
    });
  }
}

/** Splits a payload into frames of at most 1000 bytes, so a test sees frames that split the data. */
function frameBuffer(stream: 1 | 2, payload: Buffer): Buffer {
  const frames: Buffer[] = [];
  for (let offset = 0; offset < payload.length; offset += 1000) {
    const part = payload.subarray(offset, offset + 1000);
    const header = Buffer.alloc(8);
    header[0] = stream;
    header.writeUInt32BE(part.length, 4);
    frames.push(header, part);
  }
  return Buffer.concat(frames);
}

function writeFrames(socket: Socket, stream: 1 | 2, payload: Buffer): void {
  socket.write(frameBuffer(stream, payload));
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      resolve(Buffer.concat(chunks));
    });
    req.on('error', reject);
  });
}
