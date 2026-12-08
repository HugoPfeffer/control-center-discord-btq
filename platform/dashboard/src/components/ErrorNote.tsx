import type * as React from 'react';

export interface ErrorNoteProps {
  error: unknown;
}

/** Shows an error message. Renders nothing for null or undefined. ApiError and Error show their message. */
export function ErrorNote({ error }: ErrorNoteProps): React.JSX.Element | null {
  if (error === null || error === undefined) return null;
  let message = 'Unexpected error';
  if (error instanceof Error) message = error.message;
  else if (typeof error === 'string') message = error;
  return (
    <div role="alert" className="notice notice-error">
      {message}
    </div>
  );
}
