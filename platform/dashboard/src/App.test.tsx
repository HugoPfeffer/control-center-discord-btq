import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';

function stubMe(status: number, body: unknown): void {
  vi.stubGlobal(
    'fetch',
    vi.fn((_input: string, _init?: RequestInit) =>
      Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    ),
  );
}

function renderApp(): void {
  render(
    <MemoryRouter initialEntries={['/']}>
      <App />
    </MemoryRouter>,
  );
}

describe('App auth gate', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders the login page when /api/v1/me answers 401', async () => {
    stubMe(401, { error: 'unauthorized' });
    renderApp();

    const link = await screen.findByRole('link', { name: 'Log in with Discord' });
    expect(link).toHaveAttribute('href', '/auth/login');
  });

  it('renders the layout with the username and the Bots page when logged in', async () => {
    stubMe(200, {
      discordUserId: '42',
      username: 'hugo',
      expiresAt: '2026-12-09T00:00:00.000Z',
    });
    renderApp();

    expect(await screen.findByRole('heading', { name: 'Overview' })).toBeInTheDocument();
    expect(screen.getByText('hugo')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Log in with Discord' })).toBeNull();
  });
});
