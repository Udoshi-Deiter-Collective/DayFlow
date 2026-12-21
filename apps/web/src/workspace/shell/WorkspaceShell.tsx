import { type JSX, lazy, type ReactNode, type Ref, Suspense, useRef } from 'react';
import { useDispatch } from '../actions/ActionDispatchProvider';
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
const TuneQuickPopover = lazy(() =>
  import('../tune/TuneQuickPopover').then((m) => ({ default: m.TuneQuickPopover })),
);

export interface WorkspaceContextInfo {
  readonly status: 'live' | 'syncing' | 'sample';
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
  { id: 'saved', label: 'Saved' },
  { id: 'hub', label: 'Hub' },
];

/**
 * Unified Liquid Glass Workspace Shell (Phase 5.1 Wave 3).
 * Single-row decluttered topbar (no utility-icon cluster), live context pill,
 * portal NavMenu, optional ambient Ticker, and edge-to-edge Kiosk mode.
 */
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
    context.status === 'syncing' ? 'Syncing' : context.status === 'live' ? 'Live' : 'Sample';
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

              {engineLabel ? (
                <span
                  className="df-ws-context-chip df-ws-context-chip--engine"
                  data-engine-status={context.engineStatus}
                  title={context.engineDetail ?? 'Board ordering'}
                >
                  {engineLabel}
                </span>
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

              {context.shelfCount && context.shelfCount > 0 ? (
                // One chip for the whole shelf in both views (D-16); it opens the grid's strip or
                // focuses the Orbit's shelf ring. Restoring Essential only and unmuting live there.
                <button
                  type="button"
                  className="df-ws-context-chip df-ws-tabular"
                  data-action="board:shelf-show"
                  data-shelf-count={context.shelfCount}
                  title={context.shelfDetail ?? 'Show the calm shelf'}
                  onClick={() => dispatch('board:shelf-show', { source: 'button' })}
                >
                  Calm shelf · {context.shelfCount}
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
        data-engine-version={engineVersion}
      >
        {children}
      </main>

      <KioskExitButton active={kioskMode} onExit={onExitKiosk} />
    </div>
  );
}
