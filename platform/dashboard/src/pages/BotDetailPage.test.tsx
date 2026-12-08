import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, getBot, getBotEvents, getGuilds, getHealth, startBot } from '../api/client';
import type { Bot, HealthSample, PlatformEvent } from '../api/types';
import { BotDetailPage } from './BotDetailPage';
import type * as ClientModule from '../api/client';

vi.mock('../api/client', async () => {
  const actual = await vi.importActual<typeof ClientModule>('../api/client');
  return {
    ...actual,
    getBot: vi.fn(),
    getHealth: vi.fn(),
    getGuilds: vi.fn(),
    getBotEvents: vi.fn(),
    startBot: vi.fn(),
    stopBot: vi.fn(),
    restartBot: vi.fn(),
  };
});

type Payload = HealthSample['payload'];

function payloadOf(value: Record<string, unknown>): Payload {
  return value;
}

function makeBot(overrides: Partial<Bot>): Bot {
  return {
    id: 'hello',
    name: 'Hello Bot',
    description: 'Says hello in every guild',
    version: '1.2.0',
    state: 'running',
    desiredState: 'running',
    container: {
      id: 'abc123',
      state: 'running',
      image: 'hello:1.2.0',
      startedAt: '2026-12-08T10:00:00.000Z',
    },
    health: {
      status: 'ok',
      checkedAt: '2026-12-08T11:59:30.000Z',
      configVersion: 3,
      payload: payloadOf({
        discord: { connected: true, latencyMs: 42, guildCount: 2 },
        checks: { config: 'ok', database: 'ok' },
      }),
    },
    config: {
      storedVersion: 3,
      pushedVersion: 3,
      appliedVersion: 3,
      stale: false,
      lastError: null,
    },
    intents: ['Guilds'],
    capabilities: { guildOverrides: true },
    guildCount: 2,
    manifest: {
      id: 'hello',
      discord: { intents: ['Guilds'] },
      capabilities: { guildOverrides: true },
    },
    ...overrides,
  };
}

function makeSample(checkedAt: string, status: HealthSample['status']): HealthSample {
  return { checkedAt, status, configVersion: 3, payload: payloadOf({}) };
}

function makeEvent(overrides: Partial<PlatformEvent>): PlatformEvent {
  return {
    id: 1,
    botId: 'hello',
    kind: 'bot.started',
    payload: payloadOf({ container: 'abc123' }),
    occurredAt: '2026-12-08T11:50:00.000Z',
    ...overrides,
  };
}

function renderAt(path: string): void {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/" element={<p>Bot list page</p>} />
        <Route path="/bots/:id" element={<BotDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('BotDetailPage', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getBot).mockResolvedValue(makeBot({}));
    vi.mocked(getHealth).mockResolvedValue([]);
    vi.mocked(getGuilds).mockResolvedValue({ guilds: [], unavailable: false });
    vi.mocked(getBotEvents).mockResolvedValue([]);
  });

  it('shows the header with the state, the actions and the links', async () => {
    renderAt('/bots/hello');

    expect(await screen.findByRole('heading', { level: 1, name: 'Hello Bot' })).toBeInTheDocument();
    expect(screen.getByText('hello')).toBeInTheDocument();
    expect(screen.getByText('version 1.2.0')).toBeInTheDocument();
    expect(screen.getByText('running')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stop hello' })).toBeEnabled();
    expect(screen.getByRole('link', { name: 'Configuration' })).toHaveAttribute(
      'href',
      '/bots/hello/config',
    );
    expect(screen.getByRole('link', { name: 'Logs' })).toHaveAttribute('href', '/bots/hello/logs');
    expect(screen.getByRole('link', { name: 'Back to bots' })).toHaveAttribute('href', '/');
  });

  it('draws one health cell per sample, newest last', async () => {
    vi.mocked(getHealth).mockResolvedValue([
      makeSample('2026-12-08T10:00:00.000Z', 'degraded'),
      makeSample('2026-12-08T11:00:00.000Z', 'ok'),
      {
        checkedAt: '2026-12-08T11:30:00.000Z',
        status: 'unreachable',
        configVersion: 3,
        payload: payloadOf({
          discord: { connected: true, latencyMs: 42, guildCount: 2 },
          checks: { database: 'ok' },
        }),
      },
    ]);
    renderAt('/bots/hello');

    const strip = await screen.findByRole('img', { name: 'Health for the last 24 hours' });
    expect(strip.children).toHaveLength(3);
    expect(strip.lastElementChild).toHaveClass('health-cell', 'health-unreachable');
    expect(strip.lastElementChild).toHaveAttribute('title', '2026-12-08T11:30:00.000Z unreachable');
    expect(screen.getByText('Discord: connected, 2 guilds, latency 42 ms')).toBeInTheDocument();
    const checks = screen.getByRole('table', { name: 'Latest health checks' });
    expect(within(checks).getByText('database')).toBeInTheDocument();
  });

  it('says the guild list is unavailable when the bot is down', async () => {
    vi.mocked(getGuilds).mockResolvedValue({ guilds: [], unavailable: true });
    renderAt('/bots/hello');

    expect(
      await screen.findByText('Guild list unavailable: the bot is not running.'),
    ).toBeInTheDocument();
  });

  it('lists guilds by name and id', async () => {
    vi.mocked(getGuilds).mockResolvedValue({
      guilds: [{ id: '111', name: 'Test Server', iconUrl: null }],
      unavailable: false,
    });
    renderAt('/bots/hello');

    expect(await screen.findByText('Test Server')).toBeInTheDocument();
    expect(screen.getByText('111')).toBeInTheDocument();
  });

  it('shows the events table with time, kind and a payload summary', async () => {
    vi.mocked(getBotEvents).mockResolvedValue([makeEvent({})]);
    renderAt('/bots/hello');

    const table = await screen.findByRole('table', { name: 'Recent events' });
    expect(within(table).getByText('bot.started')).toBeInTheDocument();
    expect(within(table).getByText('{"container":"abc123"}')).toBeInTheDocument();
  });

  it('shows the manifest fields the bot view carries', async () => {
    renderAt('/bots/hello');

    expect(await screen.findByText('Says hello in every guild')).toBeInTheDocument();
    expect(screen.getByText('Discord intents').nextElementSibling).toHaveTextContent('Guilds');
    expect(screen.getByText('Capability guildOverrides')).toBeInTheDocument();
  });

  it('shows the pretty-printed manifest JSON', async () => {
    renderAt('/bots/hello');

    expect(await screen.findByText(/"intents": \[\s*"Guilds"\s*\]/)).toBeInTheDocument();
    expect(screen.queryByText('Manifest not fetched yet. Start the bot once.')).toBeNull();
  });

  it('says the manifest is not fetched yet when the bot view has none', async () => {
    vi.mocked(getBot).mockResolvedValue(makeBot({ manifest: null }));
    renderAt('/bots/hello');

    expect(
      await screen.findByText('Manifest not fetched yet. Start the bot once.'),
    ).toBeInTheDocument();
  });

  it('starts a stopped bot from the header and then reloads it', async () => {
    vi.mocked(getBot).mockResolvedValue(makeBot({ state: 'stopped' }));
    vi.mocked(startBot).mockResolvedValue(makeBot({}));
    renderAt('/bots/hello');

    fireEvent.click(await screen.findByRole('button', { name: 'Start hello' }));

    await waitFor(() => {
      expect(getBot).toHaveBeenCalledTimes(2);
    });
    expect(startBot).toHaveBeenCalledWith('hello');
  });

  it('shows Unknown bot with a back link when the bot does not exist', async () => {
    vi.mocked(getBot).mockRejectedValue(new ApiError(404, 'bot not found'));
    renderAt('/bots/ghost');

    expect(await screen.findByRole('heading', { name: 'Unknown bot' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to bots' })).toHaveAttribute('href', '/');
  });
});
