import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getHealthSummary, listBots, resendConfig, restartBot, startBot } from '../api/client';
import type { Bot, HealthBucket, HealthSummary } from '../api/types';
import { Announcer } from '../components/Announcer';
import { makeBot } from '../components/testFixtures';
import { BotsPage } from './BotsPage';
import type * as ClientModule from '../api/client';

vi.mock('../api/client', async () => {
  const actual = await vi.importActual<typeof ClientModule>('../api/client');
  return {
    ...actual,
    listBots: vi.fn(),
    getHealthSummary: vi.fn(),
    startBot: vi.fn(),
    stopBot: vi.fn(),
    restartBot: vi.fn(),
    resendConfig: vi.fn(),
  };
});

const NOW = Date.parse('2026-12-09T12:10:00.000Z');
const FROM = '2026-12-08T12:10:00.000Z';
const RECENT = '2026-12-09T12:08:00.000Z';

/** Every bucket of a bot in the summary: 96 buckets of 15 minutes, with `tail` ending the window. */
function buckets(tail: HealthBucket[] = [], fill: HealthBucket = 'ok'): HealthBucket[] {
  return [...Array.from({ length: 96 - tail.length }, () => fill), ...tail];
}

function summaryOf(entries: Record<string, HealthBucket[]>): HealthSummary {
  return {
    from: FROM,
    bucketMinutes: 15,
    bots: Object.entries(entries).map(([id, list]) => ({ id, buckets: list })),
  };
}

function cardFor(title: string): HTMLElement {
  const card = screen.getByRole('heading', { name: title }).closest('section');
  if (card === null) throw new Error(`no card named ${title}`);
  return card;
}

function renderPage(): void {
  render(
    <MemoryRouter>
      <Announcer>
        <BotsPage />
      </Announcer>
    </MemoryRouter>,
  );
}

const tracker = (): Bot =>
  makeBot({
    id: 'tracker',
    name: 'CS2 Tracker',
    guildCount: 5,
    intents: ['Guilds', 'MessageContent'],
    config: {
      storedVersion: 4,
      pushedVersion: 4,
      appliedVersion: 2,
      stale: true,
      lastError: 'timeout',
    },
  });

describe('BotsPage', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    vi.mocked(getHealthSummary).mockResolvedValue(summaryOf({}));
  });

  afterEach(() => {
    vi.useRealTimers();
    Reflect.deleteProperty(navigator, 'clipboard');
  });

  it('shows a spinner until the first load finishes', async () => {
    vi.mocked(listBots).mockReturnValue(new Promise(() => undefined));
    renderPage();
    expect(screen.getByRole('heading', { name: 'Overview' })).toBeInTheDocument();
    expect(await screen.findByText('Loading bots')).toBeInTheDocument();
  });

  it('shows the error when the list cannot be loaded', async () => {
    vi.mocked(listBots).mockRejectedValue(new Error('control plane unreachable'));
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('control plane unreachable');
  });

  it('shows the empty state when there are no bots', async () => {
    vi.mocked(listBots).mockResolvedValue([]);
    renderPage();
    expect(
      await screen.findByText('No bots yet. Add one to compose.yaml and deploy.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('says all bots are healthy when nothing needs attention', async () => {
    vi.mocked(listBots).mockResolvedValue([makeBot({})]);
    vi.mocked(getHealthSummary).mockResolvedValue(summaryOf({ hello: buckets() }));
    renderPage();

    const card = await waitFor(() => cardFor('Needs attention'));
    expect(within(card).getByText('All bots healthy')).toBeInTheDocument();
    expect(
      within(card).getByText(
        'Every bot is running, answering health checks and on its latest configuration.',
      ),
    ).toBeInTheDocument();
    expect(within(card).queryByRole('listitem')).not.toBeInTheDocument();
  });

  describe('Needs attention', () => {
    it('lists problems worst first with their sub line, and each fix names its bot', async () => {
      vi.mocked(listBots).mockResolvedValue([
        makeBot({
          id: 'newbie',
          name: 'Newbie',
          state: 'unprovisioned',
          container: null,
          health: null,
        }),
        tracker(),
        makeBot({
          id: 'crasher',
          name: 'Crasher',
          state: 'crash_looping',
          container: null,
          health: null,
        }),
      ]);
      renderPage();

      const card = await waitFor(() => cardFor('Needs attention'));
      expect(within(card).getByText('3 problems, worst first')).toBeInTheDocument();
      const rows = within(card).getAllByRole('listitem');
      expect(rows.map((row) => row.querySelector('.badge')?.textContent)).toEqual([
        'Crash looping',
        'Not provisioned',
        'Config not applied',
      ]);
      expect(within(card).getByRole('link', { name: 'Crasher' })).toHaveAttribute(
        'href',
        '/bots/crasher',
      );
      expect(within(card).getByRole('link', { name: 'Open logs for crasher' })).toHaveAttribute(
        'href',
        '/bots/crasher/logs',
      );
    });

    it('shows the provisioning commands and copies them to the clipboard', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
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

      const card = await waitFor(() => cardFor('Needs attention'));
      const command = within(card).getByText(
        /docker compose run --rm control-plane provision newbie/,
      );
      expect(command).toHaveTextContent('docker compose up -d --force-recreate --no-deps newbie');
      fireEvent.click(within(card).getByRole('button', { name: 'Copy the commands for newbie' }));
      expect(writeText).toHaveBeenCalledWith(
        'docker compose run --rm control-plane provision newbie\ndocker compose up -d --force-recreate --no-deps newbie',
      );
      expect(
        await within(card).findByRole('button', { name: 'Copy the commands for newbie' }),
      ).toHaveTextContent('Copied');
    });

    it('selects the commands for a hand copy when there is no clipboard', async () => {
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

      const card = await waitFor(() => cardFor('Needs attention'));
      fireEvent.click(within(card).getByRole('button', { name: 'Copy the commands for newbie' }));
      expect(
        within(card).getByRole('button', { name: 'Copy the commands for newbie' }),
      ).toHaveTextContent('Select and copy it by hand');
    });

    it('sends the configuration again, refreshes, and announces the version', async () => {
      vi.mocked(listBots).mockResolvedValue([tracker()]);
      vi.mocked(resendConfig).mockResolvedValue(4);
      renderPage();

      const card = await waitFor(() => cardFor('Needs attention'));
      fireEvent.click(within(card).getByRole('button', { name: 'Send again to tracker' }));

      expect(await screen.findByText('Sent v4 to CS2 Tracker again.')).toBeInTheDocument();
      expect(resendConfig).toHaveBeenCalledWith('tracker');
      await waitFor(() => {
        expect(listBots).toHaveBeenCalledTimes(2);
      });
    });

    it('disables Send again while the resend is in flight, so one click sends once', async () => {
      vi.mocked(listBots).mockResolvedValue([tracker()]);
      let finish: (version: number) => void = () => undefined;
      vi.mocked(resendConfig).mockReturnValue(
        new Promise<number>((resolve) => {
          finish = resolve;
        }),
      );
      renderPage();

      const card = await waitFor(() => cardFor('Needs attention'));
      const button = within(card).getByRole('button', { name: 'Send again to tracker' });
      fireEvent.click(button);
      await waitFor(() => {
        expect(button).toBeDisabled();
      });
      fireEvent.click(button);
      expect(resendConfig).toHaveBeenCalledTimes(1);
      finish(4);
      expect(await screen.findByText('Sent v4 to CS2 Tracker again.')).toBeInTheDocument();
    });

    it('links a refused configuration to its config page', async () => {
      vi.mocked(listBots).mockResolvedValue([tracker()]);
      renderPage();

      const card = await waitFor(() => cardFor('Needs attention'));
      expect(within(card).getByText('It runs v2; v4 was refused: timeout.')).toBeInTheDocument();
      expect(within(card).getByRole('link', { name: 'Open config for tracker' })).toHaveAttribute(
        'href',
        '/bots/tracker/config',
      );
    });

    it('starts a stopped bot straight from its row', async () => {
      vi.mocked(listBots).mockResolvedValue([makeBot({ state: 'stopped', health: null })]);
      vi.mocked(startBot).mockResolvedValue(makeBot({}));
      renderPage();

      const card = await waitFor(() => cardFor('Needs attention'));
      expect(within(card).getByText('Offline until someone starts it.')).toBeInTheDocument();
      fireEvent.click(within(card).getByRole('button', { name: 'Start hello' }));
      await waitFor(() => {
        expect(startBot).toHaveBeenCalledWith('hello');
      });
    });

    it('restarts an unreachable bot only after the in-row confirmation', async () => {
      vi.mocked(listBots).mockResolvedValue([
        makeBot({
          health: { status: 'unreachable', checkedAt: RECENT, configVersion: 1, payload: {} },
        }),
      ]);
      vi.mocked(getHealthSummary).mockResolvedValue(
        summaryOf({ hello: buckets(Array.from({ length: 3 }, () => 'unreachable' as const)) }),
      );
      vi.mocked(restartBot).mockResolvedValue(makeBot({}));
      renderPage();

      const card = await waitFor(() => cardFor('Needs attention'));
      expect(
        within(card).getByText(
          'The health endpoint has not answered for about 45 min; last checked 2 min ago.',
        ),
      ).toBeInTheDocument();
      fireEvent.click(within(card).getByRole('button', { name: 'Restart hello' }));
      expect(restartBot).not.toHaveBeenCalled();

      const confirm = within(card).getByRole('group', {
        name: 'Restart hello? It goes offline for a moment.',
      });
      fireEvent.click(within(confirm).getByRole('button', { name: 'Restart' }));
      await waitFor(() => {
        expect(restartBot).toHaveBeenCalledWith('hello');
      });
    });

    it('returns focus to the in-row Restart button when the confirmation is cancelled', async () => {
      vi.mocked(listBots).mockResolvedValue([
        makeBot({
          health: { status: 'unreachable', checkedAt: RECENT, configVersion: 1, payload: {} },
        }),
      ]);
      renderPage();

      const card = await waitFor(() => cardFor('Needs attention'));
      const restart = within(card).getByRole('button', { name: 'Restart hello' });
      restart.focus();
      fireEvent.click(restart);
      const confirm = within(card).getByRole('group', {
        name: 'Restart hello? It goes offline for a moment.',
      });
      fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
      expect(document.activeElement).toBe(restart);
      expect(restartBot).not.toHaveBeenCalled();
    });

    it('returns focus to the in-row Restart button when Escape closes the confirmation', async () => {
      vi.mocked(listBots).mockResolvedValue([
        makeBot({
          health: { status: 'unreachable', checkedAt: RECENT, configVersion: 1, payload: {} },
        }),
      ]);
      renderPage();

      const card = await waitFor(() => cardFor('Needs attention'));
      const restart = within(card).getByRole('button', { name: 'Restart hello' });
      restart.focus();
      fireEvent.click(restart);
      const confirm = within(card).getByRole('group', {
        name: 'Restart hello? It goes offline for a moment.',
      });
      fireEvent.keyDown(confirm, { key: 'Escape' });
      expect(within(card).queryByRole('group')).not.toBeInTheDocument();
      expect(document.activeElement).toBe(restart);
    });

    it('keeps focus on the in-row Restart button after a confirmed restart', async () => {
      vi.mocked(listBots).mockResolvedValue([
        makeBot({
          health: { status: 'unreachable', checkedAt: RECENT, configVersion: 1, payload: {} },
        }),
      ]);
      vi.mocked(restartBot).mockResolvedValue(makeBot({}));
      renderPage();

      const card = await waitFor(() => cardFor('Needs attention'));
      const restart = within(card).getByRole('button', { name: 'Restart hello' });
      restart.focus();
      fireEvent.click(restart);
      const confirm = within(card).getByRole('group', {
        name: 'Restart hello? It goes offline for a moment.',
      });
      fireEvent.click(within(confirm).getByRole('button', { name: 'Restart' }));
      await waitFor(() => {
        expect(restartBot).toHaveBeenCalledWith('hello');
      });
      await waitFor(() => {
        expect(within(card).queryByRole('group')).not.toBeInTheDocument();
      });
      expect(document.activeElement).toBe(restart);
    });

    it('leaves the onset out when there is no summary yet', async () => {
      vi.mocked(getHealthSummary).mockReturnValue(new Promise(() => undefined));
      vi.mocked(listBots).mockResolvedValue([
        makeBot({
          health: { status: 'degraded', checkedAt: RECENT, configVersion: 1, payload: {} },
        }),
      ]);
      renderPage();

      const card = await waitFor(() => cardFor('Needs attention'));
      expect(
        within(card).getByText('Health has reported degraded; last checked 2 min ago.'),
      ).toBeInTheDocument();
      expect(within(card).getByRole('link', { name: 'Open logs for hello' })).toBeInTheDocument();
    });
  });

  describe('Fleet today', () => {
    it('shows the four tiles with their values and notes', async () => {
      vi.mocked(listBots).mockResolvedValue([
        makeBot({}),
        tracker(),
        makeBot({
          id: 'newbie',
          name: 'Newbie',
          state: 'unprovisioned',
          container: null,
          health: null,
          guildCount: null,
        }),
      ]);
      vi.mocked(getHealthSummary).mockResolvedValue(
        summaryOf({
          hello: buckets(),
          tracker: buckets(Array.from({ length: 4 }, () => 'degraded' as const)),
          newbie: buckets(),
        }),
      );
      renderPage();

      const card = await waitFor(() => cardFor('Fleet today'));
      const tile = (label: string): HTMLElement => {
        const found = within(card).getByText(label).closest('.tile');
        if (!(found instanceof HTMLElement)) throw new Error(`no tile ${label}`);
        return found;
      };
      expect(tile('Bots running')).toHaveTextContent('2 / 3');
      expect(tile('Bots running')).toHaveTextContent('1 not provisioned');
      expect(tile('Guild installs')).toHaveTextContent('7');
      expect(tile('Guild installs')).toHaveTextContent('across 3 bots');
      expect(tile('Config not applied')).toHaveTextContent('1');
      expect(tile('Config not applied')).toHaveTextContent('1 push failed');
      expect(tile('Health checks ok')).toHaveTextContent('99%');
      expect(tile('Health checks ok')).toHaveTextContent('last 24 h');
    });

    it('uses the plural for several failed pushes', async () => {
      vi.mocked(listBots).mockResolvedValue([
        tracker(),
        makeBot({
          id: 'other',
          name: 'Other Bot',
          config: {
            storedVersion: 3,
            pushedVersion: 3,
            appliedVersion: 1,
            stale: true,
            lastError: 'refused',
          },
        }),
      ]);
      renderPage();

      const card = await waitFor(() => cardFor('Fleet today'));
      const failedTile = within(card).getByText('Config not applied').closest('.tile');
      expect(failedTile).toHaveTextContent('2 pushes failed');
      expect(failedTile).not.toHaveTextContent('pushs');
    });

    it('marks the health share warn when it is below 99 % before rounding', async () => {
      vi.mocked(listBots).mockResolvedValue([makeBot({})]);
      // 69 ok and 1 degraded bucket with data: 98.57 %, which displays as 99 %.
      vi.mocked(getHealthSummary).mockResolvedValue(
        summaryOf({
          hello: [
            ...Array.from({ length: 26 }, () => null),
            ...Array.from({ length: 69 }, () => 'ok' as const),
            'degraded',
          ],
        }),
      );
      renderPage();

      const card = await waitFor(() => cardFor('Fleet today'));
      const shareTile = within(card).getByText('Health checks ok').closest('.tile');
      expect(shareTile).toHaveTextContent('99%');
      expect(shareTile?.querySelector('.tile-note')).toHaveClass('t-amber');
      expect(shareTile?.querySelector('.tile-note')).not.toHaveClass('t-mint');
    });

    it('says all of them and all applied when the fleet is in order', async () => {
      vi.mocked(listBots).mockResolvedValue([makeBot({})]);
      renderPage();

      const card = await waitFor(() => cardFor('Fleet today'));
      expect(within(card).getByText('all of them')).toBeInTheDocument();
      expect(within(card).getByText('all applied')).toBeInTheDocument();
      expect(within(card).getByText('no samples yet')).toBeInTheDocument();
    });
  });

  describe('Bots table', () => {
    it('lists each bot with its id, version, guild count, intents and config', async () => {
      vi.mocked(listBots).mockResolvedValue([makeBot({}), tracker()]);
      vi.mocked(getHealthSummary).mockResolvedValue(
        summaryOf({ hello: buckets(), tracker: buckets() }),
      );
      renderPage();

      const card = await waitFor(() => cardFor('Bots'));
      expect(within(card).getByRole('columnheader', { name: '24 h' })).toBeInTheDocument();
      expect(within(card).getByRole('link', { name: 'Hello Bot' })).toHaveAttribute(
        'href',
        '/bots/hello',
      );
      expect(card).toHaveTextContent('hello · v1.2.0 · 2 guilds');
      expect(within(card).getByText('v1 applied')).toBeInTheDocument();
      const failed = within(card).getByText('v4 not applied');
      expect(failed).toHaveAttribute('title', 'timeout');
      expect(within(card).getByText('MessageContent')).toHaveClass('badge-warn');
      expect(within(card).getByRole('button', { name: 'Stop hello' })).toBeEnabled();
      expect(within(card).getByRole('button', { name: 'Start tracker' })).toBeDisabled();
    });

    it('shows the bot health and the 24 hour words in their own columns', async () => {
      vi.mocked(listBots).mockResolvedValue([makeBot({})]);
      vi.mocked(getHealthSummary).mockResolvedValue(summaryOf({ hello: buckets([], 'ok') }));
      renderPage();

      const card = await waitFor(() => cardFor('Bots'));
      expect(within(card).getByText('ok')).toBeInTheDocument();
      expect(
        within(card).getByRole('img', { name: 'Hello Bot health, last 24 hours: 100% ok' }),
      ).toBeInTheDocument();
      expect(within(card).getByText('100% ok')).toBeInTheDocument();
    });
  });

  describe('Last 24 hours', () => {
    it('gives each bot a strip with its words beside it and the legend under', async () => {
      vi.mocked(listBots).mockResolvedValue([
        makeBot({}),
        makeBot({
          id: 'newbie',
          name: 'Newbie',
          state: 'unprovisioned',
          container: null,
          health: null,
        }),
      ]);
      vi.mocked(getHealthSummary).mockResolvedValue(
        summaryOf({
          hello: buckets([], 'ok'),
          newbie: buckets(
            Array.from({ length: 2 }, () => 'unreachable' as const),
            'ok',
          ).map((bucket, index) => (index < 94 ? null : bucket)),
        }),
      );
      renderPage();

      const card = await waitFor(() => cardFor('Last 24 hours'));
      expect(within(card).getByRole('link', { name: 'Hello Bot' })).toHaveAttribute(
        'href',
        '/bots/hello',
      );
      expect(within(card).getByText('100% ok')).toHaveClass('strip-words');
      expect(within(card).getByText(/0% ok · 2 unreachable/)).toBeInTheDocument();
      expect(
        within(card).getByRole('img', { name: /Hello Bot health, last 24 hours/ }),
      ).toBeInTheDocument();
      expect(within(card).getByText('ok')).toBeInTheDocument();
      expect(within(card).getByText('no data')).toBeInTheDocument();
    });

    it('says no samples yet for a bot the summary does not list', async () => {
      vi.mocked(listBots).mockResolvedValue([makeBot({})]);
      renderPage();

      const card = await waitFor(() => cardFor('Last 24 hours'));
      expect(within(card).getByText('No samples yet')).toBeInTheDocument();
    });
  });
});

describe('BotsPage polling and timers', () => {
  /** Advances the fake clock and lets the pending promise callbacks run. */
  const advance = async (ms: number): Promise<void> => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  };

  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });
    vi.setSystemTime(NOW);
    vi.mocked(listBots).mockResolvedValue([makeBot({})]);
    vi.mocked(getHealthSummary).mockResolvedValue(summaryOf({}));
  });

  afterEach(() => {
    vi.useRealTimers();
    Reflect.deleteProperty(navigator, 'clipboard');
  });

  it('loads the list and the summary once on mount', async () => {
    renderPage();
    await advance(0);
    expect(listBots).toHaveBeenCalledTimes(1);
    expect(getHealthSummary).toHaveBeenCalledTimes(1);
  });

  it('reloads the bot list every 5 s', async () => {
    renderPage();
    await advance(0);
    await advance(4_999);
    expect(listBots).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(listBots).toHaveBeenCalledTimes(2);
    await advance(5_000);
    expect(listBots).toHaveBeenCalledTimes(3);
  });

  it('reloads the health summary every 60 s, not with the list', async () => {
    renderPage();
    await advance(0);
    await advance(59_999);
    expect(getHealthSummary).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(getHealthSummary).toHaveBeenCalledTimes(2);
    // The list poll runs at 0 s and every 5 s after, so it has run 13 times by 60 s.
    expect(listBots).toHaveBeenCalledTimes(13);
  });

  it('shows Copied for 2 s after copying, then the label reverts', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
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
    await advance(0);

    const card = cardFor('Needs attention');
    const copy = within(card).getByRole('button', { name: 'Copy the commands for newbie' });
    fireEvent.click(copy);
    await advance(0);
    expect(copy).toHaveTextContent('Copied');

    await advance(1_999);
    expect(copy).toHaveTextContent('Copied');
    await advance(1);
    expect(copy).toHaveTextContent('Copy commands');
  });
});
