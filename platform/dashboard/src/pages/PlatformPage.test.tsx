import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, getPlatformEvents, getPlatformStatus, sendTestAlert } from '../api/client';
import type { PlatformEvent, PlatformStatus } from '../api/types';
import { PlatformPage } from './PlatformPage';
import type * as ClientModule from '../api/client';

vi.mock('../api/client', async () => {
  const actual = await vi.importActual<typeof ClientModule>('../api/client');
  return {
    ...actual,
    getPlatformStatus: vi.fn(),
    getPlatformEvents: vi.fn(),
    sendTestAlert: vi.fn(),
  };
});

function makeStatus(overrides: Partial<PlatformStatus>): PlatformStatus {
  return {
    version: '0.3.0',
    startedAt: '2026-12-08T08:00:00.000Z',
    postgres: { ok: true },
    docker: { ok: true, serverVersion: '27.1.0', containersRunning: 3 },
    alertWebhookConfigured: false,
    adminDiscordIds: ['123456789012345678'],
    bots: 2,
    ...overrides,
  };
}

function payloadOf(value: Record<string, unknown>): PlatformEvent['payload'] {
  return value;
}

function makeEvent(overrides: Partial<PlatformEvent>): PlatformEvent {
  return {
    id: 7,
    kind: 'alert.sent',
    payload: null,
    occurredAt: '2026-12-08T11:00:00.000Z',
    ...overrides,
  };
}

describe('PlatformPage', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getPlatformStatus).mockResolvedValue(makeStatus({}));
    vi.mocked(getPlatformEvents).mockResolvedValue([]);
  });

  it('renders the platform status values', async () => {
    render(<PlatformPage />);

    expect(await screen.findByRole('heading', { name: 'Platform' })).toBeInTheDocument();
    expect(screen.getByText('0.3.0')).toBeInTheDocument();
    expect(screen.getAllByText('ok')).toHaveLength(2);
    expect(screen.getByText(/server 27\.1\.0, 3 containers running/)).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByText('not configured')).toBeInTheDocument();
    expect(screen.getByText('123456789012345678')).toBeInTheDocument();
    expect(
      screen.getByText('Set by PLATFORM_ADMIN_DISCORD_IDS; edit the env file to change.'),
    ).toBeInTheDocument();
  });

  it('shows Postgres and Docker as down when they are', async () => {
    vi.mocked(getPlatformStatus).mockResolvedValue(
      makeStatus({ postgres: { ok: false }, docker: { ok: false } }),
    );
    render(<PlatformPage />);

    expect(await screen.findAllByText('down')).toHaveLength(2);
  });

  it('shows the error when the status cannot be loaded', async () => {
    vi.mocked(getPlatformStatus).mockRejectedValue(new ApiError(500, 'status failed'));
    render(<PlatformPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('status failed');
  });

  it('shows the recent platform events', async () => {
    vi.mocked(getPlatformEvents).mockResolvedValue([
      makeEvent({ botId: 'hello', kind: 'bot.crashed', payload: payloadOf({ exitCode: 1 }) }),
      makeEvent({ id: 8, botId: null, kind: 'alert.sent' }),
    ]);
    render(<PlatformPage />);

    const table = await screen.findByRole('table', { name: 'Recent events' });
    expect(within(table).getByText('hello')).toBeInTheDocument();
    expect(within(table).getByText('{"exitCode":1}')).toBeInTheDocument();
    expect(within(table).getByText('platform')).toBeInTheDocument();
  });

  it('reports a test alert that was sent', async () => {
    vi.mocked(sendTestAlert).mockResolvedValue(true);
    render(<PlatformPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Send test alert' }));

    expect(await screen.findByText('Test alert sent.')).toBeInTheDocument();
    expect(sendTestAlert).toHaveBeenCalledTimes(1);
  });

  it('reports a test alert that was not sent', async () => {
    vi.mocked(sendTestAlert).mockResolvedValue(false);
    render(<PlatformPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Send test alert' }));

    expect(
      await screen.findByText('Not sent: no webhook configured or the webhook rejected it.'),
    ).toBeInTheDocument();
  });

  it('shows the error when the test alert request fails', async () => {
    vi.mocked(sendTestAlert).mockRejectedValue(new ApiError(500, 'alert crashed'));
    render(<PlatformPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Send test alert' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('alert crashed');
  });
});
