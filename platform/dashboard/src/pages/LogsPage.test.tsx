import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { ApiError, getBot } from '../api/client';
import { makeBot } from '../components/testFixtures';
import { LogsPage } from './LogsPage';
import type * as ClientModule from '../api/client';

vi.mock('../api/client', async () => {
  const actual = await vi.importActual<typeof ClientModule>('../api/client');
  return { ...actual, getBot: vi.fn() };
});

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  readonly url: string;
  closed = false;
  onopen: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  private readonly listeners = new Map<string, ((event: MessageEvent) => void)[]>();

  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: (event: MessageEvent) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  close(): void {
    this.closed = true;
  }

  open(): void {
    this.onopen?.(new Event('open'));
  }

  /** A transport failure: a plain error event without data. */
  fail(): void {
    this.onerror?.(new Event('error'));
  }

  /** A server `event: error` carries data and reaches the error handler as a MessageEvent. */
  emit(type: string, data: string): void {
    const event = new MessageEvent(type, { data });
    if (type === 'error') {
      this.onerror?.(event);
      return;
    }
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

function logEvent(stream: 'stdout' | 'stderr', line: string): string {
  return JSON.stringify({ stream, line });
}

const HELLO =
  '{"ts":"2026-12-08T10:00:00.123Z","level":"info","msg":"hello","botId":"hello","port":8080}';
const DEBUG_TICK = '{"ts":"2026-12-08T10:00:01.000Z","level":"debug","msg":"tick"}';
const WARN_SLOW = '{"ts":"2026-12-08T10:00:02.000Z","level":"warn","msg":"slow reply"}';

function current(): FakeEventSource {
  const source = FakeEventSource.instances.at(-1);
  if (source === undefined) throw new Error('no EventSource was created');
  return source;
}

function renderPage(): ReturnType<typeof render> {
  return render(
    <MemoryRouter initialEntries={['/bots/hello/logs']}>
      <Routes>
        <Route path="/bots/:id/logs" element={<LogsPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

function renderPageWithSwitch(): ReturnType<typeof render> {
  return render(
    <MemoryRouter initialEntries={['/bots/hello/logs']}>
      <Link to="/bots/other/logs">Switch bot</Link>
      <Routes>
        <Route path="/bots/:id/logs" element={<LogsPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

function logView(): HTMLElement {
  return screen.getByRole('log', { name: 'Bot logs' });
}

describe('LogsPage', () => {
  beforeEach(() => {
    FakeEventSource.instances = [];
    vi.stubGlobal('EventSource', FakeEventSource);
    vi.mocked(getBot).mockResolvedValue(makeBot({}));
  });

  it('shows the bot header with Logs as the current tab, above the live output card', async () => {
    renderPage();
    const tabs = await screen.findByRole('navigation', { name: 'Hello Bot sections' });
    expect(within(tabs).getByRole('link', { name: 'Logs' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('heading', { name: 'Live output' })).toBeInTheDocument();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(URL, 'createObjectURL');
    Reflect.deleteProperty(URL, 'revokeObjectURL');
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('opens the stream with the tail of 500 lines and shows the connection state', () => {
    renderPage();
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(current().url).toBe('/api/v1/bots/hello/logs/stream?tail=500');
    expect(screen.getByRole('status')).toHaveTextContent('connecting');

    act(() => {
      current().open();
    });
    expect(screen.getByRole('status')).toHaveTextContent('connected');
    expect(screen.getByRole('heading', { name: 'Logs: hello' })).toBeInTheDocument();
  });

  it('renders a structured line with its time, level, message and fields', () => {
    renderPage();
    act(() => {
      current().emit('log', logEvent('stdout', HELLO));
    });
    const view = logView();
    expect(within(view).getByText('10:00:00.123')).toBeInTheDocument();
    expect(within(view).getByText('INFO')).toBeInTheDocument();
    expect(within(view).getByText('hello')).toBeInTheDocument();
    expect(within(view).getByText('port=8080')).toBeInTheDocument();
    expect(within(view).queryByText(/botId/)).not.toBeInTheDocument();
    expect(view.querySelector('.log-line')).toHaveClass('log-line', 'log-info');
  });

  it('renders non-JSON lines as raw text and marks stderr', () => {
    renderPage();
    act(() => {
      current().emit('log', logEvent('stdout', 'plain output'));
      current().emit('log', logEvent('stderr', 'Traceback (most recent call last)'));
    });
    expect(screen.getByText('plain output')).toBeInTheDocument();
    expect(screen.getByText('stderr')).toBeInTheDocument();
    expect(screen.getByText('Traceback (most recent call last)')).toBeInTheDocument();
  });

  it('shows the lines of the chosen minimum level and above', async () => {
    const user = userEvent.setup();
    renderPage();
    act(() => {
      current().emit('log', logEvent('stdout', DEBUG_TICK));
      current().emit('log', logEvent('stdout', WARN_SLOW));
    });
    expect(screen.getByText('tick')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Minimum level'), 'warn');
    expect(screen.queryByText('tick')).not.toBeInTheDocument();
    expect(screen.getByText('slow reply')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Minimum level'), 'error');
    expect(screen.getByText('No log lines.')).toBeInTheDocument();
  });

  it('keeps raw stderr output visible under the Error filter while hiding info lines', async () => {
    const user = userEvent.setup();
    renderPage();
    act(() => {
      current().emit('log', logEvent('stdout', HELLO));
      current().emit('log', logEvent('stderr', 'Traceback (most recent call last)'));
    });
    await user.selectOptions(screen.getByLabelText('Minimum level'), 'error');
    expect(within(logView()).queryByText('hello')).not.toBeInTheDocument();
    expect(screen.getByText('Traceback (most recent call last)')).toBeInTheDocument();
  });

  it('filters by search text, case-insensitively', async () => {
    const user = userEvent.setup();
    renderPage();
    act(() => {
      current().emit('log', logEvent('stdout', DEBUG_TICK));
      current().emit('log', logEvent('stdout', WARN_SLOW));
    });
    await user.type(screen.getByLabelText('Search'), 'SLOW');
    expect(screen.queryByText('tick')).not.toBeInTheDocument();
    expect(screen.getByText('slow reply')).toBeInTheDocument();
  });

  it('holds lines while paused and shows them on resume', async () => {
    const user = userEvent.setup();
    renderPage();
    act(() => {
      current().emit('log', logEvent('stdout', HELLO));
    });
    await user.click(screen.getByRole('button', { name: 'Pause' }));
    act(() => {
      current().emit('log', logEvent('stdout', WARN_SLOW));
      current().emit('log', logEvent('stdout', DEBUG_TICK));
    });
    expect(screen.getByText('2 new lines')).toBeInTheDocument();
    expect(screen.queryByText('slow reply')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Resume' }));
    expect(screen.queryByText('2 new lines')).not.toBeInTheDocument();
    expect(screen.getByText('slow reply')).toBeInTheDocument();
    expect(screen.getByText('tick')).toBeInTheDocument();
  });

  it('keeps the visible buffer while paused when a new connection opens', () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderPage();
    act(() => {
      current().open();
      current().emit('log', logEvent('stdout', HELLO));
    });
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    act(() => {
      current().emit('log', logEvent('stdout', DEBUG_TICK));
      current().fail();
    });
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    act(() => {
      current().open();
    });
    expect(within(logView()).getByText('hello')).toBeInTheDocument();
    expect(screen.queryByText('1 new lines')).not.toBeInTheDocument();

    act(() => {
      current().emit('log', logEvent('stdout', WARN_SLOW));
    });
    expect(screen.getByText('1 new lines')).toBeInTheDocument();
    expect(screen.queryByText('slow reply')).not.toBeInTheDocument();
  });

  it('Clear empties the view', async () => {
    const user = userEvent.setup();
    renderPage();
    act(() => {
      current().emit('log', logEvent('stdout', HELLO));
    });
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByText('No log lines.')).toBeInTheDocument();
  });

  it('reconnects 2 s after an error and clears the buffer when the new connection opens', () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderPage();
    act(() => {
      current().open();
      current().emit('log', logEvent('stdout', HELLO));
    });
    expect(within(logView()).getByText('hello')).toBeInTheDocument();

    act(() => {
      current().fail();
    });
    expect(current().closed).toBe(true);
    expect(screen.getByRole('status')).toHaveTextContent('reconnecting');
    expect(FakeEventSource.instances).toHaveLength(1);

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(FakeEventSource.instances).toHaveLength(2);
    expect(current().url).toBe('/api/v1/bots/hello/logs/stream?tail=500');

    act(() => {
      current().open();
    });
    expect(screen.getByRole('status')).toHaveTextContent('connected');
    expect(within(logView()).queryByText('hello')).not.toBeInTheDocument();
    expect(screen.getByText('No log lines.')).toBeInTheDocument();
  });

  it('shows the server error message and clears it when the stream opens again', () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderPage();
    act(() => {
      current().open();
    });
    act(() => {
      current().emit('error', JSON.stringify({ error: 'bot is not running' }));
    });
    expect(screen.getByRole('alert')).toHaveTextContent('bot is not running');
    expect(screen.getByRole('status')).toHaveTextContent('reconnecting');

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    act(() => {
      current().open();
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('connected');
  });

  it('shows no message for a plain connection failure', () => {
    renderPage();
    act(() => {
      current().fail();
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('reconnecting');
  });

  it("drops the previous bot's lines when the route moves to another bot", async () => {
    const user = userEvent.setup();
    renderPageWithSwitch();
    act(() => {
      current().open();
      current().emit('log', logEvent('stdout', 'from hello'));
    });
    expect(screen.getByText('from hello')).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Switch bot' }));
    expect(screen.getByRole('heading', { name: 'Logs: other' })).toBeInTheDocument();
    expect(FakeEventSource.instances).toHaveLength(2);
    expect(current().url).toBe('/api/v1/bots/other/logs/stream?tail=500');
    expect(screen.queryByText('from hello')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('connecting');
    expect(screen.getByText('No log lines.')).toBeInTheDocument();
  });

  it('scrolls on each new line once the buffer is at its cap', () => {
    renderPage();
    const view = logView();
    let top = 0;
    const setTop = vi.fn<(next: number) => void>((next) => {
      top = next;
    });
    Object.defineProperty(view, 'scrollHeight', { configurable: true, value: 5000 });
    Object.defineProperty(view, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: setTop,
    });
    act(() => {
      current().open();
    });
    act(() => {
      for (let index = 0; index < 2000; index += 1) {
        current().emit('log', logEvent('stdout', `line ${String(index)}`));
      }
    });
    expect(view.querySelectorAll('.log-line')).toHaveLength(2000);

    setTop.mockClear();
    act(() => {
      current().emit('log', logEvent('stdout', 'line 2000'));
    });
    expect(setTop).toHaveBeenCalledWith(5000);
    expect(view.querySelectorAll('.log-line')).toHaveLength(2000);
  });

  it('closes the source and cancels a pending reconnect on unmount', () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { unmount } = renderPage();
    const first = current();
    act(() => {
      first.fail();
    });
    unmount();
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(first.closed).toBe(true);
  });

  it('closes the source on unmount', () => {
    const { unmount } = renderPage();
    const source = current();
    unmount();
    expect(source.closed).toBe(true);
  });

  it('downloads the buffer and the lines held while paused, through a blob URL', async () => {
    const user = userEvent.setup();
    const createObjectURL = vi.fn<(blob: Blob) => string>(() => 'blob:logs-1');
    const revokeObjectURL = vi.fn<(url: string) => void>();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });
    renderPage();
    act(() => {
      current().emit('log', logEvent('stdout', HELLO));
    });
    await user.click(screen.getByRole('button', { name: 'Pause' }));
    act(() => {
      current().emit('log', logEvent('stdout', DEBUG_TICK));
    });
    await user.selectOptions(screen.getByLabelText('Minimum level'), 'error');
    await user.click(screen.getByRole('button', { name: 'Download' }));

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const blob = createObjectURL.mock.calls[0]?.[0];
    expect(blob).toBeInstanceOf(Blob);
    expect(await blob?.text()).toBe(`${HELLO}\n${DEBUG_TICK}`);
    expect(revokeObjectURL).not.toHaveBeenCalled();
    await vi.waitFor(
      () => {
        expect(revokeObjectURL).toHaveBeenCalledWith('blob:logs-1');
      },
      { timeout: 2000 },
    );
  });

  it('replaces the paused view with the replay after a reconnect instead of duplicating lines', () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderPage();
    act(() => {
      current().open();
      current().emit('log', logEvent('stdout', 'line 1'));
      current().emit('log', logEvent('stdout', 'line 2'));
    });
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    act(() => {
      current().fail();
    });
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    act(() => {
      current().open();
      current().emit('log', logEvent('stdout', 'line 1'));
      current().emit('log', logEvent('stdout', 'line 2'));
      current().emit('log', logEvent('stdout', 'line 3'));
    });
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));

    const rows = Array.from(logView().querySelectorAll('.log-line'), (row) => row.textContent);
    expect(rows).toEqual(['line 1', 'line 2', 'line 3']);
  });

  it('appends lines held while paused when the stream did not reconnect', async () => {
    const user = userEvent.setup();
    renderPage();
    act(() => {
      current().open();
      current().emit('log', logEvent('stdout', 'line 1'));
      current().emit('log', logEvent('stdout', 'line 2'));
    });
    await user.click(screen.getByRole('button', { name: 'Pause' }));
    act(() => {
      current().emit('log', logEvent('stdout', 'line 3'));
    });
    await user.click(screen.getByRole('button', { name: 'Resume' }));

    const rows = Array.from(logView().querySelectorAll('.log-line'), (row) => row.textContent);
    expect(rows).toEqual(['line 1', 'line 2', 'line 3']);
  });

  it('keeps Follow on, and turns it off when the user scrolls away from the bottom', async () => {
    const user = userEvent.setup();
    renderPage();
    const view = logView();
    const follow = screen.getByRole('checkbox', { name: 'Follow' });
    expect(follow).toBeChecked();

    Object.defineProperty(view, 'scrollHeight', { configurable: true, value: 1000 });
    Object.defineProperty(view, 'clientHeight', { configurable: true, value: 200 });
    let top = 0;
    Object.defineProperty(view, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (next: number) => {
        top = next;
      },
    });
    view.scrollTop = 100;
    act(() => {
      view.dispatchEvent(new Event('scroll'));
    });
    expect(follow).not.toBeChecked();

    view.scrollTop = 790;
    act(() => {
      view.dispatchEvent(new Event('scroll'));
    });
    expect(follow).toBeChecked();

    await user.click(follow);
    expect(follow).not.toBeChecked();
  });
  it('shows Unknown bot and closes the log stream when the bot does not exist', async () => {
    vi.mocked(getBot).mockRejectedValue(new ApiError(404, 'bot not found'));
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Unknown bot' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Overview' })).toHaveAttribute('href', '/');
    expect(screen.getByText('hello', { selector: '.mono' })).toBeInTheDocument();
    expect(screen.queryByRole('log', { name: 'Bot logs' })).not.toBeInTheDocument();
    expect(FakeEventSource.instances.every((source) => source.closed)).toBe(true);
  });

  it('shows the error when the bot cannot be loaded, and keeps the live output', async () => {
    vi.mocked(getBot).mockRejectedValue(new ApiError(500, 'bot exploded'));
    renderPage();

    expect(await screen.findByRole('alert')).toHaveTextContent('bot exploded');
    expect(screen.getByRole('heading', { name: 'Logs: hello' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Unknown bot' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Live output' })).toBeInTheDocument();
    expect(FakeEventSource.instances).toHaveLength(1);
  });

  it('does not reopen the stream of a stopped bot after its tail ends, and keeps the lines', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(getBot)
      .mockResolvedValueOnce(makeBot({}))
      .mockResolvedValue(makeBot({ state: 'stopped' }));
    renderPage();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(FakeEventSource.instances).toHaveLength(2);
    act(() => {
      current().open();
      current().emit('log', logEvent('stdout', HELLO));
    });
    act(() => {
      current().fail();
    });

    expect(screen.getByRole('status')).toHaveTextContent('ended');
    expect(within(logView()).getByText('hello')).toBeInTheDocument();
    expect(screen.getByText(/The bot is not running/)).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(FakeEventSource.instances).toHaveLength(2);
    expect(screen.getByRole('status')).toHaveTextContent('ended');
    vi.useRealTimers();
  });

  it('reopens the stream when a stopped bot starts running', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(getBot)
      .mockResolvedValueOnce(makeBot({ state: 'stopped' }))
      .mockResolvedValue(makeBot({}));
    renderPage();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    const stoppedStream = current();
    act(() => {
      stoppedStream.fail();
    });
    expect(screen.getByRole('status')).toHaveTextContent('ended');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(FakeEventSource.instances.length).toBeGreaterThanOrEqual(2);
    expect(current()).not.toBe(stoppedStream);
    expect(current().closed).toBe(false);
    vi.useRealTimers();
  });

  it('backs off between reconnects of a running bot: 2 s, then 4 s', () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderPage();
    act(() => {
      current().fail();
    });
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(FakeEventSource.instances).toHaveLength(2);
    act(() => {
      current().fail();
    });
    act(() => {
      vi.advanceTimersByTime(3999);
    });
    expect(FakeEventSource.instances).toHaveLength(2);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(FakeEventSource.instances).toHaveLength(3);
    vi.useRealTimers();
  });

  describe('polling', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('reloads the bot every 5 s for the header', async () => {
      vi.useFakeTimers();
      renderPage();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(getBot).toHaveBeenCalledTimes(1);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(4_999);
      });
      expect(getBot).toHaveBeenCalledTimes(1);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(getBot).toHaveBeenCalledTimes(2);
    });
  });
});
