import type * as React from 'react';

export function LoginPage(): React.JSX.Element {
  return (
    <div className="login-page">
      <div className="card login-card">
        <h1>Control Center</h1>
        <p className="muted">Sign in with the Discord account on the operator allowlist.</p>
        <a className="btn btn-primary" href="/auth/login">
          Log in with Discord
        </a>
      </div>
    </div>
  );
}
