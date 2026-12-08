import type * as React from 'react';

export interface SpinnerProps {
  label?: string;
}

export function Spinner({ label }: SpinnerProps): React.JSX.Element {
  return (
    <div role="status" className="spinner">
      <span className="spinner-dot" aria-hidden="true" />
      <span>{label ?? 'Loading'}</span>
    </div>
  );
}
