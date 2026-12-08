import type * as React from 'react';
import { Link } from 'react-router-dom';
import { listBots } from '../api/client';
import type { Bot } from '../api/types';
import { Badge, StatusBadge } from '../components/Badge';
import { ErrorNote } from '../components/ErrorNote';
import { Spinner } from '../components/Spinner';
import { TimeAgo } from '../components/TimeAgo';
import { usePolling } from '../hooks/usePolling';
import { BotActions } from './BotActions';
import { deliveryBadgeProps, deliveryLabel, isPrivilegedIntent } from './botFormat';

function BotRow({ bot, onChanged }: { bot: Bot; onChanged: () => void }): React.JSX.Element {
  return (
    <tr>
      <td>
        <Link to={`/bots/${encodeURIComponent(bot.id)}`}>{bot.name}</Link>
        <div className="muted mono">{bot.id}</div>
        {bot.state === 'unprovisioned' ? (
          <div className="mono">{`docker compose run --rm control-plane provision ${bot.id}`}</div>
        ) : null}
      </td>
      <td>{bot.version ?? <span className="muted">none</span>}</td>
      <td>
        <StatusBadge value={bot.state} />
      </td>
      <td>
        {bot.health === null ? (
          <span className="muted">no data</span>
        ) : (
          <>
            <StatusBadge value={bot.health.status} /> <TimeAgo iso={bot.health.checkedAt} />
          </>
        )}
      </td>
      <td>
        {bot.config.stale ? (
          <Badge tone="warn" {...deliveryBadgeProps(bot)}>
            {deliveryLabel(bot)}
          </Badge>
        ) : (
          deliveryLabel(bot)
        )}
      </td>
      <td>
        {bot.guildCount === null ? <span className="muted">no data</span> : String(bot.guildCount)}
      </td>
      <td>
        <div className="row">
          {bot.intents.length === 0 ? <span className="muted">none</span> : null}
          {bot.intents.map((intent) =>
            isPrivilegedIntent(intent) ? (
              <Badge key={intent} tone="warn">
                {intent}
              </Badge>
            ) : (
              <span key={intent}>{intent}</span>
            ),
          )}
        </div>
      </td>
      <td>
        <BotActions bot={bot} onChanged={onChanged} />
      </td>
    </tr>
  );
}

export function BotsPage(): React.JSX.Element {
  const list = usePolling(listBots, 5000, []);
  const bots = list.data;
  const refresh = (): void => {
    void list.refresh();
  };

  return (
    <div className="page">
      <div className="page-header">
        <h1>Bots</h1>
      </div>
      {list.loading ? <Spinner label="Loading bots" /> : null}
      <ErrorNote error={list.error} />
      {bots?.length === 0 ? (
        <p className="muted">No bots yet. Add one to compose.yaml and deploy.</p>
      ) : null}
      {bots !== undefined && bots.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th>Bot</th>
              <th>Version</th>
              <th>State</th>
              <th>Health</th>
              <th>Config</th>
              <th>Guilds</th>
              <th>Intents</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {bots.map((bot) => (
              <BotRow key={bot.id} bot={bot} onChanged={refresh} />
            ))}
          </tbody>
        </table>
      ) : null}
    </div>
  );
}
