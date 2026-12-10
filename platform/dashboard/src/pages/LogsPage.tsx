import type * as React from 'react';
import { memo, useEffect, useId, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ApiError, getBot, logStreamUrl } from '../api/client';
import type { Bot } from '../api/types';
import { Badge, type Tone } from '../components/Badge';
import { BotHeader } from '../components/BotHeader';
import { Card } from '../components/Card';
import { ErrorNote } from '../components/ErrorNote';
import { PageHeader } from '../components/PageHeader';
import { usePolling } from '../hooks/usePolling';
import {
  appendCapped,
  isStructured,
  matchesFilter,
  parseServerError,
  type LogLevel,
  type ParsedLine,
  parseLogLine,
  parseStreamEvent,
  timeOf,
} from './logFormat';

const BUFFER_CAP = 2000;
const RECONNECT_DELAY_MS = 2000;
const MAX_RECONNECT_DELAY_MS = 30_000;
const TAIL_LINES = 500;
const FOLLOW_SLACK_PX = 20;

/** 'ended': the bot is not running, so the stream was not reopened after it closed. */
type Connection = 'connecting' | 'connected' | 'reconnecting' | 'ended';

const CONNECTION_TONES: Record<Connection, Tone> = {
  connecting: 'neutral',
  connected: 'good',
  reconnecting: 'warn',
  ended: 'neutral',
};

interface LogEntry {
  key: number;
  stream: string;
  line: ParsedLine;
}

interface Feed {
  lines: LogEntry[];
  pending: LogEntry[];
  paused: boolean;
  // True when the stream reconnected while paused: `pending` then holds a fresh replay of the
  // whole tail, which supersedes `lines` on Resume instead of being appended to them.
  replaced: boolean;
}

const EMPTY_FEED: Feed = { lines: [], pending: [], paused: false, replaced: false };

function toLevel(value: string): LogLevel {
  switch (value) {
    case 'info':
      return 'info';
    case 'warn':
      return 'warn';
    case 'error':
      return 'error';
    default:
      return 'debug';
  }
}

const LogLineView = memo(function LogLineView({ entry }: { entry: LogEntry }): React.JSX.Element {
  const { line, stream } = entry;
  const className = `log-line log-${line.level ?? 'info'}`;
  if (!isStructured(line)) {
    return (
      <div className={className}>
        {stream === 'stderr' ? <span className="log-dim">stderr </span> : null}
        {line.raw}
      </div>
    );
  }
  return (
    <div className={className}>
      {line.ts === null ? null : <span className="log-dim">{`${timeOf(line.ts)} `}</span>}
      {line.level === null ? null : <span>{`${line.level.toUpperCase()} `}</span>}
      {line.msg === null ? null : <span>{`${line.msg} `}</span>}
      {line.fields.map(([name, value], index) => (
        <span key={`${name}-${String(index)}`} className="log-dim">
          {`${name}=${value} `}
        </span>
      ))}
    </div>
  );
});

function download(botId: string, lines: readonly LogEntry[]): void {
  const text = lines.map((entry) => entry.line.raw).join('\n');
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${botId}-${new Date().toISOString()}.log`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  // Revoking at once can cancel the download in some browsers.
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

export function LogsPage(): React.JSX.Element {
  const params = useParams();
  const id = params['id'] ?? '';
  const botPoll = usePolling(() => getBot(id), 5000, [id]);
  if (botPoll.error instanceof ApiError && botPoll.error.status === 404) {
    // No bot, so no log stream is opened.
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
  // Keyed by bot so that navigating to another bot starts with fresh state.
  return (
    <LogsPageInner
      key={id}
      botId={id}
      bot={botPoll.data}
      botError={botPoll.error}
      onBotChanged={() => {
        void botPoll.refresh();
      }}
    />
  );
}

interface LogsPageInnerProps {
  botId: string;
  bot: Bot | undefined;
  botError: unknown;
  onBotChanged: () => void;
}

function LogsPageInner({
  botId,
  bot,
  botError,
  onBotChanged,
}: LogsPageInnerProps): React.JSX.Element {
  const [connection, setConnection] = useState<Connection>('connecting');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [feed, setFeed] = useState<Feed>(EMPTY_FEED);
  const [minLevel, setMinLevel] = useState<LogLevel>('debug');
  const [search, setSearch] = useState('');
  const [follow, setFollow] = useState(true);
  const viewRef = useRef<HTMLDivElement>(null);
  // A container that is not running closes its log follow as soon as the tail is replayed. Reopening
  // it would loop, so the stream reconnects only while the bot runs (or its state is not known yet).
  const stopped = bot !== undefined && bot.state !== 'running';
  const levelId = useId();
  const searchId = useId();
  const followId = useId();

  useEffect(() => {
    let alive = true;
    let source: EventSource | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let key = 0;
    let failures = 0;

    const connect = (): void => {
      const current = new EventSource(logStreamUrl(botId, TAIL_LINES));
      source = current;
      // The server re-sends the tail on every connection. A paused view keeps what the user is
      // reading and only the held lines are replaced by the replay.
      current.onopen = () => {
        if (!alive) return;
        failures = 0;
        setConnection('connected');
        setErrorMessage(null);
        setFeed((previous) =>
          previous.paused
            ? { ...previous, pending: [], replaced: true }
            : { ...previous, lines: [], pending: [], replaced: false },
        );
      };
      current.addEventListener('log', (event: MessageEvent) => {
        const envelope = parseStreamEvent(event.data);
        if (envelope === null || !alive) return;
        const entry: LogEntry = {
          key,
          stream: envelope.stream,
          line: parseLogLine(envelope.line),
        };
        key += 1;
        setFeed((previous) =>
          previous.paused
            ? { ...previous, pending: appendCapped(previous.pending, [entry], BUFFER_CAP) }
            : { ...previous, lines: appendCapped(previous.lines, [entry], BUFFER_CAP) },
        );
      });
      // A server `event: error` carries `{ error }`; transport failures carry no data.
      current.onerror = (event: Event) => {
        current.close();
        if (!alive) return;
        const data: unknown = event instanceof MessageEvent ? event.data : undefined;
        setErrorMessage(parseServerError(data));
        if (stopped) {
          setConnection('ended');
          return;
        }
        setConnection('reconnecting');
        // Doubles from 2 s up to 30 s while the stream keeps failing.
        const delay = Math.min(RECONNECT_DELAY_MS * 2 ** failures, MAX_RECONNECT_DELAY_MS);
        failures += 1;
        timer = setTimeout(connect, delay);
      };
    };

    connect();
    return () => {
      alive = false;
      clearTimeout(timer);
      source?.close();
    };
  }, [botId, stopped]);

  const visible = feed.lines.filter((entry) => matchesFilter(entry.line, minLevel, search));
  const lastKey = visible.at(-1)?.key;

  useEffect(() => {
    const view = viewRef.current;
    if (follow && view !== null) view.scrollTop = view.scrollHeight;
  }, [follow, lastKey]);

  const togglePause = (): void => {
    setFeed((previous) => {
      if (!previous.paused) return { ...previous, paused: true };
      const lines = previous.replaced
        ? appendCapped<LogEntry>([], previous.pending, BUFFER_CAP)
        : appendCapped(previous.lines, previous.pending, BUFFER_CAP);
      return { lines, pending: [], paused: false, replaced: false };
    });
  };

  const clear = (): void => {
    setFeed((previous) => ({ ...previous, lines: [], pending: [], replaced: false }));
  };

  return (
    <>
      <PageHeader
        crumb={
          <>
            <Link to="/">Overview</Link> / {bot?.name ?? botId}
          </>
        }
        title={`Logs: ${botId}`}
      />
      {bot === undefined ? null : <BotHeader bot={bot} onChanged={onBotChanged} />}
      <ErrorNote error={botError} />
      <div className="grid">
        <Card
          title="Live output"
          span={3}
          sub="Stdout and stderr from the container, newest at the bottom"
          right={
            <span role="status">
              <Badge tone={CONNECTION_TONES[connection]}>{connection}</Badge>
            </span>
          }
        >
          <div className="row">
            <label htmlFor={levelId}>Minimum level</label>
            <select
              id={levelId}
              className="control"
              value={minLevel}
              onChange={(event) => {
                setMinLevel(toLevel(event.target.value));
              }}
            >
              <option value="debug">All (debug)</option>
              <option value="info">Info</option>
              <option value="warn">Warn</option>
              <option value="error">Error</option>
            </select>
            <label htmlFor={searchId}>Search</label>
            <input
              id={searchId}
              className="control"
              type="text"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
              }}
            />
            <button type="button" className="btn btn-small" onClick={togglePause}>
              {feed.paused ? 'Resume' : 'Pause'}
            </button>
            <button type="button" className="btn btn-small" onClick={clear}>
              Clear
            </button>
            <button
              type="button"
              className="btn btn-small"
              onClick={() => {
                download(botId, feed.replaced ? feed.pending : [...feed.lines, ...feed.pending]);
              }}
            >
              Download
            </button>
            <label htmlFor={followId} className="row">
              <input
                id={followId}
                type="checkbox"
                checked={follow}
                onChange={(event) => {
                  setFollow(event.target.checked);
                }}
              />
              Follow
            </label>
          </div>
          <div className="row">
            {connection === 'ended' ? (
              <span className="muted">
                The bot is not running. Showing its last output; the stream reopens when it starts.
              </span>
            ) : null}
            {errorMessage === null ? null : (
              <span className="notice notice-error" role="alert">
                {errorMessage}
              </span>
            )}
            {feed.pending.length > 0 ? (
              <span className="muted">{`${String(feed.pending.length)} new lines`}</span>
            ) : null}
          </div>
          <div
            ref={viewRef}
            className="log-view"
            role="log"
            aria-label="Bot logs"
            onScroll={(event) => {
              const view = event.currentTarget;
              const distance = view.scrollHeight - view.scrollTop - view.clientHeight;
              setFollow(distance <= FOLLOW_SLACK_PX);
            }}
          >
            {visible.length === 0 ? <div className="log-empty">No log lines.</div> : null}
            {visible.map((entry) => (
              <LogLineView key={entry.key} entry={entry} />
            ))}
          </div>
        </Card>
      </div>
    </>
  );
}
