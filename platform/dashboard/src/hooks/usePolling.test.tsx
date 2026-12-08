import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePolling } from './usePolling';

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe('usePolling', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('loads at once, polls on the interval, and keeps data when a load fails', async () => {
    vi.useFakeTimers();
    const failure = new Error('boom');
    const load = vi
      .fn<() => Promise<number>>()
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(2)
      .mockRejectedValueOnce(failure)
      .mockResolvedValue(4);

    const { result, unmount } = renderHook(() => usePolling(load, 1000, []));

    await advance(0);
    expect(load).toHaveBeenCalledTimes(1);
    expect(result.current.data).toBe(1);
    expect(result.current.loading).toBe(false);

    await advance(1000);
    expect(result.current.data).toBe(2);

    await advance(1000);
    expect(result.current.data).toBe(2);
    expect(result.current.error).toBe(failure);

    await advance(1000);
    expect(result.current.data).toBe(4);
    expect(result.current.error).toBeNull();

    unmount();
    const callsAtUnmount = load.mock.calls.length;
    await advance(5000);
    expect(load.mock.calls.length).toBe(callsAtUnmount);
  });

  it('refresh loads immediately', async () => {
    vi.useFakeTimers();
    const load = vi.fn<() => Promise<string>>().mockResolvedValue('x');
    const { result } = renderHook(() => usePolling(load, 60_000, []));

    await advance(0);
    expect(load).toHaveBeenCalledTimes(1);

    await act(async () => {
      await result.current.refresh();
    });
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('ignores a slow load that resolves after a newer refresh', async () => {
    vi.useFakeTimers();
    let resolveSlow: (value: string) => void = () => undefined;
    const load = vi
      .fn<() => Promise<string>>()
      .mockImplementationOnce(
        () =>
          new Promise<string>((resolve) => {
            resolveSlow = resolve;
          }),
      )
      .mockResolvedValueOnce('fresh');

    const { result } = renderHook(() => usePolling(load, 60_000, []));
    expect(result.current.data).toBeUndefined();

    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.data).toBe('fresh');

    resolveSlow('stale');
    await advance(0);
    expect(result.current.data).toBe('fresh');
    expect(result.current.error).toBeNull();
  });

  it('clears data when deps change and keeps it cleared until the new load resolves', async () => {
    vi.useFakeTimers();
    let resolveB: (value: string) => void = () => undefined;
    const loadFor = (id: string): Promise<string> =>
      id === 'a'
        ? Promise.resolve('A')
        : new Promise<string>((resolve) => {
            resolveB = resolve;
          });

    const { result, rerender } = renderHook(
      ({ id }: { id: string }) => usePolling(() => loadFor(id), 60_000, [id]),
      { initialProps: { id: 'a' } },
    );
    await advance(0);
    expect(result.current.data).toBe('A');

    rerender({ id: 'b' });
    expect(result.current.data).toBeUndefined();
    expect(result.current.loading).toBe(true);

    resolveB('B');
    await advance(0);
    expect(result.current.data).toBe('B');
    expect(result.current.loading).toBe(false);
  });
});
