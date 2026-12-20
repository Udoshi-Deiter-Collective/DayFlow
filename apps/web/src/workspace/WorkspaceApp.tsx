import { type JSX, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { workspaceTelemetry } from './api/telemetry';
import { useWorkspaceRoute, type WorkspaceRoute } from './router';
import { useKioskMode } from './shell/KioskController';
import { useWorkspaceShortcuts, type WorkspaceShortcutAction } from './shell/shortcuts';
import type { TickerItem, TickerSpeed } from './shell/Ticker';
import { WorkspaceShell } from './shell/WorkspaceShell';
import { useAppearanceBridge } from './state/appearanceBridge';
import { AuthProvider, useAuth } from './state/authStore';
import {
  alphaStubBoardEngine,
  type BoardEnginePort,
  type BoardRankCandidate,
} from './state/boardEnginePort';
import { STORAGE_KEYS, workspaceStorage } from './state/storage';
import { Dialog } from './ui/Dialog';
import { Icon } from './ui/Icon';
import { showToast, ToastViewport } from './ui/Toast';
import './workspace.css';

const AuthShowcase = lazy(() =>
  import('./auth/AuthShowcase').then((m) => ({ default: m.AuthShowcase })),
);
const AccountSecurityDialog = lazy(() =>
  import('./auth/AccountSecurityDialog').then((m) => ({ default: m.AccountSecurityDialog })),
);
const PrivacyManifestDialog = lazy(() =>
  import('./auth/PrivacyManifestDialog').then((m) => ({ default: m.PrivacyManifestDialog })),
);

export interface WorkspaceAppProps {
  /** Injectable ranking engine: defaults to `alphaStubBoardEngine` until Phase 5 wires `@dayflow/core`. */
  readonly engine?: BoardEnginePort;
}

const PREVIEW_CANDIDATES: readonly BoardRankCandidate[] = [
  {
    id: 'local',
    name: 'Around town',
    updateCount: 12,
    urgent: true,
    latestAt: 1_766_230_000_000,
  },
  {
    id: 'world',
    name: 'World news',
    updateCount: 20,
    latestAt: 1_766_229_000_000,
  },
  {
    id: 'fintech',
    name: 'Fintech & money',
    updateCount: 14,
    latestAt: 1_766_228_000_000,
  },
  {
    id: 'weather',
    name: 'Weather',
    updateCount: 3,
    latestAt: 1_766_227_000_000,
  },
];

interface TuningSnapshot {
  readonly privacy: boolean;
  readonly tickerEnabled: boolean;
  readonly tickerSpeed: TickerSpeed;
  readonly stillMotion: boolean;
}

function readTuningSnapshot(): TuningSnapshot {
  const raw = workspaceStorage.getJson<Record<string, unknown>>(STORAGE_KEYS.tuning, {});
  const speed = raw['tickerSpeed'];
  return {
    privacy: Boolean(raw['privacy']),
    tickerEnabled: Boolean(raw['tickerEnabled']),
    tickerSpeed: speed === 'gentle' || speed === 'steady' ? speed : 'slow',
    stillMotion: Boolean(raw['stillMotion']),
  };
}

function writeTuningPatch(patch: Partial<TuningSnapshot>): TuningSnapshot {
  const existing = workspaceStorage.getJson<Record<string, unknown>>(STORAGE_KEYS.tuning, {});
  const merged = { ...existing, ...patch };
  workspaceStorage.setJson(STORAGE_KEYS.tuning, merged);
  return readTuningSnapshot();
}

function WorkspaceInner({ engine = alphaStubBoardEngine }: WorkspaceAppProps): JSX.Element {
  const { route, navigate } = useWorkspaceRoute('/next');
  const { appearance, toggleAppearance } = useAppearanceBridge();
  const { account, hasLiveSession, signOut } = useAuth();
  const { kioskMode, setKioskMode, toggleKiosk } = useKioskMode();

  const [menuOpen, setMenuOpen] = useState(false);
  const [tuneOpen, setTuneOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [accountOpen, setAccountOpen] = useState(false);
  const [manifestOpen, setManifestOpen] = useState(false);
  const [tuning, setTuning] = useState<TuningSnapshot>(readTuningSnapshot);

  const routeRef = useRef<WorkspaceRoute>(route);
  routeRef.current = route;

  useEffect(() => {
    workspaceTelemetry.start(() => `/next/${routeRef.current}`);
    return () => {
      workspaceTelemetry.stop();
    };
  }, []);

  useEffect(() => {
    workspaceTelemetry.track('view.open', { route: `/next/${route}` });
  }, [route]);

  const togglePrivacy = useCallback((): void => {
    setTuning((prev) => {
      const next = writeTuningPatch({ privacy: !prev.privacy });
      showToast(next.privacy ? 'Privacy curtain enabled' : 'Privacy curtain off');
      return next;
    });
  }, []);

  const toggleTicker = useCallback((): void => {
    setTuning((prev) => {
      const next = writeTuningPatch({ tickerEnabled: !prev.tickerEnabled });
      showToast(next.tickerEnabled ? 'Live ticker enabled' : 'Live ticker hidden');
      return next;
    });
  }, []);

  const toggleStillMotion = useCallback((): void => {
    setTuning((prev) => {
      const next = writeTuningPatch({ stillMotion: !prev.stillMotion });
      showToast(next.stillMotion ? 'Still motion enabled' : 'Ambient motion enabled');
      return next;
    });
  }, []);

  const isAuthRoute = route === 'login' || route === 'request-account';
  const anyDialogOpen = tuneOpen || searchOpen || accountOpen || manifestOpen;

  const handleShortcutAction = useCallback(
    (action: WorkspaceShortcutAction): void => {
      switch (action) {
        case 'close-menu':
          setMenuOpen(false);
          break;
        case 'close-dialog':
          setTuneOpen(false);
          setSearchOpen(false);
          setAccountOpen(false);
          setManifestOpen(false);
          break;
        case 'exit-kiosk':
          setKioskMode(false);
          break;
        case 'exit-orbit':
          navigate('overview');
          break;
        case 'open-tune':
          setTuneOpen(true);
          break;
        case 'toggle-privacy':
          togglePrivacy();
          break;
        case 'toggle-glance':
          showToast('Glance assistant arrives in Wave 7 (available now on Alpha)');
          break;
        case 'open-search':
          setSearchOpen(true);
          break;
      }
    },
    [navigate, setKioskMode, togglePrivacy],
  );

  useWorkspaceShortcuts({
    enabled: !isAuthRoute,
    menuOpen,
    dialogOpen: anyDialogOpen,
    kioskMode,
    route,
    onAction: handleShortcutAction,
  });

  const ranked = useMemo(() => engine.rank(PREVIEW_CANDIDATES), [engine]);

  const tickerItems = useMemo<readonly TickerItem[]>(
    () =>
      ranked.items.map((item) => {
        const source = PREVIEW_CANDIDATES.find((c) => c.id === item.id);
        return {
          id: item.id,
          tag: source?.name ?? item.id,
          body: item.whySummary,
          tone: item.isHero ? 'good' : 'primary',
          masked: tuning.privacy && item.id === 'fintech',
          onSelect: () => {
            navigate('orbit');
            showToast(`Focused ${source?.name ?? item.id}`);
          },
        };
      }),
    [navigate, ranked.items, tuning.privacy],
  );

  const filteredCandidates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return ranked.items;
    return ranked.items.filter((item) => {
      const source = PREVIEW_CANDIDATES.find((c) => c.id === item.id);
      return (
        (source?.name.toLowerCase().includes(q) ?? false) ||
        item.whySummary.toLowerCase().includes(q)
      );
    });
  }, [ranked.items, searchQuery]);

  if (isAuthRoute) {
    return (
      <>
        <Suspense fallback={<div className="df-page__lede">Loading DayFlow sign-in…</div>}>
          <AuthShowcase mode={route} onNavigate={navigate} />
        </Suspense>
        <ToastViewport />
      </>
    );
  }

  const displayName = account.signedIn ? account.displayName || 'Local' : '';

  return (
    <>
      <WorkspaceShell
        route={route}
        onNavigate={navigate}
        savedCount={0}
        context={{
          status: 'live',
          cityName: 'New York City',
          weatherSummary: '32°F',
          onCityClick: () => setTuneOpen(true),
          onWeatherClick: () => navigate('overview'),
          onRefresh: () => showToast('Live feed sync arrives in Wave 4'),
        }}
        menuOpen={menuOpen}
        onMenuOpenChange={setMenuOpen}
        displayName={displayName}
        hasLiveSession={hasLiveSession}
        privacyOn={tuning.privacy}
        kioskMode={kioskMode}
        onExitKiosk={() => setKioskMode(false)}
        appearance={appearance}
        tickerEnabled={tuning.tickerEnabled}
        tickerItems={tickerItems}
        tickerSpeed={tuning.tickerSpeed}
        stillMotion={tuning.stillMotion}
        onInterests={() => showToast('Interests catalog arrives in Wave 6')}
        onSearch={() => setSearchOpen(true)}
        onGlance={() => showToast('Glance assistant arrives in Wave 7 (available now on Alpha)')}
        onTogglePrivacy={togglePrivacy}
        onToggleKiosk={toggleKiosk}
        onTune={() => setTuneOpen(true)}
        onAccount={() => setAccountOpen(true)}
        onToggleAppearance={toggleAppearance}
        onSignIn={() => navigate('login')}
        onSignOut={() => {
          void signOut().then((ok) => {
            showToast(ok ? 'Signed out' : 'Could not sign out');
            if (ok) navigate('login');
          });
        }}
      >
        <section className="df-ws-card">
          <div className="df-ws-card__head">
            <span className="df-ws-eyebrow">
              <span className="df-ws-dot" aria-hidden="true" />
              Active route: /next/{route}
              {kioskMode ? ' · Kiosk mode' : ''}
            </span>
            <div className="df-ws-topbar__right">
              <button type="button" className="df-ws-link-btn" onClick={toggleKiosk}>
                <Icon name={kioskMode ? 'minimize-2' : 'maximize-2'} size={14} />
                <span>{kioskMode ? 'Exit kiosk' : 'Kiosk mode'}</span>
              </button>
              <a className="df-ws-link-btn" href="/alpha/index.html#overview">
                <span>Alpha board</span>
                <Icon name="arrow-up-right" size={14} />
              </a>
            </div>
          </div>
          <h1 className="df-ws-heading">React 19 + Vite 8 Workspace Shell (Wave 3)</h1>
          <p className="df-ws-copy">
            Decluttered single-row topbar, portal Menu dropdown, Kiosk fullscreen mode, optional
            ambient live ticker, and layered keyboard shortcuts (<code>T</code> Tune, <code>P</code>{' '}
            Privacy, <code>/</code> Search, <code>Esc</code> layered exit) are live.
          </p>
        </section>

        <section className="df-ws-card" aria-label="Engine-stubbable ranked board contract">
          <div className="df-ws-card__head">
            <span className="df-ws-eyebrow">
              <Icon name="orbit" size={15} />
              BoardEnginePort ({ranked.source})
            </span>
            <span className="df-ws-badge">Hero: {ranked.heroId ?? 'none'}</span>
          </div>
          <ul className="df-ws-rank-list">
            {ranked.items.map((item) => {
              const source = PREVIEW_CANDIDATES.find((c) => c.id === item.id);
              return (
                <li
                  key={item.id}
                  className={item.isHero ? 'df-ws-rank-row df-ws-rank-row--hero' : 'df-ws-rank-row'}
                >
                  <div className="df-ws-rank-meta">
                    <span className="df-ws-rank-title">
                      #{item.rank + 1} · {source?.name ?? item.id}
                    </span>
                    <span className="df-ws-rank-why">{item.whySummary}</span>
                  </div>
                  <span className={tuning.privacy ? 'df-ws-badge df-ws-masked' : 'df-ws-badge'}>
                    {item.tier} · {item.salienceScore.toFixed(2)}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      </WorkspaceShell>

      <Dialog
        open={tuneOpen}
        onClose={() => setTuneOpen(false)}
        title="Tune board"
        description="Shared Alpha tuning storage (`df_alpha_tuning_v1`). Press T anytime to open, P to toggle privacy masking."
      >
        <div className="df-ws-grid">
          <button type="button" className="df-ws-link-btn" onClick={togglePrivacy}>
            <Icon name={tuning.privacy ? 'eye-off' : 'eye'} size={16} />
            <span>{tuning.privacy ? 'Privacy curtain: On' : 'Privacy curtain: Off'}</span>
          </button>
          <button type="button" className="df-ws-link-btn" onClick={toggleTicker}>
            <Icon name="radio" size={16} />
            <span>{tuning.tickerEnabled ? 'Live ticker: On' : 'Live ticker: Off'}</span>
          </button>
          <button type="button" className="df-ws-link-btn" onClick={toggleStillMotion}>
            <Icon name="shield-check" size={16} />
            <span>{tuning.stillMotion ? 'Still motion: On' : 'Still motion: Off'}</span>
          </button>
          <button type="button" className="df-ws-link-btn" onClick={toggleAppearance}>
            <Icon name={appearance === 'dark' ? 'sun' : 'moon'} size={16} />
            <span>Appearance: {appearance}</span>
          </button>
        </div>
      </Dialog>

      <Dialog
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        title="Search board"
        description="Filter ranked interests and headlines across your workspace."
      >
        <div className="df-ws-grid">
          <input
            type="search"
            className="df-ws-search-input"
            aria-label="Search interests"
            placeholder="Filter topics or Why summaries…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          <ul className="df-ws-rank-list">
            {filteredCandidates.map((item) => {
              const source = PREVIEW_CANDIDATES.find((c) => c.id === item.id);
              return (
                <li key={item.id} className="df-ws-rank-row">
                  <div className="df-ws-rank-meta">
                    <span className="df-ws-rank-title">{source?.name ?? item.id}</span>
                    <span className="df-ws-rank-why">{item.whySummary}</span>
                  </div>
                  <span className="df-ws-badge">{item.tier}</span>
                </li>
              );
            })}
          </ul>
        </div>
      </Dialog>

      {accountOpen ? (
        <Suspense fallback={null}>
          <AccountSecurityDialog
            open={accountOpen}
            onClose={() => setAccountOpen(false)}
            onOpenPrivacyManifest={() => setManifestOpen(true)}
            onNavigateLogin={() => navigate('login')}
          />
        </Suspense>
      ) : null}

      {manifestOpen ? (
        <Suspense fallback={null}>
          <PrivacyManifestDialog open={manifestOpen} onClose={() => setManifestOpen(false)} />
        </Suspense>
      ) : null}

      <ToastViewport />
    </>
  );
}

/**
 * React 19 + Vite 8 dual-run workspace root (Phase 5.1 Waves 0–3).
 */
export function WorkspaceApp(props: WorkspaceAppProps): JSX.Element {
  return (
    <AuthProvider>
      <WorkspaceInner {...props} />
    </AuthProvider>
  );
}
