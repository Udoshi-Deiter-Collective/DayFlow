import {
  type JSX,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from 'react';
import { workspaceTelemetry } from './api/telemetry';
import { OverviewDeck } from './overview/OverviewDeck';
import { SavedView } from './overview/SavedView';
import { WatchesView } from './overview/WatchesView';
import { useWorkspaceRoute, type WorkspaceRoute } from './router';
import { useKioskMode } from './shell/KioskController';
import { useWorkspaceShortcuts, type WorkspaceShortcutAction } from './shell/shortcuts';
import type { TickerItem } from './shell/Ticker';
import { WorkspaceShell } from './shell/WorkspaceShell';
import { useAppearanceBridge } from './state/appearanceBridge';
import { AuthProvider, useAuth } from './state/authStore';
import { alphaStubBoardEngine, type BoardEnginePort } from './state/boardEnginePort';
import { BoardProvider, useBoard } from './state/boardStore';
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
const TuneBoardDialog = lazy(() =>
  import('./overview/TuneBoardDialog').then((m) => ({ default: m.TuneBoardDialog })),
);

export interface WorkspaceAppProps {
  /** Injectable ranking engine: defaults to `alphaStubBoardEngine` until Phase 5 wires `@dayflow/core`. */
  readonly engine?: BoardEnginePort;
}

function WorkspaceInner(): JSX.Element {
  const { route, navigate: rawNavigate } = useWorkspaceRoute('/next');
  const [, startTransition] = useTransition();
  const { appearance, toggleAppearance } = useAppearanceBridge();
  const { account, hasLiveSession, signOut } = useAuth();
  const {
    state,
    entries,
    focusedEntry,
    bookmarks,
    weather,
    feedStatus,
    mutedCount,
    essentialHiddenCount,
    focusWatch,
    stepFocus,
    refreshFeeds,
    togglePrivacy,
    applyPreset,
  } = useBoard();
  const { kioskMode, setKioskMode, toggleKiosk } = useKioskMode();

  const [menuOpen, setMenuOpen] = useState(false);
  const [tuneOpen, setTuneOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [accountOpen, setAccountOpen] = useState(false);
  const [manifestOpen, setManifestOpen] = useState(false);

  const navigate = useCallback(
    (next: WorkspaceRoute): void => {
      startTransition(() => {
        rawNavigate(next);
      });
    },
    [rawNavigate],
  );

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

  const tickerItems = useMemo<readonly TickerItem[]>(() => {
    const items: TickerItem[] = [];
    const streams = new Set(state.tuning.tickerStreams);
    if (streams.has('weather')) {
      items.push({
        id: 'tkr-weather',
        tag: state.locale.name,
        body: `${weather.temp}${weather.unitSymbol} · ${weather.condition}`,
        tone: 'primary',
        onSelect: () => {
          focusWatch('weather');
          navigate('overview');
        },
      });
    }
    if (streams.has('markets')) {
      items.push({
        id: 'tkr-eth',
        tag: 'ETH / USD',
        body: state.tuning.privacy ? '••••' : '$3,248.60 (+2.14%)',
        tone: 'good',
        masked: state.tuning.privacy,
        onSelect: () => navigate('overview'),
      });
    }
    if (streams.has('headlines')) {
      for (const entry of entries.slice(0, 5)) {
        if (!entry.leadStory || entry.watch.id === 'weather') continue;
        items.push({
          id: `tkr-${entry.watch.id}`,
          tag: entry.watch.name,
          body: entry.leadStory.headline,
          tone: entry.rankItem.isHero ? 'good' : 'primary',
          onSelect: () => {
            focusWatch(entry.watch.id);
            navigate('overview');
          },
        });
      }
    }
    return items;
  }, [
    entries,
    focusWatch,
    navigate,
    state.locale.name,
    state.tuning.privacy,
    state.tuning.tickerStreams,
    weather,
  ]);

  const filteredSearchEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter(
      (entry) =>
        entry.watch.name.toLowerCase().includes(q) ||
        entry.watch.kind.toLowerCase().includes(q) ||
        (entry.leadStory?.headline.toLowerCase().includes(q) ?? false) ||
        entry.rankItem.whySummary.toLowerCase().includes(q),
    );
  }, [entries, searchQuery]);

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
        savedCount={bookmarks.length}
        context={{
          status: feedStatus,
          cityName: state.locale.name,
          weatherSummary: `${weather.temp}${weather.unitSymbol}`,
          mutedCount,
          essentialCount: essentialHiddenCount,
          onCityClick: () => setTuneOpen(true),
          onWeatherClick: () => {
            focusWatch('weather');
            navigate('overview');
          },
          onRestoreEssential: () => applyPreset('orient'),
          onMutedClick: () => setTuneOpen(true),
          onRefresh: () => {
            void refreshFeeds().then(() => showToast('Refreshed live feeds'));
          },
        }}
        menuOpen={menuOpen}
        onMenuOpenChange={setMenuOpen}
        displayName={displayName}
        hasLiveSession={hasLiveSession}
        privacyOn={state.tuning.privacy}
        kioskMode={kioskMode}
        onExitKiosk={() => setKioskMode(false)}
        appearance={appearance}
        tickerEnabled={state.tuning.tickerEnabled}
        tickerItems={tickerItems}
        tickerSpeed={state.tuning.tickerSpeed}
        stillMotion={state.tuning.stillMotion}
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
        {route === 'watches' ? (
          <WatchesView />
        ) : route === 'saved' ? (
          <SavedView onNavigate={navigate} />
        ) : route === 'orbit' ? (
          <section className="df-bento-card" aria-label="Fullscreen Orbit preview">
            <div className="df-bento-card__head">
              <div className="df-bento-title-group">
                <span className="df-ws-eyebrow">
                  <span className="df-ws-dot" aria-hidden="true" />
                  Fullscreen Orbit
                </span>
              </div>
              <button
                type="button"
                className="df-bento-pill-btn"
                onClick={() => navigate('overview')}
              >
                <Icon name="minimize-2" size={14} />
                <span>Overview</span>
              </button>
            </div>
            <div className="df-orbit-stage-preview">
              <div className="df-orbit-ring df-orbit-ring--outer" aria-hidden="true" />
              <div className="df-orbit-ring df-orbit-ring--inner" aria-hidden="true" />
              <div className="df-orbit-center-pill">
                <span className="df-orbit-center-pill__tier">
                  {focusedEntry
                    ? `${focusedEntry.rankItem.tier.toUpperCase()} · #${focusedEntry.rankItem.rank + 1}`
                    : 'ORBIT'}
                </span>
                <strong>{focusedEntry?.watch.name ?? 'Quiet watch'}</strong>
                <small>{focusedEntry?.leadStory?.headline ?? 'Standing by'}</small>
              </div>
              <p className="df-orbit-stage-note">
                Interactive 3D Globe &amp; Satellite Links islands connect here in Wave 5
              </p>
            </div>
            <div className="df-orbit-transport">
              <button type="button" className="df-bento-pill-btn" onClick={() => stepFocus(-1)}>
                <Icon name="arrow-left" size={14} />
                <span>Previous</span>
              </button>
              <span className="df-ws-badge df-ws-tabular">All interests · {entries.length}</span>
              <button type="button" className="df-bento-pill-btn" onClick={() => stepFocus(1)}>
                <span>Next</span>
                <Icon name="arrow-right" size={14} />
              </button>
            </div>
          </section>
        ) : (
          <OverviewDeck onNavigate={navigate} onOpenTune={() => setTuneOpen(true)} />
        )}
      </WorkspaceShell>

      {tuneOpen ? (
        <Suspense fallback={null}>
          <TuneBoardDialog
            open={tuneOpen}
            onClose={() => setTuneOpen(false)}
            appearance={appearance}
            onToggleAppearance={toggleAppearance}
          />
        </Suspense>
      ) : null}

      <Dialog
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        title="Search board"
        description="Jump to any ranked interest or live headline."
      >
        <div className="df-ws-grid">
          <input
            type="search"
            className="df-ws-search-input"
            aria-label="Search interests"
            placeholder="Search topics, headlines, or Why summaries…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          <ul className="df-ws-rank-list">
            {filteredSearchEntries.slice(0, 8).map((entry) => (
              <li key={entry.watch.id} className="df-ws-rank-row">
                <button
                  type="button"
                  className="df-headline-row"
                  onClick={() => {
                    focusWatch(entry.watch.id);
                    setSearchOpen(false);
                    navigate('overview');
                  }}
                >
                  <span className="df-headline-row__top">
                    <strong>{entry.watch.name}</strong>
                    <small>{entry.rankItem.tier}</small>
                  </span>
                  <span className="df-headline-row__sub">
                    {entry.leadStory?.headline ?? entry.rankItem.whySummary}
                  </span>
                </button>
              </li>
            ))}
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
 * React 19 + Vite 8 dual-run workspace root (Phase 5.1 Waves 0–4).
 */
export function WorkspaceApp({ engine = alphaStubBoardEngine }: WorkspaceAppProps): JSX.Element {
  return (
    <AuthProvider>
      <BoardProvider engine={engine}>
        <WorkspaceInner />
      </BoardProvider>
    </AuthProvider>
  );
}
