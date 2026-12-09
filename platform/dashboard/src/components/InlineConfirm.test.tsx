import type * as React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { InlineConfirm } from './InlineConfirm';

describe('InlineConfirm', () => {
  it('shows the question and gives the confirm button focus', () => {
    render(
      <InlineConfirm
        question="Stop hello?"
        confirmLabel="Stop"
        danger
        onConfirm={() => undefined}
        onCancel={() => undefined}
      />,
    );
    expect(screen.getByText('Stop hello?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stop' })).toHaveFocus();
  });

  it('calls onConfirm and onCancel from their buttons', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <InlineConfirm
        question="Restart hello?"
        confirmLabel="Restart"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Restart' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('cancels on Escape', async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(
      <InlineConfirm
        question="Restart hello?"
        confirmLabel="Restart"
        onConfirm={() => undefined}
        onCancel={onCancel}
      />,
    );
    await user.keyboard('{Escape}');
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('returns focus to the control that opened it', async () => {
    const user = userEvent.setup();
    function Harness(): React.JSX.Element {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button
            type="button"
            onClick={() => {
              setOpen(true);
            }}
          >
            Open
          </button>
          {open ? (
            <InlineConfirm
              question="Restart hello?"
              confirmLabel="Restart"
              onConfirm={() => {
                setOpen(false);
              }}
              onCancel={() => {
                setOpen(false);
              }}
            />
          ) : null}
        </>
      );
    }
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Open' }));
    expect(screen.getByRole('button', { name: 'Restart' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('button', { name: 'Restart' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus();
  });
});

describe('InlineConfirm focus', () => {
  it('does not try to focus an opener that is disabled by the time the confirm closes', async () => {
    const user = userEvent.setup();
    function Harness(): React.JSX.Element {
      const [open, setOpen] = useState(false);
      const [disabled, setDisabled] = useState(false);
      return (
        <>
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              setOpen(true);
            }}
          >
            Open
          </button>
          {open ? (
            <InlineConfirm
              question="Restart hello?"
              confirmLabel="Restart"
              onConfirm={() => {
                setDisabled(true);
                setOpen(false);
              }}
              onCancel={() => {
                setOpen(false);
              }}
            />
          ) : null}
        </>
      );
    }
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await user.click(screen.getByRole('button', { name: 'Restart' }));
    expect(screen.queryByRole('button', { name: 'Restart' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Open' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Open' })).not.toHaveFocus();
    expect(document.body).toHaveFocus();
  });
});
