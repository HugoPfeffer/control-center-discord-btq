import type * as React from 'react';
import { useEffect, useState } from 'react';
import { Route, Routes } from 'react-router-dom';
import { ApiError, getMe, logout, onUnauthorized } from './api/client';
import type { Me } from './api/types';
import { ErrorNote } from './components/ErrorNote';
import { Layout } from './components/Layout';
import { Spinner } from './components/Spinner';
import { BotDetailPage } from './pages/BotDetailPage';
import { BotsPage } from './pages/BotsPage';
import { ConfigPage } from './pages/ConfigPage';
import { LoginPage } from './pages/LoginPage';
import { LogsPage } from './pages/LogsPage';
import { PlatformPage } from './pages/PlatformPage';

type AuthState =
  | { status: 'loading' }
  | { status: 'anonymous' }
  | { status: 'error'; error: unknown }
  | { status: 'user'; me: Me };

/** The router lives in main.tsx so tests can wrap App in a MemoryRouter. */
export function App(): React.JSX.Element {
  const [auth, setAuth] = useState<AuthState>({ status: 'loading' });

  useEffect(() => {
    let alive = true;
    getMe()
      .then((me) => {
        if (alive) setAuth({ status: 'user', me });
      })
      .catch((error: unknown) => {
        if (!alive) return;
        if (error instanceof ApiError && error.status === 401) setAuth({ status: 'anonymous' });
        else setAuth({ status: 'error', error });
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(
    () =>
      onUnauthorized(() => {
        setAuth({ status: 'anonymous' });
      }),
    [],
  );

  if (auth.status === 'loading') return <Spinner label="Loading" />;
  if (auth.status === 'anonymous') return <LoginPage />;
  if (auth.status === 'error') return <ErrorNote error={auth.error} />;

  const handleLogout = async (): Promise<void> => {
    await logout().catch(() => undefined);
    window.location.assign('/');
  };

  return (
    <Layout user={auth.me} onLogout={() => void handleLogout()}>
      <Routes>
        <Route path="/" element={<BotsPage />} />
        <Route path="/bots/:id" element={<BotDetailPage />} />
        <Route path="/bots/:id/config" element={<ConfigPage />} />
        <Route path="/bots/:id/logs" element={<LogsPage />} />
        <Route path="/platform" element={<PlatformPage />} />
      </Routes>
    </Layout>
  );
}
