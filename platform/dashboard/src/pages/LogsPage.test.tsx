import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { LogsPage } from './LogsPage';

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

  fail(): void {
    this.onerror?.(new Event('error'));
  }

  emit(type: string, data: string): void {
    const event = new MessageEvent(type, { data });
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

function logView(): HTMLElement {
  return screen.getByRole('log', { name: 'Bot logs' });
}

describe('LogsPage', () => {
  beforeEach(() => {
    FakeEventSource.instances = [];
    vi.stubGlobal('EventSource', FakeEventSource);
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
    expect(screen.getByText('hello')).toBeInTheDocument();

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
    expect(screen.queryByText('hello')).not.toBeInTheDocument();
    expect(screen.getByText('No log lines.')).toBeInTheDocument();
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

  it('downloads the whole buffer through a blob URL', async () => {
    const user = userEvent.setup();
    const createObjectURL = vi.fn<(blob: Blob) => string>(() => 'blob:logs-1');
    const revokeObjectURL = vi.fn<(url: string) => void>();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });
    renderPage();
    act(() => {
      current().emit('log', logEvent('stdout', HELLO));
      current().emit('log', logEvent('stdout', DEBUG_TICK));
    });
    await user.selectOptions(screen.getByLabelText('Minimum level'), 'error');
    await user.click(screen.getByRole('button', { name: 'Download' }));

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const blob = createObjectURL.mock.calls[0]?.[0];
    expect(blob).toBeInstanceOf(Blob);
    expect(await blob?.text()).toBe(`${HELLO}\n${DEBUG_TICK}`);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:logs-1');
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
});
