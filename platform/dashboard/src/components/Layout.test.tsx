import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Layout, revealInStrip } from './Layout';
import { makeBot, makeUser } from './testFixtures';

describe('Layout', () => {
  it('links every bot, with its state in words that screen readers hear', () => {
    const bots = [makeBot(), makeBot({ id: 'pago', name: 'Pago', state: 'stopped', health: null })];
    render(
      <MemoryRouter>
        <Layout user={makeUser()} bots={bots} onLogout={() => undefined}>
          <p>page</p>
        </Layout>
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: /Hello Bot.*ok/ })).toHaveAttribute(
      'href',
      '/bots/hello',
    );
    expect(screen.getByRole('link', { name: /Pago.*stopped/ })).toHaveAttribute(
      'href',
      '/bots/pago',
    );
    expect(screen.getByRole('link', { name: /Overview/ })).toHaveAttribute('href', '/');
    expect(screen.getByRole('link', { name: /Platform/ })).toHaveAttribute('href', '/platform');
    expect(screen.getByText('page')).toBeInTheDocument();
  });

  it('shows the user and calls onLogout from Sign out', async () => {
    const user = userEvent.setup();
    const onLogout = vi.fn();
    render(
      <MemoryRouter>
        <Layout user={makeUser()} bots={undefined} onLogout={onLogout}>
          <p>page</p>
        </Layout>
      </MemoryRouter>,
    );
    expect(screen.getByText('hugo')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(onLogout).toHaveBeenCalledTimes(1);
  });
});

describe('Layout state words', () => {
  it('names a stale config in words, so the amber dot is not colour alone', () => {
    const bots = [
      makeBot({
        config: {
          storedVersion: 2,
          pushedVersion: 2,
          appliedVersion: 1,
          stale: true,
          lastError: 'invalid',
        },
      }),
      makeBot({
        id: 'pago',
        name: 'Pago',
        config: {
          storedVersion: 2,
          pushedVersion: 1,
          appliedVersion: 1,
          stale: true,
          lastError: null,
        },
      }),
    ];
    render(
      <MemoryRouter>
        <Layout user={makeUser()} bots={bots} onLogout={() => undefined}>
          <p>page</p>
        </Layout>
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: 'Hello Bot, ok, config not applied' })).toHaveClass(
      'nav-item',
    );
    expect(screen.getByRole('link', { name: 'Pago, ok, config pending' })).toBeInTheDocument();
  });
});

describe('revealInStrip', () => {
  function box(left: number, width: number): DOMRect {
    return {
      left,
      right: left + width,
      width,
      top: 0,
      bottom: 0,
      height: 0,
      x: left,
      y: 0,
      toJSON: () => ({}),
    };
  }

  function strip(): { bar: HTMLElement; link: HTMLElement } {
    const bar = document.createElement('div');
    const link = document.createElement('a');
    Object.defineProperty(bar, 'scrollWidth', { configurable: true, value: 1000 });
    Object.defineProperty(bar, 'clientWidth', { configurable: true, value: 400 });
    Object.defineProperty(bar, 'getBoundingClientRect', {
      configurable: true,
      value: () => box(0, 400),
    });
    Object.defineProperty(link, 'getBoundingClientRect', {
      configurable: true,
      value: () => box(650, 112),
    });
    return { bar, link };
  }

  function stubMedia(matches: boolean): void {
    // jsdom has no matchMedia; the strip layout is decided by the 860 px query
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn().mockReturnValue({ matches }),
    });
  }

  afterEach(() => {
    Reflect.deleteProperty(window, 'matchMedia');
  });

  it('scrolls the top bar so an item off the right edge is fully visible', () => {
    stubMedia(true);
    const { bar, link } = strip();
    revealInStrip(bar, link);
    // the link's right edge (762) must sit inside the 400 px viewport, with a 16 px margin
    expect(bar.scrollLeft).toBe(762 - 400 + 16);
  });

  it('leaves the bar alone on desktop layouts', () => {
    stubMedia(false);
    const { bar, link } = strip();
    revealInStrip(bar, link);
    expect(bar.scrollLeft).toBe(0);
  });
});
