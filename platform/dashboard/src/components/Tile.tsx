import type * as React from 'react';
import type { Tone } from './Badge';
import { Icon, type IconName } from './Icon';

export interface TileProps {
  icon: IconName;
  tone: Tone;
  value: React.ReactNode;
  label: string;
  note?: React.ReactNode;
}

const TONE_CLASS: Record<Tone, string> = {
  good: 't-mint',
  warn: 't-amber',
  bad: 't-red',
  neutral: 't-muted',
};

/** A stat tile: an icon tinted by tone, the value, its label and a small note in the tone colour. */
export function Tile({ icon, tone, value, label, note }: TileProps): React.JSX.Element {
  const noteClass = tone === 'neutral' ? 'tile-note muted' : `tile-note ${TONE_CLASS[tone]}`;
  return (
    <div className="tile">
      <Icon name={icon} className={TONE_CLASS[tone]} />
      <div className="tile-value">{value}</div>
      <div className="tile-label">{label}</div>
      {note === undefined ? null : <div className={noteClass}>{note}</div>}
    </div>
  );
}
