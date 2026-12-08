/** In-memory Docker for unit tests: containers, log lines, and an event bus. */
import type { ContainerSummary, DockerClient, DockerEvent, DockerInfo, LogLine } from './client.js';

export class FakeDockerClient implements DockerClient {
  readonly containers = new Map<string, ContainerSummary>();
  readonly logLines = new Map<string, LogLine[]>();
  readonly calls: string[] = [];
  private readonly listeners = new Set<(e: DockerEvent) => void>();

  add(botId: string, state: ContainerSummary['state'] = 'running'): ContainerSummary {
    const c: ContainerSummary = {
      id: `ctr-${botId}`,
      name: `platform-${botId}-1`,
      botId,
      service: botId,
      state,
      image: `ghcr.io/x/${botId}:test`,
      startedAt: state === 'running' ? new Date() : null,
      exitCode: state === 'exited' ? 1 : null,
    };
    this.containers.set(c.id, c);
    return c;
  }

  emit(event: Partial<DockerEvent> & Pick<DockerEvent, 'action' | 'containerId'>): void {
    const c = this.containers.get(event.containerId);
    const full: DockerEvent = {
      botId: c?.botId ?? null,
      exitCode: null,
      time: new Date(),
      ...event,
    };
    if (c) {
      if (full.action === 'die') {
        c.state = 'exited';
        c.exitCode = full.exitCode;
      }
      if (full.action === 'start') {
        c.state = 'running';
        c.exitCode = null;
        c.startedAt = full.time;
      }
    }
    for (const l of this.listeners) l(full);
  }

  listBotContainers(): Promise<ContainerSummary[]> {
    this.calls.push('list');
    return Promise.resolve([...this.containers.values()].map((c) => ({ ...c })));
  }
  start(containerId: string): Promise<void> {
    this.calls.push(`start:${containerId}`);
    this.emit({ action: 'start', containerId });
    return Promise.resolve();
  }
  stop(containerId: string): Promise<void> {
    this.calls.push(`stop:${containerId}`);
    this.emit({ action: 'die', containerId, exitCode: 0 });
    return Promise.resolve();
  }
  restart(containerId: string): Promise<void> {
    this.calls.push(`restart:${containerId}`);
    this.emit({ action: 'die', containerId, exitCode: 0 });
    this.emit({ action: 'start', containerId });
    return Promise.resolve();
  }
  logs(containerId: string, tail: number): Promise<LogLine[]> {
    return Promise.resolve(lastLines(this.logLines.get(containerId) ?? [], tail));
  }
  followLogs(
    containerId: string,
    tail: number,
    onLine: (line: LogLine) => void,
    signal: AbortSignal,
  ): Promise<void> {
    this.calls.push(`follow:${containerId}:${String(tail)}`);
    for (const l of lastLines(this.logLines.get(containerId) ?? [], tail)) onLine(l);
    return new Promise((resolve) => {
      if (signal.aborted) {
        resolve();
        return;
      }
      signal.addEventListener('abort', () => {
        resolve();
      });
    });
  }
  events(onEvent: (event: DockerEvent) => void, signal: AbortSignal): Promise<void> {
    this.listeners.add(onEvent);
    return new Promise((resolve) => {
      signal.addEventListener('abort', () => {
        this.listeners.delete(onEvent);
        resolve();
      });
    });
  }
  info(): Promise<DockerInfo> {
    return Promise.resolve({ serverVersion: 'fake', containersRunning: this.containers.size });
  }
}

/** Like Docker's `tail`: 0 means no backlog. `slice(-0)` would return everything. */
function lastLines(lines: readonly LogLine[], tail: number): LogLine[] {
  return tail <= 0 ? [] : lines.slice(-tail);
}
