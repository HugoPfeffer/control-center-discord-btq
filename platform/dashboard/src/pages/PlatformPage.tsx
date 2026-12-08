import type * as React from 'react';
import { useState } from 'react';
import { getPlatformEvents, getPlatformStatus, sendTestAlert } from '../api/client';
import type { PlatformStatus } from '../api/types';
import { Badge, StatusBadge } from '../components/Badge';
import { ErrorNote } from '../components/ErrorNote';
import { Spinner } from '../components/Spinner';
import { TimeAgo } from '../components/TimeAgo';
import { useAsyncAction } from '../hooks/useAsyncAction';
import { usePolling } from '../hooks/usePolling';
import { summarizePayload } from './botFormat';

function StatusList({ status }: { status: PlatformStatus }): React.JSX.Element {
  return (
    <dl>
      <dt>Version</dt>
      <dd>{status.version}</dd>
      <dt>Started</dt>
      <dd>
        <TimeAgo iso={status.startedAt} />
      </dd>
      <dt>Postgres</dt>
      <dd>
        {status.postgres.ok === true ? <StatusBadge value="ok" /> : <Badge tone="bad">down</Badge>}
      </dd>
      <dt>Docker</dt>
      <dd>
        {status.docker.ok === true ? (
          <>
            <StatusBadge value="ok" /> server {status.docker.serverVersion ?? 'unknown'},{' '}
            {String(status.docker.containersRunning ?? 0)} containers running
          </>
        ) : (
          <Badge tone="bad">down</Badge>
        )}
      </dd>
      <dt>Bots</dt>
      <dd>{String(status.bots)}</dd>
      <dt>Alert webhook</dt>
      <dd>{status.alertWebhookConfigured ? 'configured' : 'not configured'}</dd>
      <dt>Operators</dt>
      <dd>
        {status.adminDiscordIds.length === 0 ? (
          <span className="muted">none</span>
        ) : (
          <div className="row">
            {status.adminDiscordIds.map((discordId) => (
              <span key={discordId} className="mono">
                {discordId}
              </span>
            ))}
          </div>
        )}
        <p className="muted">Set by PLATFORM_ADMIN_DISCORD_IDS; edit the env file to change.</p>
      </dd>
    </dl>
  );
}

export function PlatformPage(): React.JSX.Element {
  const status = usePolling(getPlatformStatus, 10000, []);
  const events = usePolling(() => getPlatformEvents(50), 15000, []);
  const [alertSent, setAlertSent] = useState<boolean | null>(null);
  const testAlert = useAsyncAction(async (): Promise<void> => {
    setAlertSent(null);
    setAlertSent(await sendTestAlert());
  });

  const current = status.data;
  const eventList = events.data;

  return (
    <div className="page">
      <div className="page-header">
        <h1>Platform</h1>
      </div>

      <section className="card">
        <h2>Status</h2>
        <ErrorNote error={status.error} />
        {current === undefined && status.error === null ? <Spinner label="Loading status" /> : null}
        {current !== undefined ? <StatusList status={current} /> : null}
      </section>

      <section className="card">
        <h2>Alerts</h2>
        <div className="stack">
          <div className="row">
            <button
              type="button"
              className="btn"
              disabled={testAlert.pending}
              onClick={() => {
                void testAlert.run();
              }}
            >
              Send test alert
            </button>
          </div>
          <ErrorNote error={testAlert.error} />
          {alertSent === true ? <p>Test alert sent.</p> : null}
          {alertSent === false ? (
            <p>Not sent: no webhook configured or the webhook rejected it.</p>
          ) : null}
        </div>
      </section>

      <section className="card">
        <h2>Recent events</h2>
        <ErrorNote error={events.error} />
        {eventList === undefined && events.error === null ? (
          <Spinner label="Loading events" />
        ) : null}
        {eventList?.length === 0 ? <p className="muted">No platform events yet.</p> : null}
        {eventList !== undefined && eventList.length > 0 ? (
          <table className="table" aria-label="Recent events">
            <thead>
              <tr>
                <th>Time</th>
                <th>Bot</th>
                <th>Kind</th>
                <th>Payload</th>
              </tr>
            </thead>
            <tbody>
              {eventList.map((event) => (
                <tr key={event.id}>
                  <td>
                    <TimeAgo iso={event.occurredAt} />
                  </td>
                  <td>{event.botId ?? 'platform'}</td>
                  <td>{event.kind}</td>
                  <td className="mono">{summarizePayload(event.payload)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </section>
    </div>
  );
}
