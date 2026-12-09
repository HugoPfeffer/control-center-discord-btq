import type * as React from 'react';

export interface PageHeaderProps {
  title: string;
  sub?: React.ReactNode;
  crumb?: React.ReactNode;
  right?: React.ReactNode;
}

/** The top of every page: an optional crumb, the h1, a sub line, and a slot on the right. */
export function PageHeader({ title, sub, crumb, right }: PageHeaderProps): React.JSX.Element {
  return (
    <header className="topline">
      <div>
        {crumb === undefined ? null : <p className="crumb">{crumb}</p>}
        <h1>{title}</h1>
        {sub === undefined ? null : <p className="muted">{sub}</p>}
      </div>
      {right === undefined ? null : <div>{right}</div>}
    </header>
  );
}
