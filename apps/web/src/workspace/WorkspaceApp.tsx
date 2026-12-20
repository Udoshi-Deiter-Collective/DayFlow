import { type JSX, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { workspaceTelemetry } from './api/telemetry';
import { useWorkspaceRoute, type WorkspaceRoute } from './router';
import { useAppearanceBridge } from './state/appearanceBridge';
import {
  alphaStubBoardEngine,
  type BoardEnginePort,
  type BoardRankCandidate,
} from './state/boardEnginePort';
import { STORAGE_KEYS, workspaceStorage } from './state/storage';
import { BrandWordmark } from './ui/BrandWordmark';
import { Dialog } from './ui/Dialog';
import { Icon } from './ui/Icon';
import { Popover } from './ui/Popover';
import { showToast, ToastViewport } from './ui/Toast';
import './workspace.css';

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

const NAV_TABS: readonly { readonly id: WorkspaceRoute; readonly label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'orbit', label: 'Orbit' },
  { id: 'watches', label: 'Watches' },
  { id: 'saved', label: 'Saved' },
];

interface TuningState {
  readonly privacy?: boolean;
}

function readInitialPrivacy(): boolean {
  const tuning = workspaceStorage.getJson<TuningState>(STORAGE_KEYS.tuning, {});
  return Boolean(tuning.privacy);
}

/**
 * React 19 + Vite 8 dual-run workspace root (Phase 5.1 Wave 0–1).
 * Serves `/next/*` while legacy Alpha remains untouched at `/alpha/*`.
 */
export function WorkspaceApp({ engine = alphaStubBoardEngine }: WorkspaceAppProps): JSX.Element {
  const { route, navigate } = useWorkspaceRoute('/next');
  const { appearance, toggleAppearance } = useAppearanceBridge();
  const [menuOpen, setMenuOpen] = useState(false);
  const [tuneOpen, setTuneOpen] = useState(false);
  const [privacyOn, setPrivacyOn] = useState<boolean>(readInitialPrivacy);
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null);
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
    setPrivacyOn((prev) => {
      const next = !prev;
      const existing = workspaceStorage.getJson<Record<string, unknown>>(STORAGE_KEYS.tuning, {});
      workspaceStorage.setJson(STORAGE_KEYS.tuning, { ...existing, privacy: next });
      showToast(next ? 'Privacy curtain enabled' : 'Privacy curtain off');
      return next;
    });
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const key = event.key.toLowerCase();
      if (key === 'p') {
        event.preventDefault();
        togglePrivacy();
      } else if (key === 't') {
        event.preventDefault();
        setTuneOpen(true);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [togglePrivacy]);

  const ranked = useMemo(() => engine.rank(PREVIEW_CANDIDATES), [engine]);

  const closeMenu = useCallback((restoreFocus = false): void => {
    setMenuOpen(false);
    if (restoreFocus) {
      menuTriggerRef.current?.focus({ preventScroll: true });
    }
  }, []);

  return (
    <div className="df-ws-root">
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
              onClick={() => navigate('overview')}
            >
              <BrandWordmark size="md" />
            </button>

            <nav className="df-ws-capsules" aria-label="Workspace views">
              {NAV_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  className="df-ws-pill"
                  aria-current={route === tab.id ? 'page' : undefined}
                  onClick={() => navigate(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </nav>
          </div>

          <div className="df-ws-topbar__right">
            <span className="df-ws-badge">
              <span className="df-ws-dot" aria-hidden="true" />
              React 19 Preview · Wave 1
            </span>
            <button
              ref={menuTriggerRef}
              id="df-ws-menu-trigger"
              type="button"
              className="df-ws-menu-trigger"
              aria-label="Menu"
              aria-expanded={menuOpen}
              aria-controls="df-ws-menu-panel"
              onClick={() => setMenuOpen((prev) => !prev)}
            >
              <Icon name="layers" size={16} />
              <span>Menu</span>
              <span className="df-ws-chevron" aria-hidden="true">
                <Icon name="chevron-right" size={15} />
              </span>
            </button>
          </div>
        </div>
      </header>

      <Popover
        id="df-ws-menu-panel"
        open={menuOpen}
        onClose={closeMenu}
        anchorRef={menuTriggerRef}
        ariaLabel="Workspace menu"
      >
        <p className="df-ws-menu-status">Phase 5.1 dual-run shell · shared storage</p>
        <button
          type="button"
          role="menuitem"
          className={privacyOn ? 'df-ws-menu-item df-ws-menu-item--active' : 'df-ws-menu-item'}
          onClick={() => {
            closeMenu(true);
            togglePrivacy();
          }}
        >
          <Icon name={privacyOn ? 'eye-off' : 'eye'} size={16} />
          <span>{privacyOn ? 'Privacy curtain: On' : 'Privacy curtain: Off'}</span>
        </button>
        <button
          type="button"
          role="menuitem"
          className="df-ws-menu-item"
          onClick={() => {
            closeMenu(true);
            setTuneOpen(true);
          }}
        >
          <Icon name="sliders-horizontal" size={16} />
          <span>Tune board (T)</span>
        </button>
        <button
          type="button"
          role="menuitem"
          className="df-ws-menu-item"
          onClick={() => {
            closeMenu(true);
            toggleAppearance();
          }}
        >
          <Icon name={appearance === 'dark' ? 'sun' : 'moon'} size={16} />
          <span>Switch to {appearance === 'dark' ? 'light' : 'dark'} mode</span>
        </button>
        <hr className="df-ws-menu-sep" />
        <a className="df-ws-menu-item" role="menuitem" href="/alpha/index.html#overview">
          <Icon name="arrow-up-right" size={16} />
          <span>Open current Alpha board</span>
        </a>
      </Popover>

      <main id="df-ws-main" className="df-ws-main" tabIndex={-1}>
        <section className="df-ws-card">
          <div className="df-ws-card__head">
            <span className="df-ws-eyebrow">
              <span className="df-ws-dot" aria-hidden="true" />
              Active route: /next/{route}
            </span>
            <a className="df-ws-link-btn" href="/alpha/index.html#overview">
              <span>Alpha board</span>
              <Icon name="arrow-up-right" size={14} />
            </a>
          </div>
          <h1 className="df-ws-heading">React 19 + Vite 8 Workspace Foundation</h1>
          <p className="df-ws-copy">
            Phase 5.1 Wave 0–1 is live: dual-run routing, portal menu &amp; dialog primitives,
            byte-identical Alpha storage keys, single-flight Relay API client, privacy-preserving
            telemetry, and an engine-stubbable ranking port ready for Phase 5 salience wiring.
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
                  <span className={privacyOn ? 'df-ws-badge df-ws-masked' : 'df-ws-badge'}>
                    {item.tier} · {item.salienceScore.toFixed(2)}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      </main>

      <Dialog
        open={tuneOpen}
        onClose={() => setTuneOpen(false)}
        title="Tune board"
        description="Keyboard shortcuts preserved from Alpha: press T to open tuning, P to toggle privacy masking."
      >
        <div className="df-ws-grid">
          <button type="button" className="df-ws-link-btn" onClick={togglePrivacy}>
            <Icon name={privacyOn ? 'eye-off' : 'eye'} size={16} />
            <span>{privacyOn ? 'Privacy curtain: On' : 'Privacy curtain: Off'}</span>
          </button>
          <button type="button" className="df-ws-link-btn" onClick={toggleAppearance}>
            <Icon name={appearance === 'dark' ? 'sun' : 'moon'} size={16} />
            <span>Appearance: {appearance}</span>
          </button>
        </div>
      </Dialog>

      <ToastViewport />
    </div>
  );
}
