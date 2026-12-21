import { type JSX, useMemo } from 'react';
import { useDispatch } from '../actions/ActionDispatchProvider';
import { GlanceLauncher } from '../glance/GlanceLauncher';
import { useScenarios } from '../scenarios/scenariosStore';
import { useBoard } from '../state/boardStore';
import { loadSatellites } from '../state/satellitesStore';
import { Icon } from '../ui/Icon';
import { OrbitStageIsland } from './OrbitStageIsland';

export interface OrbitCardProps {
  readonly onExpand: () => void;
  readonly glanceOpen?: boolean;
  readonly onToggleGlance?: () => void;
  readonly onRunGlancePrompt?: (prompt: string) => void;
}

/**
 * Overview Spatial Orbit hero card (Wave 5 + Wave 6 Scenario filtering).
 * Layout matches user's declutter spec:
 * - Top left: ONE unified `Satellites · N` pill
 * - Top right: single Expand button (no redundant Interests pill)
 * - Bottom left: `Spatial Orbit` indicator
 * - Bottom center: Previous / Focused topic / Next transport bar
 */
export function OrbitCard({
  onExpand,
  glanceOpen = false,
  onToggleGlance,
  onRunGlancePrompt,
}: OrbitCardProps): JSX.Element {
  const { state, entries, shelvedEntries, focusedEntry, focusWatch } = useBoard();
  const dispatch = useDispatch();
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

  const handleOpenFocused = (): void => {
    const url = focusedEntry?.leadStory?.url;
    if (url) window.open(url, '_blank', 'noopener,noreferrer');
  };

  return (
    <section className="df-bento-card df-orbit-panel" aria-label="Spatial Orbit">
      {onToggleGlance ? (
        <GlanceLauncher
          open={glanceOpen}
          onToggle={onToggleGlance}
          {...(onRunGlancePrompt ? { onRunPrompt: onRunGlancePrompt } : {})}
        />
      ) : null}

      <div className="df-orbit-panel__head">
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

      <OrbitStageIsland
        entries={scopedEntries}
        shelvedEntries={scopedShelved}
        focusedId={focusedEntry?.watch.id ?? null}
        locale={state.locale}
        satellites={satellites}
        stillMotion={state.tuning.stillMotion}
        onSelectWatch={focusWatch}
        onOpenFocused={handleOpenFocused}
      />

      <div className="df-orbit-panel__foot">
        <span className="df-ws-eyebrow df-orbit-indicator">
          <span className="df-ws-dot" aria-hidden="true" />
          Spatial Orbit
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
            <strong>{focusedEntry?.watch.name ?? '—'}</strong>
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
      </div>
    </section>
  );
}
