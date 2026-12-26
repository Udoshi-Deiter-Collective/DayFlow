import { CURTAIN_LABEL, MASK } from '@dayflow/ui';
import {
  createContext,
  type JSX,
  type ReactNode,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
} from 'react';
import { lazyPart, lazyView } from '../version/lazyPart';
import { ActionDispatchProvider, useActionPipeline } from './actions/ActionDispatchProvider';
import type { WorkspaceUiCommands } from './actions/types';
import { useLiveMarketQuotes } from './api/marketApi';
import { formatWeatherTemp } from './api/newsApi';
import { workspaceTelemetry } from './api/telemetry';
import { shelfFocusRequest } from './board/shelfFocus';
import { CardDataProvider } from './board/useCardData';
import { isSampleWatch } from './board/watchBindings';
import { emitGlancePtt } from './glance/glancePresence';
import { openRequest } from './messenger/openRequest';
import {
  asksBeforeSignOut,
  hasMark,
  messengerNote,
  signOutRequest,
} from './messenger/signOutRequest';
import { motionFreeze } from './orbit/motionFreeze';
import { type OrbitSplit, splitOrbitEntries } from './orbit/orbitLayout';
import { OverviewDeck } from './overview/OverviewDeck';
import { SavedView } from './overview/SavedView';
import { WatchesView } from './overview/WatchesView';
import { curtainedNamesFor, isCurtained, setCurtainedNames } from './privacy/curtain';
import {
  parseDropboxCallback,
  parseGithubCallback,
  parseGoogleCallback,
  parseMicrosoftCallback,
  parseSlackCallback,
  parseSpotifyCallback,
  useWorkspaceRoute,
  type WorkspaceRoute,
} from './router';
import { ScenarioSwitcher } from './scenarios/ScenarioSwitcher';
import { ScenariosProvider, useOptionalScenarios } from './scenarios/scenariosStore';
import { useKioskMode } from './shell/KioskController';
import { useWorkspaceShortcuts, type WorkspaceShortcutAction } from './shell/shortcuts';
import type { TickerItem } from './shell/Ticker';
import { WorkspaceShell } from './shell/WorkspaceShell';
import { accountScope } from './state/accountScope';
import { useAppearanceBridge } from './state/appearanceBridge';
import { AuthProvider, useAuth } from './state/authStore';
import {
  alphaStubBoardEngine,
  type BoardEnginePort,
  type EngineStatus,
  isLivePort,
  type LiveBoardEnginePort,
} from './state/boardEnginePort';
import type { RankedWatchEntry } from './state/boardModel';
import { BoardProvider, useBoard } from './state/boardStore';
import { useKeyboardPrefs } from './state/keyboardPrefs';
import { type StageView, useStageView } from './state/viewPrefs';
import { Dialog } from './ui/Dialog';
import { showToast, ToastViewport } from './ui/Toast';
import {
  useWhyOverlay,
  useWhyPopoverTarget,
  whyExpandHold,
  whyOverlayStore,
  whyPopoverStore,
  whyRowsFor,
} from './why/whyOverlayStore';
import './workspace.css';

const AuthShowcase = lazyView(() => import('./auth/AuthShowcase').then((m) => m.AuthShowcase));
const AccountSecurityDialog = lazyPart(() =>
  import('./auth/AccountSecurityDialog').then((m) => m.AccountSecurityDialog),
);
const PrivacyManifestDialog = lazyPart(() =>
  import('./auth/PrivacyManifestDialog').then((m) => m.PrivacyManifestDialog),
);
const TuneBoardDialog = lazyPart(() =>
  import('./overview/TuneBoardDialog').then((m) => m.TuneBoardDialog),
);
const OrbitFullscreenView = lazyView(() =>
  import('./orbit/OrbitFullscreenView').then((m) => m.OrbitFullscreenView),
);
const CatalogDialog = lazyPart(() =>
  import('./catalog/CatalogDialog').then((m) => m.CatalogDialog),
);
const ScenariosDialog = lazyPart(() =>
  import('./scenarios/ScenariosDialog').then((m) => m.ScenariosDialog),
);
const DailyBriefDialog = lazyPart(() =>
  import('./briefing/DailyBriefDialog').then((m) => m.DailyBriefDialog),
);
const LocationPickerDialog = lazyPart(() =>
  import('./briefing/LocationPickerDialog').then((m) => m.LocationPickerDialog),
);
const GlanceDrawer = lazyPart(() => import('./glance/GlanceDrawer').then((m) => m.GlanceDrawer));
const SpotifyModal = lazyPart(() => import('./spotify/SpotifyModal').then((m) => m.SpotifyModal));
const MessengerParts = lazyPart(() =>
  import('./messenger/MessengerParts').then((m) => m.MessengerParts),
);
const MessagesPage = lazyPart(() => import('./messenger/MessagesPage').then((m) => m.MessagesPage));
const CommandPalette = lazyPart(() =>
  import('./palette/CommandPalette').then((m) => m.CommandPalette),
);
const HubView = lazyView(() => import('./hub/HubView').then((m) => m.HubView));
const ReminderHost = lazyPart(() => import('./tasks/ReminderHost').then((m) => m.ReminderHost));
const SyncHost = lazyPart(() => import('./sync/SyncHost').then((m) => m.SyncHost));
const WidgetSpread = lazyPart(() => import('./board/WidgetSpread').then((m) => m.WidgetSpread));
const WhyOverlay = lazyPart(() => import('./why/WhyOverlay').then((m) => m.WhyOverlay));
const WhyPopover = lazyPart(() => import('./why/WhyPopover').then((m) => m.WhyPopover));

/**
 * The Why overlay and popover (05-22, BOARD-03/04): hand the overlay the board's rows in salience
 * order, bind the live engine for the focus lock, mirror the Privacy Curtain, and put the shared
 * engine hold back after the spread (which sets the same flag) closes.
 */
function useWhyWiring(
  board: readonly RankedWatchEntry[],
  enginePort: BoardEnginePort,
  spreadOpen: boolean,
  privacy: boolean,
  anyDialogOpen: boolean,
): void {
  const rows = useMemo(() => whyRowsFor(board, { isSample: isSampleWatch }), [board]);
  useEffect(() => {
    whyOverlayStore.setRows(rows);
  }, [rows]);
  useEffect(() => {
    whyOverlayStore.bindEngine(isLivePort(enginePort) ? enginePort : null);
    return () => whyOverlayStore.bindEngine(null);
  }, [enginePort]);
  useEffect(() => {
    if (!spreadOpen) whyExpandHold.reassert();
  }, [spreadOpen]);
  useEffect(() => {
    whyOverlayStore.setPrivacy(privacy);
  }, [privacy]);
  // The board's overlay does not float over a dialog, a palette or the Glance panel.
  useEffect(() => {
    if (anyDialogOpen) whyOverlayStore.close();
  }, [anyDialogOpen]);
  useEffect(
    () => () => {
      whyOverlayStore.close();
      whyPopoverStore.close();
    },
    [],
  );
}

/** The board's engine port, for the spread (focus lock, History) and its 'expand' interaction. */
const EnginePortContext = createContext<BoardEnginePort>(alphaStubBoardEngine);

/** Where focus goes when a spread closes: its opener, else the Watch's element in the board. */
const restoreSpreadFocus = (opener: HTMLElement | null, watchId: string): void => {
  if (opener?.isConnected && opener.closest('dialog') === null) {
    opener.focus({ preventScroll: true });
    return;
  }
  const id = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(watchId) : watchId;
  document
    .getElementById('df-ws-main')
    ?.querySelector<HTMLElement>(`[data-widget-id="${id}"], [data-watch-id="${id}"]`)
    ?.focus({ preventScroll: true });
};

export interface WorkspaceAppProps {
  /** Injectable ranking engine (tests). Omitted: the live salience engine, with the stub as fallback. */
  readonly engine?: BoardEnginePort;
}

const forcedStub = (): boolean =>
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('engine') === 'stub';

interface WorkspaceEngine {
  readonly port: BoardEnginePort;
  readonly pendingStatus: EngineStatus;
}

/**
 * One live engine per mount and scope (D-27). It is created lazily from its own chunk so the
 * engine and `@dayflow/core` stay out of the main bundle; the stub serves while it loads, if
 * `?engine=stub` asks for it, or if the chunk cannot load.
 */
function useWorkspaceEngine(injected: BoardEnginePort | undefined, scope: string): WorkspaceEngine {
  const [engine, setEngine] = useState<WorkspaceEngine>(() => ({
    port: injected ?? alphaStubBoardEngine,
    pendingStatus: injected || forcedStub() ? 'stub' : 'starting',
  }));

  useEffect(() => {
    if (injected || forcedStub()) {
      setEngine({ port: injected ?? alphaStubBoardEngine, pendingStatus: 'stub' });
      return;
    }
    let cancelled = false;
    let created: LiveBoardEnginePort | null = null;
    setEngine({ port: alphaStubBoardEngine, pendingStatus: 'starting' });
    Promise.all([import('./engine/liveEngine'), import('./engine/workspaceProfile')]).then(
      ([liveModule, profileModule]) => {
        if (cancelled) return;
        created = liveModule.createLiveBoardEngine({
          scope,
          initialProfile: profileModule.WORKSPACE_ENGINE_PROFILE,
        });
        setEngine({ port: created, pendingStatus: 'starting' });
      },
      () => {
        if (!cancelled) setEngine({ port: alphaStubBoardEngine, pendingStatus: 'failed' });
      },
    );
    return () => {
      cancelled = true;
      created?.dispose();
    };
  }, [injected, scope]);

  return engine;
}

function EngineBoardProvider({
  engine,
  children,
}: {
  readonly engine: BoardEnginePort | undefined;
  readonly children: ReactNode;
}): JSX.Element {
  const { account } = useAuth();
  const { port, pendingStatus } = useWorkspaceEngine(engine, accountScope(account));
  return (
    <EnginePortContext.Provider value={port}>
      <BoardProvider engine={port} pendingStatus={pendingStatus}>
        <CardDataProvider port={port}>{children}</CardDataProvider>
      </BoardProvider>
    </EnginePortContext.Provider>
  );
}

const SHELF_DETAIL_WORDS: Readonly<Record<string, string>> = {
  muted: 'muted',
  snoozed: 'snoozed',
  shelved: 'shelved by you',
  paused: 'paused',
  'essential-only': 'hidden by Essential only',
  engine: 'shelved by the board',
};

/** The chip tooltip: "1 muted · 7 shelved by the board", in a fixed reason order. */
const shelfDetailText = (shelf: readonly RankedWatchEntry[]): string => {
  const counts = new Map<string, number>();
  for (const entry of shelf) {
    const reason = entry.shelfReason ?? 'engine';
    counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  const parts = Object.keys(SHELF_DETAIL_WORDS)
    .filter((reason) => (counts.get(reason) ?? 0) > 0)
    .map((reason) => `${counts.get(reason)} ${SHELF_DETAIL_WORDS[reason]}`);
  return parts.length > 0 ? `Calm shelf: ${parts.join(' · ')}` : 'Show the calm shelf';
};

/** Frames to wait for a lazily loaded Orbit before giving up on a shelf focus request. */
const SHELF_FOCUS_FRAMES = 60;

/**
 * `board:shelf-show` in Orbit view (D-16): focus the first node on the dimmed shelf ring. From a
 * view with no Orbit card, go to the Overview first. In Grid view the grid's CalmShelf takes the
 * request itself (it expands the strip); only a navigation is needed here.
 */
function useShelfFocusOutsideGrid(
  route: WorkspaceRoute,
  view: StageView,
  navigate: (next: WorkspaceRoute) => void,
): void {
  const seq = useSyncExternalStore(
    shelfFocusRequest.subscribe,
    shelfFocusRequest.getSnapshot,
    shelfFocusRequest.getSnapshot,
  );
  useEffect(() => {
    if (seq === 0 || !shelfFocusRequest.pending()) return;
    if (route !== 'overview' && route !== 'orbit') {
      navigate('overview');
      return;
    }
    if (view !== 'orbit') return;
    let frame = 0;
    let tries = 0;
    const attempt = (): void => {
      const node = document
        .getElementById('df-ws-main')
        ?.querySelector<HTMLElement>('.df-orb-node.df-orb--dimmed');
      if (node !== null && node !== undefined) {
        if (shelfFocusRequest.take()) node.focus({ preventScroll: false });
        return;
      }
      tries += 1;
      if (tries < SHELF_FOCUS_FRAMES && shelfFocusRequest.pending()) {
        frame = requestAnimationFrame(attempt);
      }
    };
    attempt();
    return () => cancelAnimationFrame(frame);
  }, [seq, route, view, navigate]);
}

function WorkspaceInner(): JSX.Element {
  const { route: address, basePath, navigate: rawNavigate } = useWorkspaceRoute();
  // `/messages`, as in the link of an invite, is the board with the messenger's window over it.
  const route = address === 'messages' ? 'overview' : address;
  const [, startTransition] = useTransition();
  const { appearance, toggleAppearance } = useAppearanceBridge();
  const { account, accountId, hasLiveSession, getAccessToken, signOut } = useAuth();
  const {
    state,
    entries,
    bookmarks,
    weather,
    feedStatus,
    shelvedEntries,
    outsideCount,
    engineStatus,
    engineFailure,
    coldStartDay,
    engineVersion,
    attachBoardRoot,
    focusedEntry,
    focusWatch,
    setHubSignals,
    applySyncedLocale,
  } = useBoard();
  const { kioskMode, setKioskMode, toggleKiosk } = useKioskMode();
  const { snapshot: liveMarkets } = useLiveMarketQuotes();

  const [menuOpen, setMenuOpen] = useState(false);
  const [tuneOpen, setTuneOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [accountOpen, setAccountOpen] = useState(false);
  const [manifestOpen, setManifestOpen] = useState(false);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [scenariosOpen, setScenariosOpen] = useState(false);
  const [briefOpen, setBriefOpen] = useState(false);
  const [locationOpen, setLocationOpen] = useState(false);
  const [spotifyOpen, setSpotifyOpen] = useState(false);
  const [messengerOpen, setMessengerOpen] = useState(false);
  useEffect(() => {
    if (address === 'messages') setMessengerOpen(true);
  }, [address]);
  const closeMessenger = useCallback((): void => {
    setMessengerOpen(false);
    if (address === 'messages') rawNavigate('overview', { replace: true });
  }, [address, rawNavigate]);
  // Asked for by the board or by Glance. The chats page takes the name from it.
  const wanted = useSyncExternalStore(openRequest.subscribe, openRequest.getSnapshot);
  useEffect(() => {
    if (wanted !== null) setMessengerOpen(true);
  }, [wanted]);
  const signingOut = useSyncExternalStore(signOutRequest.subscribe, signOutRequest.getSnapshot);
  const [glanceOpen, setGlanceOpen] = useState(false);
  const [glanceCommand, setGlanceCommand] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const { singleKeyShortcuts } = useKeyboardPrefs();
  const enginePort = useContext(EnginePortContext);
  const whyOverlayOpen = useWhyOverlay().state.open;
  const whyPopoverTarget = useWhyPopoverTarget();

  // The widget spread (05-21, D-13): one Watch at a time; focus returns to whatever opened it.
  const [spreadId, setSpreadId] = useState<string | null>(null);
  const spreadIdRef = useRef<string | null>(null);
  const spreadOpenerRef = useRef<HTMLElement | null>(null);
  const spreadFocusRef = useRef<{ opener: HTMLElement | null; id: string } | null>(null);

  const openSpread = useCallback(
    (watchId: string): void => {
      const active = document.activeElement;
      spreadOpenerRef.current =
        active instanceof HTMLElement && active !== document.body ? active : null;
      spreadIdRef.current = watchId;
      setMenuOpen(false);
      setSpreadId(watchId);
      // Opening a Watch's details is a positive affinity signal (core 'expand').
      if (isLivePort(enginePort)) enginePort.recordInteraction(watchId, 'expand');
    },
    [enginePort],
  );

  const closeSpread = useCallback((): void => {
    const id = spreadIdRef.current;
    if (id === null) return;
    spreadIdRef.current = null;
    spreadFocusRef.current = { opener: spreadOpenerRef.current, id };
    spreadOpenerRef.current = null;
    setSpreadId(null);
  }, []);

  // After the spread has left the DOM (the modal no longer makes the board inert).
  useEffect(() => {
    if (spreadId !== null) return;
    const pending = spreadFocusRef.current;
    if (pending === null) return;
    spreadFocusRef.current = null;
    restoreSpreadFocus(pending.opener, pending.id);
  }, [spreadId]);

  const navigate = useCallback(
    (next: WorkspaceRoute): void => {
      const isAtSignIn = routeRef.current === 'login' || routeRef.current === 'request-account';
      if (next === 'messages' && !isAtSignIn) {
        setMessengerOpen(true);
        return;
      }
      if (next === 'login' || next === 'request-account') setMessengerOpen(false);
      startTransition(() => {
        rawNavigate(next);
      });
    },
    [rawNavigate],
  );

  const routeRef = useRef<WorkspaceRoute>(route);
  routeRef.current = route;

  // The header chip counts exactly what the grid strip and the Orbit shelf ring show (D-16).
  const scenarios = useOptionalScenarios();
  const shelf = useMemo<OrbitSplit>(() => {
    const scope = (list: readonly RankedWatchEntry[]): readonly RankedWatchEntry[] =>
      scenarios === null ? list : scenarios.filterEntries(list);
    return splitOrbitEntries(scope(entries), scope(shelvedEntries));
  }, [scenarios, entries, shelvedEntries]);
  const stageView = useStageView();
  useShelfFocusOutsideGrid(route, stageView, navigate);

  useEffect(() => {
    workspaceTelemetry.configureAuth(getAccessToken);
    if (!hasLiveSession) {
      workspaceTelemetry.clearQueue();
      setHubSignals([]);
    }
  }, [getAccessToken, hasLiveSession, setHubSignals]);

  // Lazily sync chosen location & units across approved devices for signed-in accounts.
  const localeRef = useRef({
    locale: state.locale,
    units: state.units,
    updatedAt: state.localeUpdatedAt ?? 0,
  });
  localeRef.current = {
    locale: state.locale,
    units: state.units,
    updatedAt: state.localeUpdatedAt ?? 0,
  };
  const lastSyncedLocaleAtRef = useRef(0);
  const localeHydratedRef = useRef(false);

  useEffect(() => {
    if (!hasLiveSession || !account.email) {
      localeHydratedRef.current = false;
      lastSyncedLocaleAtRef.current = 0;
      return;
    }
    let cancelled = false;
    void (async () => {
      const { fetchSyncedLocale, pushSyncedLocale } = await import('./state/localeSync');
      const remote = await fetchSyncedLocale(getAccessToken());
      if (cancelled) return;
      const local = localeRef.current;
      if (remote && (local.updatedAt === 0 || remote.updatedAt > local.updatedAt)) {
        lastSyncedLocaleAtRef.current = remote.updatedAt;
        localeHydratedRef.current = true;
        applySyncedLocale(remote.locale, remote.units, remote.updatedAt);
        return;
      }
      localeHydratedRef.current = true;
      if (remote && remote.updatedAt === local.updatedAt) {
        lastSyncedLocaleAtRef.current = remote.updatedAt;
        return;
      }
      if (local.updatedAt > 0 || local.locale.id !== 'nyc') {
        const stamp = local.updatedAt || Date.now();
        lastSyncedLocaleAtRef.current = stamp;
        await pushSyncedLocale(getAccessToken(), {
          locale: local.locale,
          units: local.units,
          updatedAt: stamp,
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [account.email, applySyncedLocale, getAccessToken, hasLiveSession]);

  useEffect(() => {
    const updatedAt = state.localeUpdatedAt;
    if (
      !hasLiveSession ||
      !localeHydratedRef.current ||
      !updatedAt ||
      updatedAt === lastSyncedLocaleAtRef.current
    ) {
      return;
    }
    lastSyncedLocaleAtRef.current = updatedAt;
    void import('./state/localeSync').then(({ pushSyncedLocale }) =>
      pushSyncedLocale(getAccessToken(), {
        locale: state.locale,
        units: state.units,
        updatedAt,
      }),
    );
  }, [getAccessToken, hasLiveSession, state.locale, state.localeUpdatedAt, state.units]);

  // Lazily sync high-salience Business & School Suite deviations into BoardEnginePort
  // for signed-in accounts only (0 Relay calls in guest mode, 0 B added to main bundle).
  useEffect(() => {
    if (!hasLiveSession) return;
    let cancelled = false;
    const run = async (): Promise<void> => {
      try {
        const { syncHubSalienceSignals } = await import('./hub/hubSalienceSync');
        const next = await syncHubSalienceSignals(getAccessToken());
        if (!cancelled) setHubSignals(next);
      } catch {
        /* Fail calm if offline or unconfigured */
      }
    };
    const timer = window.setTimeout(() => void run(), 1500);
    const interval = window.setInterval(() => void run(), 5 * 60_000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.clearInterval(interval);
    };
  }, [getAccessToken, hasLiveSession, setHubSignals]);

  useEffect(() => {
    const prefix = basePath || '';
    workspaceTelemetry.start(() => `${prefix}/${routeRef.current}`);
    return () => {
      workspaceTelemetry.stop();
    };
  }, [basePath]);

  useEffect(() => {
    const prefix = basePath || '';
    workspaceTelemetry.track('view.open', { route: `${prefix}/${route}` });
  }, [basePath, route]);

  // Consume Google Workspace, Microsoft 365, Slack & GitHub OAuth callbacks on initial load
  // and same-document hash changes, scrubbing callback flags immediately.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const consume = (): void => {
      const googleSignal = parseGoogleCallback(window.location.search, window.location.hash);
      const msSignal = parseMicrosoftCallback(window.location.search, window.location.hash);
      const slackSignal = parseSlackCallback(window.location.search, window.location.hash);
      const githubSignal = parseGithubCallback(window.location.search, window.location.hash);
      const dropboxSignal = parseDropboxCallback(window.location.search, window.location.hash);
      const spotifySignal = parseSpotifyCallback(window.location.search, window.location.hash);
      if (
        !googleSignal &&
        !msSignal &&
        !slackSignal &&
        !githubSignal &&
        !dropboxSignal &&
        !spotifySignal
      )
        return;
      const hashTarget = window.location.hash.replace(/^#/, '').split('?')[0]?.toLowerCase() ?? '';
      try {
        const cleanSearch = new URLSearchParams(window.location.search);
        cleanSearch.delete('google');
        cleanSearch.delete('microsoft');
        cleanSearch.delete('slack');
        cleanSearch.delete('github');
        cleanSearch.delete('dropbox');
        cleanSearch.delete('spotify');
        const nextSearch = cleanSearch.toString() ? `?${cleanSearch.toString()}` : '';
        window.history.replaceState(null, '', `${window.location.pathname}${nextSearch}`);
      } catch {
        /* Ignore restricted history */
      }
      if (googleSignal) {
        if (hashTarget === 'hub') {
          navigate('hub');
        } else {
          setGlanceOpen(true);
        }
        showToast(
          googleSignal.status === 'ok'
            ? 'Google Workspace connected'
            : 'Google Workspace connection cancelled',
        );
      }
      if (msSignal) {
        navigate('hub');
        showToast(
          msSignal.status === 'ok'
            ? 'Microsoft 365 connected'
            : 'Microsoft 365 connection cancelled',
        );
      }
      if (slackSignal) {
        navigate('hub');
        showToast(slackSignal.status === 'ok' ? 'Slack connected' : 'Slack connection cancelled');
      }
      if (githubSignal) {
        navigate('hub');
        showToast(
          githubSignal.status === 'ok' ? 'GitHub connected' : 'GitHub connection cancelled',
        );
      }
      if (dropboxSignal) {
        navigate('hub');
        showToast(
          dropboxSignal.status === 'ok' ? 'Dropbox connected' : 'Dropbox was not connected',
        );
      }
      if (spotifySignal) {
        if (hashTarget === 'hub') {
          navigate('hub');
        } else {
          navigate('overview');
          if (spotifySignal.status === 'ok') setSpotifyOpen(true);
        }
        window.dispatchEvent(new CustomEvent('dayflow:spotify-updated'));
        showToast(
          spotifySignal.status === 'ok' ? 'Spotify connected' : 'Spotify connection cancelled',
        );
      }
    };
    consume();
    window.addEventListener('hashchange', consume);
    return () => {
      window.removeEventListener('hashchange', consume);
    };
  }, [navigate]);

  const isAuthRoute = route === 'login' || route === 'request-account';
  const modalOpen =
    tuneOpen ||
    searchOpen ||
    accountOpen ||
    manifestOpen ||
    catalogOpen ||
    scenariosOpen ||
    briefOpen ||
    locationOpen ||
    spotifyOpen ||
    messengerOpen ||
    signingOut !== null;
  // The palette is a modal too, but it raises its own ADR-0014 reason ('palette'), not 'dialog'.
  // The Why popover is a small dialog: no single keys act on the board under it.
  const anyDialogOpen =
    modalOpen || glanceOpen || paletteOpen || spreadId !== null || whyPopoverTarget !== null;
  useWhyWiring(
    shelf.board,
    enginePort,
    spreadId !== null,
    state.tuning.privacy,
    modalOpen || glanceOpen || paletteOpen || spreadId !== null,
  );

  // ADR-0014: an open modal dialog or the Privacy Curtain holds the Orbit's ambient motion. The
  // Glance drawer is a side panel beside the board, so it does not.
  useEffect(() => {
    motionFreeze.set('dialog', modalOpen);
  }, [modalOpen]);
  useEffect(() => {
    motionFreeze.set('privacy', state.tuning.privacy);
  }, [state.tuning.privacy]);
  // TUNE-04: toasts name Watches ("Muted World news"); they mask these names at render.
  useEffect(() => {
    setCurtainedNames(curtainedNamesFor(state.w, state.tuning.privacy));
  }, [state.w, state.tuning.privacy]);
  useEffect(
    () => () => {
      motionFreeze.set('dialog', false);
      motionFreeze.set('privacy', false);
    },
    [],
  );

  // Shell commands the action handlers call (D-18): only this component owns this state.
  const uiCommands = useMemo<WorkspaceUiCommands>(
    () => ({
      openTune: () => setTuneOpen(true),
      openSearch: () => setSearchOpen(true),
      openCatalog: () => setCatalogOpen(true),
      openScenarios: () => setScenariosOpen(true),
      openBrief: () => setBriefOpen(true),
      openLocation: () => setLocationOpen(true),
      openAccount: () => setAccountOpen(true),
      toggleGlance: () => setGlanceOpen((prev) => !prev),
      toggleKiosk,
      navigate,
      toggleAppearance,
      signIn: () => navigate('login'),
      signOut: async () => {
        if (accountId !== null && (await asksBeforeSignOut({ kind: 'sign_out' }))) return;
        const ok = await signOut();
        showToast(ok ? 'Signed out' : 'Could not sign out');
        if (ok) navigate('login');
      },
      importTuneCode: () => setTuneOpen(true),
      openPalette: () => {
        setMenuOpen(false);
        setPaletteOpen(true);
      },
      openSpread,
    }),
    [accountId, navigate, openSpread, signOut, toggleAppearance, toggleKiosk],
  );
  const actions = useActionPipeline(uiCommands);
  const { dispatch } = actions;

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
          setCatalogOpen(false);
          setScenariosOpen(false);
          setBriefOpen(false);
          setLocationOpen(false);
          closeMessenger();
          setGlanceOpen(false);
          setPaletteOpen(false);
          whyPopoverStore.close();
          closeSpread();
          break;
        // BOARD-04: `?` held shows the overlay until it is let go; W latches it (a registry action).
        case 'why-hold':
          whyOverlayStore.hold();
          break;
        case 'why-release':
          whyOverlayStore.release();
          break;
        case 'why-latch':
          dispatch('why:overlay-latch', { source: 'shortcut' });
          break;
        case 'why-close':
          dispatch('why:overlay-close', { source: 'shortcut' });
          break;
        case 'exit-kiosk':
          setKioskMode(false);
          break;
        case 'exit-orbit':
          navigate('overview');
          break;
        case 'open-tune':
          dispatch('tune:open', { source: 'shortcut' });
          break;
        case 'quick-tune':
          dispatch('tune:quick', { source: 'shortcut' });
          break;
        case 'toggle-privacy':
          dispatch('privacy:curtain', { source: 'shortcut' });
          break;
        case 'toggle-glance':
          dispatch('glance:toggle', { source: 'shortcut' });
          break;
        case 'open-search':
          dispatch('search:open', { source: 'shortcut' });
          break;
        case 'open-palette':
          dispatch('palette:open', { source: 'shortcut' });
          break;
        // D-19 rapid triage: the same handlers as the buttons, on the focused Watch.
        case 'focus-next':
          dispatch('board:focus-next', { source: 'shortcut' });
          break;
        case 'focus-prev':
          dispatch('board:focus-prev', { source: 'shortcut' });
          break;
        case 'snooze':
          dispatch('widget:snooze', { source: 'shortcut' });
          break;
        case 'shelve':
          dispatch('widget:shelve', { source: 'shortcut' });
          break;
        case 'mute':
          dispatch('topic:mute24h', { source: 'shortcut' });
          break;
        case 'undo':
          dispatch('board:undo-last', { source: 'shortcut' });
          break;
      }
    },
    [closeMessenger, closeSpread, dispatch, navigate, setKioskMode],
  );

  useWorkspaceShortcuts({
    enabled: !isAuthRoute,
    menuOpen,
    dialogOpen: anyDialogOpen,
    kioskMode,
    route,
    singleKeyEnabled: singleKeyShortcuts,
    whyOpen: whyOverlayOpen,
    onAction: handleShortcutAction,
  });

  // Push-to-talk: hold Alt+G anywhere in workspace to open Glance & speak, release to send.
  useEffect(() => {
    if (isAuthRoute) return;
    let pttActive = false;
    const onKeyDown = (ev: KeyboardEvent): void => {
      if (ev.altKey && !ev.ctrlKey && !ev.metaKey && ev.key.toLowerCase() === 'g') {
        if (ev.repeat) return;
        ev.preventDefault();
        pttActive = true;
        setGlanceOpen(true);
        setTimeout(() => emitGlancePtt('start'), 60);
      }
    };
    const onKeyUp = (ev: KeyboardEvent): void => {
      if (pttActive && (ev.key.toLowerCase() === 'g' || ev.key === 'Alt')) {
        pttActive = false;
        emitGlancePtt('stop');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [isAuthRoute]);

  const tickerItems = useMemo<readonly TickerItem[]>(() => {
    const items: TickerItem[] = [];
    const streams = new Set(state.tuning.tickerStreams);
    if (streams.has('weather')) {
      items.push({
        id: 'tkr-weather',
        tag: state.locale.name,
        body:
          weather.temp !== null
            ? `${formatWeatherTemp(weather)} · ${weather.condition}`
            : weather.condition,
        tone: 'primary',
        onSelect: () => {
          focusWatch('weather');
          navigate('overview');
        },
      });
    }
    if (streams.has('markets') && liveMarkets.series.length > 0) {
      for (const q of liveMarkets.series.slice(0, 3)) {
        const isUp = q.change24h.startsWith('+');
        items.push({
          id: `tkr-${q.ticker}`,
          tag: q.ticker,
          body: state.tuning.privacy ? MASK : `${q.value} (${q.change24h})`,
          tone: isUp ? 'good' : 'primary',
          ...(state.tuning.privacy
            ? { masked: true, ariaLabel: `${q.ticker}: ${CURTAIN_LABEL}` }
            : {}),
          onSelect: () => navigate('overview'),
        });
      }
    }
    if (streams.has('headlines')) {
      for (const entry of entries.slice(0, 5)) {
        if (!entry.leadStory || entry.watch.id === 'weather') continue;
        // TUNE-04: a curtained Watch's name and headline never reach the DOM.
        const hidden = isCurtained(entry.watch, state.tuning.privacy);
        items.push({
          id: `tkr-${entry.watch.id}`,
          tag: hidden ? MASK : entry.watch.name,
          body: hidden ? MASK : entry.leadStory.headline,
          ...(hidden ? { masked: true, ariaLabel: CURTAIN_LABEL } : {}),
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
    liveMarkets.series,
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

  // What the messenger shows outside its page: the question before a sign-out, which the login
  // page needs too, the notices above the board, and what a sign-in that begins or ends leaves of
  // messages that were on in this browser (D-33). Loaded only where one of them applies.
  const messengerParts =
    signingOut || messengerNote.getSnapshot() || hasMark() ? (
      <Suspense fallback={null}>
        <MessengerParts
          onNavigate={navigate}
          onAccount={setAccountOpen}
          masked={state.tuning.privacy}
          quietHours={state.quiet ? { start: state.start, end: state.end } : null}
          isPageOpen={messengerOpen}
        />
      </Suspense>
    ) : null;

  if (isAuthRoute) {
    return (
      <>
        <Suspense fallback={<div className="df-page__lede">Loading DayFlow sign-in…</div>}>
          <AuthShowcase mode={route} onNavigate={navigate} />
        </Suspense>
        {messengerParts}
        <ToastViewport />
      </>
    );
  }

  const displayName = account.signedIn ? account.displayName || 'Local' : '';

  return (
    <ActionDispatchProvider pipeline={actions}>
      <WorkspaceShell
        route={route}
        onNavigate={navigate}
        savedCount={bookmarks.length}
        scenarioSlot={
          <ScenarioSwitcher onOpenEditor={() => dispatch('scenarios:open', { source: 'button' })} />
        }
        context={{
          status: feedStatus,
          cityName: state.locale.name,
          ...(weather.temp !== null ? { weatherSummary: formatWeatherTemp(weather) } : {}),
          shelfCount: shelf.shelf.length,
          shelfDetail: shelfDetailText(shelf.shelf),
          outsideCount,
          engineStatus,
          coldStartDay,
          ...(engineFailure ? { engineDetail: `Simple ordering: ${engineFailure}` } : {}),
          onOutsideClick: () => dispatch('scenarios:open', { source: 'button' }),
          onCityClick: () => dispatch('location:open', { source: 'button' }),
          onWeatherClick: () => {
            focusWatch('weather');
            navigate('overview');
          },
          onRefresh: () => dispatch('feeds:refresh', { source: 'button' }),
        }}
        boardRootRef={attachBoardRoot}
        engineVersion={engineVersion}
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
        spotifyOpen={spotifyOpen}
        onOpenSpotify={() => setSpotifyOpen((v) => !v)}
        messengerOpen={messengerOpen}
        onOpenMessenger={() => setMessengerOpen(true)}
        onTune={() => dispatch('tune:open', { source: 'button' })}
      >
        {messengerParts}
        {route === 'watches' ? (
          <WatchesView />
        ) : route === 'saved' ? (
          <SavedView onNavigate={navigate} />
        ) : route === 'hub' ? (
          <Suspense
            fallback={
              <section className="df-bento-card" aria-label="Loading Business and School Hub">
                <p className="df-bento-muted">Loading Business & School Hub…</p>
              </section>
            }
          >
            <HubView
              glanceOpen={glanceOpen}
              onToggleGlance={() => dispatch('glance:toggle', { source: 'button' })}
              onOpenGlancePrompt={(prompt) => {
                setGlanceCommand(prompt);
                setGlanceOpen(true);
              }}
              onOpenScenarios={() => dispatch('scenarios:open', { source: 'button' })}
              onNavigateLogin={() => dispatch('auth:sign-in', { source: 'button' })}
              onOpenMessages={() => navigate('messages')}
            />
          </Suspense>
        ) : route === 'orbit' ? (
          <Suspense
            fallback={
              <section className="df-bento-card" aria-label="Loading Fullscreen Orbit">
                <p className="df-bento-muted">Loading Fullscreen Spatial Orbit…</p>
              </section>
            }
          >
            <OrbitFullscreenView
              onExitFullscreen={() => dispatch('view:overview', { source: 'button' })}
              onOpenBrief={() => dispatch('brief:open', { source: 'button' })}
              glanceOpen={glanceOpen}
              onToggleGlance={() => dispatch('glance:toggle', { source: 'button' })}
              onRunGlancePrompt={(prompt) => {
                setGlanceCommand(prompt);
                setGlanceOpen(true);
              }}
            />
          </Suspense>
        ) : (
          <OverviewDeck
            onNavigate={navigate}
            onOpenTune={() => dispatch('tune:open', { source: 'button' })}
            onOpenBrief={() => dispatch('brief:open', { source: 'button' })}
            onOpenLocation={() => dispatch('location:open', { source: 'button' })}
            glanceOpen={glanceOpen}
            onToggleGlance={() => dispatch('glance:toggle', { source: 'button' })}
            onRunGlancePrompt={(prompt) => {
              setGlanceCommand(prompt);
              setGlanceOpen(true);
            }}
          />
        )}
      </WorkspaceShell>

      {messengerOpen ? (
        <Suspense fallback={null}>
          <MessagesPage
            masked={state.tuning.privacy}
            onClose={closeMessenger}
            onSignIn={() => navigate('login')}
            onOpenAccount={() => setAccountOpen(true)}
          />
        </Suspense>
      ) : null}

      {paletteOpen ? (
        <Suspense fallback={null}>
          <CommandPalette
            open={paletteOpen}
            onClose={() => setPaletteOpen(false)}
            focusedId={focusedEntry?.watch.id ?? null}
          />
        </Suspense>
      ) : null}

      {spreadId !== null ? (
        <Suspense fallback={null}>
          <WidgetSpread key={spreadId} watchId={spreadId} port={enginePort} onClose={closeSpread} />
        </Suspense>
      ) : null}

      {whyOverlayOpen ? (
        <Suspense fallback={null}>
          <WhyOverlay />
        </Suspense>
      ) : null}

      {whyPopoverTarget !== null ? (
        <Suspense fallback={null}>
          <WhyPopover />
        </Suspense>
      ) : null}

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

      {catalogOpen ? (
        <Suspense fallback={null}>
          <CatalogDialog open={catalogOpen} onClose={() => setCatalogOpen(false)} />
        </Suspense>
      ) : null}

      {scenariosOpen ? (
        <Suspense fallback={null}>
          <ScenariosDialog open={scenariosOpen} onClose={() => setScenariosOpen(false)} />
        </Suspense>
      ) : null}

      {briefOpen ? (
        <Suspense fallback={null}>
          <DailyBriefDialog
            open={briefOpen}
            onClose={() => setBriefOpen(false)}
            onFocusWatch={(watchId) => {
              focusWatch(watchId);
              navigate('overview');
            }}
          />
        </Suspense>
      ) : null}

      {locationOpen ? (
        <Suspense fallback={null}>
          <LocationPickerDialog open={locationOpen} onClose={() => setLocationOpen(false)} />
        </Suspense>
      ) : null}

      {spotifyOpen ? (
        <Suspense fallback={null}>
          <SpotifyModal
            open={spotifyOpen}
            onClose={() => setSpotifyOpen(false)}
            masked={state.tuning.privacy}
            onNavigateLogin={() => navigate('login')}
          />
        </Suspense>
      ) : null}

      {glanceOpen ? (
        <Suspense fallback={null}>
          <GlanceDrawer
            open={glanceOpen}
            initialCommand={glanceCommand}
            onConsumeInitialCommand={() => setGlanceCommand(null)}
            onClose={() => setGlanceOpen(false)}
            appearance={appearance}
            onToggleAppearance={toggleAppearance}
            onNavigateHub={() => navigate('hub')}
            onSearchBoard={(query) => {
              setSearchQuery(query);
              setSearchOpen(true);
            }}
          />
        </Suspense>
      ) : null}

      <Suspense fallback={null}>
        <ReminderHost
          scope={accountScope(account)}
          masked={state.tuning.privacy}
          onOpenHub={() => navigate('hub')}
        />
      </Suspense>

      {hasLiveSession && account.signedIn ? (
        <Suspense fallback={null}>
          <SyncHost scope={accountScope(account)} />
        </Suspense>
      ) : null}

      <ToastViewport />
    </ActionDispatchProvider>
  );
}

/**
 * React 19 + Vite 8 dual-run workspace root (Phase 5.1 Waves 0–7).
 */
export function WorkspaceApp({ engine }: WorkspaceAppProps): JSX.Element {
  // Scenarios wrap the board: each scenario selection is its own engine board (Pattern 4).
  return (
    <AuthProvider>
      <ScenariosProvider>
        <EngineBoardProvider engine={engine}>
          <WorkspaceInner />
        </EngineBoardProvider>
      </ScenariosProvider>
    </AuthProvider>
  );
}
