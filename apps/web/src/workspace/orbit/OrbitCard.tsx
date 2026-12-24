import '../board/board.css';
import { type JSX, Suspense, useMemo } from 'react';
import { lazyView } from '../../version/lazyPart';
import { useDispatch } from '../actions/ActionDispatchProvider';
import { formatWeatherTemp } from '../api/newsApi';
import { ReflowNarration } from '../board/ReflowNarration';
import { GlanceLauncher } from '../glance/GlanceLauncher';
import { isCurtained } from '../privacy/curtain';
import { MaskedText } from '../privacy/MaskedText';
import { useScenarios } from '../scenarios/scenariosStore';
import { useBoard } from '../state/boardStore';
import { loadSatellites } from '../state/satellitesStore';
import { useStageView } from '../state/viewPrefs';
import { Icon } from '../ui/Icon';
import { OrbitStageIsland } from './OrbitStageIsland';

// The grid and its form builders load only when a user shows the grid (own chunk).
const BoardGrid = lazyView(() => import('../board/BoardGrid').then((m) => m.BoardGrid));

export interface OrbitCardProps {
  readonly onExpand: () => void;
  readonly glanceOpen?: boolean;
  readonly onToggleGlance?: () => void;
  readonly onRunGlancePrompt?: (prompt: string) => void;
}

/**
 * Overview Spatial Orbit hero card (Wave 5 + Wave 6 Scenario filtering + Wave 13 Grid/Shelf sync).
 * Layout matches user's declutter spec:
 * - Top left: ONE unified `Satellites · N` pill
 * - Top right: ReflowNarration + single Expand button (no redundant Interests pill)
 * - Bottom left: `Spatial Orbit` / `Board grid` indicator
 * - Bottom center: Previous / Focused topic / Next transport bar
 * - Bottom right: Orbit ⇄ Grid view toggle
 */
export function OrbitCard({
  onExpand,
  glanceOpen = false,
  onToggleGlance,
  onRunGlancePrompt,
}: OrbitCardProps): JSX.Element {
  const { state, ranked, entries, shelvedEntries, focusedEntry, weather, focusWatch } = useBoard();
  const dispatch = useDispatch();
  const view = useStageView();
  const { filterEntries, activeSatellites } = useScenarios();
  const fallbackSatellites = useMemo(() => loadSatellites(), []);
  const scopedEntries = useMemo(() => filterEntries(entries), [entries, filterEntries]);
  const scopedShelved = useMemo(
    () => filterEntries(shelvedEntries),
    [shelvedEntries, filterEntries],
  );
  const satellites = useMemo(
    () => activeSatellites(fallbackSatellites),
    [activeSatellites, fallbackSatellites],
  );

  return (
    <section className="df-bento-card df-orbit-panel" aria-label="Spatial Orbit">
      {onToggleGlance ? (
        <GlanceLauncher
          open={glanceOpen}
          privacyActive={state.tuning.privacy}
          stillMotion={state.tuning.stillMotion}
          onToggle={onToggleGlance}
          {...(onRunGlancePrompt ? { onRunPrompt: onRunGlancePrompt } : {})}
        />
      ) : null}

      <div className="df-orbit-panel__head">
        {/* BOARD-09: in the head row, before the stage in DOM order, on both faces. */}
        <ReflowNarration />
        <button
          type="button"
          className="df-ws-icon-btn"
          aria-label="Expand Orbit fullscreen"
          title="Expand Orbit fullscreen"
          onClick={onExpand}
        >
          <Icon name="maximize-2" size={15} />
        </button>
      </div>

      {view === 'grid' ? (
        <Suspense fallback={<p className="df-bento-muted">Loading the grid…</p>}>
          <BoardGrid entries={scopedEntries} snapshot={ranked} variant="card" />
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
          onSelectWatch={focusWatch}
        />
      )}

      <div className="df-orbit-panel__foot">
        <span className="df-ws-eyebrow df-orbit-indicator">
          <span className="df-ws-dot" aria-hidden="true" />
          {view === 'grid' ? 'Board grid' : 'Spatial Orbit'}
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
          <div className="df-orbit-transport__focus">
            <span className="df-ws-dot" aria-hidden="true" />
            <strong>
              {focusedEntry ? (
                <MaskedText
                  text={focusedEntry.watch.name}
                  masked={isCurtained(focusedEntry.watch, state.tuning.privacy)}
                />
              ) : (
                '—'
              )}
            </strong>
            <small className="df-ws-tabular">
              {focusedEntry ? `${focusedEntry.stories.length} updates` : ''}
            </small>
          </div>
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
    </section>
  );
}
