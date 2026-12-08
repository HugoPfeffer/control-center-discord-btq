import type * as React from 'react';
import { NavLink } from 'react-router-dom';
import type { Me } from '../api/types';

export interface LayoutProps {
  user: Me;
  onLogout: () => void;
  children: React.ReactNode;
}

export function Layout({ user, onLogout, children }: LayoutProps): React.JSX.Element {
  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <span className="brand">Control Center</span>
          <nav className="nav" aria-label="Main">
            <NavLink to="/" end>
              Bots
            </NavLink>
            <NavLink to="/platform">Platform</NavLink>
          </nav>
          <div className="row topbar-user">
            <span className="muted">{user.username}</span>
            <button type="button" className="btn btn-small" onClick={onLogout}>
              Logout
            </button>
          </div>
        </div>
      </header>
      <main className="content">{children}</main>
    </>
  );
}
