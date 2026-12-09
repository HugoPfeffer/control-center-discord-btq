import type * as React from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  deleteGuildConfig,
  getBot,
  getConfig,
  getGuilds,
  listRevisions,
  putGlobalConfig,
  putGuildConfig,
  restartBot,
  restoreRevision,
} from '../api/client';
import type { Bot, ConfigView, Revision } from '../api/types';
import { ConfigPage } from './ConfigPage';
import type * as ClientModule from '../api/client';

vi.mock('../api/client', async () => {
  const actual = await vi.importActual<typeof ClientModule>('../api/client');
  return {
    ...actual,
    getConfig: vi.fn(),
    getGuilds: vi.fn(),
    getBot: vi.fn(),
    listRevisions: vi.fn(),
    putGlobalConfig: vi.fn(),
    putGuildConfig: vi.fn(),
    deleteGuildConfig: vi.fn(),
    restartBot: vi.fn(),
    restoreRevision: vi.fn(),
  };
});

const GUILD_ONE = '111111111111111111';
const GUILD_TWO = '222222222222222222';

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    greeting: { 'x-scope': 'guild', type: 'string', minLength: 1, default: 'Hello' },
    mode: {
      'x-scope': 'global',
      enum: ['quiet', 'loud'],
      default: 'quiet',
      'x-restartRequired': true,
    },
  },
};

function makeConfig(overrides: Partial<ConfigView> = {}): ConfigView {
  return {
    schema: SCHEMA,
    global: { greeting: 'Hello', mode: 'quiet' },
    guilds: {},
    version: 0,
    delivery: {
      pushedVersion: null,
      appliedVersion: null,
      lastPushAt: null,
      lastError: null,
      stale: false,
    },
    ...overrides,
  };
}

function makeBot(capabilities: Record<string, boolean>): Bot {
  return {
    id: 'hello',
    name: 'Hello Bot',
    description: null,
    version: '1.2.0',
    state: 'running',
    desiredState: 'running',
    container: null,
    health: null,
    config: {
      storedVersion: 0,
      pushedVersion: null,
      appliedVersion: null,
      stale: false,
      lastError: null,
    },
    intents: [],
    capabilities,
    guildCount: null,
    manifest: null,
  };
}

function renderPage(): void {
  render(
    <MemoryRouter initialEntries={['/bots/hello/config']}>
      <Routes>
        <Route path="/bots/:id/config" element={<ConfigPage />} />
        <Route path="/" element={<p>Home page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

function greetingInput(): HTMLElement {
  return screen.getByLabelText('Greeting');
}

/**
 * Makes every config refetch from now on pending. The returned function delivers the document of
 * the most recent pending refetch, as if the server had answered.
 */
function holdRefetches(): (config: ConfigView) => void {
  let deliver: (config: ConfigView) => void = () => undefined;
  vi.mocked(getConfig).mockImplementation(
    () =>
      new Promise<ConfigView>((resolve) => {
        deliver = resolve;
      }),
  );
  return (config) => {
    deliver(config);
  };
}

function JumpToOtherBot(): React.JSX.Element {
  const navigate = useNavigate();
  return (
    <button
      type="button"
      onClick={() => {
        void navigate('/bots/other/config');
      }}
    >
      Switch bot
    </button>
  );
}

describe('ConfigPage', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getConfig).mockResolvedValue(makeConfig());
    vi.mocked(getGuilds).mockResolvedValue({ guilds: [], unavailable: false });
    vi.mocked(getBot).mockResolvedValue(makeBot({ guildOverrides: true }));
    vi.mocked(listRevisions).mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('status and delivery', () => {
    it('says the bot runs on defaults before the first write', async () => {
      renderPage();
      expect(
        await screen.findByText('no stored configuration yet · bot runs on schema defaults'),
      ).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Hello Bot' })).toBeInTheDocument();
    });

    it('shows the stored and applied versions', async () => {
      vi.mocked(getConfig).mockResolvedValue(
        makeConfig({
          version: 3,
          delivery: {
            pushedVersion: 3,
            appliedVersion: 2,
            lastPushAt: null,
            lastError: null,
            stale: true,
          },
        }),
      );
      renderPage();
      expect(await screen.findByText('stored v3 · bot runs v2 · applying…')).toBeInTheDocument();
    });

    it('does not warn while a pushed version is still being applied', async () => {
      vi.mocked(getConfig).mockResolvedValue(
        makeConfig({
          version: 3,
          delivery: {
            pushedVersion: 3,
            appliedVersion: 2,
            lastPushAt: null,
            lastError: null,
            stale: true,
          },
        }),
      );
      renderPage();
      expect(await screen.findByText('stored v3 · bot runs v2 · applying…')).toBeInTheDocument();
      expect(
        screen.queryByText('The bot has not applied the stored configuration.'),
      ).not.toBeInTheDocument();
    });

    it('warns when the bot has not applied the stored configuration', async () => {
      vi.mocked(getConfig).mockResolvedValue(
        makeConfig({
          version: 2,
          delivery: {
            pushedVersion: 2,
            appliedVersion: 1,
            lastPushAt: null,
            lastError: 'unreachable: connection refused',
            stale: true,
          },
        }),
      );
      renderPage();
      expect(
        await screen.findByText('The bot did not apply v2: unreachable: connection refused'),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Send again' })).toBeEnabled();
    });
  });

  describe('global tab', () => {
    it('keeps Save disabled until the document changes', async () => {
      renderPage();
      await screen.findByLabelText('Greeting');
      expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Discard changes' })).toBeDisabled();
    });

    it('saves the edited document and reports the new version', async () => {
      const user = userEvent.setup();
      vi.mocked(putGlobalConfig).mockResolvedValue(1);
      renderPage();
      await user.clear(await screen.findByLabelText('Greeting'));
      await user.type(greetingInput(), 'Howdy');
      const save = screen.getByRole('button', { name: 'Save' });
      expect(save).toBeEnabled();

      await user.click(save);
      expect(putGlobalConfig).toHaveBeenCalledWith('hello', {
        greeting: 'Howdy',
        mode: 'quiet',
      });
      expect(await screen.findByText('Saved as v1')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    });

    it('shows a 400 field error under the field', async () => {
      const user = userEvent.setup();
      vi.mocked(putGlobalConfig).mockRejectedValue(
        new ApiError(400, 'global config is invalid', [
          { path: '/greeting', message: 'must NOT have fewer than 1 characters' },
        ]),
      );
      renderPage();
      await user.clear(await screen.findByLabelText('Greeting'));
      await user.click(screen.getByRole('button', { name: 'Save' }));

      expect(await screen.findByText('must NOT have fewer than 1 characters')).toBeInTheDocument();
      expect(screen.getByText('global config is invalid')).toBeInTheDocument();
    });

    it('Discard restores the server value', async () => {
      const user = userEvent.setup();
      renderPage();
      await user.type(await screen.findByLabelText('Greeting'), '!!');
      expect(greetingInput()).toHaveValue('Hello!!');

      await user.click(screen.getByRole('button', { name: 'Discard changes' }));
      expect(greetingInput()).toHaveValue('Hello');
      expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    });

    it('shows the restart hint after a restart-required change and restarts on request', async () => {
      const user = userEvent.setup();
      vi.mocked(putGlobalConfig).mockResolvedValue(1);
      vi.mocked(restartBot).mockResolvedValue(makeBot({}));
      renderPage();
      await user.selectOptions(await screen.findByLabelText(/^Mode/), 'loud');
      await user.click(screen.getByRole('button', { name: 'Save' }));

      const hint = (
        await screen.findByText('Restart required for some of the saved changes.')
      ).closest('[role="status"]');
      if (!(hint instanceof HTMLElement)) throw new Error('restart hint missing');
      await user.click(within(hint).getByRole('button', { name: 'Restart hello' }));
      await user.click(
        within(
          screen.getByRole('group', { name: 'Restart hello? It goes offline for a moment.' }),
        ).getByRole('button', { name: 'Restart' }),
      );
      expect(restartBot).toHaveBeenCalledWith('hello');
      await waitFor(() => {
        expect(
          screen.queryByText('Restart required for some of the saved changes.'),
        ).not.toBeInTheDocument();
      });
    });

    it('does not show the restart hint for a change that needs no restart', async () => {
      const user = userEvent.setup();
      vi.mocked(putGlobalConfig).mockResolvedValue(1);
      renderPage();
      await user.clear(await screen.findByLabelText('Greeting'));
      await user.type(greetingInput(), 'Howdy');
      await user.click(screen.getByRole('button', { name: 'Save' }));
      expect(await screen.findByText('Saved as v1')).toBeInTheDocument();
      expect(screen.queryByText('Restart required for some changes.')).not.toBeInTheDocument();
    });

    it('does not overwrite an edit in progress when the config poll returns', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderPage();
      await user.clear(await screen.findByLabelText('Greeting'));
      await user.type(greetingInput(), 'Howdy');

      vi.mocked(getConfig).mockResolvedValue(
        makeConfig({ version: 1, global: { greeting: 'Server says hi', mode: 'quiet' } }),
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(getConfig).toHaveBeenCalledTimes(2);
      expect(greetingInput()).toHaveValue('Howdy');

      await user.click(screen.getByRole('button', { name: 'Discard changes' }));
      expect(greetingInput()).toHaveValue('Server says hi');
    });

    it('adopts server data while the draft is clean', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      renderPage();
      expect(await screen.findByLabelText('Greeting')).toHaveValue('Hello');
      vi.mocked(getConfig).mockResolvedValue(
        makeConfig({ version: 1, global: { greeting: 'Server says hi', mode: 'quiet' } }),
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(greetingInput()).toHaveValue('Server says hi');
    });

    it('keeps the saved value on screen while the refetch is pending', async () => {
      const user = userEvent.setup();
      vi.mocked(putGlobalConfig).mockResolvedValue(1);
      renderPage();
      await user.clear(await screen.findByLabelText('Greeting'));
      await user.type(greetingInput(), 'Hi');
      holdRefetches();
      await user.click(screen.getByRole('button', { name: 'Save' }));

      expect(await screen.findByText('Saved as v1')).toBeInTheDocument();
      expect(greetingInput()).toHaveValue('Hi');
      expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    });

    it('shows the saved state once the refetch returns it', async () => {
      const user = userEvent.setup();
      vi.mocked(putGlobalConfig).mockResolvedValue(1);
      renderPage();
      await user.clear(await screen.findByLabelText('Greeting'));
      await user.type(greetingInput(), 'Hi');
      const deliver = holdRefetches();
      await user.click(screen.getByRole('button', { name: 'Save' }));
      expect(await screen.findByText('Saved as v1')).toBeInTheDocument();

      act(() => {
        deliver(makeConfig({ version: 1, global: { greeting: 'Hi', mode: 'quiet' } }));
      });
      await waitFor(() => {
        expect(screen.getByText('stored v1 · bot runs v0')).toBeInTheDocument();
      });
      expect(greetingInput()).toHaveValue('Hi');
      expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    });

    it('sends an earlier save together with a second edit made before the refetch returns', async () => {
      const user = userEvent.setup();
      vi.mocked(putGlobalConfig).mockResolvedValueOnce(1).mockResolvedValueOnce(2);
      renderPage();
      await user.clear(await screen.findByLabelText('Greeting'));
      await user.type(greetingInput(), 'Hi');
      holdRefetches();
      await user.click(screen.getByRole('button', { name: 'Save' }));
      expect(await screen.findByText('Saved as v1')).toBeInTheDocument();

      await user.selectOptions(screen.getByLabelText(/^Mode/), 'loud');
      await user.click(screen.getByRole('button', { name: 'Save' }));
      expect(putGlobalConfig).toHaveBeenLastCalledWith('hello', { greeting: 'Hi', mode: 'loud' });
      expect(await screen.findByText('Saved as v2')).toBeInTheDocument();
    });

    it('takes the server value for a field the user did not edit and keeps the edit', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      vi.mocked(putGlobalConfig).mockResolvedValue(2);
      renderPage();
      await user.clear(await screen.findByLabelText('Greeting'));
      await user.type(greetingInput(), 'Howdy');

      vi.mocked(getConfig).mockResolvedValue(
        makeConfig({ version: 1, global: { greeting: 'Hello', mode: 'loud' } }),
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(greetingInput()).toHaveValue('Howdy');
      expect(screen.getByLabelText(/^Mode/)).toHaveDisplayValue('loud');
      expect(
        screen.queryByText(/The stored configuration changed while you were editing/),
      ).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Save' }));
      expect(putGlobalConfig).toHaveBeenCalledWith('hello', { greeting: 'Howdy', mode: 'loud' });
    });

    it('warns when the server changed a field being edited, keeps the edit, and clears on Discard', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderPage();
      await user.clear(await screen.findByLabelText('Greeting'));
      await user.type(greetingInput(), 'Howdy');

      vi.mocked(getConfig).mockResolvedValue(
        makeConfig({ version: 1, global: { greeting: 'Server says hi', mode: 'quiet' } }),
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(greetingInput()).toHaveValue('Howdy');
      expect(
        screen.getByText(
          'The stored configuration changed while you were editing. Your edits are kept; other fields were updated.',
        ),
      ).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Discard changes' }));
      expect(greetingInput()).toHaveValue('Server says hi');
      expect(screen.queryByText(/The stored configuration changed/)).not.toBeInTheDocument();
    });
  });

  describe('guild tabs', () => {
    it('lists live guilds and stored overrides as tabs, live first', async () => {
      vi.mocked(getGuilds).mockResolvedValue({
        guilds: [{ id: GUILD_ONE, name: 'Guild One', iconUrl: null }],
        unavailable: false,
      });
      vi.mocked(getConfig).mockResolvedValue(
        makeConfig({ guilds: { [GUILD_TWO]: { greeting: 'Yo' } } }),
      );
      renderPage();
      const tabs = await screen.findAllByRole('tab');
      expect(tabs.map((tab) => tab.textContent)).toEqual([
        'Global',
        'Guild One',
        GUILD_TWO,
        'History',
      ]);
    });

    it('has no guild tabs when the bot does not support guild overrides', async () => {
      vi.mocked(getBot).mockResolvedValue(makeBot({ guildOverrides: false }));
      vi.mocked(getGuilds).mockResolvedValue({
        guilds: [{ id: GUILD_ONE, name: 'Guild One', iconUrl: null }],
        unavailable: false,
      });
      renderPage();
      const tabs = await screen.findAllByRole('tab');
      expect(tabs.map((tab) => tab.textContent)).toEqual(['Global', 'History']);
      expect(screen.queryByLabelText('Add server by id')).not.toBeInTheDocument();
    });

    it('keeps unsaved edits when switching tabs and marks the edited tab', async () => {
      const user = userEvent.setup();
      vi.mocked(getGuilds).mockResolvedValue({
        guilds: [{ id: GUILD_ONE, name: 'Guild One', iconUrl: null }],
        unavailable: false,
      });
      renderPage();
      const global = within(await screen.findByRole('tabpanel', { name: 'Global' }));
      await user.clear(global.getByLabelText('Greeting'));
      await user.type(global.getByLabelText('Greeting'), 'Howdy');

      await user.click(await screen.findByRole('tab', { name: 'Guild One' }));
      expect(screen.getByRole('tab', { name: 'Global (unsaved)' })).toBeInTheDocument();

      await user.click(screen.getByRole('tab', { name: 'Global (unsaved)' }));
      expect(
        within(screen.getByRole('tabpanel', { name: 'Global' })).getByLabelText('Greeting'),
      ).toHaveValue('Howdy');
      expect(screen.getByRole('tab', { name: 'Guild One' })).toBeInTheDocument();
    });

    it('saves an override for a guild', async () => {
      const user = userEvent.setup();
      vi.mocked(getGuilds).mockResolvedValue({
        guilds: [{ id: GUILD_ONE, name: 'Guild One', iconUrl: null }],
        unavailable: false,
      });
      vi.mocked(putGuildConfig).mockResolvedValue(1);
      renderPage();
      await user.click(await screen.findByRole('tab', { name: 'Guild One' }));
      await user.click(screen.getByRole('checkbox', { name: 'Override Greeting for this server' }));
      const panel = within(screen.getByRole('tabpanel', { name: 'Guild One' }));
      await user.clear(panel.getByLabelText('Greeting'));
      await user.type(panel.getByLabelText('Greeting'), 'Hey');
      await user.click(screen.getByRole('button', { name: 'Save' }));

      expect(putGuildConfig).toHaveBeenCalledWith('hello', GUILD_ONE, { greeting: 'Hey' });
      expect(await screen.findByText('Saved as v1')).toBeInTheDocument();
    });

    it('keeps the override checkbox checked after a save while the refetch is pending', async () => {
      const user = userEvent.setup();
      vi.mocked(getGuilds).mockResolvedValue({
        guilds: [{ id: GUILD_ONE, name: 'Guild One', iconUrl: null }],
        unavailable: false,
      });
      vi.mocked(putGuildConfig).mockResolvedValue(1);
      renderPage();
      await user.click(await screen.findByRole('tab', { name: 'Guild One' }));
      await user.click(screen.getByRole('checkbox', { name: 'Override Greeting for this server' }));
      const panel = within(screen.getByRole('tabpanel', { name: 'Guild One' }));
      await user.clear(panel.getByLabelText('Greeting'));
      await user.type(panel.getByLabelText('Greeting'), 'Hey');
      holdRefetches();
      await user.click(screen.getByRole('button', { name: 'Save' }));

      expect(await screen.findByText('Saved as v1')).toBeInTheDocument();
      expect(
        screen.getByRole('checkbox', { name: 'Override Greeting for this server' }),
      ).toBeChecked();
      expect(panel.getByLabelText('Greeting')).toHaveValue('Hey');
    });

    it('deletes the override when every key is removed', async () => {
      const user = userEvent.setup();
      vi.mocked(getGuilds).mockResolvedValue({
        guilds: [{ id: GUILD_ONE, name: 'Guild One', iconUrl: null }],
        unavailable: false,
      });
      vi.mocked(getConfig).mockResolvedValue(
        makeConfig({ guilds: { [GUILD_ONE]: { greeting: 'Yo' } } }),
      );
      vi.mocked(deleteGuildConfig).mockResolvedValue(2);
      renderPage();
      await user.click(await screen.findByRole('tab', { name: 'Guild One' }));
      expect(
        within(screen.getByRole('tabpanel', { name: 'Guild One' })).getByLabelText('Greeting'),
      ).toHaveValue('Yo');
      await user.click(screen.getByRole('checkbox', { name: 'Override Greeting for this server' }));
      await user.click(screen.getByRole('button', { name: 'Save' }));

      expect(deleteGuildConfig).toHaveBeenCalledWith('hello', GUILD_ONE);
      expect(await screen.findByText('Saved as v2')).toBeInTheDocument();
    });

    it('removes all overrides for a guild after confirmation', async () => {
      const user = userEvent.setup();
      vi.mocked(getGuilds).mockResolvedValue({
        guilds: [{ id: GUILD_ONE, name: 'Guild One', iconUrl: null }],
        unavailable: false,
      });
      vi.mocked(getConfig).mockResolvedValue(
        makeConfig({ guilds: { [GUILD_ONE]: { greeting: 'Yo' } } }),
      );
      vi.mocked(deleteGuildConfig).mockResolvedValue(3);
      renderPage();
      await user.click(await screen.findByRole('tab', { name: 'Guild One' }));
      await user.click(screen.getByRole('button', { name: 'Remove all overrides' }));
      expect(deleteGuildConfig).not.toHaveBeenCalled();
      await user.click(
        within(
          screen.getByRole('group', {
            name: 'Remove all overrides for this server? The bot falls back to the global values.',
          }),
        ).getByRole('button', { name: 'Remove' }),
      );
      expect(deleteGuildConfig).toHaveBeenCalledWith('hello', GUILD_ONE);
    });

    it('offers to add a guild by id when none are known, and validates the id', async () => {
      const user = userEvent.setup();
      vi.mocked(getGuilds).mockResolvedValue({ guilds: [], unavailable: true });
      renderPage();
      await screen.findByRole('tab', { name: 'Global' });
      await user.type(screen.getByLabelText('Add server by id'), 'not-an-id');
      await user.click(screen.getByRole('button', { name: 'Add' }));
      expect(screen.getByRole('alert')).toHaveTextContent('Enter a Discord server id');

      await user.clear(screen.getByLabelText('Add server by id'));
      await user.type(screen.getByLabelText('Add server by id'), '123456789012345678');
      await user.click(screen.getByRole('button', { name: 'Add' }));
      expect(screen.getByRole('tab', { name: '123456789012345678' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
    });
  });

  describe('tab keyboard and bot switching', () => {
    it('moves between tabs with the arrow keys', async () => {
      const user = userEvent.setup();
      vi.mocked(getGuilds).mockResolvedValue({
        guilds: [{ id: GUILD_ONE, name: 'Guild One', iconUrl: null }],
        unavailable: false,
      });
      renderPage();
      const globalTab = await screen.findByRole('tab', { name: 'Global' });
      await user.click(globalTab);
      await user.keyboard('{ArrowRight}');

      const guildTab = screen.getByRole('tab', { name: 'Guild One' });
      const guildPanel = screen.getByRole('tabpanel', { name: 'Guild One' });
      expect(guildTab).toHaveFocus();
      expect(guildTab).toHaveAttribute('aria-selected', 'true');
      expect(guildTab).toHaveAttribute('tabindex', '0');
      expect(globalTab).toHaveAttribute('tabindex', '-1');
      expect(guildTab).toHaveAttribute('aria-controls', guildPanel.id);
    });

    it('does not carry manually added guild tabs over to another bot', async () => {
      const user = userEvent.setup();
      vi.mocked(getGuilds).mockResolvedValue({ guilds: [], unavailable: true });
      render(
        <MemoryRouter initialEntries={['/bots/hello/config']}>
          <Routes>
            <Route
              path="/bots/:id/config"
              element={
                <>
                  <ConfigPage />
                  <JumpToOtherBot />
                </>
              }
            />
          </Routes>
        </MemoryRouter>,
      );
      await user.type(await screen.findByLabelText('Add server by id'), '123456789012345678');
      await user.click(screen.getByRole('button', { name: 'Add' }));
      expect(screen.getByRole('tab', { name: '123456789012345678' })).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Switch bot' }));
      expect(getConfig).toHaveBeenLastCalledWith('other');
      expect(screen.queryByRole('tab', { name: '123456789012345678' })).not.toBeInTheDocument();
      expect(await screen.findByLabelText('Add server by id')).toBeInTheDocument();
      expect(screen.queryByRole('tab', { name: '123456789012345678' })).not.toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'Global' })).toHaveAttribute('aria-selected', 'true');
    });
  });

  describe('history tab', () => {
    const revisions: Revision[] = [
      {
        version: 2,
        guildId: '*',
        document: { greeting: 'Hello', mode: 'loud' },
        changedBy: 'hugo',
        changedAt: '2026-12-08T10:00:00.000Z',
      },
      {
        version: 1,
        guildId: GUILD_ONE,
        document: { greeting: 'Yo' },
        changedBy: 'hugo',
        changedAt: '2026-12-07T10:00:00.000Z',
      },
    ];

    it('lists revisions with their scope and restores one after confirmation', async () => {
      const user = userEvent.setup();
      vi.mocked(listRevisions).mockResolvedValue(revisions);
      vi.mocked(getGuilds).mockResolvedValue({
        guilds: [{ id: GUILD_ONE, name: 'Guild One', iconUrl: null }],
        unavailable: false,
      });
      vi.mocked(restoreRevision).mockResolvedValue(3);
      renderPage();
      await user.click(await screen.findByRole('tab', { name: 'History' }));

      const table = screen.getByRole('table', { name: 'Configuration history' });
      const [globalRow, guildRow] = within(table).getAllByRole('row').slice(1);
      if (globalRow === undefined || guildRow === undefined) throw new Error('rows missing');
      expect(globalRow).toHaveTextContent('Global');
      expect(guildRow).toHaveTextContent('Guild One');

      await user.click(within(guildRow).getByRole('button', { name: 'Restore' }));
      await user.click(
        within(screen.getByRole('group', { name: 'Restore v1?' })).getByRole('button', {
          name: 'Restore',
        }),
      );
      expect(restoreRevision).toHaveBeenCalledWith('hello', 1);
      expect(await screen.findByText('Restored as v3')).toBeInTheDocument();
    });

    it("says when a guild revision removed that guild's overrides", async () => {
      const user = userEvent.setup();
      vi.mocked(listRevisions).mockResolvedValue([
        {
          version: 3,
          guildId: GUILD_ONE,
          document: {},
          changedBy: 'hugo',
          changedAt: '2026-12-08T11:00:00.000Z',
        },
      ]);
      vi.mocked(getGuilds).mockResolvedValue({
        guilds: [{ id: GUILD_ONE, name: 'Guild One', iconUrl: null }],
        unavailable: false,
      });
      renderPage();
      await user.click(await screen.findByRole('tab', { name: 'History' }));
      const table = await screen.findByRole('table', { name: 'Configuration history' });
      expect(within(table).getByText('Guild One (overrides removed)')).toBeInTheDocument();
    });

    it('says when there are no changes yet', async () => {
      const user = userEvent.setup();
      renderPage();
      await user.click(await screen.findByRole('tab', { name: 'History' }));
      expect(await screen.findByText('No changes yet.')).toBeInTheDocument();
    });
  });

  describe('missing manifest and unknown bot', () => {
    it('explains that the manifest has not been seen yet (409)', async () => {
      vi.mocked(getConfig).mockRejectedValue(new ApiError(409, 'manifest not seen'));
      renderPage();
      expect(await screen.findByText(/manifest has not been seen yet/)).toBeInTheDocument();
    });

    it('shows Unknown bot with a link back home (404)', async () => {
      vi.mocked(getConfig).mockRejectedValue(new ApiError(404, 'unknown bot'));
      vi.mocked(getBot).mockRejectedValue(new ApiError(404, 'unknown bot'));
      renderPage();
      expect(await screen.findByRole('heading', { name: 'Unknown bot' })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Back to bots' })).toHaveAttribute('href', '/');
    });

    it('says a known but unprovisioned bot has no configuration yet (404), not that it is unknown', async () => {
      vi.mocked(getConfig).mockRejectedValue(new ApiError(404, 'unknown bot'));
      vi.mocked(getBot).mockResolvedValue({
        ...makeBot({}),
        name: 'Stranger Bot',
        state: 'unprovisioned',
      });
      renderPage();
      expect(
        await screen.findByText(/is not provisioned, so it has no configuration yet/),
      ).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Unknown bot' })).not.toBeInTheDocument();
    });
  });

  it('shows a spinner until the first configuration loads', () => {
    vi.mocked(getConfig).mockReturnValue(new Promise(() => undefined));
    renderPage();
    expect(screen.getByRole('status')).toHaveTextContent('Loading configuration');
  });

  it('links to the bot and its logs', async () => {
    renderPage();
    await screen.findByLabelText('Greeting');
    const sections = screen.getByRole('navigation', { name: 'Hello Bot sections' });
    expect(within(sections).getByRole('link', { name: 'Overview' })).toHaveAttribute(
      'href',
      '/bots/hello',
    );
    expect(within(sections).getByRole('link', { name: 'Logs' })).toHaveAttribute(
      'href',
      '/bots/hello/logs',
    );
  });
});
