import type * as React from 'react';

export type Tone = 'good' | 'warn' | 'bad' | 'neutral';

export interface BadgeProps {
  tone: Tone;
  title?: string;
  children: React.ReactNode;
}

export function Badge({ tone, title, children }: BadgeProps): React.JSX.Element {
  return (
    <span className={`badge badge-${tone}`} title={title}>
      {children}
    </span>
  );
}

const TONES = new Map<string, Tone>([
  ['ok', 'good'],
  ['running', 'good'],
  ['degraded', 'warn'],
  ['starting', 'warn'],
  ['stopping', 'warn'],
  ['stale', 'warn'],
  ['unreachable', 'bad'],
  ['crash_looping', 'bad'],
]);

export interface StatusBadgeProps {
  value: string;
}

export function StatusBadge({ value }: StatusBadgeProps): React.JSX.Element {
  const tone = TONES.get(value) ?? 'neutral';
  return <Badge tone={tone}>{value.replaceAll('_', ' ')}</Badge>;
}
