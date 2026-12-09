/**
 * Polls every running, provisioned bot's /v1/health, records it, clears the
 * crash-loop mark when a bot reaches ok, and alerts on prolonged degraded or
 * unreachable states (5 and 2 minutes, docs/06-operations.md).
 */
import type { Alerter } from '../alerts/webhook.js';
import type { HealthStatus, Store } from '../db/types.js';
import type { Logger } from '../logger.js';
import type { Supervisor } from './supervisor.js';

export interface HealthPollerOptions {
  store: Store;
  supervisor: Supervisor;
  alerter: Alerter;
  logger: Logger;
  intervalMs?: number;
  degradedAlertAfterMs?: number;
  unreachableAlertAfterMs?: number;
  now?: () => number;
}

export class HealthPoller {
  private timer: NodeJS.Timeout | null = null;
  private readonly badSince = new Map<
    string,
    { status: HealthStatus; since: number; alerted: boolean }
  >();
  private readonly now: () => number;

  constructor(private readonly o: HealthPollerOptions) {
    this.now = o.now ?? Date.now;
  }

  start(): void {
    const interval = this.o.intervalMs ?? 15_000;
    this.timer = setInterval(() => {
      void this.tick().catch((err: unknown) => {
        this.o.logger.error('health poll failed', { err });
      });
    }, interval);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(): Promise<void> {
    for (const rt of this.o.supervisor.list()) {
      if (!rt.row || rt.container?.state !== 'running') {
        this.badSince.delete(rt.id);
        continue;
      }
      const client = this.o.supervisor.clientFor(rt.row);
      if (!client) continue;
      const checkedAt = new Date(this.now());
      let status: HealthStatus;
      let configVersion: number | null = null;
      let payload: Record<string, unknown>;
      try {
        const health = await client.health();
        status = health.status;
        configVersion = health.configVersion;
        payload = health;
        // The bot answered, so a manifest the refresh could not read yet is readable now.
        await this.o.supervisor.syncManifest(rt.row);
      } catch (err) {
        status = 'unreachable';
        payload = { error: err instanceof Error ? err.message : String(err) };
      }
      await this.o.store.insertHealth({ botId: rt.id, checkedAt, status, configVersion, payload });
      await this.track(rt.id, status, payload);
      if (status === 'ok' && rt.row.state === 'crash_looping') {
        await this.o.store.updateBot(rt.id, { state: 'running' });
        rt.row.state = 'running';
      }
    }
  }

  private async track(
    botId: string,
    status: HealthStatus,
    payload: Record<string, unknown>,
  ): Promise<void> {
    if (status !== 'degraded' && status !== 'unreachable') {
      this.badSince.delete(botId);
      return;
    }
    const existing = this.badSince.get(botId);
    const entry =
      existing?.status === status ? existing : { status, since: this.now(), alerted: false };
    this.badSince.set(botId, entry);
    const limit =
      status === 'degraded'
        ? (this.o.degradedAlertAfterMs ?? 5 * 60_000)
        : (this.o.unreachableAlertAfterMs ?? 2 * 60_000);
    if (!entry.alerted && this.now() - entry.since >= limit) {
      entry.alerted = true;
      const checks = payload['checks'];
      const failing =
        typeof checks === 'object' && checks !== null
          ? Object.entries(checks as Record<string, string>)
              .filter(([, v]) => v === 'fail')
              .map(([k]) => k)
          : [];
      const discord = payload['discord'] as { connected?: boolean } | undefined;
      if (discord?.connected === false) failing.push('discord');
      await this.o.store.insertEvent(botId, `health.${status}`, {
        failing,
        sinceMs: this.now() - entry.since,
      });
      await this.o.alerter.send({
        kind: status === 'degraded' ? 'health.degraded' : 'health.unreachable',
        botId,
        title:
          status === 'degraded'
            ? 'Bot degraded for over 5 minutes'
            : 'Bot unreachable for over 2 minutes',
        lines: failing.length > 0 ? [`failing: ${failing.join(', ')}`] : [],
      });
    }
  }
}
