import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  getPlatformEvents,
  getPlatformStatus,
  listBots,
  sendTestAlert,
} from '../api/client';
import type { PlatformEvent, PlatformStatus } from '../api/types';
import { Announcer } from '../components/Announcer';
import { makeBot } from '../components/testFixtures';
import { PlatformPage } from './PlatformPage';
import type * as ClientModule from '../api/client';

vi.mock('../api/client', async () => {
  const actual = await vi.importActual<typeof ClientModule>('../api/client');
  return {
    ...actual,
    getPlatformStatus: vi.fn(),
    getPlatformEvents: vi.fn(),
    sendTestAlert: vi.fn(),
    listBots: vi.fn(),
  };
});

const NOT_SENT = 'Not sent: no webhook configured or the webhook rejected it.';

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

function eventOf(overrides: Partial<PlatformEvent>): PlatformEvent {
  return {
    id: 7,
    botId: null,
    kind: 'alert.sent',
    payload: null,
    occurredAt: '2026-12-08T11:00:00.000Z',
    ...overrides,
  };
}

/** Runs the fake timers forward, and lets the polls that become due finish. */
async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function renderPage(): void {
  render(
    <MemoryRouter>
      <Announcer>
        <PlatformPage />
      </Announcer>
    </MemoryRouter>,
  );
}

describe('PlatformPage', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getPlatformStatus).mockResolvedValue(makeStatus({}));
    vi.mocked(getPlatformEvents).mockResolvedValue([]);
    vi.mocked(listBots).mockResolvedValue([]);
  });

  it('shows the title, the sub line and the four status tiles', async () => {
    renderPage();

    expect(await screen.findByRole('heading', { level: 1, name: 'Platform' })).toBeInTheDocument();
    expect(screen.getByText('The control plane and the VM it runs on')).toBeInTheDocument();
    expect(screen.getByText('0.3.0')).toBeInTheDocument();
    expect(screen.getByText('Control plane')).toBeInTheDocument();
    expect(screen.getAllByText('ok')).toHaveLength(2);
    expect(screen.getByText('server 27.1.0 · 3 containers')).toBeInTheDocument();
    expect(screen.getByText('no webhook')).toBeInTheDocument();
  });

  it('shows Postgres and Docker as down when they are', async () => {
    vi.mocked(getPlatformStatus).mockResolvedValue(
      makeStatus({ postgres: { ok: false }, docker: { ok: false } }),
    );
    renderPage();

    expect(await screen.findAllByText('down')).toHaveLength(2);
    expect(screen.getAllByText('not answering')).toHaveLength(2);
  });

  it('lists the operators read only', async () => {
    renderPage();

    expect(await screen.findByText('123456789012345678')).toBeInTheDocument();
    expect(
      screen.getByText('Set by PLATFORM_ADMIN_DISCORD_IDS; edit the env file to change.'),
    ).toBeInTheDocument();
  });

  it('shows the error when the status cannot be loaded', async () => {
    vi.mocked(getPlatformStatus).mockRejectedValue(new ApiError(500, 'status failed'));
    renderPage();

    expect(await screen.findByRole('alert')).toHaveTextContent('status failed');
  });

  it('lists each bot with its words, linking to its page', async () => {
    vi.mocked(listBots).mockResolvedValue([
      makeBot({ id: 'hello', name: 'Hello Bot' }),
      makeBot({ id: 'pago', name: 'Pago', state: 'stopped', health: null }),
    ]);
    renderPage();

    const link = await screen.findByRole('link', { name: 'Hello Bot' });
    expect(link).toHaveAttribute('href', '/bots/hello');
    expect(link.parentElement).toHaveTextContent('ok');
    expect(screen.getByRole('link', { name: 'Pago' })).toHaveAttribute('href', '/bots/pago');
    expect(screen.getByRole('link', { name: 'Pago' }).parentElement).toHaveTextContent('stopped');
  });

  it('shows the recent platform events with their tone and the platform as the bot', async () => {
    vi.mocked(getPlatformEvents).mockResolvedValue([
      eventOf({ id: 1, botId: 'hello', kind: 'crash_loop', payload: { exitCode: 1 } }),
      eventOf({ id: 2, botId: null, kind: 'alert.sent' }),
    ]);
    renderPage();

    const table = await screen.findByRole('table', { name: 'Recent events' });
    expect(within(table).getByText('hello')).toBeInTheDocument();
    expect(within(table).getByText('crash_loop')).toHaveClass('badge-bad');
    expect(within(table).getByText('{"exitCode":1}')).toBeInTheDocument();
    expect(within(table).getByText('platform')).toBeInTheDocument();
  });

  it('reports a test alert that was sent, on the page and to the announcer', async () => {
    const user = userEvent.setup();
    vi.mocked(sendTestAlert).mockResolvedValue(true);
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Send test alert' }));

    expect(await screen.findByText('Test alert sent.', { selector: 'p' })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('Test alert sent.');
    });
    expect(sendTestAlert).toHaveBeenCalledTimes(1);
  });

  it('reports a test alert that was not sent, on the page and to the announcer', async () => {
    const user = userEvent.setup();
    vi.mocked(sendTestAlert).mockResolvedValue(false);
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Send test alert' }));

    expect(await screen.findByText(NOT_SENT, { selector: 'p' })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(NOT_SENT);
    });
  });

  it('shows the error when the test alert request fails', async () => {
    const user = userEvent.setup();
    vi.mocked(sendTestAlert).mockRejectedValue(new ApiError(500, 'alert crashed'));
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Send test alert' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('alert crashed');
  });
  it('shows the bots error instead of loading forever when the bot list fails', async () => {
    vi.mocked(listBots).mockRejectedValue(new ApiError(500, 'bots exploded'));
    renderPage();

    expect(await screen.findByRole('alert')).toHaveTextContent('bots exploded');
    expect(screen.queryByText('Loading bots')).not.toBeInTheDocument();
  });

  it('colours each bot status dot by its tone', async () => {
    vi.mocked(listBots).mockResolvedValue([
      makeBot({ id: 'hello', name: 'Hello Bot' }),
      makeBot({ id: 'loopy', name: 'Loopy', state: 'crash_looping', health: null }),
    ]);
    renderPage();

    const healthy = await screen.findByRole('link', { name: 'Hello Bot' });
    const dot = healthy.parentElement?.querySelector('.dot');
    expect(dot).toHaveClass('tone-good');

    const looping = screen.getByRole('link', { name: 'Loopy' });
    expect(looping.parentElement).toHaveTextContent('crash looping');
    const loopDot = looping.parentElement?.querySelector('.dot');
    expect(loopDot).toHaveClass('tone-bad');
  });

  describe('polling', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('polls the status and the bots every 10 s and the events every 15 s', async () => {
      vi.useFakeTimers();
      renderPage();
      await advance(0);
      expect(getPlatformStatus).toHaveBeenCalledTimes(1);
      expect(listBots).toHaveBeenCalledTimes(1);
      expect(getPlatformEvents).toHaveBeenCalledTimes(1);

      await advance(9_000);
      expect(getPlatformStatus).toHaveBeenCalledTimes(1);

      await advance(1_000);
      expect(getPlatformStatus).toHaveBeenCalledTimes(2);
      expect(listBots).toHaveBeenCalledTimes(2);
      expect(getPlatformEvents).toHaveBeenCalledTimes(1);

      await advance(5_000);
      expect(getPlatformStatus).toHaveBeenCalledTimes(2);
      expect(getPlatformEvents).toHaveBeenCalledTimes(2);
    });
  });
});
