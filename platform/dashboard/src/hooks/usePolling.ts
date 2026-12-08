import { useCallback, useEffect, useRef, useState } from 'react';

export interface PollingState<T> {
  data: T | undefined;
  error: unknown;
  loading: boolean;
  refresh: () => Promise<void>;
}

/**
 * Loads at once and every `intervalMs`. Keeps the last data when a later load fails.
 * Results that arrive after unmount or after `deps` change are ignored.
 */
export function usePolling<T>(
  load: () => Promise<T>,
  intervalMs: number,
  deps: readonly unknown[],
): PollingState<T> {
  const [state, setState] = useState<{ data: T | undefined; error: unknown; loading: boolean }>({
    data: undefined,
    error: null,
    loading: true,
  });
  const cycleRef = useRef<(() => Promise<void>) | null>(null);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const once = async (): Promise<void> => {
      try {
        const data = await load();
        if (alive) setState({ data, error: null, loading: false });
      } catch (error: unknown) {
        if (alive) setState((previous) => ({ ...previous, error, loading: false }));
      }
    };

    const cycle = async (): Promise<void> => {
      await once();
      if (!alive) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        void cycle();
      }, intervalMs);
    };

    cycleRef.current = cycle;
    void cycle();

    return () => {
      alive = false;
      clearTimeout(timer);
      cycleRef.current = null;
    };
    // The caller supplies the dependency list; `load` is re-created by the caller on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deps is the caller's explicit dependency list
  }, [intervalMs, ...deps]);

  const refresh = useCallback(async (): Promise<void> => {
    const cycle = cycleRef.current;
    if (cycle) await cycle();
  }, []);

  return { data: state.data, error: state.error, loading: state.loading, refresh };
}
