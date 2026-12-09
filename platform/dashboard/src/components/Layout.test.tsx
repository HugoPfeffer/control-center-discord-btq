import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { Layout } from './Layout';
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
