import type * as React from 'react';
import { useCallback, useId, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ApiError, getBot, getConfig, getGuilds, listRevisions, resendConfig } from '../api/client';
import type { ConfigView, Guild } from '../api/types';
import { useAnnounce } from '../components/Announcer';
import { BotHeader } from '../components/BotHeader';
import { Card } from '../components/Card';
import { ErrorNote } from '../components/ErrorNote';
import { PageHeader } from '../components/PageHeader';
import { Spinner } from '../components/Spinner';
import { useAsyncAction } from '../hooks/useAsyncAction';
import { usePolling } from '../hooks/usePolling';
import type { ConfigSchema } from '../schema-form/types';
import { ConfigGlobalTab } from './ConfigGlobalTab';
import { ConfigGuildTab } from './ConfigGuildTab';
import { ConfigHistoryTab } from './ConfigHistoryTab';

const GLOBAL_TAB = 'global';
const HISTORY_TAB = 'history';
const GUILD_PREFIX = 'guild:';
const GLOBAL_SCOPE = '*';
const SNOWFLAKE = /^[0-9]{15,22}$/;

/** The one place the API's opaque schema object meets the form's schema type. */
function asConfigSchema(value: Record<string, unknown>): ConfigSchema {
  return value;
}

function statusLine(config: ConfigView): string {
  if (config.version === 0) return 'no stored configuration yet · bot runs on schema defaults';
  const applied = config.delivery.appliedVersion ?? 0;
  const pending = config.delivery.stale && config.delivery.lastError === null ? ' · applying…' : '';
  return `stored v${String(config.version)} · bot runs v${String(applied)}${pending}`;
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

/** Makes a tab key safe to use inside an element id. */
function domKey(key: string): string {
  return key.replace(/[^A-Za-z0-9_-]/g, '-');
}

/** The tab that Arrow, Home and End keys move to, or null for any other key. */
function nextTabIndex(key: string, index: number, count: number): number | null {
  switch (key) {
    case 'ArrowRight':
      return (index + 1) % count;
    case 'ArrowLeft':
      return (index - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

export function ConfigPage(): React.JSX.Element {
  const params = useParams();
  const id = params['id'] ?? '';
  // Keyed by bot id: tab selection and manually added guilds never carry over to another bot.
  return <ConfigPageInner key={id} botId={id} />;
}

interface ConfigPageInnerProps {
  botId: string;
}

function ConfigPageInner({ botId: id }: ConfigPageInnerProps): React.JSX.Element {
  const announce = useAnnounce();
  const tabIdBase = useId();
  const tabButtons = useRef(new Map<string, HTMLButtonElement>());
  const configPoll = usePolling(() => getConfig(id), 10_000, [id]);
  const guildsPoll = usePolling(() => getGuilds(id), 30_000, [id]);
  const botPoll = usePolling(() => getBot(id), 10_000, [id]);
  const revisionsPoll = usePolling(() => listRevisions(id), 30_000, [id]);
  const [selected, setSelected] = useState(GLOBAL_TAB);
  const [added, setAdded] = useState<string[]>([]);
  const [guildInput, setGuildInput] = useState('');
  const [guildError, setGuildError] = useState<string | null>(null);
  const [dirtyTabs, setDirtyTabs] = useState<Record<string, boolean>>({});
  // The guild list from the last successful poll. A poll that fails with 503 reports `unavailable`
  // and must not drop the tabs (and their unsaved edits) that were there before.
  const [lastLiveGuilds, setLastLiveGuilds] = useState<Guild[] | null>(null);
  const guildInputId = useId();
  const liveGuildPoll = guildsPoll.data;
  // Adopt a new successful guild list during render ("storing information from previous renders").
  if (
    liveGuildPoll !== undefined &&
    !liveGuildPoll.unavailable &&
    liveGuildPoll.guilds !== lastLiveGuilds
  ) {
    setLastLiveGuilds(liveGuildPoll.guilds);
  }

  const config = configPoll.data;
  const error = configPoll.error;
  const bot = botPoll.data;
  const botName = bot?.name ?? id;

  const setTabDirty = useCallback((key: string, dirty: boolean): void => {
    setDirtyTabs((previous) =>
      previous[key] === dirty ? previous : { ...previous, [key]: dirty },
    );
  }, []);

  const refreshAll = (): void => {
    void configPoll.refresh();
    void revisionsPoll.refresh();
    void botPoll.refresh();
  };

  const resend = useAsyncAction(async (): Promise<void> => {
    const version = await resendConfig(id);
    refreshAll();
    announce(`Sent v${String(version)} to ${botName} again.`);
  });

  const pageHeader = (
    <PageHeader
      title={botName}
      crumb={
        <>
          <Link to="/">Overview</Link> / {botName}
        </>
      }
    />
  );

  if (config === undefined && error instanceof ApiError && error.status === 404) {
    return (
      <div className="page">
        {bot === undefined ? (
          <>
            <PageHeader title="Unknown bot" />
            <p>
              <Link to="/">Back to bots</Link>
            </p>
            <p>
              No bot has the id <span className="mono">{id}</span>.
            </p>
          </>
        ) : (
          <>
            <PageHeader title={bot.name} />
            <p>
              <Link to="/">Back to bots</Link>
            </p>
            <p>
              {bot.name} is not provisioned, so it has no configuration yet. Provision it first,
              then configure it here.
            </p>
          </>
        )}
      </div>
    );
  }

  const botHeader = bot === undefined ? null : <BotHeader bot={bot} onChanged={refreshAll} />;

  if (config === undefined) {
    const manifestMissing = error instanceof ApiError && error.status === 409;
    return (
      <div className="page">
        {pageHeader}
        {botHeader}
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
  const guilds = lastLiveGuilds ?? [];
  const guildName = (guildId: string): string =>
    guilds.find((guild) => guild.id === guildId)?.name ?? guildId;
  const overridesSupported = bot?.capabilities['guildOverrides'] === true;
  // A guild tab with unsaved edits stays even when the server no longer lists its guild.
  const dirtyGuildIds = Object.keys(dirtyTabs)
    .filter((key) => dirtyTabs[key] === true && key.startsWith(GUILD_PREFIX))
    .map((key) => key.slice(GUILD_PREFIX.length));
  const liveAndStored = unique([
    ...guilds.map((guild) => guild.id),
    ...Object.keys(config.guilds),
    ...dirtyGuildIds,
  ]);
  const guildIds = overridesSupported ? unique([...liveAndStored, ...added]) : [];
  const showAddForm = overridesSupported && liveAndStored.length === 0;

  const tabs: { key: string; label: string }[] = [
    { key: GLOBAL_TAB, label: 'Global' },
    ...guildIds.map((guildId) => ({ key: `${GUILD_PREFIX}${guildId}`, label: guildName(guildId) })),
    { key: HISTORY_TAB, label: 'History' },
  ];
  const active = tabs.some((tab) => tab.key === selected) ? selected : GLOBAL_TAB;
  const tabDomId = (key: string): string => `${tabIdBase}-tab-${domKey(key)}`;
  const panelDomId = (key: string): string => `${tabIdBase}-panel-${domKey(key)}`;

  // Scopes with unsaved edits, named the way revisions name them: '*' for the global document.
  const dirtyScopes = new Set<string>();
  for (const [key, dirty] of Object.entries(dirtyTabs)) {
    if (!dirty) continue;
    if (key === GLOBAL_TAB) dirtyScopes.add(GLOBAL_SCOPE);
    else if (key.startsWith(GUILD_PREFIX)) dirtyScopes.add(key.slice(GUILD_PREFIX.length));
  }

  const onTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number): void => {
    const nextIndex = nextTabIndex(event.key, index, tabs.length);
    if (nextIndex === null) return;
    const target = tabs[nextIndex];
    if (target === undefined) return;
    event.preventDefault();
    setSelected(target.key);
    tabButtons.current.get(target.key)?.focus();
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

  const failedPush = config.delivery.stale && config.delivery.lastError !== null;

  return (
    <div className="page">
      {pageHeader}
      {botHeader}
      <Card title="Configuration" sub={statusLine(config)}>
        {failedPush ? (
          <div className="notice notice-warn" role="status">
            <p>{`The bot did not apply v${String(config.version)}: ${String(config.delivery.lastError)}`}</p>
            <button
              type="button"
              className="btn btn-small"
              disabled={resend.pending}
              onClick={() => {
                void resend.run();
              }}
            >
              Send again
            </button>
            <ErrorNote error={resend.error} />
          </div>
        ) : null}
        <ErrorNote error={error} />
        <div className="row">
          <span className="muted small">Editing</span>
          <div className="scope-tabs" role="tablist" aria-label="Configuration scope">
            {tabs.map((tab, index) => (
              <button
                key={tab.key}
                ref={(element) => {
                  if (element === null) tabButtons.current.delete(tab.key);
                  else tabButtons.current.set(tab.key, element);
                }}
                id={tabDomId(tab.key)}
                type="button"
                role="tab"
                aria-selected={tab.key === active}
                aria-controls={panelDomId(tab.key)}
                tabIndex={tab.key === active ? 0 : -1}
                className={tab.key === active ? 'tab tab-active' : 'tab'}
                onClick={() => {
                  setSelected(tab.key);
                }}
                onKeyDown={(event) => {
                  onTabKeyDown(event, index);
                }}
              >
                {dirtyTabs[tab.key] === true ? `${tab.label} (unsaved)` : tab.label}
              </button>
            ))}
          </div>
        </div>
        {showAddForm ? (
          <form className="row add-guild-form" onSubmit={addGuild} noValidate>
            <label htmlFor={guildInputId}>Add server by id</label>
            <input
              id={guildInputId}
              className="control"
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
        <div>
          <div
            id={panelDomId(GLOBAL_TAB)}
            role="tabpanel"
            hidden={active !== GLOBAL_TAB}
            aria-label="Global"
          >
            <ConfigGlobalTab
              botId={id}
              bot={bot}
              config={config}
              schema={schema}
              onChanged={refreshAll}
              onDirtyChange={(dirty) => {
                setTabDirty(GLOBAL_TAB, dirty);
              }}
            />
          </div>
          {guildIds.map((guildId) => {
            const tabKey = `${GUILD_PREFIX}${guildId}`;
            return (
              <div
                key={tabKey}
                id={panelDomId(tabKey)}
                role="tabpanel"
                hidden={active !== tabKey}
                aria-label={guildName(guildId)}
              >
                <ConfigGuildTab
                  botId={id}
                  guildId={guildId}
                  bot={bot}
                  config={config}
                  schema={schema}
                  onChanged={refreshAll}
                  onDirtyChange={(dirty) => {
                    setTabDirty(tabKey, dirty);
                  }}
                />
              </div>
            );
          })}
          <div
            id={panelDomId(HISTORY_TAB)}
            role="tabpanel"
            hidden={active !== HISTORY_TAB}
            aria-label="History"
          >
            <ConfigHistoryTab
              botId={id}
              revisions={revisionsPoll.data}
              error={revisionsPoll.error}
              guildName={guildName}
              dirtyScopes={dirtyScopes}
              onRestored={refreshAll}
            />
          </div>
        </div>
      </Card>
    </div>
  );
}
