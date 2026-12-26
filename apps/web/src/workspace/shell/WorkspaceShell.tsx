import { type JSX, type ReactNode, type Ref, Suspense, useRef, useSyncExternalStore } from 'react';
import { lazyPart } from '../../version/lazyPart';
import { useDispatch } from '../actions/ActionDispatchProvider';
import { chatBadge } from '../chat/badge';
import '../palette/palette.css';
import type { WorkspaceRoute } from '../router';
import type { AppearanceMode } from '../state/appearanceBridge';
import type { EngineStatus } from '../state/boardEnginePort';
import { QUICK_TUNE_PANEL_ID, useQuickTuneOpen } from '../tune/quickTuneStore';
import '../tune/tune.css';
import { BrandWordmark } from '../ui/BrandWordmark';
import { Icon } from '../ui/Icon';
import { KioskExitButton } from './KioskController';
import { NavMenu } from './NavMenu';
import { isApplePlatform } from './shortcuts';
import './shell-workspace.css';
import { Ticker, type TickerItem, type TickerSpeed } from './Ticker';

// The L0 panel loads on first open, so the header's Tune entry costs the workspace chunk only its
// button (TUNE-03 ~0 KB).
const TuneQuickPopover = lazyPart(() =>
  import('../tune/TuneQuickPopover').then((m) => m.TuneQuickPopover),
);

export interface WorkspaceContextInfo {
  readonly status: 'live' | 'syncing' | 'offline';
  readonly cityName: string;
  readonly weatherSummary?: string;
  /**
   * Everything on the calm shelf (muted, snoozed, shelved, paused, essential-only and the engine's
   * own shelf): the same list the grid's strip and the Orbit's shelf ring show (D-16, 05-20).
   */
  readonly shelfCount?: number;
  /** Plain-language breakdown of the shelf for the chip's tooltip, e.g. "1 muted · 7 by the board". */
  readonly shelfDetail?: string;
  /** Watches outside the active scenario board. */
  readonly outsideCount?: number;
  /** Where the board engine is; drives the engine chip and `data-engine-status`. */
  readonly engineStatus?: EngineStatus;
  /** Days since first launch while the live engine learns the user's usual; null otherwise. */
  readonly coldStartDay?: number | null;
  /** Longer explanation for the engine chip (e.g. why it fell back). */
  readonly engineDetail?: string;
  readonly onOutsideClick?: () => void;
  readonly onCityClick?: () => void;
  readonly onWeatherClick?: () => void;
  readonly onRefresh?: () => void;
}

export interface WorkspaceShellProps {
  readonly route: WorkspaceRoute;
  readonly onNavigate: (route: WorkspaceRoute) => void;
  readonly savedCount?: number;
  readonly scenarioSlot?: ReactNode;
  readonly context: WorkspaceContextInfo;
  /** The board root: the engine's focus lock watches pointer and focus inside it. */
  readonly boardRootRef?: Ref<HTMLElement>;
  /** The engine's port revision, exposed for tests and diagnostics. */
  readonly engineVersion?: number;
  readonly menuOpen: boolean;
  readonly onMenuOpenChange: (open: boolean) => void;
  readonly displayName: string;
  readonly hasLiveSession: boolean;
  readonly privacyOn: boolean;
  readonly kioskMode: boolean;
  readonly onExitKiosk: () => void;
  readonly appearance: AppearanceMode;
  readonly tickerEnabled: boolean;
  readonly tickerItems: readonly TickerItem[];
  readonly tickerSpeed?: TickerSpeed;
  readonly stillMotion?: boolean;
  readonly spotifyOpen?: boolean;
  readonly messengerOpen: boolean;
  readonly onOpenMessenger: () => void;
  readonly onOpenSpotify?: () => void;
  /** The ticker's Customize link. NavMenu items dispatch their own registry actions (D-18). */
  readonly onTune: () => void;
  readonly children: ReactNode;
}

/** The header chip's words for where the engine is (honest status, never a silent fallback). */
export const engineStatusLabel = (
  status: EngineStatus | undefined,
  coldStartDay: number | null | undefined,
): string | null => {
  switch (status) {
    case undefined:
    case 'stub':
      return null;
    case 'starting':
      return 'Starting…';
    case 'failed':
      return 'Simple ordering';
    case 'live':
    case 'follower':
      return coldStartDay !== null && coldStartDay !== undefined && coldStartDay < 7
        ? `Learning your usual · day ${coldStartDay + 1} of 7`
        : 'Live';
  }
};

const VIEW_TABS: readonly { readonly id: WorkspaceRoute; readonly label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'orbit', label: 'Orbit' },
  { id: 'watches', label: 'Watches' },
  { id: 'hub', label: 'Hub' },
  { id: 'saved', label: 'Saved' },
];

/**
 * Unified Liquid Glass Workspace Shell (Phase 5.1 Wave 3).
 * Single-row decluttered topbar (no utility-icon cluster), live context pill,
 * portal NavMenu, optional ambient Ticker, and edge-to-edge Kiosk mode.
 */
function UnreadBadge(): JSX.Element | null {
  const unread = useSyncExternalStore(chatBadge.subscribe, chatBadge.getSnapshot);
  return unread > 0 ? <span className="df-ws-messenger-badge">{unread}</span> : null;
}

export function WorkspaceShell({
  route,
  onNavigate,
  savedCount = 0,
  scenarioSlot,
  context,
  boardRootRef,
  engineVersion,
  menuOpen,
  onMenuOpenChange,
  displayName,
  hasLiveSession,
  privacyOn,
  kioskMode,
  onExitKiosk,
  appearance,
  tickerEnabled,
  tickerItems,
  tickerSpeed = 'slow',
  stillMotion = false,
  spotifyOpen = false,
  onOpenSpotify,
  messengerOpen,
  onOpenMessenger,
  onTune,
  children,
}: WorkspaceShellProps): JSX.Element {
  const statusDotClass =
    context.status === 'syncing'
      ? 'df-ws-dot df-ws-dot--warn'
      : context.status === 'live'
        ? 'df-ws-dot df-ws-dot--live'
        : 'df-ws-dot';
  const engineLabel = engineStatusLabel(context.engineStatus, context.coldStartDay);
  const statusLabel =
    context.status === 'syncing' ? 'Syncing' : context.status === 'live' ? 'Live' : 'Offline';
  const dispatch = useDispatch();
  const paletteKeys = isApplePlatform() ? '⌘K' : 'Ctrl K';
  // D-09/D-10: the header's Tune entry opens the L0 quick popover; the board is one click on.
  const quickTuneOpen = useQuickTuneOpen();
  const tuneButtonRef = useRef<HTMLButtonElement | null>(null);

  return (
    <div className={kioskMode ? 'df-ws-root df-ws-root--kiosk' : 'df-ws-root'}>
      <a className="df-ws-skip" href="#df-ws-main">
        Skip to content
      </a>

      <header className="df-ws-topbar">
        <div className="df-ws-topbar__inner">
          <div className="df-ws-topbar__left">
            <button
              type="button"
              className="df-ws-brand-btn"
              aria-label="DayFlow Overview"
              onClick={() => onNavigate('overview')}
            >
              <BrandWordmark size="md" />
            </button>

            <nav className="df-ws-capsules" aria-label="Workspace views">
              {VIEW_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  className="df-ws-pill"
                  aria-current={route === tab.id ? 'page' : undefined}
                  onClick={() => onNavigate(tab.id)}
                >
                  <span>{tab.label}</span>
                  {tab.id === 'saved' && savedCount > 0 ? (
                    <span className="df-ws-pill-count">{savedCount}</span>
                  ) : null}
                </button>
              ))}
            </nav>
          </div>

          {scenarioSlot ? <div className="df-ws-topbar__center">{scenarioSlot}</div> : null}

          <div className="df-ws-topbar__right">
            {onOpenSpotify ? (
              <button
                type="button"
                className={
                  spotifyOpen ? 'df-ws-spotify-btn df-ws-spotify-btn--open' : 'df-ws-spotify-btn'
                }
                aria-label="Spotify"
                aria-haspopup="dialog"
                aria-expanded={spotifyOpen}
                title="Spotify"
                onClick={onOpenSpotify}
              >
                <svg
                  className="df-ws-spotify-logo"
                  viewBox="0 0 24 24"
                  width="17"
                  height="17"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="12" r="10.5" fill="currentColor" opacity="0.16" />
                  <circle
                    cx="12"
                    cy="12"
                    r="10"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                  />
                  <path
                    d="M7.2 9.4c3.2-.9 6.8-.6 9.6 1"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                  />
                  <path
                    d="M8.1 12.6c2.6-.7 5.6-.4 7.9.9"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                  />
                  <path
                    d="M9 15.6c2-.5 4.3-.3 6.1.7"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.45"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            ) : null}

            <button
              type="button"
              className="df-ws-messenger-btn"
              aria-label="DayFlow Messenger"
              aria-haspopup="dialog"
              aria-expanded={messengerOpen}
              title="DayFlow Messenger"
              onClick={onOpenMessenger}
            >
              <img src="/dayflow-messenger.webp" alt="" width={18} height={18} />
              <UnreadBadge />
            </button>

            <div className="df-ws-context">
              <span className="df-ws-live-pill">
                <span className={statusDotClass} aria-hidden="true" />
                <span>{statusLabel}</span>
              </span>

              <button
                type="button"
                className="df-ws-context-btn"
                onClick={context.onCityClick}
                aria-label={`Location: ${context.cityName}`}
              >
                <span>{context.cityName}</span>
                <Icon name="chevron-right" size={14} />
              </button>

              {context.weatherSummary ? (
                <button
                  type="button"
                  className="df-ws-context-btn df-ws-tabular"
                  onClick={context.onWeatherClick}
                >
                  {context.weatherSummary}
                </button>
              ) : null}

              {context.outsideCount && context.outsideCount > 0 ? (
                <button
                  type="button"
                  className="df-ws-context-chip"
                  data-outside-count={context.outsideCount}
                  onClick={context.onOutsideClick}
                >
                  {context.outsideCount} outside this scenario
                </button>
              ) : null}

              {context.onRefresh ? (
                <button
                  type="button"
                  className="df-ws-context-refresh"
                  aria-label="Refresh live feeds"
                  title="Refresh live feeds"
                  onClick={context.onRefresh}
                >
                  <Icon name="refresh-cw" size={14} />
                </button>
              ) : null}
            </div>

            <button
              ref={tuneButtonRef}
              type="button"
              className="df-ws-tune-btn"
              data-action="tune:quick"
              aria-haspopup="dialog"
              aria-expanded={quickTuneOpen}
              aria-controls={quickTuneOpen ? QUICK_TUNE_PANEL_ID : undefined}
              title="Quick tune"
              onClick={() => dispatch('tune:quick', { source: 'button' })}
            >
              <Icon name="sliders-horizontal" size={14} />
              <span>Tune</span>
            </button>
            {quickTuneOpen ? (
              <Suspense fallback={null}>
                <TuneQuickPopover open anchorRef={tuneButtonRef} />
              </Suspense>
            ) : null}

            <button
              type="button"
              className="df-ws-kbd-hint"
              data-action="palette:open"
              aria-label={`Open command palette, ${paletteKeys}`}
              aria-keyshortcuts="Control+K Meta+K"
              title="Command palette"
              onClick={() => dispatch('palette:open', { source: 'button' })}
            >
              <kbd>{paletteKeys}</kbd>
            </button>

            <NavMenu
              open={menuOpen}
              onOpenChange={onMenuOpenChange}
              displayName={displayName}
              hasLiveSession={hasLiveSession}
              privacyOn={privacyOn}
              kioskMode={kioskMode}
              appearance={appearance}
              onHub={() => onNavigate('hub')}
            />
          </div>
        </div>

        <Ticker
          enabled={tickerEnabled && !kioskMode}
          items={tickerItems}
          speed={tickerSpeed}
          stillMotion={stillMotion}
          onCustomize={onTune}
        />
      </header>

      <main
        id="df-ws-main"
        className="df-ws-main"
        tabIndex={-1}
        ref={boardRootRef}
        data-engine-status={context.engineStatus}
        data-engine-label={engineLabel ?? undefined}
        data-engine-version={engineVersion}
        data-shelf-count={
          context.shelfCount && context.shelfCount > 0 ? context.shelfCount : undefined
        }
      >
        {children}
      </main>

      <KioskExitButton active={kioskMode} onExit={onExitKiosk} />
    </div>
  );
}
