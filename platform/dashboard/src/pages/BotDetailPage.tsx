import type * as React from 'react';
import { Fragment } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ApiError, getBot, getBotEvents, getGuilds, getHealth } from '../api/client';
import type { Bot, Guild, HealthSample, PlatformEvent } from '../api/types';
import { StatusBadge } from '../components/Badge';
import { ErrorNote } from '../components/ErrorNote';
import { Spinner } from '../components/Spinner';
import { TimeAgo } from '../components/TimeAgo';
import { type PollingState, usePolling } from '../hooks/usePolling';
import { BotActions } from './BotActions';
import { discordLine, healthChecks, summarizePayload } from './botFormat';

interface GuildsResult {
  guilds: Guild[];
  unavailable: boolean;
}

function HealthSection({ poll }: { poll: PollingState<HealthSample[]> }): React.JSX.Element {
  const samples = poll.data;
  const sorted =
    samples === undefined
      ? []
      : [...samples].sort((a, b) => Date.parse(a.checkedAt) - Date.parse(b.checkedAt));
  const latest = sorted.at(-1);

  return (
    <section className="card">
      <h2>Health</h2>
      <ErrorNote error={poll.error} />
      {samples === undefined && poll.error === null ? <Spinner label="Loading health" /> : null}
      {samples !== undefined && sorted.length === 0 ? (
        <p className="muted">No samples in the last 24 hours.</p>
      ) : null}
      {sorted.length > 0 ? (
        <div className="health-strip" role="img" aria-label="Health for the last 24 hours">
          {sorted.map((sample, index) => (
            <span
              key={`${sample.checkedAt}-${String(index)}`}
              className={`health-cell health-${sample.status}`}
              title={`${sample.checkedAt} ${sample.status}`}
            />
          ))}
        </div>
      ) : null}
      {sorted.length > 0 ? (
        <p className="muted">
          One cell per sample, newest on the right. Green is ok, amber is degraded or starting, red
          is unreachable.
        </p>
      ) : null}
      {latest !== undefined ? (
        <>
          <p>Discord: {discordLine(latest.payload)}</p>
          <table className="table" aria-label="Latest health checks">
            <thead>
              <tr>
                <th>Check</th>
                <th>Result</th>
              </tr>
            </thead>
            <tbody>
              {healthChecks(latest.payload).map(([name, result]) => (
                <tr key={name}>
                  <td>{name}</td>
                  <td>{result}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}
    </section>
  );
}

function GuildsSection({ poll }: { poll: PollingState<GuildsResult> }): React.JSX.Element {
  const data = poll.data;
  let body: React.ReactNode;
  if (data === undefined) {
    body = poll.error === null ? <Spinner label="Loading guilds" /> : null;
  } else if (data.unavailable) {
    body = <p className="muted">Guild list unavailable: the bot is not running.</p>;
  } else if (data.guilds.length === 0) {
    body = <p className="muted">Not in any server yet.</p>;
  } else {
    body = (
      <ul>
        {data.guilds.map((guild) => (
          <li key={guild.id}>
            {guild.name} <span className="mono muted">{guild.id}</span>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <section className="card">
      <h2>Guilds</h2>
      <ErrorNote error={poll.error} />
      {body}
    </section>
  );
}

function ManifestSection({ bot }: { bot: Bot }): React.JSX.Element {
  const capabilities = Object.entries(bot.capabilities);
  return (
    <section className="card">
      <h2>Manifest</h2>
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
        <pre className="mono">{JSON.stringify(bot.manifest, null, 2)}</pre>
      )}
    </section>
  );
}

function EventsSection({ poll }: { poll: PollingState<PlatformEvent[]> }): React.JSX.Element {
  const events = poll.data;
  return (
    <section className="card">
      <h2>Recent events</h2>
      <ErrorNote error={poll.error} />
      {events === undefined && poll.error === null ? <Spinner label="Loading events" /> : null}
      {events?.length === 0 ? <p className="muted">No events yet.</p> : null}
      {events !== undefined && events.length > 0 ? (
        <table className="table" aria-label="Recent events">
          <thead>
            <tr>
              <th>Time</th>
              <th>Kind</th>
              <th>Payload</th>
            </tr>
          </thead>
          <tbody>
            {events.map((event) => (
              <tr key={event.id}>
                <td>
                  <TimeAgo iso={event.occurredAt} />
                </td>
                <td>{event.kind}</td>
                <td className="mono">{summarizePayload(event.payload)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}

export function BotDetailPage(): React.JSX.Element {
  const params = useParams();
  const id = params['id'] ?? '';
  const botPoll = usePolling(() => getBot(id), 5000, [id]);
  const healthPoll = usePolling(() => getHealth(id), 30000, [id]);
  const guildPoll = usePolling(() => getGuilds(id), 15000, [id]);
  const eventPoll = usePolling(() => getBotEvents(id, 50), 15000, [id]);

  const backLink = (
    <p>
      <Link to="/">Back to bots</Link>
    </p>
  );

  if (botPoll.error instanceof ApiError && botPoll.error.status === 404) {
    return (
      <div className="page">
        {backLink}
        <h1>Unknown bot</h1>
        <p>
          No bot has the id <span className="mono">{id}</span>.
        </p>
      </div>
    );
  }

  const bot = botPoll.data;
  if (bot === undefined) {
    return (
      <div className="page">
        {backLink}
        <ErrorNote error={botPoll.error} />
        {botPoll.error === null ? <Spinner label="Loading bot" /> : null}
      </div>
    );
  }

  const encodedId = encodeURIComponent(id);
  return (
    <div className="page">
      {backLink}
      <div className="page-header">
        <div>
          <h1>{bot.name}</h1>
          <div className="row">
            <span className="mono muted">{bot.id}</span>
            <span className="muted">version {bot.version ?? 'unknown'}</span>
          </div>
          <div className="row">
            <StatusBadge value={bot.state} />
            {bot.health === null ? (
              <span className="muted">no health data</span>
            ) : (
              <StatusBadge value={bot.health.status} />
            )}
          </div>
        </div>
        <div className="stack">
          <BotActions
            bot={bot}
            onChanged={() => {
              void botPoll.refresh();
            }}
          />
          <div className="row">
            <Link to={`/bots/${encodedId}/config`}>Configuration</Link>
            <Link to={`/bots/${encodedId}/logs`}>Logs</Link>
          </div>
        </div>
      </div>
      <ErrorNote error={botPoll.error} />
      <HealthSection poll={healthPoll} />
      <GuildsSection poll={guildPoll} />
      <ManifestSection bot={bot} />
      <EventsSection poll={eventPoll} />
    </div>
  );
}
