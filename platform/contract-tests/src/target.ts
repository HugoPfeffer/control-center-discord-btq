/**
 * A running bot under test: either the built TypeScript bot as a child
 * process (--local) or the bot's image as a container (default).
 * Both expose the same surface: a base URL, captured stdout, exit code.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { join } from 'node:path';

export interface BotTarget {
  readonly baseUrl: string;
  readonly stdout: readonly string[];
  readonly stderr: readonly string[];
  /** Resolves with the exit code, or null if it did not exit in time. */
  waitForExit(timeoutMs: number): Promise<number | null>;
  /** Sends SIGTERM, the signal `docker stop` sends first. The bot must exit 0 on it. */
  terminate(): Promise<void>;
  kill(): Promise<void>;
}

export interface TargetEnv {
  BOT_ID: string;
  DISCORD_TOKEN: string;
  DISCORD_APPLICATION_ID: string;
  PLATFORM_URL: string;
  PLATFORM_BOT_TOKEN: string;
  LOG_LEVEL: string;
  DATABASE_URL?: string;
  PROTOCOL_PORT?: string;
}

export function makeEnv(botId: string, port: number, databaseUrl: string | null): TargetEnv {
  const env: TargetEnv = {
    BOT_ID: botId,
    DISCORD_TOKEN: 'contract-test',
    DISCORD_APPLICATION_ID: '000000000000000000',
    // A closed port: the control plane must be unreachable for check 6.
    PLATFORM_URL: 'http://127.0.0.1:1',
    PLATFORM_BOT_TOKEN: randomBytes(24).toString('hex'),
    LOG_LEVEL: 'debug',
  };
  if (databaseUrl) env.DATABASE_URL = databaseUrl;
  if (port !== 8080) env.PROTOCOL_PORT = String(port);
  return env;
}

export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      server.close(() => {
        resolve(port);
      });
    });
  });
}

class ChildTarget implements BotTarget {
  readonly stdout: string[] = [];
  readonly stderr: string[] = [];
  private exitCode: number | null = null;
  private exited: Promise<number | null>;
  private partialOut = '';
  private partialErr = '';

  constructor(
    readonly baseUrl: string,
    private readonly child: ChildProcess,
    private readonly termImpl: () => Promise<void>,
    private readonly killImpl: () => Promise<void>,
  ) {
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      this.partialOut = this.pushLines(this.stdout, this.partialOut + chunk);
    });
    child.stderr?.on('data', (chunk: string) => {
      this.partialErr = this.pushLines(this.stderr, this.partialErr + chunk);
    });
    this.exited = new Promise((resolve) => {
      child.on('exit', (code, signal) => {
        if (this.partialOut) this.stdout.push(this.partialOut);
        if (this.partialErr) this.stderr.push(this.partialErr);
        this.exitCode = code ?? (signal ? 128 : null);
        resolve(this.exitCode);
      });
      child.on('error', () => {
        resolve(null);
      });
    });
  }

  private pushLines(into: string[], buffer: string): string {
    const parts = buffer.split('\n');
    const rest = parts.pop() ?? '';
    for (const line of parts) if (line.length > 0) into.push(line);
    return rest;
  }

  async waitForExit(timeoutMs: number): Promise<number | null> {
    if (this.exitCode !== null) return this.exitCode;
    const timeout = new Promise<null>((resolve) => {
      setTimeout(() => {
        resolve(null);
      }, timeoutMs).unref();
    });
    return Promise.race([this.exited, timeout]);
  }

  async terminate(): Promise<void> {
    if (this.child.exitCode !== null) return;
    await this.termImpl();
  }

  async kill(): Promise<void> {
    if (this.child.exitCode !== null) return;
    await this.killImpl();
    await this.waitForExit(5000);
  }
}

export interface LocalTargetOptions {
  botDir: string;
  env: TargetEnv;
  port: number;
}

/** Runs node dist/index.js inside the bot folder. The bot must be built. */
export function startLocalTarget(options: LocalTargetOptions): BotTarget {
  const child = spawn(process.execPath, [join(options.botDir, 'dist/index.js')], {
    cwd: options.botDir,
    env: { PATH: process.env['PATH'] ?? '', ...options.env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return new ChildTarget(
    `http://127.0.0.1:${String(options.port)}`,
    child,
    () => {
      child.kill('SIGTERM');
      return Promise.resolve();
    },
    () => {
      child.kill('SIGKILL');
      return Promise.resolve();
    },
  );
}

export interface DockerTargetOptions {
  image: string;
  env: TargetEnv;
  port: number;
}

/** Runs the image with host networking so PLATFORM_URL and DATABASE_URL mean the same as on the runner. */
export function startDockerTarget(options: DockerTargetOptions): BotTarget {
  const name = `contract-test-${options.env.BOT_ID}-${randomBytes(4).toString('hex')}`;
  const args = ['run', '--rm', '--name', name, '--network', 'host'];
  for (const key of Object.keys(options.env) as (keyof TargetEnv)[]) {
    const value = options.env[key];
    if (value !== undefined) args.push('-e', `${key}=${value}`);
  }
  args.push(options.image);
  const child = spawn('docker', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  return new ChildTarget(
    `http://127.0.0.1:${String(options.port)}`,
    child,
    async () => {
      await run('docker', ['kill', '--signal', 'TERM', name]).catch(() => undefined);
    },
    async () => {
      await run('docker', ['kill', name]).catch(() => undefined);
    },
  );
}

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export function run(command: string, args: string[], cwd?: string): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d: string) => (stdout += d));
    child.stderr.on('data', (d: string) => (stderr += d));
    child.on('error', reject);
    child.on('exit', (code) => {
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

export async function commandExists(command: string): Promise<boolean> {
  try {
    const result = await run(command, ['--version']);
    return result.code === 0;
  } catch {
    return false;
  }
}
