import { type FormEvent, type JSX, useState } from 'react';
import { useTheme } from '../../theme/useTheme';
import { AdminApiError, type AdminIdentity, adminApi } from '../api';

export interface AdminLoginProps {
  readonly onAuthenticated: (admin: AdminIdentity) => void;
}

export function AdminLogin({ onAuthenticated }: AdminLoginProps): JSX.Element {
  const { theme, setTheme } = useTheme();
  const isDark = theme.endsWith('-dark');
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(ev: FormEvent): Promise<void> {
    ev.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await adminApi.login(username.trim(), password);
      onAuthenticated(res.admin);
    } catch (err) {
      if (err instanceof AdminApiError) {
        setError(err.message);
      } else {
        setError('Could not reach DayFlow relay service.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="adm-root adm-login-wrap">
      <button
        type="button"
        className="df-btn df-btn--outline df-btn--sm adm-login-theme-btn"
        onClick={() => setTheme(isDark ? 'emberline-light' : 'emberline-dark')}
      >
        {isDark ? 'Light glass' : 'Dark glass'}
      </button>

      <main className="adm-login-card" aria-labelledby="adm-login-heading">
        <div className="adm-login-brand">
          <img src="/dayflow-logo.png" alt="" width={40} height={40} />
          <div>
            <h1 id="adm-login-heading">DayFlow Administration</h1>
            <p>System Telemetry, Governance &amp; Operations</p>
          </div>
        </div>

        <div className="adm-login-notice" role="note">
          <span>
            Restricted to the single authorized system superuser. All login attempts are audited.
          </span>
        </div>

        {error && (
          <div className="adm-alert adm-alert--critical" role="alert" style={{ marginBottom: 14 }}>
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={(ev) => void handleSubmit(ev)} noValidate>
          <div className="adm-field">
            <label htmlFor="adm-username">Superuser username</label>
            <input
              id="adm-username"
              name="username"
              type="text"
              autoComplete="username"
              className="adm-input"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
            />
          </div>

          <div className="adm-field">
            <label htmlFor="adm-password">Superuser password</label>
            <div className="adm-pass-wrap">
              <input
                id="adm-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                className="adm-input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              <button
                type="button"
                className="adm-pass-toggle"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>
          </div>

          <button
            type="submit"
            className="df-btn df-btn--primary adm-login-submit"
            disabled={submitting || !username.trim() || !password}
          >
            {submitting ? 'Verifying credentials…' : 'Sign in to Admin Console'}
          </button>
        </form>

        <div className="adm-login-foot">
          <span>HttpOnly signed session</span>
          <a href="/alpha/index.html">Return to DayFlow ↗</a>
        </div>
      </main>
    </div>
  );
}
