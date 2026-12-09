import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  getBot,
  getBotEvents,
  getGuilds,
  getHealth,
  getHealthSummary,
  startBot,
} from '../api/client';
import type { Bot, HealthBucket, HealthSample, HealthSummary, PlatformEvent } from '../api/types';
import { makeBot } from '../components/testFixtures';
import { BotDetailPage } from './BotDetailPage';
import type * as ClientModule from '../api/client';

vi.mock('../api/client', async () => {
  const actual = await vi.importActual<typeof ClientModule>('../api/client');
  return {
    ...actual,
    getBot: vi.fn(),
    getHealth: vi.fn(),
    getHealthSummary: vi.fn(),
    getGuilds: vi.fn(),
    getBotEvents: vi.fn(),
    startBot: vi.fn(),
    stopBot: vi.fn(),
    restartBot: vi.fn(),
  };
});

function sampleAt(
  checkedAt: string,
  status: HealthSample['status'],
  latencyMs: number | null = null,
): HealthSample {
  return {
    checkedAt,
    status,
    configVersion: 1,
    payload: latencyMs === null ? {} : { discord: { connected: true, latencyMs, guildCount: 2 } },
  };
}

function summaryOf(buckets: HealthBucket[]): HealthSummary {
  return { from: '2026-12-08T00:00:00.000Z', bucketMinutes: 15, bots: [{ id: 'hello', buckets }] };
}

function eventOf(overrides: Partial<PlatformEvent>): PlatformEvent {
  return {
    id: 1,
    botId: 'hello',
    kind: 'bot.started',
    payload: null,
    occurredAt: '2026-12-08T11:50:00.000Z',
    ...overrides,
  };
}

/** The tile whose label is `label`. */
function tileOf(label: string): HTMLElement {
  const tile = screen.getByText(label, { selector: '.tile-label' }).closest<HTMLElement>('.tile');
  if (tile === null) throw new Error(`no tile labelled ${label}`);
  return tile;
}

/** Runs the fake timers forward, and lets the polls that become due finish. */
async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function renderAt(path: string): void {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/" element={<p>Overview page</p>} />
        <Route path="/bots/:id" element={<BotDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

function bot(overrides: Partial<Bot>): Bot {
  return makeBot({
    description: 'Says hello in every guild',
    intents: ['Guilds'],
    capabilities: { guildOverrides: true },
    manifest: { id: 'hello', discord: { intents: ['Guilds'] } },
    ...overrides,
  });
}

describe('BotDetailPage', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getBot).mockResolvedValue(bot({}));
    vi.mocked(getHealth).mockResolvedValue([]);
    vi.mocked(getHealthSummary).mockResolvedValue(summaryOf([]));
    vi.mocked(getGuilds).mockResolvedValue({ guilds: [], unavailable: false });
    vi.mocked(getBotEvents).mockResolvedValue([]);
  });

  it('shows the crumb, the title, the description and the bot header tabs', async () => {
    renderAt('/bots/hello');

    expect(await screen.findByRole('heading', { level: 1, name: 'Hello Bot' })).toBeInTheDocument();
    expect(screen.getAllByText('Says hello in every guild')).not.toHaveLength(0);
    const [crumbLink] = screen.getAllByRole('link', { name: 'Overview' });
    expect(crumbLink).toHaveAttribute('href', '/');
    const tabs = screen.getByRole('navigation', { name: 'Hello Bot sections' });
    expect(within(tabs).getByRole('link', { name: 'Overview' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(tabs).getByRole('link', { name: 'Configuration' })).toHaveAttribute(
      'href',
      '/bots/hello/config',
    );
    expect(within(tabs).getByRole('link', { name: 'Logs' })).toHaveAttribute(
      'href',
      '/bots/hello/logs',
    );
    expect(screen.getByRole('button', { name: 'Stop hello' })).toBeEnabled();
  });

  it('shows the four tiles with their values and notes', async () => {
    vi.mocked(getBot).mockResolvedValue(
      bot({
        container: {
          id: 'abc123',
          state: 'running',
          image: 'hello:1.2.0',
          startedAt: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
        },
      }),
    );
    vi.mocked(getHealth).mockResolvedValue([
      sampleAt('2026-12-08T10:00:00.000Z', 'ok', 80),
      sampleAt('2026-12-08T10:30:00.000Z', 'ok', 100),
      sampleAt('2026-12-08T11:00:00.000Z', 'ok', 142),
    ]);
    renderAt('/bots/hello');

    expect(await screen.findByText('up for 3 h')).toBeInTheDocument();
    expect(screen.getByText('State')).toBeInTheDocument();
    expect(screen.getByText('142 ms')).toBeInTheDocument();
    expect(screen.getByText('median 24 h: 100 ms')).toBeInTheDocument();
    expect(screen.getByText('Gateway latency', { selector: '.tile-label' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Gateway latency' })).toBeInTheDocument();
    expect(screen.getByText('from the bot')).toBeInTheDocument();
    expect(screen.getByText('Guilds', { selector: '.tile-label' })).toBeInTheDocument();
  });

  it('says the bot is not checked while it is not running', async () => {
    vi.mocked(getBot).mockResolvedValue(bot({ state: 'stopped', health: null, guildCount: null }));
    renderAt('/bots/hello');

    expect(await screen.findByText('not checked')).toBeInTheDocument();
    expect(screen.getByText('the bot is not running')).toBeInTheDocument();
    expect(screen.getByText('unavailable')).toBeInTheDocument();
  });

  it('draws the 24 h strip with its words and the legend', async () => {
    vi.mocked(getHealthSummary).mockResolvedValue(
      summaryOf(['ok', 'ok', 'degraded', 'unreachable', null]),
    );
    renderAt('/bots/hello');

    expect(
      await screen.findByRole('img', {
        name: 'Hello Bot health, last 24 hours: 50% ok · 1 degraded · 1 unreachable',
      }),
    ).toBeInTheDocument();
    expect(screen.getByText('50% ok · 1 degraded · 1 unreachable')).toBeInTheDocument();
    expect(screen.getByText('degraded or starting')).toBeInTheDocument();
    expect(screen.getByText('no data')).toBeInTheDocument();
  });

  it('lists the latest checks newest first inside the details', async () => {
    const user = userEvent.setup();
    vi.mocked(getHealth).mockResolvedValue([
      sampleAt('2026-12-08T10:00:00.000Z', 'degraded'),
      sampleAt('2026-12-08T11:00:00.000Z', 'ok'),
      sampleAt('2026-12-08T11:30:00.000Z', 'unreachable'),
    ]);
    renderAt('/bots/hello');

    await user.click(await screen.findByText('Latest checks'));
    const table = screen.getByRole('table', { name: 'Latest health checks' });
    const rows = within(table).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('unreachable');
    expect(rows[3]).toHaveTextContent('degraded');
  });

  it('names the gateway latency chart with its latest, median and maximum', async () => {
    vi.mocked(getHealth).mockResolvedValue([
      sampleAt('2026-12-08T10:00:00.000Z', 'ok', 80),
      sampleAt('2026-12-08T10:30:00.000Z', 'ok', 100),
      sampleAt('2026-12-08T11:00:00.000Z', 'ok', 142),
    ]);
    renderAt('/bots/hello');

    expect(
      await screen.findByRole('img', {
        name: 'Hello Bot gateway latency: latest 142 ms, median 100 ms, max 142 ms',
      }),
    ).toBeInTheDocument();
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

  it('shows the manifest fields, and the pretty-printed JSON behind a details control', async () => {
    const user = userEvent.setup();
    renderAt('/bots/hello');

    expect(await screen.findByText('Discord intents')).toBeInTheDocument();
    expect(screen.getByText('Discord intents').nextElementSibling).toHaveTextContent('Guilds');
    expect(screen.getByText('Capability guildOverrides')).toBeInTheDocument();
    await user.click(screen.getByText('Show the manifest'));
    expect(screen.getByText(/"intents": \[\s*"Guilds"\s*\]/)).toBeInTheDocument();
  });

  it('says the manifest is not fetched yet when the bot view has none', async () => {
    vi.mocked(getBot).mockResolvedValue(bot({ manifest: null }));
    renderAt('/bots/hello');

    expect(
      await screen.findByText('Manifest not fetched yet. Start the bot once.'),
    ).toBeInTheDocument();
  });

  it('colours events by outcome: an unrequested container death is bad', async () => {
    vi.mocked(getBotEvents).mockResolvedValue([
      eventOf({ id: 1, kind: 'container.die', payload: { deliberate: false } }),
      eventOf({ id: 2, kind: 'config.failed' }),
      eventOf({ id: 3, kind: 'bot.started' }),
    ]);
    renderAt('/bots/hello');

    const table = await screen.findByRole('table', { name: 'Recent events' });
    expect(within(table).getByText('container.die')).toHaveClass('badge-bad');
    expect(within(table).getByText('config.failed')).toHaveClass('badge-warn');
    expect(within(table).getByText('bot.started')).toHaveClass('badge-neutral');
  });

  it('starts a stopped bot from the header and then reloads it', async () => {
    const user = userEvent.setup();
    vi.mocked(getBot).mockResolvedValue(bot({ state: 'stopped' }));
    vi.mocked(startBot).mockResolvedValue(bot({}));
    renderAt('/bots/hello');

    await user.click(await screen.findByRole('button', { name: 'Start hello' }));

    await waitFor(() => {
      expect(getBot).toHaveBeenCalledTimes(2);
    });
    expect(startBot).toHaveBeenCalledWith('hello');
  });

  it('shows Unknown bot with a link back to the overview when the bot does not exist', async () => {
    vi.mocked(getBot).mockRejectedValue(new ApiError(404, 'bot not found'));
    renderAt('/bots/ghost');

    expect(await screen.findByRole('heading', { name: 'Unknown bot' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Overview' })).toHaveAttribute('href', '/');
  });
  it('describes an unprovisioned bot with no container, health or manifest', async () => {
    vi.mocked(getBot).mockResolvedValue(
      bot({
        state: 'unprovisioned',
        version: null,
        container: null,
        health: null,
        manifest: null,
        guildCount: null,
      }),
    );
    renderAt('/bots/hello');

    expect(await screen.findByText('no health data')).toBeInTheDocument();
    expect(tileOf('State')).not.toHaveTextContent('up for');
    expect(tileOf('State')).not.toHaveTextContent('since');
    expect(tileOf('Health')).toHaveTextContent('not checked');
    expect(tileOf('Health')).toHaveTextContent('the bot is not running');
    expect(tileOf('Gateway latency')).toHaveTextContent('–');
    expect(tileOf('Guilds')).toHaveTextContent('unavailable');
    expect(screen.getByText('Manifest not fetched yet. Start the bot once.')).toBeInTheDocument();
  });

  it('offers no Configuration tab for an unprovisioned bot', async () => {
    vi.mocked(getBot).mockResolvedValue(
      bot({
        state: 'unprovisioned',
        version: null,
        container: null,
        health: null,
        manifest: null,
        guildCount: null,
      }),
    );
    renderAt('/bots/hello');

    const tabs = await screen.findByRole('navigation', { name: 'Hello Bot sections' });
    expect(within(tabs).queryByRole('link', { name: 'Configuration' })).not.toBeInTheDocument();
    expect(within(tabs).getByRole('link', { name: 'Logs' })).toBeInTheDocument();
  });

  it('says since when a stopped bot was last started', async () => {
    vi.mocked(getBot).mockResolvedValue(
      bot({
        state: 'stopped',
        health: null,
        container: {
          id: 'abc123',
          state: 'exited',
          image: 'hello:1.2.0',
          startedAt: '2026-12-08T09:00:00.000Z',
        },
      }),
    );
    renderAt('/bots/hello');

    await screen.findByRole('heading', { level: 1, name: 'Hello Bot' });
    expect(tileOf('State')).toHaveTextContent(/since \S/);
    expect(tileOf('State')).not.toHaveTextContent('up for');
  });

  it('shows a running bot health in its tone with the time of the check', async () => {
    renderAt('/bots/hello');

    await screen.findByRole('heading', { level: 1, name: 'Hello Bot' });
    const note = tileOf('Health').querySelector('.tile-note');
    expect(note).toHaveClass('t-mint');
    expect(note).toHaveTextContent(/^checked/);
    expect(tileOf('Health').querySelector('.tile-value')).toHaveTextContent('ok');
  });

  it('colours a degraded running bot amber', async () => {
    vi.mocked(getBot).mockResolvedValue(
      bot({
        health: {
          status: 'degraded',
          checkedAt: '2026-12-09T12:00:00.000Z',
          configVersion: 1,
          payload: {},
        },
      }),
    );
    renderAt('/bots/hello');

    await screen.findByRole('heading', { level: 1, name: 'Hello Bot' });
    expect(tileOf('Health').querySelector('.tile-note')).toHaveClass('t-amber');
  });

  it('says no check is back yet for a running bot without health', async () => {
    vi.mocked(getBot).mockResolvedValue(bot({ health: null }));
    renderAt('/bots/hello');

    await screen.findByRole('heading', { level: 1, name: 'Hello Bot' });
    expect(tileOf('Health')).toHaveTextContent('not checked');
    expect(tileOf('Health')).toHaveTextContent('no check back yet');
  });

  it('says the latency could not be loaded when the health request fails', async () => {
    vi.mocked(getHealth).mockRejectedValue(new ApiError(500, 'health exploded'));
    renderAt('/bots/hello');

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('health exploded');
    expect(alert.closest('details')).toBeNull();
    expect(tileOf('Gateway latency')).toHaveTextContent('health checks unavailable');
    expect(tileOf('Gateway latency')).not.toHaveTextContent('no latency reported');
    expect(screen.queryByText('No latency reported')).not.toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /gateway latency/ })).not.toBeInTheDocument();
  });

  it('shows the summary error instead of an empty strip when the summary fails', async () => {
    vi.mocked(getHealthSummary).mockRejectedValue(new ApiError(500, 'summary exploded'));
    renderAt('/bots/hello');

    expect(await screen.findByRole('alert')).toHaveTextContent('summary exploded');
    expect(screen.queryByRole('img', { name: /health, last 24 hours/ })).not.toBeInTheDocument();
    expect(screen.queryByText('No samples yet')).not.toBeInTheDocument();
  });

  it('shows the guild error instead of loading forever', async () => {
    vi.mocked(getGuilds).mockRejectedValue(new ApiError(500, 'guilds exploded'));
    renderAt('/bots/hello');

    expect(await screen.findByRole('alert')).toHaveTextContent('guilds exploded');
    expect(screen.queryByText('Loading guilds')).not.toBeInTheDocument();
  });

  it('shows the events error instead of loading forever', async () => {
    vi.mocked(getBotEvents).mockRejectedValue(new ApiError(500, 'events exploded'));
    renderAt('/bots/hello');

    expect(await screen.findByRole('alert')).toHaveTextContent('events exploded');
    expect(screen.queryByText('Loading events')).not.toBeInTheDocument();
  });

  describe('polling', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('polls the bot every 5 s, health every 30 s, the summary every 60 s, guilds and events every 15 s', async () => {
      vi.useFakeTimers();
      renderAt('/bots/hello');
      await advance(0);
      expect(getBot).toHaveBeenCalledTimes(1);
      expect(getHealth).toHaveBeenCalledTimes(1);
      expect(getHealthSummary).toHaveBeenCalledTimes(1);

      await advance(59_000);
      expect(getBot).toHaveBeenCalledTimes(12);
      expect(getHealth).toHaveBeenCalledTimes(2);
      expect(getHealthSummary).toHaveBeenCalledTimes(1);
      expect(getGuilds).toHaveBeenCalledTimes(4);
      expect(getBotEvents).toHaveBeenCalledTimes(4);

      await advance(1_000);
      expect(getBot).toHaveBeenCalledTimes(13);
      expect(getHealth).toHaveBeenCalledTimes(3);
      expect(getHealthSummary).toHaveBeenCalledTimes(2);
      expect(getGuilds).toHaveBeenCalledTimes(5);
      expect(getBotEvents).toHaveBeenCalledTimes(5);
    });
  });
});
