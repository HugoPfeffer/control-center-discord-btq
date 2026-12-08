import { useCallback, useState } from 'react';

export interface AsyncActionState<A extends unknown[]> {
  run: (...args: A) => Promise<void>;
  pending: boolean;
  error: unknown;
  clearError: () => void;
}

/** Wraps an action with pending and error state. `run` never rejects. */
export function useAsyncAction<A extends unknown[]>(
  action: (...args: A) => Promise<void>,
): AsyncActionState<A> {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const run = useCallback(
    async (...args: A): Promise<void> => {
      setPending(true);
      setError(null);
      try {
        await action(...args);
      } catch (failure: unknown) {
        setError(failure);
      } finally {
        setPending(false);
      }
    },
    [action],
  );

  const clearError = useCallback((): void => {
    setError(null);
  }, []);

  return { run, pending, error, clearError };
}
