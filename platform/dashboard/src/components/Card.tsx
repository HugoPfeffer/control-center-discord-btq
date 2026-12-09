import type * as React from 'react';

export interface CardProps {
  title: string;
  sub?: React.ReactNode;
  right?: React.ReactNode;
  span?: 1 | 2 | 3;
  keep?: boolean;
  className?: string;
  children?: React.ReactNode;
}

/** A raised card with a heading, sub line and right slot. `span` 2 or 3 widens it on the overview grid. */
export function Card({
  title,
  sub,
  right,
  span,
  keep,
  className,
  children,
}: CardProps): React.JSX.Element {
  const classes = ['card'];
  if (span === 2) classes.push('span2');
  if (span === 3) classes.push('span3');
  if (keep) classes.push('keep');
  if (className !== undefined) classes.push(className);
  return (
    <section className={classes.join(' ')}>
      <div className="card-head">
        <div>
          <h2>{title}</h2>
          {sub === undefined ? null : <p className="card-sub">{sub}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}
