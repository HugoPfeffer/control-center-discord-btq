import { render, screen, waitFor, within } from '@testing-library/react';
import type * as React from 'react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { restartBot, startBot, stopBot } from '../api/client';
import type * as ClientModule from '../api/client';
import { Announcer } from './Announcer';
import { BotActions } from './BotActions';
import { makeBot } from './testFixtures';

vi.mock('../api/client', async () => {
  const actual = await vi.importActual<typeof ClientModule>('../api/client');
  return {
    ...actual,
    startBot: vi.fn(),
    stopBot: vi.fn(),
    restartBot: vi.fn(),
  };
});

describe('BotActions', () => {
  beforeEach(() => {
    vi.mocked(startBot).mockReset();
    vi.mocked(stopBot).mockReset();
    vi.mocked(restartBot).mockReset();
  });

  it('asks in place before stopping, and stops only on confirm', async () => {
    const user = userEvent.setup();
    vi.mocked(stopBot).mockResolvedValue(makeBot({ state: 'stopped' }));
    const onChanged = vi.fn();
    render(
      <Announcer>
        <BotActions bot={makeBot()} where="head" onChanged={onChanged} />
      </Announcer>,
    );

    await user.click(screen.getByRole('button', { name: 'Stop hello' }));
    expect(
      screen.getByText('Stop hello? It goes offline until it is started again.'),
    ).toBeInTheDocument();
    expect(stopBot).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(stopBot).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Stop hello' }));
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    await waitFor(() => {
      expect(onChanged).toHaveBeenCalledTimes(1);
    });
    expect(stopBot).toHaveBeenCalledWith('hello');
  });

  it('asks before restarting and calls restartBot on confirm', async () => {
    const user = userEvent.setup();
    vi.mocked(restartBot).mockResolvedValue(makeBot());
    render(
      <Announcer>
        <BotActions bot={makeBot()} where="table" onChanged={() => undefined} />
      </Announcer>,
    );
    await user.click(screen.getByRole('button', { name: 'Restart hello' }));
    expect(screen.getByText('Restart hello? It goes offline for a moment.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Restart' }));
    await waitFor(() => {
      expect(restartBot).toHaveBeenCalledWith('hello');
    });
  });

  it('starts without asking', async () => {
    const user = userEvent.setup();
    vi.mocked(startBot).mockResolvedValue(makeBot());
    render(
      <BotActions
        bot={makeBot({ state: 'stopped', health: null })}
        where="head"
        onChanged={() => undefined}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Start hello' }));
    await waitFor(() => {
      expect(startBot).toHaveBeenCalledWith('hello');
    });
  });

  it('disables what makes no sense for the state', () => {
    const { unmount } = render(
      <BotActions bot={makeBot()} where="head" onChanged={() => undefined} />,
    );
    expect(screen.getByRole('button', { name: 'Start hello' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Stop hello' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Restart hello' })).toBeEnabled();
    unmount();

    const stopped = render(
      <BotActions
        bot={makeBot({ state: 'stopped', health: null })}
        where="head"
        onChanged={() => undefined}
      />,
    );
    expect(screen.getByRole('button', { name: 'Start hello' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Stop hello' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Restart hello' })).toBeDisabled();
    stopped.unmount();

    render(
      <BotActions
        bot={makeBot({ state: 'unprovisioned', health: null, container: null })}
        where="head"
        onChanged={() => undefined}
      />,
    );
    expect(screen.getByRole('button', { name: 'Start hello' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Stop hello' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Restart hello' })).toBeDisabled();
  });

  it('announces the outcome', async () => {
    const user = userEvent.setup();
    vi.mocked(startBot).mockResolvedValue(makeBot());
    render(
      <Announcer>
        <BotActions
          bot={makeBot({ state: 'stopped', health: null })}
          where="head"
          onChanged={() => undefined}
        />
      </Announcer>,
    );
    await user.click(screen.getByRole('button', { name: 'Start hello' }));
    expect(await screen.findByText('Started hello.', {}, { timeout: 2000 })).toHaveAttribute(
      'role',
      'status',
    );
  });
});

describe('BotActions focus and the per-bot lock', () => {
  beforeEach(() => {
    vi.mocked(startBot).mockReset();
    vi.mocked(stopBot).mockReset();
    vi.mocked(restartBot).mockReset();
  });

  it('keeps focus on the Stop button that opened the confirm while the request is in flight', async () => {
    const user = userEvent.setup();
    let finish: (bot: ReturnType<typeof makeBot>) => void = () => undefined;
    vi.mocked(stopBot).mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    render(
      <Announcer>
        <BotActions bot={makeBot()} where="head" onChanged={() => undefined} />
      </Announcer>,
    );
    await user.click(screen.getByRole('button', { name: 'Stop hello' }));
    await user.click(screen.getByRole('button', { name: 'Stop' }));

    const stop = screen.getByRole('button', { name: 'Stop hello' });
    expect(stop).toHaveFocus();
    expect(stop).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: 'Restart hello' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );

    finish(makeBot({ state: 'stopped', health: null }));
    await waitFor(() => {
      expect(stop).not.toHaveAttribute('aria-disabled');
    });
    expect(stop).toHaveFocus();
  });

  it('moves focus to an enabled action when the confirmed Stop disables the button that had it', async () => {
    const user = userEvent.setup();
    vi.mocked(stopBot).mockResolvedValue(makeBot({ state: 'stopped', health: null }));
    const onChanged = vi.fn();
    const running = makeBot();
    const stopped = makeBot({ state: 'stopped', health: null });
    const view = (bot: ReturnType<typeof makeBot>): React.JSX.Element => (
      <Announcer>
        <BotActions bot={bot} where="head" onChanged={onChanged} />
      </Announcer>
    );
    const { rerender } = render(view(running));
    await user.click(screen.getByRole('button', { name: 'Stop hello' }));
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    await waitFor(() => {
      expect(onChanged).toHaveBeenCalledTimes(1);
    });

    rerender(view(stopped));
    expect(screen.getByRole('button', { name: 'Stop hello' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Start hello' })).toHaveFocus();
  });

  it('locks the buttons of every BotActions for the same bot, not only the one clicked', async () => {
    const user = userEvent.setup();
    let finish: (bot: ReturnType<typeof makeBot>) => void = () => undefined;
    vi.mocked(startBot).mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const stopped = makeBot({ state: 'stopped', health: null });
    render(
      <Announcer>
        <div data-testid="head">
          <BotActions bot={stopped} where="head" onChanged={() => undefined} />
        </div>
        <div data-testid="table">
          <BotActions bot={stopped} where="table" onChanged={() => undefined} />
        </div>
      </Announcer>,
    );
    const head = within(screen.getByTestId('head')).getByRole('button', { name: 'Start hello' });
    const table = within(screen.getByTestId('table')).getByRole('button', { name: 'Start hello' });
    await user.click(head);

    expect(head).toHaveAttribute('aria-disabled', 'true');
    expect(table).toHaveAttribute('aria-disabled', 'true');
    await user.click(table);
    expect(startBot).toHaveBeenCalledTimes(1);

    finish(makeBot());
    await waitFor(() => {
      expect(table).not.toHaveAttribute('aria-disabled');
    });
  });
});
