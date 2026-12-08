/**
 * Discord webhook alerts (docs/06-operations.md). One message per bot per kind
 * per 15 minutes; a test alert bypasses the limit. Without ALERT_WEBHOOK_URL
 * the alert is logged and dropped.
 */
import type { Logger } from '../logger.js';

export type AlertKind =
  | 'container.died'
  | 'crash_loop'
  | 'health.degraded'
  | 'health.unreachable'
  | 'config.failed'
  | 'control_plane.started'
  | 'login.denied'
  | 'test';

export interface Alert {
  kind: AlertKind;
  botId: string | null;
  title: string;
  lines?: string[];
  /** Attached as a text file. */
  attachment?: { name: string; content: string };
}

export interface AlerterOptions {
  webhookUrl: string | null;
  logger: Logger;
  fetchImpl?: typeof fetch;
  now?: () => number;
  rateLimitMs?: number;
}

export class Alerter {
  private readonly lastSent = new Map<string, number>();
  readonly sent: Alert[] = [];

  constructor(private readonly options: AlerterOptions) {}

  async send(alert: Alert): Promise<boolean> {
    const now = (this.options.now ?? Date.now)();
    const key = `${alert.botId ?? '-'}:${alert.kind}`;
    const limit = this.options.rateLimitMs ?? 15 * 60_000;
    if (alert.kind !== 'test') {
      const last = this.lastSent.get(key);
      if (last !== undefined && now - last < limit) {
        this.options.logger.debug('alert rate limited', { kind: alert.kind, botId: alert.botId });
        return false;
      }
      this.lastSent.set(key, now);
    }
    this.sent.push(alert);
    if (!this.options.webhookUrl) {
      this.options.logger.warn('alert (no webhook configured)', {
        kind: alert.kind,
        botId: alert.botId,
        title: alert.title,
      });
      return false;
    }
    const content = [
      `**${alert.title}**${alert.botId ? ` · \`${alert.botId}\`` : ''}`,
      ...(alert.lines ?? []),
    ]
      .join('\n')
      .slice(0, 1900);
    try {
      const fetchImpl = this.options.fetchImpl ?? fetch;
      let res: Response;
      if (alert.attachment) {
        const form = new FormData();
        form.set('payload_json', JSON.stringify({ content }));
        form.set(
          'files[0]',
          new Blob([alert.attachment.content], { type: 'text/plain' }),
          alert.attachment.name,
        );
        res = await fetchImpl(this.options.webhookUrl, {
          method: 'POST',
          body: form,
          signal: AbortSignal.timeout(10_000),
        });
      } else {
        res = await fetchImpl(this.options.webhookUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ content }),
          signal: AbortSignal.timeout(10_000),
        });
      }
      if (!res.ok) {
        this.options.logger.warn('alert webhook rejected', {
          status: res.status,
          kind: alert.kind,
        });
        return false;
      }
      return true;
    } catch (err) {
      this.options.logger.warn('alert webhook failed', { kind: alert.kind, err });
      return false;
    }
  }
}
