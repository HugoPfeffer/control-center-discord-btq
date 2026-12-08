import type * as React from 'react';
import { useId, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ApiError, getBot, getConfig, getGuilds, listRevisions } from '../api/client';
import type { ConfigView } from '../api/types';
import { ErrorNote } from '../components/ErrorNote';
import { Spinner } from '../components/Spinner';
import { usePolling } from '../hooks/usePolling';
import type { ConfigSchema } from '../schema-form/types';
import { ConfigGlobalTab } from './ConfigGlobalTab';
import { ConfigGuildTab } from './ConfigGuildTab';
import { ConfigHistoryTab } from './ConfigHistoryTab';

const GLOBAL_TAB = 'global';
const HISTORY_TAB = 'history';
const GUILD_PREFIX = 'guild:';
const SNOWFLAKE = /^[0-9]{15,22}$/;

/** The one place the API's opaque schema object meets the form's schema type. */
function asConfigSchema(value: Record<string, unknown>): ConfigSchema {
  return value;
}

function statusLine(config: ConfigView): string {
  if (config.version === 0) return 'no stored configuration yet · bot runs on schema defaults';
  const applied = config.delivery.appliedVersion ?? 0;
  return `stored v${String(config.version)} · bot runs v${String(applied)}`;
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

export function ConfigPage(): React.JSX.Element {
  const params = useParams();
  const id = params['id'] ?? '';
  const encodedId = encodeURIComponent(id);
  const configPoll = usePolling(() => getConfig(id), 10_000, [id]);
  const guildsPoll = usePolling(() => getGuilds(id), 30_000, [id]);
  const botPoll = usePolling(() => getBot(id), 10_000, [id]);
  const revisionsPoll = usePolling(() => listRevisions(id), 30_000, [id]);
  const [selected, setSelected] = useState(GLOBAL_TAB);
  const [added, setAdded] = useState<string[]>([]);
  const [guildInput, setGuildInput] = useState('');
  const [guildError, setGuildError] = useState<string | null>(null);
  const guildInputId = useId();

  const config = configPoll.data;
  const error = configPoll.error;

  if (config === undefined && error instanceof ApiError && error.status === 404) {
    return (
      <div className="page">
        <p>
          <Link to="/">Back to bots</Link>
        </p>
        <h1>Unknown bot</h1>
        <p>
          No bot has the id <span className="mono">{id}</span>.
        </p>
      </div>
    );
  }

  const botName = botPoll.data?.name ?? id;
  const header = (
    <div className="page-header">
      <div>
        <h1>{`Configuration: ${botName}`}</h1>
        <div className="row">
          <Link to={`/bots/${encodedId}`}>Back to bot</Link>
          <Link to={`/bots/${encodedId}/logs`}>Logs</Link>
        </div>
      </div>
    </div>
  );

  if (config === undefined) {
    const manifestMissing = error instanceof ApiError && error.status === 409;
    return (
      <div className="page">
        {header}
        {manifestMissing ? (
          <p className="notice notice-warn" role="status">
            This bot&apos;s manifest has not been seen yet. Start the bot once so the control plane
            can read its schema.
          </p>
        ) : null}
        {!manifestMissing && error !== null ? <ErrorNote error={error} /> : null}
        {error === null ? <Spinner label="Loading configuration" /> : null}
      </div>
    );
  }

  const schema = asConfigSchema(config.schema);
  const guilds = guildsPoll.data?.guilds ?? [];
  const guildName = (guildId: string): string =>
    guilds.find((guild) => guild.id === guildId)?.name ?? guildId;
  const overridesSupported = botPoll.data?.capabilities['guildOverrides'] === true;
  const liveAndStored = unique([...guilds.map((guild) => guild.id), ...Object.keys(config.guilds)]);
  const guildIds = overridesSupported ? unique([...liveAndStored, ...added]) : [];
  const showAddForm = overridesSupported && liveAndStored.length === 0;

  const tabs: { key: string; label: string }[] = [
    { key: GLOBAL_TAB, label: 'Global' },
    ...guildIds.map((guildId) => ({ key: `${GUILD_PREFIX}${guildId}`, label: guildName(guildId) })),
    { key: HISTORY_TAB, label: 'History' },
  ];
  const active = tabs.some((tab) => tab.key === selected) ? selected : GLOBAL_TAB;
  const activeGuild = active.startsWith(GUILD_PREFIX) ? active.slice(GUILD_PREFIX.length) : null;

  const refreshConfig = (): void => {
    void configPoll.refresh();
    void revisionsPoll.refresh();
  };

  const addGuild = (event: React.SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const guildId = guildInput.trim();
    if (!SNOWFLAKE.test(guildId)) {
      setGuildError('Enter a Discord server id: 15 to 22 digits.');
      return;
    }
    setAdded((previous) => unique([...previous, guildId]));
    setSelected(`${GUILD_PREFIX}${guildId}`);
    setGuildInput('');
    setGuildError(null);
  };

  return (
    <div className="page">
      {header}
      <p className="muted">{statusLine(config)}</p>
      {config.delivery.stale ? (
        <div className="notice notice-warn" role="status">
          <p>The bot has not applied the stored configuration.</p>
          {config.delivery.lastError === null ? null : <p>{config.delivery.lastError}</p>}
        </div>
      ) : null}
      <ErrorNote error={error} />
      <div className="tabs" role="tablist">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={tab.key === active}
            className={tab.key === active ? 'tab tab-active' : 'tab'}
            onClick={() => {
              setSelected(tab.key);
            }}
          >
            {tab.label}
          </button>
        ))}
        {showAddForm ? (
          <form className="row" onSubmit={addGuild} noValidate>
            <label htmlFor={guildInputId}>Add server by id</label>
            <input
              id={guildInputId}
              type="text"
              inputMode="numeric"
              value={guildInput}
              onChange={(event) => {
                setGuildInput(event.target.value);
              }}
            />
            <button type="submit" className="btn btn-small">
              Add
            </button>
            {guildError === null ? null : (
              <span className="field-error" role="alert">
                {guildError}
              </span>
            )}
          </form>
        ) : null}
      </div>
      <div role="tabpanel">
        {active === GLOBAL_TAB ? (
          <ConfigGlobalTab botId={id} config={config} schema={schema} onChanged={refreshConfig} />
        ) : null}
        {activeGuild === null ? null : (
          <ConfigGuildTab
            key={activeGuild}
            botId={id}
            guildId={activeGuild}
            config={config}
            schema={schema}
            onChanged={refreshConfig}
          />
        )}
        {active === HISTORY_TAB ? (
          <ConfigHistoryTab
            botId={id}
            revisions={revisionsPoll.data}
            error={revisionsPoll.error}
            guildName={guildName}
            onRestored={refreshConfig}
          />
        ) : null}
      </div>
    </div>
  );
}
