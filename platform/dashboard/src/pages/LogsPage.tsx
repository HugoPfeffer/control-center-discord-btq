import type * as React from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { logStreamUrl } from '../api/client';
import {
  appendCapped,
  isStructured,
  matchesFilter,
  type LogLevel,
  type ParsedLine,
  parseLogLine,
  parseStreamEvent,
  timeOf,
} from './logFormat';

const BUFFER_CAP = 2000;
const RECONNECT_DELAY_MS = 2000;
const TAIL_LINES = 500;
const FOLLOW_SLACK_PX = 20;

type Connection = 'connecting' | 'connected' | 'reconnecting';

interface LogEntry {
  key: number;
  stream: string;
  line: ParsedLine;
}

interface Feed {
  lines: LogEntry[];
  pending: LogEntry[];
  paused: boolean;
}

const EMPTY_FEED: Feed = { lines: [], pending: [], paused: false };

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

function LogLineView({ entry }: { entry: LogEntry }): React.JSX.Element {
  const { line, stream } = entry;
  const className = `log-line log-${line.level ?? 'info'}`;
  if (!isStructured(line)) {
    return (
      <div className={className}>
        {stream === 'stderr' ? <span className="muted">stderr </span> : null}
        {line.raw}
      </div>
    );
  }
  return (
    <div className={className}>
      {line.ts === null ? null : <span className="muted">{`${timeOf(line.ts)} `}</span>}
      {line.level === null ? null : <span>{`${line.level.toUpperCase()} `}</span>}
      {line.msg === null ? null : <span>{`${line.msg} `}</span>}
      {line.fields.map(([name, value], index) => (
        <span key={`${name}-${String(index)}`} className="muted">
          {`${name}=${value} `}
        </span>
      ))}
    </div>
  );
}

function download(id: string, lines: readonly LogEntry[]): void {
  const text = lines.map((entry) => entry.line.raw).join('\n');
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${id}-${new Date().toISOString()}.log`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function LogsPage(): React.JSX.Element {
  const params = useParams();
  const id = params['id'] ?? '';
  const encodedId = encodeURIComponent(id);
  const [connection, setConnection] = useState<Connection>('connecting');
  const [feed, setFeed] = useState<Feed>(EMPTY_FEED);
  const [minLevel, setMinLevel] = useState<LogLevel>('debug');
  const [search, setSearch] = useState('');
  const [follow, setFollow] = useState(true);
  const viewRef = useRef<HTMLDivElement>(null);
  const levelId = useId();
  const searchId = useId();
  const followId = useId();

  useEffect(() => {
    let alive = true;
    let source: EventSource | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let key = 0;

    const connect = (): void => {
      const current = new EventSource(logStreamUrl(id, TAIL_LINES));
      source = current;
      // The server re-sends the tail on every connection, so the buffer starts again.
      current.onopen = () => {
        if (!alive) return;
        setConnection('connected');
        setFeed((previous) => ({ ...previous, lines: [], pending: [] }));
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
      current.onerror = () => {
        current.close();
        if (!alive) return;
        setConnection('reconnecting');
        timer = setTimeout(connect, RECONNECT_DELAY_MS);
      };
    };

    connect();
    return () => {
      alive = false;
      clearTimeout(timer);
      source?.close();
    };
  }, [id]);

  const visible = feed.lines.filter((entry) => matchesFilter(entry.line, minLevel, search));

  useEffect(() => {
    const view = viewRef.current;
    if (follow && view !== null) view.scrollTop = view.scrollHeight;
  }, [follow, visible.length]);

  const togglePause = (): void => {
    setFeed((previous) =>
      previous.paused
        ? {
            lines: appendCapped(previous.lines, previous.pending, BUFFER_CAP),
            pending: [],
            paused: false,
          }
        : { ...previous, paused: true },
    );
  };

  const clear = (): void => {
    setFeed((previous) => ({ ...previous, lines: [], pending: [] }));
  };

  return (
    <div className="page">
      <p>
        <Link to={`/bots/${encodedId}`}>Back to bot</Link> ·{' '}
        <Link to={`/bots/${encodedId}/config`}>Configuration</Link>
      </p>
      <div className="page-header">
        <h1>{`Logs: ${id}`}</h1>
      </div>
      <div className="row">
        <label htmlFor={levelId}>Minimum level</label>
        <select
          id={levelId}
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
            download(id, feed.lines);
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
        <span role="status">{connection}</span>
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
        {visible.length === 0 ? <div className="muted">No log lines.</div> : null}
        {visible.map((entry) => (
          <LogLineView key={entry.key} entry={entry} />
        ))}
      </div>
    </div>
  );
}
