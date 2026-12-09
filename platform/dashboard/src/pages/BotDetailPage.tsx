import type * as React from 'react';
import { Fragment, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ApiError,
  getBot,
  getBotEvents,
  getGuilds,
  getHealth,
  getHealthSummary,
} from '../api/client';
import type { Bot, Guild, HealthSample, PlatformEvent } from '../api/types';
import { Badge, StatusBadge, type Tone } from '../components/Badge';
import { BotHeader } from '../components/BotHeader';
import { Card } from '../components/Card';
import { ErrorNote } from '../components/ErrorNote';
import { HealthLegend, HealthStrip, stripWords } from '../components/HealthStrip';
import { LatencyChart, latencyOf } from '../components/LatencyChart';
import { PageHeader } from '../components/PageHeader';
import { Spinner } from '../components/Spinner';
import { Tile } from '../components/Tile';
import { TimeAgo } from '../components/TimeAgo';
import { botTone, eventTone } from '../components/tones';
import { usePolling } from '../hooks/usePolling';
import { summarizePayload } from './botFormat';

const HEALTH_TONES = new Map<string, Tone>([
  ['ok', 'good'],
  ['degraded', 'warn'],
  ['unreachable', 'bad'],
]);

/** The tone of one health status on its own tile: ok good, degraded warn, unreachable bad, the rest neutral. */
function healthTone(status: string): Tone {
  return HEALTH_TONES.get(status) ?? 'neutral';
}

/** Samples oldest first. Returns a copy, so the poll's data is not reordered. */
function chronological(samples: readonly HealthSample[]): HealthSample[] {
  return [...samples].sort((a, b) => Date.parse(a.checkedAt) - Date.parse(b.checkedAt));
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const mid = sorted[middle] ?? 0;
  if (sorted.length % 2 === 1) return mid;
  return ((sorted[middle - 1] ?? 0) + mid) / 2;
}

/** "3 min", "3 h" or "2 d": the time since `iso`, for the "up for" note. */
function upFor(iso: string, nowMs: number): string {
  const minutes = Math.max(0, Math.floor((nowMs - Date.parse(iso)) / 60_000));
  if (minutes < 60) return `${String(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${String(hours)} h`;
  return `${String(Math.floor(hours / 24))} d`;
}

function clockText(iso: string): string {
  return new Date(iso).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });
}

/**
 * The note under the latency tile. A failed health request is not "no latency reported": the tile says the checks
 * could not be loaded, and nothing is shown while the first load is still running.
 */
function latencyNote(
  healthPoll: { data: HealthSample[] | undefined; error: unknown },
  numbers: readonly number[],
): string | undefined {
  if (healthPoll.data === undefined) {
    return healthPoll.error === null ? undefined : 'health checks unavailable';
  }
  if (numbers.length === 0) return 'no latency reported';
  return `median 24 h: ${String(Math.round(median(numbers)))} ms`;
}

interface GuildsResult {
  guilds: Guild[];
  unavailable: boolean;
}

/** The State tile. Its "up for" note is re-counted every 15 s, so the clock is read outside render. */
function StateTile({ bot }: { bot: Bot }): React.JSX.Element {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 15_000);
    return () => {
      clearInterval(timer);
    };
  }, []);
  const startedAt = bot.container?.startedAt ?? null;
  let note: string | undefined;
  if (startedAt !== null) {
    note =
      bot.state === 'running' ? `up for ${upFor(startedAt, now)}` : `since ${clockText(startedAt)}`;
  }
  return (
    <Tile
      icon="power"
      tone={botTone(bot)}
      value={<StatusBadge value={bot.state} />}
      label="State"
      note={note}
    />
  );
}

function GuildsCard({
  guilds,
  error,
}: {
  guilds: GuildsResult | undefined;
  error: unknown;
}): React.JSX.Element {
  let body: React.ReactNode;
  if (guilds === undefined) {
    body = error === null ? <Spinner label="Loading guilds" /> : null;
  } else if (guilds.unavailable) {
    body = <p className="muted">Guild list unavailable: the bot is not running.</p>;
  } else if (guilds.guilds.length === 0) {
    body = <p className="muted">Not in any server yet.</p>;
  } else {
    body = (
      <ul>
        {guilds.guilds.map((guild) => (
          <li key={guild.id}>
            {guild.name} <span className="mono muted">{guild.id}</span>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <Card title="Guilds">
      <ErrorNote error={error} />
      {body}
    </Card>
  );
}

function ManifestCard({ bot }: { bot: Bot }): React.JSX.Element {
  const capabilities = Object.entries(bot.capabilities);
  return (
    <Card title="Manifest" span={2}>
      <dl>
        <dt>Description</dt>
        <dd>{bot.description ?? <span className="muted">none</span>}</dd>
        <dt>Discord intents</dt>
        <dd>
          {bot.intents.length === 0 ? (
            <span className="muted">none</span>
          ) : (
            <span className="mono">{bot.intents.join(', ')}</span>
          )}
        </dd>
        {capabilities.map(([name, enabled]) => (
          <Fragment key={name}>
            <dt>Capability {name}</dt>
            <dd>{enabled ? 'yes' : 'no'}</dd>
          </Fragment>
        ))}
      </dl>
      {bot.manifest === null ? (
        <p className="muted">Manifest not fetched yet. Start the bot once.</p>
      ) : (
        <details>
          <summary>Show the manifest</summary>
          <pre className="mono">{JSON.stringify(bot.manifest, null, 2)}</pre>
        </details>
      )}
    </Card>
  );
}

function EventsCard({
  events,
  error,
}: {
  events: PlatformEvent[] | undefined;
  error: unknown;
}): React.JSX.Element {
  return (
    <Card title="Recent events" span={3}>
      <ErrorNote error={error} />
      {events === undefined && error === null ? <Spinner label="Loading events" /> : null}
      {events?.length === 0 ? <p className="muted">No events yet.</p> : null}
      {events !== undefined && events.length > 0 ? (
        <table className="table" aria-label="Recent events">
          <thead>
            <tr>
              <th>Time</th>
              <th>Kind</th>
              <th>Summary</th>
            </tr>
          </thead>
          <tbody>
            {events.map((event) => (
              <tr key={event.id}>
                <td>
                  <TimeAgo iso={event.occurredAt} />
                </td>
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
  );
}

export function BotDetailPage(): React.JSX.Element {
  const params = useParams();
  const id = params['id'] ?? '';
  const botPoll = usePolling(() => getBot(id), 5000, [id]);
  const healthPoll = usePolling(() => getHealth(id), 30000, [id]);
  const summaryPoll = usePolling(() => getHealthSummary(24, 15), 60000, [id]);
  const guildPoll = usePolling(() => getGuilds(id), 15000, [id]);
  const eventPoll = usePolling(() => getBotEvents(id, 50), 15000, [id]);

  if (botPoll.error instanceof ApiError && botPoll.error.status === 404) {
    return (
      <PageHeader
        crumb={<Link to="/">Overview</Link>}
        title="Unknown bot"
        sub={
          <>
            No bot has the id <span className="mono">{id}</span>.
          </>
        }
      />
    );
  }

  const bot = botPoll.data;
  if (bot === undefined) {
    return (
      <>
        <PageHeader crumb={<Link to="/">Overview</Link>} title={id} />
        <ErrorNote error={botPoll.error} />
        {botPoll.error === null ? <Spinner label="Loading bot" /> : null}
      </>
    );
  }

  const samples = healthPoll.data === undefined ? [] : chronological(healthPoll.data);
  const numbers = samples.flatMap((sample) => {
    const ms = latencyOf(sample);
    return ms === null ? [] : [ms];
  });
  const latestLatency = numbers.at(-1);
  const recent = samples.slice(-10).reverse();
  const buckets = summaryPoll.data?.bots.find((entry) => entry.id === id)?.buckets ?? [];
  return (
    <>
      <PageHeader
        crumb={
          <>
            <Link to="/">Overview</Link> / {bot.name}
          </>
        }
        title={bot.name}
        sub={bot.description ?? 'No description in the manifest'}
      />
      <BotHeader
        bot={bot}
        onChanged={() => {
          void botPoll.refresh();
        }}
      />
      <ErrorNote error={botPoll.error} />
      <div className="grid">
        <Card title="Right now" span={3}>
          <div className="tiles">
            <StateTile bot={bot} />
            {bot.state === 'running' && bot.health !== null ? (
              <Tile
                icon="activity"
                tone={healthTone(bot.health.status)}
                value={bot.health.status.replaceAll('_', ' ')}
                label="Health"
                note={
                  <>
                    checked <TimeAgo iso={bot.health.checkedAt} />
                  </>
                }
              />
            ) : (
              <Tile
                icon="activity"
                tone="neutral"
                value="not checked"
                label="Health"
                note={bot.state === 'running' ? 'no check back yet' : 'the bot is not running'}
              />
            )}
            <Tile
              icon="signal"
              tone="neutral"
              value={latestLatency === undefined ? '–' : `${String(Math.round(latestLatency))} ms`}
              label="Gateway latency"
              note={latencyNote(healthPoll, numbers)}
            />
            <Tile
              icon="users"
              tone="neutral"
              value={bot.guildCount === null ? '–' : String(bot.guildCount)}
              label="Guilds"
              note={bot.guildCount === null ? 'unavailable' : 'from the bot'}
            />
          </div>
        </Card>

        <Card
          title="Health"
          span={2}
          keep
          sub="Worst status per 15 minutes over the last 24 h, newest on the right"
        >
          {summaryPoll.data === undefined ? (
            summaryPoll.error === null ? (
              <Spinner label="Loading health" />
            ) : (
              <ErrorNote error={summaryPoll.error} />
            )
          ) : (
            <>
              <ErrorNote error={summaryPoll.error} />
              <HealthStrip buckets={buckets} label={bot.name} />
              <p className="small">{stripWords(buckets)}</p>
              <HealthLegend />
            </>
          )}
          <details>
            <summary>Latest checks</summary>
            {healthPoll.data === undefined ? (
              healthPoll.error === null ? (
                <Spinner label="Loading checks" />
              ) : (
                <p className="muted">The latest checks could not be loaded.</p>
              )
            ) : recent.length === 0 ? (
              <p className="muted">No samples in the last 24 hours.</p>
            ) : (
              <table className="table" aria-label="Latest health checks">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Status</th>
                    <th>Config version</th>
                  </tr>
                </thead>
                <tbody>
                  {recent.map((sample, index) => (
                    <tr key={`${sample.checkedAt}-${String(index)}`}>
                      <td>
                        <TimeAgo iso={sample.checkedAt} />
                      </td>
                      <td>
                        <StatusBadge value={sample.status} />
                      </td>
                      <td>{sample.configVersion === null ? '–' : String(sample.configVersion)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </details>
        </Card>

        <Card title="Gateway latency" sub="From the health checks, last 24 h">
          {healthPoll.data === undefined ? (
            healthPoll.error === null ? (
              <Spinner label="Loading latency" />
            ) : (
              <ErrorNote error={healthPoll.error} />
            )
          ) : (
            <>
              <ErrorNote error={healthPoll.error} />
              <LatencyChart samples={samples} label={`${bot.name} gateway latency`} />
            </>
          )}
        </Card>

        <GuildsCard guilds={guildPoll.data} error={guildPoll.error} />
        <ManifestCard bot={bot} />
        <EventsCard events={eventPoll.data} error={eventPoll.error} />
      </div>
    </>
  );
}
