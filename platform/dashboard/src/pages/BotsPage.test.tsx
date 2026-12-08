import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { listBots } from '../api/client';
import type { Bot } from '../api/types';
import { BotsPage } from './BotsPage';
import type * as ClientModule from '../api/client';

vi.mock('../api/client', async () => {
  const actual = await vi.importActual<typeof ClientModule>('../api/client');
  return {
    ...actual,
    listBots: vi.fn(),
    startBot: vi.fn(),
    stopBot: vi.fn(),
    restartBot: vi.fn(),
  };
});

function makeBot(overrides: Partial<Bot>): Bot {
  return {
    id: 'hello',
    name: 'Hello Bot',
    description: null,
    version: '1.2.0',
    state: 'running',
    desiredState: 'running',
    container: {
      id: 'abc123',
      state: 'running',
      image: 'hello:1.2.0',
      startedAt: '2026-12-08T10:00:00.000Z',
    },
    health: { status: 'ok', checkedAt: '2026-12-08T11:59:30.000Z', configVersion: 3, payload: {} },
    config: {
      storedVersion: 3,
      pushedVersion: 3,
      appliedVersion: 3,
      stale: false,
      lastError: null,
    },
    intents: ['Guilds'],
    capabilities: {},
    guildCount: 2,
    manifest: null,
    ...overrides,
  };
}

function renderPage(): void {
  render(
    <MemoryRouter>
      <BotsPage />
    </MemoryRouter>,
  );
}

describe('BotsPage', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('shows a spinner until the first load finishes', async () => {
    vi.mocked(listBots).mockReturnValue(new Promise(() => undefined));
    renderPage();
    expect(screen.getByRole('heading', { name: 'Bots' })).toBeInTheDocument();
    expect(await screen.findByRole('status')).toHaveTextContent('Loading bots');
  });

  it('renders one row per bot with the link, badges and delivery label', async () => {
    vi.mocked(listBots).mockResolvedValue([
      makeBot({}),
      makeBot({
        id: 'tracker',
        name: 'CS2 Tracker',
        state: 'stopped',
        container: null,
        health: null,
        guildCount: null,
        intents: ['Guilds', 'GuildMembers'],
        config: {
          storedVersion: 4,
          pushedVersion: 4,
          appliedVersion: 2,
          stale: true,
          lastError: 'timeout',
        },
      }),
    ]);
    renderPage();

    const hello = await screen.findByRole('link', { name: 'Hello Bot' });
    expect(hello).toHaveAttribute('href', '/bots/hello');
    expect(screen.getByRole('link', { name: 'CS2 Tracker' })).toHaveAttribute(
      'href',
      '/bots/tracker',
    );
    expect(screen.getByText('v3 applied')).toBeInTheDocument();
    expect(screen.getByText('stale: v2 of v4')).toBeInTheDocument();
    expect(screen.getByText('stale: v2 of v4')).toHaveAttribute('title', 'timeout');
    expect(screen.getByText('running')).toBeInTheDocument();
    expect(screen.getByText('stopped')).toBeInTheDocument();
    expect(screen.getAllByText('no data')).toHaveLength(2);
    expect(screen.getByRole('table')).toHaveTextContent('hello');
  });

  it('marks privileged intents and leaves the others as plain text', async () => {
    vi.mocked(listBots).mockResolvedValue([
      makeBot({ intents: ['GuildMessages', 'MessageContent'] }),
    ]);
    renderPage();

    expect(await screen.findByText('MessageContent')).toBeInTheDocument();
    expect(screen.getByText('GuildMessages')).toBeInTheDocument();
  });

  it('shows the provisioning hint for an unprovisioned bot', async () => {
    vi.mocked(listBots).mockResolvedValue([
      makeBot({
        id: 'newbie',
        name: 'Newbie',
        state: 'unprovisioned',
        container: null,
        health: null,
      }),
    ]);
    renderPage();

    expect(
      await screen.findByText('docker compose run --rm control-plane provision newbie'),
    ).toBeInTheDocument();
  });

  it('shows the empty state when there are no bots', async () => {
    vi.mocked(listBots).mockResolvedValue([]);
    renderPage();

    expect(
      await screen.findByText('No bots yet. Add one to compose.yaml and deploy.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('shows the error when the list cannot be loaded', async () => {
    vi.mocked(listBots).mockRejectedValue(new Error('control plane unreachable'));
    renderPage();

    expect(await screen.findByRole('alert')).toHaveTextContent('control plane unreachable');
  });
});
