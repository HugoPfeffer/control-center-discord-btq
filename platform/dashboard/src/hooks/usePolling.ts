import { useCallback, useEffect, useRef, useState } from 'react';

export interface PollingState<T> {
  data: T | undefined;
  error: unknown;
  loading: boolean;
  refresh: () => Promise<void>;
}

interface LoadState<T> {
  data: T | undefined;
  error: unknown;
  loading: boolean;
}

interface CycleKey {
  intervalMs: number;
  deps: readonly unknown[];
}

function initialLoadState<T>(): LoadState<T> {
  return { data: undefined, error: null, loading: true };
}

function sameCycle(key: CycleKey, intervalMs: number, deps: readonly unknown[]): boolean {
  return (
    key.intervalMs === intervalMs &&
    key.deps.length === deps.length &&
    key.deps.every((value, index) => Object.is(value, deps[index]))
  );
}

/**
 * Loads at once and every `intervalMs`. Keeps the last data when a later load fails.
 * Only the most recently started load may update the state, so a slow poll cannot overwrite a
 * newer `refresh()`. When `deps` change, the previous data is dropped and the new cycle starts
 * loading. Results that arrive after unmount or after `deps` change are ignored.
 */
export function usePolling<T>(
  load: () => Promise<T>,
  intervalMs: number,
  deps: readonly unknown[],
): PollingState<T> {
  const [state, setState] = useState<LoadState<T>>(initialLoadState<T>);
  const [cycleKey, setCycleKey] = useState<CycleKey>({ intervalMs, deps });
  const cycleRef = useRef<(() => Promise<void>) | null>(null);
  const sequenceRef = useRef(0);

  // A new dependency cycle drops the previous data during render, before the new load starts.
  const changed = !sameCycle(cycleKey, intervalMs, deps);
  if (changed) {
    setCycleKey({ intervalMs, deps });
    setState(initialLoadState<T>());
  }

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const once = async (): Promise<void> => {
      sequenceRef.current += 1;
      const mine = sequenceRef.current;
      const isLatest = (): boolean => alive && mine === sequenceRef.current;
      try {
        const data = await load();
        if (isLatest()) setState({ data, error: null, loading: false });
      } catch (error: unknown) {
        if (isLatest()) setState((previous) => ({ ...previous, error, loading: false }));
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

  const view = changed ? initialLoadState<T>() : state;
  return { data: view.data, error: view.error, loading: view.loading, refresh };
}
