import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  deleteGuildConfig,
  getBot,
  getConfig,
  getGuilds,
  listRevisions,
  putGlobalConfig,
  restartBot,
  restoreRevision,
  resendConfig,
} from '../api/client';
import type { Bot, ConfigView, Revision } from '../api/types';
import { Announcer } from '../components/Announcer';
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
    resendConfig: vi.fn(),
  };
});

const GUILD_ONE = '111111111111111111';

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

function makeBot(): Bot {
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
    capabilities: { guildOverrides: true },
    guildCount: null,
    manifest: null,
  };
}

/**
 * Queries for the save bar's status line skip the Announcer's live region. It repeats the outcome 50 ms later, so on a
 * slow runner a plain text query finds two matches, or finds the announced copy after the status line has changed.
 */
const SAVE_BAR = { ignore: 'script, style, [aria-live]' };

/** The text of the polite live region that the Announcer mounts. */
function announced(container: HTMLElement): string {
  return container.querySelector('.sr')?.textContent ?? '';
}

function renderPage(): HTMLElement {
  const { container } = render(
    <Announcer>
      <MemoryRouter initialEntries={['/bots/hello/config']}>
        <Routes>
          <Route path="/bots/:id/config" element={<ConfigPage />} />
          <Route path="/" element={<p>Home page</p>} />
        </Routes>
      </MemoryRouter>
    </Announcer>,
  );
  return container;
}

function greetingInput(): HTMLElement {
  return screen.getByLabelText('Greeting');
}

describe('ConfigPage behaviour', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getConfig).mockResolvedValue(makeConfig());
    vi.mocked(getGuilds).mockResolvedValue({ guilds: [], unavailable: false });
    vi.mocked(getBot).mockResolvedValue(makeBot());
    vi.mocked(listRevisions).mockResolvedValue([]);
  });

  it('shows the Editing label and the scope tabs as one tablist', async () => {
    renderPage();
    await screen.findByLabelText('Greeting');
    expect(screen.getByText('Editing')).toBeInTheDocument();
    const tablist = screen.getByRole('tablist', { name: 'Configuration scope' });
    expect(
      within(tablist)
        .getAllByRole('tab')
        .map((tab) => tab.textContent),
    ).toEqual(['Global', 'History']);
  });

  it('counts changed top-level fields in the save bar', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.selectOptions(await screen.findByLabelText(/^Mode/), 'loud');
    expect(await screen.findByText('1 field changed')).toBeInTheDocument();
    await user.clear(greetingInput());
    await user.type(greetingInput(), 'Howdy');
    expect(await screen.findByText('2 fields changed')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Global (unsaved)' })).toBeInTheDocument();
  });

  it('after a save, moves focus to the status line and announces the version', async () => {
    const user = userEvent.setup();
    vi.mocked(putGlobalConfig).mockResolvedValue(1);
    const container = renderPage();
    await user.selectOptions(await screen.findByLabelText(/^Mode/), 'loud');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    const status = await screen.findByText('Saved as v1', SAVE_BAR);
    expect(status).toHaveFocus();
    expect(status).toHaveClass('t-mint');
    await waitFor(() => {
      expect(announced(container)).toBe('Saved as v1');
    });
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('after a failed save, marks the status red, focuses the first error field and announces it', async () => {
    const user = userEvent.setup();
    vi.mocked(putGlobalConfig).mockRejectedValue(
      new ApiError(400, 'global config is invalid', [
        { path: '/greeting', message: 'must NOT have fewer than 1 characters' },
      ]),
    );
    const container = renderPage();
    await user.clear(await screen.findByLabelText('Greeting'));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    const status = await screen.findByText('Not saved: 1 field needs attention.', SAVE_BAR);
    expect(status).toHaveClass('t-red');
    expect(greetingInput()).toHaveFocus();
    await waitFor(() => {
      expect(announced(container)).toBe('Not saved: 1 field needs attention.');
    });
    expect(screen.getByText('global config is invalid')).toBeInTheDocument();
  });

  it('clears a field error and the failed-save message when the field is edited', async () => {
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

    await user.type(greetingInput(), 'x');

    expect(screen.queryByText('must NOT have fewer than 1 characters')).not.toBeInTheDocument();
    expect(screen.queryByText('global config is invalid')).not.toBeInTheDocument();
    expect(screen.queryByText(/Not saved:/, SAVE_BAR)).not.toBeInTheDocument();
    expect(screen.getByText('1 field changed')).toBeInTheDocument();
  });

  it('keeps the failed-save message while another field still has an error', async () => {
    const user = userEvent.setup();
    vi.mocked(putGlobalConfig).mockRejectedValue(
      new ApiError(400, 'global config is invalid', [
        { path: '/greeting', message: 'must NOT have fewer than 1 characters' },
        { path: '/mode', message: 'must be one of the allowed values' },
      ]),
    );
    renderPage();
    await user.clear(await screen.findByLabelText('Greeting'));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText('Not saved: 2 fields need attention.', SAVE_BAR),
    ).toBeInTheDocument();

    await user.type(greetingInput(), 'x');

    expect(screen.getByText('Not saved: 1 field needs attention.', SAVE_BAR)).toBeInTheDocument();
    expect(screen.getByText('must be one of the allowed values')).toBeInTheDocument();
  });

  it('Discard moves focus to the status line and announces it', async () => {
    const user = userEvent.setup();
    const container = renderPage();
    await user.selectOptions(await screen.findByLabelText(/^Mode/), 'loud');
    await user.click(screen.getByRole('button', { name: 'Discard changes' }));

    const status = screen.getByText('No unsaved changes');
    expect(status).toHaveFocus();
    await waitFor(() => {
      expect(announced(container)).toBe('Changes discarded.');
    });
  });

  it('Send again re-sends the stored version, refetches and announces the result', async () => {
    const user = userEvent.setup();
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
    vi.mocked(resendConfig).mockResolvedValue(2);
    const container = renderPage();
    await user.click(await screen.findByRole('button', { name: 'Send again' }));

    expect(resendConfig).toHaveBeenCalledWith('hello');
    await waitFor(() => {
      expect(announced(container)).toBe('Sent v2 to Hello Bot again.');
    });
    expect(getConfig).toHaveBeenCalledTimes(2);
  });

  it('asks before removing all overrides and warns about unsaved edits there', async () => {
    const user = userEvent.setup();
    vi.mocked(getGuilds).mockResolvedValue({
      guilds: [{ id: GUILD_ONE, name: 'Guild One', iconUrl: null }],
      unavailable: false,
    });
    vi.mocked(getConfig).mockResolvedValue(
      makeConfig({ guilds: { [GUILD_ONE]: { greeting: 'Yo' } } }),
    );
    renderPage();
    await user.click(await screen.findByRole('tab', { name: 'Guild One' }));
    const panel = within(screen.getByRole('tabpanel', { name: 'Guild One' }));
    await user.clear(panel.getByLabelText('Greeting'));
    await user.type(panel.getByLabelText('Greeting'), 'Hey');

    await user.click(screen.getByRole('button', { name: 'Remove all overrides' }));

    expect(
      screen.getByRole('group', {
        name: 'Remove all overrides for this server? The bot falls back to the global values. Unsaved changes here will be lost.',
      }),
    ).toBeInTheDocument();
  });

  it('warns on Restore when the scope it would overwrite has unsaved edits', async () => {
    const user = userEvent.setup();
    const revisions: Revision[] = [
      {
        version: 2,
        guildId: '*',
        document: { greeting: 'Hello', mode: 'loud' },
        changedBy: 'hugo',
        changedAt: '2026-12-08T10:00:00.000Z',
      },
    ];
    vi.mocked(listRevisions).mockResolvedValue(revisions);
    renderPage();
    await user.selectOptions(await screen.findByLabelText(/^Mode/), 'loud');
    await user.click(screen.getByRole('tab', { name: 'History' }));

    const table = screen.getByRole('table', { name: 'Configuration history' });
    await user.click(within(table).getByRole('button', { name: 'Restore' }));

    expect(
      screen.getByRole('group', {
        name: 'Restore v2? Your unsaved changes to Global stay on top of the restored version.',
      }),
    ).toBeInTheDocument();
  });

  it('keeps a live guild tab with unsaved edits when a later guild poll is unavailable', async () => {
    const user = userEvent.setup();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.mocked(getGuilds)
        .mockResolvedValueOnce({
          guilds: [{ id: GUILD_ONE, name: 'Guild One', iconUrl: null }],
          unavailable: false,
        })
        .mockResolvedValue({ guilds: [], unavailable: true });
      renderPage();
      await user.click(await screen.findByRole('tab', { name: 'Guild One' }));
      const panel = within(screen.getByRole('tabpanel', { name: 'Guild One' }));
      await user.click(panel.getByRole('checkbox', { name: 'Override Greeting for this server' }));
      expect(screen.getByRole('tab', { name: 'Guild One (unsaved)' })).toBeInTheDocument();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });

      expect(getGuilds).toHaveBeenCalledTimes(2);
      expect(screen.getByRole('tab', { name: 'Guild One (unsaved)' })).toBeInTheDocument();
      expect(screen.queryByLabelText('Add server by id')).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the form edits after a restore while a scope has unsaved edits', async () => {
    const user = userEvent.setup();
    vi.mocked(restoreRevision).mockResolvedValue(3);
    vi.mocked(listRevisions).mockResolvedValue([
      {
        version: 2,
        guildId: '*',
        document: { greeting: 'Restored', mode: 'loud' },
        changedBy: 'hugo',
        changedAt: '2026-12-08T10:00:00.000Z',
      },
    ]);
    vi.mocked(getConfig).mockResolvedValue(makeConfig());
    renderPage();
    await user.clear(await screen.findByLabelText('Greeting'));
    await user.type(screen.getByLabelText('Greeting'), 'Howdy');
    await user.click(screen.getByRole('tab', { name: 'History' }));
    vi.mocked(getConfig).mockResolvedValue(
      makeConfig({ global: { greeting: 'Restored', mode: 'loud' }, version: 2 }),
    );
    const table = screen.getByRole('table', { name: 'Configuration history' });
    await user.click(within(table).getByRole('button', { name: 'Restore' }));
    const confirm = screen.getByRole('group', { name: /^Restore v2\?/ });
    await user.click(within(confirm).getByRole('button', { name: 'Restore' }));

    await waitFor(() => {
      expect(restoreRevision).toHaveBeenCalledWith('hello', 2);
    });
    await user.click(screen.getByRole('tab', { name: 'Global (unsaved)' }));
    expect(screen.getByLabelText('Greeting')).toHaveValue('Howdy');
  });

  it('the page keeps the save bar and status line inside the configuration card', async () => {
    renderPage();
    await screen.findByLabelText('Greeting');
    const card = screen.getByRole('heading', { name: 'Configuration' }).closest('section');
    if (!(card instanceof HTMLElement)) throw new Error('card missing');
    expect(within(card).getByText('No unsaved changes')).toBeInTheDocument();
    expect(card.querySelector('.savebar')).not.toBeNull();
  });
});

const NESTED_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    embed: {
      'x-scope': 'global',
      type: 'object',
      additionalProperties: false,
      properties: {
        title: { type: 'string', title: 'Title' },
        url: { type: 'string', title: 'Url' },
      },
    },
  },
};

describe('ConfigPage focus, errors and confirmations', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getConfig).mockResolvedValue(makeConfig());
    vi.mocked(getGuilds).mockResolvedValue({ guilds: [], unavailable: false });
    vi.mocked(getBot).mockResolvedValue(makeBot());
    vi.mocked(listRevisions).mockResolvedValue([]);
  });

  it('a field error on a nested field is cleared only by editing that field', async () => {
    const user = userEvent.setup();
    vi.mocked(getConfig).mockResolvedValue(
      makeConfig({
        schema: NESTED_SCHEMA,
        global: { embed: { title: 'Hi', url: 'https://a.example' } },
      }),
    );
    vi.mocked(putGlobalConfig).mockRejectedValue(
      new ApiError(400, 'global config is invalid', [
        { path: '/embed/title', message: 'TITLE TOO LONG' },
      ]),
    );
    renderPage();
    await user.type(await screen.findByLabelText(/^Url/), 'x');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('TITLE TOO LONG')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Title/)).toHaveFocus();

    await user.type(screen.getByLabelText(/^Url/), 'y');

    expect(screen.getByText('TITLE TOO LONG')).toBeInTheDocument();
    expect(screen.getByText('Not saved: 1 field needs attention.', SAVE_BAR)).toBeInTheDocument();

    await user.type(screen.getByLabelText(/^Title/), '!');

    expect(screen.queryByText('TITLE TOO LONG')).not.toBeInTheDocument();
    expect(screen.queryByText(/Not saved:/, SAVE_BAR)).not.toBeInTheDocument();
  });

  it('the failed-save status stays red while its error remains after the draft is reverted', async () => {
    const user = userEvent.setup();
    vi.mocked(putGlobalConfig).mockRejectedValue(
      new ApiError(400, 'global config is invalid', [
        { path: '/greeting', message: 'GREETING BAD' },
      ]),
    );
    renderPage();
    await user.selectOptions(await screen.findByLabelText(/^Mode/), 'loud');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('GREETING BAD')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(/^Mode/), 'quiet');

    const status = screen.getByText('Not saved: 1 field needs attention.', SAVE_BAR);
    expect(status).toHaveClass('t-red');
    expect(screen.getByText('GREETING BAD')).toBeInTheDocument();
    expect(screen.getByText('global config is invalid')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Discard changes' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Discard changes' }));

    expect(screen.queryByText('GREETING BAD')).not.toBeInTheDocument();
    expect(screen.getByText('No unsaved changes')).toBeInTheDocument();
  });

  it('the save-bar status line has an id', async () => {
    renderPage();
    const status = await screen.findByText('No unsaved changes');
    expect(status.id).not.toBe('');
  });

  it('Overrides removed is announced after Remove all overrides, and focus goes to the status line', async () => {
    const user = userEvent.setup();
    vi.mocked(getGuilds).mockResolvedValue({
      guilds: [{ id: GUILD_ONE, name: 'Guild One', iconUrl: null }],
      unavailable: false,
    });
    vi.mocked(getConfig).mockResolvedValue(
      makeConfig({ guilds: { [GUILD_ONE]: { greeting: 'Yo' } } }),
    );
    vi.mocked(deleteGuildConfig).mockResolvedValue(3);
    const container = renderPage();
    await user.click(await screen.findByRole('tab', { name: 'Guild One' }));
    await user.click(screen.getByRole('button', { name: 'Remove all overrides' }));
    const group = screen.getByRole('group', {
      name: 'Remove all overrides for this server? The bot falls back to the global values.',
    });
    await user.click(within(group).getByRole('button', { name: 'Remove' }));

    await waitFor(() => {
      expect(announced(container)).toBe('Overrides removed.');
    });
    expect(screen.getByText('Saved as v3', SAVE_BAR)).toHaveFocus();
  });

  it('Remove all overrides asks without the unsaved sentence when the server tab is clean', async () => {
    const user = userEvent.setup();
    vi.mocked(getGuilds).mockResolvedValue({
      guilds: [{ id: GUILD_ONE, name: 'Guild One', iconUrl: null }],
      unavailable: false,
    });
    vi.mocked(getConfig).mockResolvedValue(
      makeConfig({ guilds: { [GUILD_ONE]: { greeting: 'Yo' } } }),
    );
    renderPage();
    await user.click(await screen.findByRole('tab', { name: 'Guild One' }));
    await user.click(screen.getByRole('button', { name: 'Remove all overrides' }));

    expect(
      screen.getByRole('group', {
        name: 'Remove all overrides for this server? The bot falls back to the global values.',
      }),
    ).toBeInTheDocument();
  });

  it('Restore announces Restored as vN and returns focus to the Restore button', async () => {
    const user = userEvent.setup();
    vi.mocked(listRevisions).mockResolvedValue([
      {
        version: 2,
        guildId: '*',
        document: { greeting: 'Hello', mode: 'loud' },
        changedBy: 'hugo',
        changedAt: '2026-12-08T10:00:00.000Z',
      },
    ]);
    vi.mocked(restoreRevision).mockResolvedValue(3);
    const container = renderPage();
    await user.click(await screen.findByRole('tab', { name: 'History' }));
    const table = screen.getByRole('table', { name: 'Configuration history' });
    const restore = within(table).getByRole('button', { name: 'Restore' });
    await user.click(restore);
    await user.click(
      within(screen.getByRole('group', { name: 'Restore v2?' })).getByRole('button', {
        name: 'Restore',
      }),
    );

    await waitFor(() => {
      expect(announced(container)).toBe('Restored as v3');
    });
    expect(restore).toHaveFocus();
  });

  it('Restore asks without the unsaved sentence when the scope is clean', async () => {
    const user = userEvent.setup();
    vi.mocked(listRevisions).mockResolvedValue([
      {
        version: 2,
        guildId: '*',
        document: { greeting: 'Hello', mode: 'loud' },
        changedBy: 'hugo',
        changedAt: '2026-12-08T10:00:00.000Z',
      },
    ]);
    renderPage();
    await user.click(await screen.findByRole('tab', { name: 'History' }));
    const table = screen.getByRole('table', { name: 'Configuration history' });
    await user.click(within(table).getByRole('button', { name: 'Restore' }));

    expect(screen.getByRole('group', { name: 'Restore v2?' })).toBeInTheDocument();
  });

  it('a confirmed Restart from the restart hint moves focus to the status line', async () => {
    const user = userEvent.setup();
    const container = renderPage();
    vi.mocked(putGlobalConfig).mockResolvedValue(1);
    vi.mocked(restartBot).mockResolvedValue(makeBot());
    await user.selectOptions(await screen.findByLabelText(/^Mode/), 'loud');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Restart required for some of the saved changes.');

    const hintText = screen.getByText('Restart required for some of the saved changes.');
    const hint = hintText.closest('[role="status"]');
    if (!(hint instanceof HTMLElement)) throw new Error('restart hint missing');
    await user.click(within(hint).getByRole('button', { name: 'Restart hello' }));
    const group = screen.getByRole('group', { name: /Restart hello/ });
    await user.click(within(group).getByRole('button', { name: 'Restart' }));

    await waitFor(() => {
      expect(
        screen.queryByText('Restart required for some of the saved changes.'),
      ).not.toBeInTheDocument();
    });
    expect(screen.getByText('Saved as v1', SAVE_BAR)).toHaveFocus();
    await waitFor(() => {
      expect(announced(container)).toBe('Restarted hello.');
    });
  });
});
