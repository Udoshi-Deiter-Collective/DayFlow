import '../board/board.css';
import { type JSX, Suspense, useMemo } from 'react';
import { lazyView } from '../../version/lazyPart';
import { useDispatch } from '../actions/ActionDispatchProvider';
import { formatWeatherTemp } from '../api/newsApi';
import { ReflowNarration } from '../board/ReflowNarration';
import { isSampleWatch } from '../board/watchBindings';
import { GlanceLauncher } from '../glance/GlanceLauncher';
import { FocusedInspectorCard } from '../overview/FocusedInspectorCard';
import { isCurtained } from '../privacy/curtain';
import { MaskedText } from '../privacy/MaskedText';
import { useScenarios } from '../scenarios/scenariosStore';
import type { RankedWatchEntry } from '../state/boardModel';
import { useBoard } from '../state/boardStore';
import { loadSatellites } from '../state/satellitesStore';
import { useStageView } from '../state/viewPrefs';
import { Icon } from '../ui/Icon';
import { OrbitStageIsland } from './OrbitStageIsland';
import { shelfLabelFor, splitOrbitEntries } from './orbitLayout';

const BoardGrid = lazyView(() => import('../board/BoardGrid').then((m) => m.BoardGrid));

const updatesText = (count: number): string => `${count} ${count === 1 ? 'update' : 'updates'}`;

export interface OrbitFullscreenViewProps {
  readonly onExitFullscreen: () => void;
  readonly onOpenBrief?: () => void;
  readonly glanceOpen?: boolean;
  readonly onToggleGlance?: () => void;
  readonly onRunGlancePrompt?: (prompt: string) => void;
}

/**
 * Fullscreen Spatial Orbit view (`/next/orbit`).
 * - Left rail: Ranked `In orbit` list + Calm shelf
 * - Center stage: Full-height photorealistic `OrbitStageIsland`
 * - Right rail: Editorial `FocusedInspectorCard` (lead story, Related websites, stacked stories)
 */
export function OrbitFullscreenView({
  onExitFullscreen,
  onOpenBrief,
  glanceOpen = false,
  onToggleGlance,
  onRunGlancePrompt,
}: OrbitFullscreenViewProps): JSX.Element {
  const {
    state,
    ranked,
    entries,
    shelvedEntries,
    focusedEntry,
    weather,
    focusWatch,
    toggleBookmark,
    isBookmarked,
  } = useBoard();
  const dispatch = useDispatch();
  const view = useStageView();
  const { filterEntries, activeSatellites } = useScenarios();
  const fallbackSatellites = useMemo(() => loadSatellites(), []);
  const scopedEntries = useMemo(() => filterEntries(entries), [entries, filterEntries]);
  const scopedShelved = useMemo(
    () => filterEntries(shelvedEntries),
    [shelvedEntries, filterEntries],
  );
  const orbit = useMemo(
    () => splitOrbitEntries(scopedEntries, scopedShelved),
    [scopedEntries, scopedShelved],
  );
  const orbitTotal = orbit.board.length + orbit.shelf.length;
  const satellites = useMemo(
    () => activeSatellites(fallbackSatellites),
    [activeSatellites, fallbackSatellites],
  );

  const curtainOn = state.tuning.privacy;

  const renderRow = (entry: RankedWatchEntry, shelfLabel: string | null): JSX.Element => {
    const isCurrent = focusedEntry?.watch.id === entry.watch.id;
    const rowMasked = isCurtained(entry.watch, curtainOn);
    const className = [
      'df-headline-row',
      isCurrent ? 'current' : null,
      shelfLabel !== null ? 'df-headline-row--shelved' : null,
    ]
      .filter(Boolean)
      .join(' ');
    return (
      <button
        key={entry.watch.id}
        type="button"
        className={className}
        aria-current={isCurrent ? 'true' : undefined}
        data-watch-id={entry.watch.id}
        data-shelf-reason={shelfLabel !== null ? (entry.shelfReason ?? 'engine') : undefined}
        data-masked={rowMasked ? 'true' : undefined}
        onClick={() => focusWatch(entry.watch.id)}
      >
        <span className="df-headline-row__top">
          <strong>
            {entry.rankItem.pinned ? '★ ' : ''}
            <MaskedText text={entry.watch.name} masked={rowMasked} />
          </strong>
          <small className="df-ws-tabular">
            {isSampleWatch(entry.watch.id) ? <span className="df-ws-badge">Sample</span> : null}{' '}
            {shelfLabel !== null ? (
              <span className="df-ws-badge">{shelfLabel}</span>
            ) : (
              updatesText(entry.stories.length)
            )}
          </small>
        </span>
        {entry.leadStory ? (
          <span className="df-headline-row__sub">
            <MaskedText text={entry.leadStory.headline} masked={rowMasked} />
          </span>
        ) : null}
      </button>
    );
  };

  return (
    <section className="df-orbit-fs-layout" aria-label="Fullscreen Spatial Orbit">
      {/* Left rail: Ranked In orbit headlines */}
      <aside className="df-bento-card df-orbit-fs-rail" aria-label="In orbit ranked list">
        <div className="df-bento-card__head">
          <h2 className="df-bento-title">In orbit</h2>
          {onOpenBrief ? (
            <button type="button" className="df-bento-pill-btn" onClick={onOpenBrief}>
              <span>Daily brief</span>
            </button>
          ) : (
            <span className="df-ws-badge df-ws-tabular">{orbit.board.length} ranked</span>
          )}
        </div>
        <div className="df-headlines-scroll df-headlines-scroll--tall">
          {orbit.board.map((entry) => renderRow(entry, null))}
          {orbit.shelf.length > 0 ? (
            <>
              <h3 className="df-orbit-shelf-heading df-ws-tabular">
                Calm shelf · {orbit.shelf.length}
              </h3>
              {orbit.shelf.map((entry) => renderRow(entry, shelfLabelFor(entry)))}
            </>
          ) : null}
        </div>
      </aside>

      {/* Center: Fullscreen Orbit stage */}
      <div className="df-bento-card df-orbit-panel df-orbit-panel--full">
        {onToggleGlance ? (
          <GlanceLauncher
            open={glanceOpen}
            privacyActive={curtainOn}
            stillMotion={state.tuning.stillMotion}
            onToggle={onToggleGlance}
            {...(onRunGlancePrompt ? { onRunPrompt: onRunGlancePrompt } : {})}
          />
        ) : null}

        <div className="df-orbit-panel__head">
          <ReflowNarration />
          <button type="button" className="df-bento-pill-btn" onClick={onExitFullscreen}>
            <Icon name="minimize-2" size={14} />
            <span>Overview</span>
          </button>
        </div>

        {view === 'grid' ? (
          <Suspense fallback={<p className="df-bento-muted">Loading the grid…</p>}>
            <BoardGrid entries={scopedEntries} snapshot={ranked} variant="fullscreen" />
          </Suspense>
        ) : (
          <OrbitStageIsland
            entries={scopedEntries}
            shelvedEntries={scopedShelved}
            focusedId={focusedEntry?.watch.id ?? null}
            locale={state.locale}
            satellites={satellites}
            stillMotion={state.tuning.stillMotion}
            weatherTemp={formatWeatherTemp(weather)}
            fullscreen
            onSelectWatch={focusWatch}
          />
        )}

        <div className="df-orbit-panel__foot">
          <span className="df-ws-eyebrow df-orbit-indicator">
            <span className="df-ws-dot" aria-hidden="true" />
            {view === 'grid' ? 'Fullscreen Grid' : 'Fullscreen Orbit'}
          </span>

          <div className="df-orbit-transport">
            <button
              type="button"
              className="df-bento-pill-btn"
              data-action="board:focus-prev"
              onClick={() => dispatch('board:focus-prev', { source: 'button' })}
            >
              <Icon name="arrow-left" size={14} />
              <span>Previous</span>
            </button>
            <span className="df-ws-badge df-ws-tabular">All interests · {orbitTotal}</span>
            <button
              type="button"
              className="df-bento-pill-btn"
              data-action="board:focus-next"
              onClick={() => dispatch('board:focus-next', { source: 'button' })}
            >
              <span>Next</span>
              <Icon name="arrow-right" size={14} />
            </button>
          </div>

          <fieldset aria-label="Board view" className="df-stage-toggle">
            <button
              type="button"
              className="df-stage-toggle__btn"
              aria-pressed={view === 'orbit'}
              data-action="stage:show-orbit"
              onClick={() => dispatch('stage:show-orbit', { source: 'button' })}
            >
              Orbit
            </button>
            <button
              type="button"
              className="df-stage-toggle__btn"
              aria-pressed={view === 'grid'}
              data-action="stage:show-grid"
              onClick={() => dispatch('stage:show-grid', { source: 'button' })}
            >
              Grid
            </button>
          </fieldset>
        </div>
      </div>

      {/* Right rail: Editorial Focused Story Inspector */}
      <FocusedInspectorCard
        entry={focusedEntry}
        curtainOn={curtainOn}
        isBookmarked={isBookmarked}
        onToggleBookmark={toggleBookmark}
        className="df-bento-card df-orbit-fs-rail df-inspector-card"
      />
    </section>
  );
}
