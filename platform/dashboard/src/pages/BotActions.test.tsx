import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, restartBot, startBot, stopBot } from '../api/client';
import type { Bot } from '../api/types';
import { BotActions } from './BotActions';
import type * as ClientModule from '../api/client';

vi.mock('../api/client', async () => {
  const actual = await vi.importActual<typeof ClientModule>('../api/client');
  return {
    ...actual,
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
    container: { id: 'abc123', state: 'running', image: 'hello:1.2.0', startedAt: null },
    health: null,
    config: {
      storedVersion: 0,
      pushedVersion: null,
      appliedVersion: null,
      stale: false,
      lastError: null,
    },
    intents: [],
    capabilities: {},
    guildCount: null,
    manifest: null,
    ...overrides,
  };
}

describe('BotActions', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('enables only Stop and Restart while the bot runs', () => {
    render(<BotActions bot={makeBot({ state: 'running' })} onChanged={() => undefined} />);
    expect(screen.getByRole('button', { name: 'Start hello' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Stop hello' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Restart hello' })).toBeEnabled();
  });

  it('enables only Start while the bot is stopped', () => {
    render(<BotActions bot={makeBot({ state: 'stopped' })} onChanged={() => undefined} />);
    expect(screen.getByRole('button', { name: 'Start hello' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Stop hello' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Restart hello' })).toBeDisabled();
  });

  it('keeps Start disabled for a stopped bot without a container', () => {
    render(
      <BotActions
        bot={makeBot({ state: 'stopped', container: null })}
        onChanged={() => undefined}
      />,
    );
    expect(screen.getByRole('button', { name: 'Start hello' })).toBeDisabled();
  });

  it('disables everything for an unprovisioned bot', () => {
    render(
      <BotActions
        bot={makeBot({ state: 'unprovisioned', container: null })}
        onChanged={() => undefined}
      />,
    );
    expect(screen.getByRole('button', { name: 'Start hello' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Stop hello' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Restart hello' })).toBeDisabled();
  });

  it('starts the bot and then reports the change', async () => {
    const onChanged = vi.fn();
    vi.mocked(startBot).mockResolvedValue(makeBot({ state: 'running' }));
    render(<BotActions bot={makeBot({ state: 'stopped' })} onChanged={onChanged} />);

    fireEvent.click(screen.getByRole('button', { name: 'Start hello' }));

    await waitFor(() => {
      expect(onChanged).toHaveBeenCalledTimes(1);
    });
    expect(startBot).toHaveBeenCalledWith('hello');
  });

  it('does nothing when the stop confirmation is declined', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const onChanged = vi.fn();
    render(<BotActions bot={makeBot({ state: 'running' })} onChanged={onChanged} />);

    fireEvent.click(screen.getByRole('button', { name: 'Stop hello' }));

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(stopBot).not.toHaveBeenCalled();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('stops the bot once the confirmation is accepted', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const onChanged = vi.fn();
    vi.mocked(stopBot).mockResolvedValue(makeBot({ state: 'stopped' }));
    render(<BotActions bot={makeBot({ state: 'running' })} onChanged={onChanged} />);

    fireEvent.click(screen.getByRole('button', { name: 'Stop hello' }));

    await waitFor(() => {
      expect(onChanged).toHaveBeenCalledTimes(1);
    });
    expect(stopBot).toHaveBeenCalledWith('hello');
  });

  it('restarts the bot once the confirmation is accepted', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.mocked(restartBot).mockResolvedValue(makeBot({ state: 'running' }));
    render(<BotActions bot={makeBot({ state: 'running' })} onChanged={() => undefined} />);

    fireEvent.click(screen.getByRole('button', { name: 'Restart hello' }));

    await waitFor(() => {
      expect(restartBot).toHaveBeenCalledWith('hello');
    });
  });

  it('shows the error when an action is rejected and does not report a change', async () => {
    const onChanged = vi.fn();
    vi.mocked(startBot).mockRejectedValue(new ApiError(409, 'bot is busy'));
    render(<BotActions bot={makeBot({ state: 'stopped' })} onChanged={onChanged} />);

    fireEvent.click(screen.getByRole('button', { name: 'Start hello' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('bot is busy');
    expect(onChanged).not.toHaveBeenCalled();
  });
});
