import type * as React from 'react';
import type { HealthBucket } from '../api/types';

export interface HealthStripProps {
  buckets: HealthBucket[];
  label: string;
  compact?: boolean;
}

const CLASS_FOR: Record<'ok' | 'degraded' | 'starting' | 'stopping' | 'unreachable', string> = {
  ok: 'health-ok',
  degraded: 'health-degraded',
  starting: 'health-starting',
  stopping: 'health-stopping',
  unreachable: 'health-unreachable',
};

/**
 * The 24 h status words: ok share of the buckets with data, then the counts of the other statuses.
 * Starting and stopping both count as starting.
 */
export function stripWords(buckets: HealthBucket[]): string {
  const withData = buckets.filter((bucket): bucket is NonNullable<HealthBucket> => bucket !== null);
  if (withData.length === 0) return 'No samples yet';
  const count = (...statuses: string[]): number =>
    withData.filter((bucket) => statuses.includes(bucket)).length;
  const okShare = (count('ok') / withData.length) * 100;
  const parts = [
    `${okShare.toFixed(0)}% ok`,
    count('degraded') > 0 ? `${String(count('degraded'))} degraded` : '',
    count('starting', 'stopping') > 0 ? `${String(count('starting', 'stopping'))} starting` : '',
    count('unreachable') > 0 ? `${String(count('unreachable'))} unreachable` : '',
  ];
  return parts.filter((part) => part !== '').join(' · ');
}

/** One cell per 15 minute bucket, coloured by its worst status. The words in the accessible name carry the status. */
export function HealthStrip({ buckets, label, compact }: HealthStripProps): React.JSX.Element {
  const classes = compact === true ? 'health-strip compact' : 'health-strip';
  return (
    <div
      className={classes}
      role="img"
      aria-label={`${label} health, last 24 hours: ${stripWords(buckets)}`}
    >
      {buckets.map((bucket, index) => (
        <span
          key={index}
          className={`health-cell ${bucket === null ? 'health-none' : CLASS_FOR[bucket]}`}
        />
      ))}
    </div>
  );
}

/** The colour key under a strip. */
export function HealthLegend(): React.JSX.Element {
  return (
    <div className="legend">
      <span>
        <i className="dot health-ok" aria-hidden="true" />
        ok
      </span>
      <span>
        <i className="dot health-degraded" aria-hidden="true" />
        degraded or starting
      </span>
      <span>
        <i className="dot health-unreachable" aria-hidden="true" />
        unreachable
      </span>
      <span>
        <i className="dot health-none" aria-hidden="true" />
        no data
      </span>
    </div>
  );
}
