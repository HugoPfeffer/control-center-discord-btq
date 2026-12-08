import type * as React from 'react';
import { useEffect, useState } from 'react';

/** Human text for the time between `iso` and `nowMs`. */
export function formatAgo(iso: string, nowMs: number): string {
  const seconds = Math.max(0, Math.floor((nowMs - Date.parse(iso)) / 1000));
  if (seconds < 10) return 'just now';
  if (seconds < 60) return `${String(seconds)} s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${String(minutes)} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${String(hours)} h ago`;
  return `${String(Math.floor(hours / 24))} d ago`;
}

function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => {
      setNow(Date.now());
    }, intervalMs);
    return () => {
      clearInterval(id);
    };
  }, [intervalMs]);
  return now;
}

export interface TimeAgoProps {
  iso: string | null;
}

export function TimeAgo({ iso }: TimeAgoProps): React.JSX.Element {
  const now = useNow(15_000);
  if (iso === null) return <span className="muted">never</span>;
  return (
    <time dateTime={iso} title={iso}>
      {formatAgo(iso, now)}
    </time>
  );
}
