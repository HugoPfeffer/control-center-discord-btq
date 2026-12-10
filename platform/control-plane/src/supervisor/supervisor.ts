/**
 * Discovery and supervision (docs/01-architecture.md). Lists containers by
 * label, keeps the runtime view of every bot, reacts to Docker events, counts
 * crashes, and exposes start/stop/restart. Docker's own restart policy does
 * the restarting; this observes, records and alerts (D-12).
 */
import type { Alerter } from '../alerts/webhook.js';
import { BotClient, type Manifest } from '../bots/protocol-client.js';
import type { ContainerSummary, DockerClient, DockerEvent } from '../docker/client.js';
import type { BotRow, BotState, Store } from '../db/types.js';
import type { Logger } from '../logger.js';

export interface SupervisorOptions {
  store: Store;
  docker: DockerClient;
  alerter: Alerter;
  logger: Logger;
  botProtocolPort: number;
  /** Base URL for a bot; defaults to http://<compose service>:<port>. Overridable for tests and local runs. */
  botBaseUrl?: (container: ContainerSummary) => string;
  crashLoop?: { threshold: number; windowMs: number };
  now?: () => number;
}

export interface BotRuntime {
  id: string;
  row: BotRow | null;
  container: ContainerSummary | null;
}

export class SupervisorError extends Error {
  override readonly name = 'SupervisorError';
  constructor(
    readonly status: 404 | 409,
    message: string,
  ) {
    super(message);
  }
}

/**
 * How long after a `kill` event a container's exit is still attributed to Docker
 * (docker stop, compose recreate or down send kill, then die). A later die is a crash.
 */
const KILL_WINDOW_MS = 30_000;

/** Identifies one start of one container. A redeploy changes the id, a restart the start time. */
function startKey(container: ContainerSummary): string {
  return `${container.id}@${container.startedAt?.toISOString() ?? ''}`;
}

/** Copies onto the in-memory row what `syncManifest` wrote to the store. */
function applyManifest(row: BotRow, manifest: Manifest): void {
  row.manifest = manifest;
  row.name = manifest.name;
  row.description = manifest.description;
  row.version = manifest.version;
}

export class Supervisor {
  private runtimes = new Map<string, BotRuntime>();
  private refreshQueue: Promise<void> = Promise.resolve();
  private readonly dieTimes = new Map<string, number[]>();
  /** Bot id -> time until which exits count as deliberate (stop, restart, crash-loop stop). */
  private readonly deliberateUntil = new Map<string, number>();
  /** Container id -> when Docker reported a `kill` for it. Consumed by the container's `die`. */
  private readonly killedAt = new Map<string, number>();
  private readonly clients = new Map<string, BotClient>();
  /** Bot id -> the container start (see `startKey`) whose manifest was read, and that manifest. */
  private readonly manifestReadFor = new Map<string, { key: string; manifest: Manifest | null }>();
  private readonly now: () => number;
  private readonly crash: { threshold: number; windowMs: number };
  private abort: AbortController | null = null;

  constructor(private readonly o: SupervisorOptions) {
    this.now = o.now ?? Date.now;
    this.crash = o.crashLoop ?? { threshold: 5, windowMs: 10 * 60_000 };
  }

  /** Every known bot: provisioned rows and labelled containers, merged. */
  list(): BotRuntime[] {
    return [...this.runtimes.values()].sort((a, b) => a.id.localeCompare(b.id));
  }

  get(id: string): BotRuntime | null {
    return this.runtimes.get(id) ?? null;
  }

  /** A client for a running, provisioned bot, else null. */
  clientFor(bot: BotRow): BotClient | null {
    const rt = this.runtimes.get(bot.id);
    if (rt?.container?.state !== 'running') return null;
    const cached = this.clients.get(bot.id);
    if (cached) return cached;
    const baseUrl = this.o.botBaseUrl
      ? this.o.botBaseUrl(rt.container)
      : `http://${rt.container.service}:${String(this.o.botProtocolPort)}`;
    const client = new BotClient({ baseUrl, token: bot.protocolToken });
    this.clients.set(bot.id, client);
    return client;
  }

  /** Re-reads Docker and the store. Called at startup, on a timer and after events. */
  refresh(): Promise<void> {
    // Events, operator actions and the poller can all request discovery at once.
    // A later request must observe Docker and Postgres after the earlier refresh.
    const next = this.refreshQueue.then(() => this.refreshOnce());
    this.refreshQueue = next.catch(() => undefined);
    return next;
  }

  private async refreshOnce(): Promise<void> {
    const [containers, rows] = await Promise.all([
      this.o.docker.listBotContainers(),
      this.o.store.listBots(),
    ]);
    const next = new Map<string, BotRuntime>();
    for (const row of rows) next.set(row.id, { id: row.id, row, container: null });
    for (const container of containers) {
      const id = container.botId;
      if (id) next.set(id, { id, row: next.get(id)?.row ?? null, container });
    }
    // Publish a complete list before the first asynchronous per-bot operation.
    this.runtimes = next;
    for (const id of this.clients.keys()) {
      if (next.get(id)?.container?.state !== 'running') this.clients.delete(id);
    }
    for (const { row, container } of next.values()) {
      if (!row) continue;
      if (!container) {
        if (row.state !== 'unknown') {
          await this.o.store.updateBot(row.id, { state: 'unknown' });
          row.state = 'unknown';
        }
        continue;
      }
      if (container.state === 'running') await this.adoptExternalStart(row);
      const state = this.stateFor(row, container);
      const patch: Parameters<Store['updateBot']>[1] = { lastSeenAt: new Date() };
      if (state !== row.state) patch.state = state;
      await this.o.store.updateBot(row.id, patch);
      row.state = state;
      await this.syncManifest(row);
    }
  }

  /**
   * A container that runs while its row says stopped was started outside the
   * dashboard: a deploy or `docker compose up`. The `start` event is the usual
   * signal, but the control plane itself is often recreated in the same deploy
   * and misses it, so discovery checks too. Exits are deliberate only while the
   * row says stopped, so this must run before a later crash is judged.
   */
  private async adoptExternalStart(row: BotRow): Promise<void> {
    if (row.desiredState !== 'stopped') return;
    if (this.now() < (this.deliberateUntil.get(row.id) ?? 0)) return;
    // Set in memory before the first await: a die handled meanwhile must not read the old row.
    row.desiredState = 'running';
    this.dieTimes.delete(row.id);
    await this.o.store.updateBot(row.id, { desiredState: 'running' });
    await this.o.store.insertEvent(row.id, 'bot.started_externally');
  }

  private stateFor(row: BotRow, c: ContainerSummary): BotState {
    if (row.state === 'crash_looping' && c.state !== 'running') return 'crash_looping';
    if (c.state === 'running' || c.state === 'restarting')
      return row.state === 'crash_looping' ? 'crash_looping' : 'running';
    return 'stopped';
  }

  /**
   * Makes the stored manifest the one the running container serves. A manifest
   * is a file in the bot's image, so it can only change when the container is
   * replaced or restarted: it is read once per container start, and again
   * after this process restarts. Without the re-read a redeployed bot would
   * keep the config form and validation of the release it was first seen with.
   * Called on every refresh and health poll; a failed read is retried by the next.
   */
  async syncManifest(row: BotRow): Promise<void> {
    const container = this.runtimes.get(row.id)?.container;
    if (container?.state !== 'running') return;
    const key = startKey(container);
    const read = this.manifestReadFor.get(row.id);
    // Already read for this start, unless the store has no manifest at all.
    if (read?.key === key && (row.manifest !== null || read.manifest === null)) {
      // A refresh that listed its rows just before the health poll stored the
      // manifest holds a row from before that write.
      if (read.manifest) applyManifest(row, read.manifest);
      return;
    }
    const client = this.clientFor(row);
    if (!client) return;
    let manifest: Manifest;
    try {
      manifest = await client.manifest();
    } catch (err) {
      this.o.logger.debug('manifest fetch failed', { botId: row.id, err });
      return;
    }
    if (manifest.id !== row.id) {
      // The image is the wrong one for this label. It will say the same until
      // the container is replaced, so this start is not asked again.
      this.o.logger.error('manifest id does not match container label', {
        botId: row.id,
        manifestId: manifest.id,
      });
      this.manifestReadFor.set(row.id, { key, manifest: null });
      return;
    }
    await this.o.store.updateBot(row.id, {
      name: manifest.name,
      description: manifest.description,
      version: manifest.version,
      manifest: manifest,
    });
    applyManifest(row, manifest);
    this.manifestReadFor.set(row.id, { key, manifest });
    this.o.logger.info('manifest fetched', { botId: row.id, version: manifest.version });
  }

  private requireContainer(id: string): {
    rt: BotRuntime;
    row: BotRow;
    container: ContainerSummary;
  } {
    const rt = this.runtimes.get(id);
    if (!rt) throw new SupervisorError(404, `unknown bot "${id}"`);
    if (!rt.container)
      throw new SupervisorError(409, `bot "${id}" has no container; is it in compose.yaml?`);
    if (!rt.row) throw new SupervisorError(409, `bot "${id}" is not provisioned`);
    return { rt, row: rt.row, container: rt.container };
  }

  async start(id: string, actor: string): Promise<void> {
    const { row, container } = this.requireContainer(id);
    this.dieTimes.delete(id);
    await this.o.store.updateBot(id, { desiredState: 'running', state: 'running' });
    row.desiredState = 'running';
    await this.o.docker.start(container.id);
    await this.o.store.insertEvent(id, 'bot.start', { actor });
    await this.refresh();
  }

  async stop(id: string, actor: string): Promise<void> {
    const { row, container } = this.requireContainer(id);
    await this.o.store.updateBot(id, { desiredState: 'stopped' });
    row.desiredState = 'stopped';
    this.markDeliberate(id);
    await this.gracefulShutdown(row);
    await this.o.docker.stop(container.id);
    await this.o.store.insertEvent(id, 'bot.stop', { actor });
    await this.refresh();
  }

  async restart(id: string, actor: string): Promise<void> {
    const { row, container } = this.requireContainer(id);
    this.markDeliberate(id);
    this.dieTimes.delete(id);
    await this.o.store.updateBot(id, { desiredState: 'running' });
    row.desiredState = 'running';
    await this.gracefulShutdown(row);
    await this.o.docker.restart(container.id);
    await this.o.store.insertEvent(id, 'bot.restart', { actor });
    await this.refresh();
  }

  /**
   * Exits in the next 30 s are ours, not crashes. A graceful protocol shutdown
   * makes the bot exit on its own, Docker's restart policy may bring it back,
   * and the following docker stop produces a second exit; both are deliberate.
   */
  private markDeliberate(id: string): void {
    this.deliberateUntil.set(id, this.now() + 30_000);
  }

  /** Asks the bot to shut down over the protocol before Docker stops it, as the contract says. */
  private async gracefulShutdown(row: BotRow): Promise<void> {
    const client = this.clientFor(row);
    if (!client) return;
    await client.shutdown().catch(() => undefined);
  }

  /** Processes one Docker event. Public so tests and the fake can drive it. */
  async onEvent(event: DockerEvent): Promise<void> {
    if (!event.botId) return;
    const id = event.botId;
    if (event.action === 'kill') {
      // docker stop, compose recreate and compose down send kill before die; a crash sends only die.
      const now = this.now();
      for (const [containerId, at] of this.killedAt) {
        if (now - at >= KILL_WINDOW_MS) this.killedAt.delete(containerId);
      }
      this.killedAt.set(event.containerId, now);
      return;
    }
    if (event.action === 'die') {
      const until = this.deliberateUntil.get(id) ?? 0;
      const rt = this.runtimes.get(id);
      const killedAt = this.killedAt.get(event.containerId);
      this.killedAt.delete(event.containerId);
      const killedByDocker = killedAt !== undefined && this.now() - killedAt < KILL_WINDOW_MS;
      const deliberate =
        this.now() < until || rt?.row?.desiredState === 'stopped' || killedByDocker;
      await this.o.store.insertEvent(id, 'container.die', { exitCode: event.exitCode, deliberate });
      if (deliberate) {
        await this.refresh();
        return;
      }
      const times = (this.dieTimes.get(id) ?? []).filter(
        (t) => this.now() - t < this.crash.windowMs,
      );
      times.push(this.now());
      this.dieTimes.set(id, times);
      const logs = await this.lastLogs(event.containerId, 50);
      if (times.length > this.crash.threshold) {
        this.o.logger.error('crash loop detected, stopping bot', { botId: id, dies: times.length });
        await this.o.store
          .updateBot(id, { state: 'crash_looping', desiredState: 'stopped' })
          .catch(() => undefined);
        this.markDeliberate(id);
        await this.o.docker.stop(event.containerId).catch(() => undefined);
        await this.o.store.insertEvent(id, 'crash_loop', {
          dies: times.length,
          windowMs: this.crash.windowMs,
        });
        await this.o.alerter.send({
          kind: 'crash_loop',
          botId: id,
          title: 'Crash loop: bot stopped',
          lines: [
            `${String(times.length)} exits in ${String(Math.round(this.crash.windowMs / 60_000))} minutes`,
          ],
          attachment: { name: `${id}-last-logs.txt`, content: logs },
        });
      } else {
        await this.o.alerter.send({
          kind: 'container.died',
          botId: id,
          title: 'Container died',
          lines: [`exit code ${String(event.exitCode ?? '?')}`, 'Docker is restarting it.'],
          attachment: { name: `${id}-last-logs.txt`, content: logs },
        });
      }
      await this.refresh();
      return;
    }
    if (event.action === 'start') {
      const rt = this.runtimes.get(id);
      // Only Compose (a deploy, or `docker compose up`) starts a container whose row says stopped:
      // the operator's own start sets desiredState first. The stop ended with the old container.
      if (rt?.row) await this.adoptExternalStart(rt.row);
      await this.o.store.insertEvent(id, 'container.start');
      this.clients.delete(id);
      await this.refresh();
      return;
    }
    if (event.action === 'destroy') {
      this.clients.delete(id);
      this.killedAt.delete(event.containerId);
      await this.refresh();
    }
  }

  async lastLogs(containerId: string, tail: number): Promise<string> {
    try {
      const lines = await this.o.docker.logs(containerId, tail);
      return lines.map((l) => l.line).join('\n');
    } catch {
      return '(logs unavailable)';
    }
  }

  /** Runs the event loop until stop(). Reconnects to the socket on error. */
  run(): void {
    this.abort = new AbortController();
    const signal = this.abort.signal;
    const loop = async (): Promise<void> => {
      while (!signal.aborted) {
        try {
          await this.o.docker.events((e) => {
            void this.onEvent(e).catch((err: unknown) => {
              this.o.logger.error('event handling failed', { err });
            });
          }, signal);
        } catch (err) {
          this.o.logger.warn('docker event stream failed, reconnecting', { err });
          await new Promise((r) => {
            setTimeout(r, 2000);
          });
        }
      }
    };
    void loop();
  }

  shutdown(): void {
    this.abort?.abort();
  }
}
