import { type JSX, useCallback, useEffect, useState } from 'react';
import { useTheme } from '../theme/useTheme';
import './admin.css';
import {
  AdminApiError,
  type AdminIdentity,
  adminApi,
  type OverviewResponse,
  type TimeRange,
} from './api';
import { AdminLogin } from './panels/AdminLogin';
import { AiFeedsPanel } from './panels/AiFeedsPanel';
import { IntegrationsPanel } from './panels/IntegrationsPanel';
import { LogsPanel } from './panels/LogsPanel';
import { MessengerPanel } from './panels/MessengerPanel';
import { OverviewPanel } from './panels/OverviewPanel';
import {
  AdminSecurityPanel,
  InfrastructurePanel,
  OperatorToolsPanel,
  RuntimeControlsPanel,
} from './panels/SystemControlsPanel';
import { UsersPanel } from './panels/UsersPanel';

type NavSection =
  | 'overview'
  | 'users'
  | 'messenger'
  | 'logs'
  | 'ai-feeds'
  | 'integrations'
  | 'infrastructure'
  | 'controls'
  | 'operator-tools'
  | 'security';

const SECTION_TITLES: Record<NavSection, string> = {
  overview: 'Executive Overview',
  users: 'User Intelligence & Management',
  messenger: 'Messenger Safety',
  logs: 'Live Logs & Telemetry Explorer',
  'ai-feeds': 'Glance AI & RSS Feed Governance',
  integrations: 'Hub & OAuth Integrations',
  infrastructure: 'Infrastructure & Performance',
  controls: 'Runtime Controls & Governance',
  'operator-tools': 'Operator & Diagnostic Tools',
  security: 'Superuser Security & Audit',
};

export function AdminApp(): JSX.Element {
  const { theme, setTheme } = useTheme();
  const isDark = theme.endsWith('-dark');

  const [checkingAuth, setCheckingAuth] = useState(true);
  const [admin, setAdmin] = useState<AdminIdentity | null>(null);

  const [section, setSection] = useState<NavSection>('overview');
  const [range, setRange] = useState<TimeRange>('7d');
  const [autoRefreshSec, setAutoRefreshSec] = useState<0 | 15 | 30>(0);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title = 'DayFlow · System Administration';
    }
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(t);
  }, [toast]);

  // Verify existing superuser session on load
  useEffect(() => {
    let active = true;
    adminApi
      .me()
      .then((res) => {
        if (active && res.authenticated) setAdmin(res.admin);
      })
      .catch(() => {
        if (active) setAdmin(null);
      })
      .finally(() => {
        if (active) setCheckingAuth(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const loadOverview = useCallback(async () => {
    if (!admin) return;
    setLoadingOverview(true);
    try {
      const data = await adminApi.overview(range);
      setOverview(data);
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) {
        setAdmin(null);
      } else {
        showToast(err instanceof AdminApiError ? err.message : 'Failed to refresh overview.');
      }
    } finally {
      setLoadingOverview(false);
    }
  }, [admin, range, showToast]);

  useEffect(() => {
    if (admin) {
      void loadOverview();
    }
  }, [admin, loadOverview]);

  useEffect(() => {
    if (!admin || autoRefreshSec === 0) return;
    const timer = setInterval(() => {
      void loadOverview();
    }, autoRefreshSec * 1000);
    return () => clearInterval(timer);
  }, [admin, autoRefreshSec, loadOverview]);

  async function handleLogout(): Promise<void> {
    try {
      await adminApi.logout();
    } catch {}
    setAdmin(null);
    setOverview(null);
    setSelectedUserId(null);
  }

  function handleSelectUser(accountId: string): void {
    setSelectedUserId(accountId);
    setSection('users');
    setMobileMenuOpen(false);
  }

  function handleNavigate(next: string): void {
    if (next in SECTION_TITLES) {
      setSection(next as NavSection);
      if (next !== 'users') setSelectedUserId(null);
      setMobileMenuOpen(false);
    }
  }

  if (checkingAuth) {
    return (
      <div className="adm-root adm-login-wrap">
        <div className="adm-login-card" role="status">
          <p className="adm-empty">Checking administrator session…</p>
        </div>
      </div>
    );
  }

  if (!admin) {
    return <AdminLogin onAuthenticated={(identity) => setAdmin(identity)} />;
  }

  const alertCount = overview?.alerts.length ?? 0;

  return (
    <div className="adm-root adm-shell" data-testid="admin-console">
      <aside
        className={`adm-sidebar${mobileMenuOpen ? ' is-open' : ''}`}
        aria-label="Administration navigation"
      >
        <div className="adm-sidebar__brand">
          <img src="/dayflow-logo.png" alt="" width={32} height={32} />
          <div>
            <div className="adm-sidebar__title">
              <span>Day</span>
              <span className="adm-sidebar__title-flow">Flow</span>
            </div>
            <div className="adm-sidebar__sub">System Admin</div>
          </div>
        </div>

        <nav className="adm-nav-group" aria-label="Observability & Users">
          <div className="adm-nav-group__label">Observability</div>
          <button
            type="button"
            className="adm-nav-btn"
            aria-current={section === 'overview' ? 'page' : undefined}
            onClick={() => handleNavigate('overview')}
          >
            <span className="adm-nav-btn__left">Overview &amp; KPIs</span>
            {alertCount > 0 && <span className="df-badge df-badge--warning">{alertCount}</span>}
          </button>
          <button
            type="button"
            className="adm-nav-btn"
            aria-current={section === 'users' ? 'page' : undefined}
            onClick={() => handleNavigate('users')}
          >
            <span className="adm-nav-btn__left">Users &amp; 360° Usage</span>
            {overview && (
              <span className="df-badge df-badge--neutral">{overview.counts.totalAccounts}</span>
            )}
          </button>
          <button
            type="button"
            className="adm-nav-btn"
            aria-current={section === 'logs' ? 'page' : undefined}
            onClick={() => handleNavigate('logs')}
          >
            <span className="adm-nav-btn__left">Live Logs &amp; Explorer</span>
          </button>
          <button
            type="button"
            className="adm-nav-btn"
            aria-current={section === 'messenger' ? 'page' : undefined}
            onClick={() => handleNavigate('messenger')}
          >
            <span className="adm-nav-btn__left">Messenger Safety</span>
          </button>
          <button
            type="button"
            className="adm-nav-btn"
            aria-current={section === 'ai-feeds' ? 'page' : undefined}
            onClick={() => handleNavigate('ai-feeds')}
          >
            <span className="adm-nav-btn__left">Glance AI &amp; Feeds</span>
          </button>
        </nav>

        <nav className="adm-nav-group" aria-label="Operations & Governance">
          <div className="adm-nav-group__label">Operations</div>
          <button
            type="button"
            className="adm-nav-btn"
            aria-current={section === 'integrations' ? 'page' : undefined}
            onClick={() => handleNavigate('integrations')}
          >
            <span className="adm-nav-btn__left">Hub &amp; OAuth</span>
          </button>
          <button
            type="button"
            className="adm-nav-btn"
            aria-current={section === 'infrastructure' ? 'page' : undefined}
            onClick={() => handleNavigate('infrastructure')}
          >
            <span className="adm-nav-btn__left">Infrastructure</span>
          </button>
          <button
            type="button"
            className="adm-nav-btn"
            aria-current={section === 'controls' ? 'page' : undefined}
            onClick={() => handleNavigate('controls')}
          >
            <span className="adm-nav-btn__left">Runtime Controls</span>
          </button>
          <button
            type="button"
            className="adm-nav-btn"
            aria-current={section === 'operator-tools' ? 'page' : undefined}
            onClick={() => handleNavigate('operator-tools')}
          >
            <span className="adm-nav-btn__left">Operator Tools</span>
          </button>
          <button
            type="button"
            className="adm-nav-btn"
            aria-current={section === 'security' ? 'page' : undefined}
            onClick={() => handleNavigate('security')}
          >
            <span className="adm-nav-btn__left">Admin Security</span>
          </button>
        </nav>

        <div className="adm-sidebar__footer">
          <div className="adm-admin-chip">
            <span>
              <strong>{admin.username}</strong> · Superuser
            </span>
            <span className="adm-status-dot" style={{ background: 'var(--df-status-good)' }} />
          </div>
          <button
            type="button"
            className="df-btn df-btn--outline df-btn--sm"
            onClick={() => void handleLogout()}
          >
            Sign out
          </button>
        </div>
      </aside>

      <div className="adm-main-col">
        <header className="adm-topbar">
          <div className="adm-topbar__title-wrap">
            <button
              type="button"
              className="df-btn df-btn--outline df-btn--sm adm-mobile-menu-btn"
              onClick={() => setMobileMenuOpen((o) => !o)}
              aria-label="Toggle navigation menu"
            >
              Menu
            </button>
            <h1>{SECTION_TITLES[section]}</h1>
            {overview && (
              <span
                className={`adm-status-pill adm-status-pill--${
                  overview.healthScore >= 90
                    ? 'good'
                    : overview.healthScore >= 70
                      ? 'warning'
                      : 'critical'
                }`}
              >
                <span className="adm-status-dot" aria-hidden="true" />
                Health {overview.healthScore}%
              </span>
            )}
          </div>

          <div className="adm-topbar__controls">
            <fieldset className="adm-seg" aria-label="Telemetry time range">
              {(['24h', '7d', '30d'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  aria-pressed={range === r}
                  onClick={() => setRange(r)}
                >
                  {r}
                </button>
              ))}
            </fieldset>

            <select
              className="adm-select"
              style={{ width: 112, minHeight: 34 }}
              aria-label="Auto-refresh interval"
              value={autoRefreshSec}
              onChange={(e) => setAutoRefreshSec(Number(e.target.value) as 0 | 15 | 30)}
            >
              <option value={0}>Auto: Off</option>
              <option value={15}>Auto: 15s</option>
              <option value={30}>Auto: 30s</option>
            </select>

            <button
              type="button"
              className="df-btn df-btn--outline df-btn--sm"
              onClick={() => void loadOverview()}
              disabled={loadingOverview}
            >
              {loadingOverview ? 'Syncing…' : 'Refresh'}
            </button>

            <button
              type="button"
              className="df-btn df-btn--outline df-btn--sm"
              onClick={() => setTheme(isDark ? 'emberline-light' : 'emberline-dark')}
            >
              {isDark ? 'Light glass' : 'Dark glass'}
            </button>
          </div>
        </header>

        <main className="adm-content" id="adm-main" tabIndex={-1}>
          {section === 'overview' && (
            <OverviewPanel
              data={overview}
              loading={loadingOverview}
              onSelectUser={handleSelectUser}
              onNavigate={handleNavigate}
            />
          )}
          {section === 'users' && (
            <UsersPanel
              range={range}
              selectedUserId={selectedUserId}
              onSelectUser={setSelectedUserId}
              onToast={showToast}
            />
          )}
          {section === 'messenger' && <MessengerPanel onToast={showToast} />}
          {section === 'logs' && (
            <LogsPanel range={range} onSelectUser={handleSelectUser} onToast={showToast} />
          )}
          {section === 'ai-feeds' && (
            <AiFeedsPanel range={range} onSelectUser={handleSelectUser} onToast={showToast} />
          )}
          {section === 'integrations' && (
            <IntegrationsPanel onToast={showToast} onChanged={() => void loadOverview()} />
          )}
          {section === 'infrastructure' && (
            <InfrastructurePanel range={range} onToast={showToast} />
          )}
          {section === 'controls' && <RuntimeControlsPanel onToast={showToast} />}
          {section === 'operator-tools' && <OperatorToolsPanel />}
          {section === 'security' && (
            <AdminSecurityPanel
              admin={admin}
              onToast={showToast}
              onSignedOut={() => setAdmin(null)}
            />
          )}
        </main>
      </div>

      {toast && (
        <div className="adm-toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
