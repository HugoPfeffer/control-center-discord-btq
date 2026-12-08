import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useAsyncAction } from './useAsyncAction';

describe('useAsyncAction', () => {
  it('tracks pending while the action runs and passes arguments through', async () => {
    let finish: () => void = () => undefined;
    const action = vi.fn(
      (_id: string) =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const { result } = renderHook(() => useAsyncAction(action));

    let running: Promise<void> = Promise.resolve();
    act(() => {
      running = result.current.run('hello');
    });
    expect(result.current.pending).toBe(true);
    expect(action).toHaveBeenCalledWith('hello');

    await act(async () => {
      finish();
      await running;
    });
    expect(result.current.pending).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it('captures a failure in error without rejecting, and clearError resets it', async () => {
    const failure = new Error('nope');
    const action = vi.fn(() => Promise.reject(failure));
    const { result } = renderHook(() => useAsyncAction(action));

    await act(async () => {
      await expect(result.current.run()).resolves.toBeUndefined();
    });
    expect(result.current.error).toBe(failure);
    expect(result.current.pending).toBe(false);

    act(() => {
      result.current.clearError();
    });
    expect(result.current.error).toBeNull();
  });
});
