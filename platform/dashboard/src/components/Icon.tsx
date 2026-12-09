import type * as React from 'react';

export type IconName =
  | 'grid'
  | 'bot'
  | 'server'
  | 'power'
  | 'users'
  | 'refresh'
  | 'bell'
  | 'activity'
  | 'signal'
  | 'check'
  | 'alert'
  | 'logout'
  | 'copy';

/** Line drawings on a 24 px grid, stroked with currentColor. Ported from the approved prototype, plus signal and copy. */
const PATHS: Record<IconName, React.JSX.Element> = {
  grid: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </>
  ),
  bot: (
    <>
      <rect x="4" y="8" width="16" height="12" rx="3" />
      <path d="M12 8V5M9 14h.01M15 14h.01" />
      <circle cx="12" cy="4" r="1" />
    </>
  ),
  server: (
    <>
      <rect x="3" y="4" width="18" height="7" rx="2" />
      <rect x="3" y="13" width="18" height="7" rx="2" />
      <path d="M7 7.5h.01M7 16.5h.01" />
    </>
  ),
  power: <path d="M12 3v9M6.3 6.3a8 8 0 1 0 11.4 0" />,
  users: (
    <path d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M17 4a4 4 0 0 1 0 8M22 21a6 6 0 0 0-4-5.6" />
  ),
  refresh: <path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5" />,
  bell: <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10 21a2 2 0 0 0 4 0" />,
  activity: <path d="M3 12h4l3-8 4 16 3-8h4" />,
  signal: <path d="M4 20v-4M9 20v-8M14 20v-12M19 20V4" />,
  check: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12.5l2.7 2.7L16 10" />
    </>
  ),
  alert: (
    <>
      <path d="M12 3l9.5 17h-19z" />
      <path d="M12 10v4M12 17.5h.01" />
    </>
  ),
  logout: <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />,
  copy: (
    <>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15V5a2 2 0 0 1 2-2h10" />
    </>
  ),
};

export interface IconProps {
  name: IconName;
  className?: string;
}

/** An inline SVG icon. Decorative: the words next to it or the accessible name carry the meaning. */
export function Icon({ name, className }: IconProps): React.JSX.Element {
  const classes = className === undefined ? 'ic' : `ic ${className}`;
  return (
    <svg
      className={classes}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}
