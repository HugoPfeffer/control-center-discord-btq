import type * as React from 'react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { getPlatformEvents, getPlatformStatus, listBots, sendTestAlert } from '../api/client';
import type { Bot, PlatformStatus } from '../api/types';
import { Badge } from '../components/Badge';
import { Card } from '../components/Card';
import { ErrorNote } from '../components/ErrorNote';
import { PageHeader } from '../components/PageHeader';
import { Spinner } from '../components/Spinner';
import { Tile } from '../components/Tile';
import { TimeAgo } from '../components/TimeAgo';
import { useAnnounce } from '../components/Announcer';
import { stateWords } from '../components/Layout';
import { botTone, eventTone } from '../components/tones';
import { useAsyncAction } from '../hooks/useAsyncAction';
import { usePolling } from '../hooks/usePolling';
import { summarizePayload } from './botFormat';

const NOT_SENT = 'Not sent: no webhook configured or the webhook rejected it.';

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'unexpected error';
}

function StatusCard({
  status,
  error,
}: {
  status: PlatformStatus | undefined;
  error: unknown;
}): React.JSX.Element {
  const current = status;
  return (
    <Card title="Status" sub="This VM, polled every 10 s" span={3}>
      <ErrorNote error={error} />
      {current === undefined ? (
        error === null ? (
          <Spinner label="Loading status" />
        ) : null
      ) : (
        <div className="tiles">
          <Tile
            icon="grid"
            tone="neutral"
            value={current.version}
            label="Control plane"
            note={
              <>
                started <TimeAgo iso={current.startedAt} />
              </>
            }
          />
          <Tile
            icon="signal"
            tone={current.postgres.ok === true ? 'good' : 'bad'}
            value={current.postgres.ok === true ? 'ok' : 'down'}
            label="Postgres"
            note={current.postgres.ok === true ? 'accepting connections' : 'not answering'}
          />
          <Tile
            icon="server"
            tone={current.docker.ok === true ? 'good' : 'bad'}
            value={current.docker.ok === true ? 'ok' : 'down'}
            label="Docker"
            note={
              current.docker.ok === true
                ? `server ${current.docker.serverVersion ?? 'unknown'} · ${String(current.docker.containersRunning ?? 0)} containers`
                : 'not answering'
            }
          />
          <Tile
            icon="bell"
            tone={current.alertWebhookConfigured ? 'good' : 'warn'}
            value={current.alertWebhookConfigured ? 'webhook set' : 'no webhook'}
            label="Alerts"
            note={
              current.alertWebhookConfigured ? 'health changes go to Discord' : 'nothing is sent'
            }
          />
        </div>
      )}
    </Card>
  );
}

function BotsCard({ bots, error }: { bots: Bot[] | undefined; error: unknown }): React.JSX.Element {
  return (
    <Card title="Bots" sub="Each bot on this VM, with its state">
      <ErrorNote error={error} />
      {bots === undefined && error === null ? <Spinner label="Loading bots" /> : null}
      {bots?.length === 0 ? <p className="muted">No bots yet.</p> : null}
      {bots !== undefined && bots.length > 0 ? (
        <ul className="bot-list">
          {bots.map((bot) => {
            const tone = botTone(bot);
            return (
              <li key={bot.id} className="row">
                <span className={`dot tone-${tone}`} aria-hidden="true" />
                <Link to={`/bots/${encodeURIComponent(bot.id)}`}>{bot.name}</Link>
                <span className="muted small">{stateWords(bot)}</span>
              </li>
            );
          })}
        </ul>
      ) : null}
    </Card>
  );
}

export function PlatformPage(): React.JSX.Element {
  const status = usePolling(getPlatformStatus, 10000, []);
  const bots = usePolling(listBots, 10000, []);
  const events = usePolling(() => getPlatformEvents(50), 15000, []);
  const announce = useAnnounce();
  const [alertSent, setAlertSent] = useState<boolean | null>(null);
  const testAlert = useAsyncAction(async (): Promise<void> => {
    setAlertSent(null);
    try {
      const sent = await sendTestAlert();
      setAlertSent(sent);
      announce(sent ? 'Test alert sent.' : NOT_SENT);
    } catch (failure: unknown) {
      announce(`Could not send the test alert: ${messageOf(failure)}`);
      throw failure;
    }
  });

  const current = status.data;
  const eventList = events.data;
  return (
    <>
      <PageHeader title="Platform" sub="The control plane and the VM it runs on" />
      <div className="grid">
        <StatusCard status={current} error={status.error} />

        <Card title="Operators" sub="Discord accounts allowed to sign in">
          {current === undefined ? null : current.adminDiscordIds.length === 0 ? (
            <p className="muted">none</p>
          ) : (
            <ul className="operator-list">
              {current.adminDiscordIds.map((discordId) => (
                <li key={discordId} className="mono">
                  {discordId}
                </li>
              ))}
            </ul>
          )}
          <p className="small muted">
            Set by PLATFORM_ADMIN_DISCORD_IDS; edit the env file to change.
          </p>
        </Card>

        <Card title="Alerts" sub="Discord webhook for health changes">
          <div className="stack">
            <p className="small muted">
              Sends one message to the alert channel so you can see the webhook works.
            </p>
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
            {alertSent === false ? <p>{NOT_SENT}</p> : null}
          </div>
        </Card>

        <BotsCard bots={bots.data} error={bots.error} />

        <Card title="Recent events" sub="Across the platform and every bot" span={3}>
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
                    <td>
                      <Badge tone={eventTone(event)}>{event.kind}</Badge>
                    </td>
                    <td className="mono">{summarizePayload(event.payload)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </Card>
      </div>
    </>
  );
}
