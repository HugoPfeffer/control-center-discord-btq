import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client';
import { Badge, StatusBadge } from './Badge';
import { ConfirmButton } from './ConfirmButton';
import { ErrorNote } from './ErrorNote';
import { formatAgo, TimeAgo } from './TimeAgo';

describe('StatusBadge', () => {
  it.each([
    ['ok', 'badge-good'],
    ['running', 'badge-good'],
    ['degraded', 'badge-warn'],
    ['starting', 'badge-warn'],
    ['stopping', 'badge-warn'],
    ['stale', 'badge-warn'],
    ['unreachable', 'badge-bad'],
    ['crash_looping', 'badge-bad'],
    ['weird', 'badge-neutral'],
  ])('renders %s with the %s tone', (value, className) => {
    render(<StatusBadge value={value} />);
    expect(screen.getByText(value.replaceAll('_', ' '))).toHaveClass(className);
  });

  it('turns underscores into spaces in the text', () => {
    render(<StatusBadge value="crash_looping" />);
    expect(screen.getByText('crash looping')).toBeInTheDocument();
  });
});

describe('Badge', () => {
  it('renders its children with the tone class', () => {
    render(<Badge tone="warn">v3 applied</Badge>);
    expect(screen.getByText('v3 applied')).toHaveClass('badge', 'badge-warn');
  });
});

describe('ErrorNote', () => {
  it('renders nothing for null or undefined', () => {
    const { container, rerender } = render(<ErrorNote error={null} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<ErrorNote error={undefined} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the message of an ApiError and of an Error in an alert', () => {
    const { rerender } = render(<ErrorNote error={new ApiError(409, 'bot is busy')} />);
    expect(screen.getByRole('alert')).toHaveTextContent('bot is busy');

    rerender(<ErrorNote error={new Error('network down')} />);
    expect(screen.getByRole('alert')).toHaveTextContent('network down');
  });
});

describe('ConfirmButton', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('calls onConfirm only when window.confirm returns true', () => {
    const onConfirm = vi.fn();
    const confirm = vi.spyOn(window, 'confirm');
    render(
      <ConfirmButton confirm="Restart hello?" onConfirm={onConfirm}>
        Restart
      </ConfirmButton>,
    );

    confirm.mockReturnValueOnce(false);
    fireEvent.click(screen.getByRole('button', { name: 'Restart' }));
    expect(confirm).toHaveBeenCalledWith('Restart hello?');
    expect(onConfirm).not.toHaveBeenCalled();

    confirm.mockReturnValueOnce(true);
    fireEvent.click(screen.getByRole('button', { name: 'Restart' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('is disabled when asked', () => {
    render(
      <ConfirmButton confirm="?" onConfirm={() => undefined} disabled>
        Stop
      </ConfirmButton>,
    );
    expect(screen.getByRole('button', { name: 'Stop' })).toBeDisabled();
  });
});

describe('TimeAgo', () => {
  const now = Date.parse('2026-12-08T12:00:00.000Z');

  it('formats the elapsed time in steps', () => {
    expect(formatAgo('2026-12-08T11:59:55.000Z', now)).toBe('just now');
    expect(formatAgo('2026-12-08T11:59:48.000Z', now)).toBe('12 s ago');
    expect(formatAgo('2026-12-08T11:57:00.000Z', now)).toBe('3 min ago');
    expect(formatAgo('2026-12-08T10:00:00.000Z', now)).toBe('2 h ago');
    expect(formatAgo('2026-12-04T12:00:00.000Z', now)).toBe('4 d ago');
  });

  it('renders the ISO string as the title and "never" for null', () => {
    const iso = new Date(Date.now() - 3 * 60_000).toISOString();
    const { unmount } = render(<TimeAgo iso={iso} />);
    expect(screen.getByText('3 min ago')).toHaveAttribute('title', iso);
    unmount();

    render(<TimeAgo iso={null} />);
    expect(screen.getByText('never')).toBeInTheDocument();
  });
});
