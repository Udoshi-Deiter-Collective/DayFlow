import '../board/board.css';
import { type JSX, lazy, Suspense, useMemo, useState } from 'react';
import { useDispatch } from '../actions/ActionDispatchProvider';
import { ReflowNarration } from '../board/ReflowNarration';
import { GlanceLauncher } from '../glance/GlanceLauncher';
import { HIDDEN_WATCH, isCurtained } from '../privacy/curtain';
import { MaskedText } from '../privacy/MaskedText';
import { useScenarios } from '../scenarios/scenariosStore';
import type { RankedWatchEntry } from '../state/boardStore';
import { useBoard } from '../state/boardStore';
import { loadSatellites } from '../state/satellitesStore';
import { useStageView } from '../state/viewPrefs';
import { Icon } from '../ui/Icon';
import { OrbitStageIsland } from './OrbitStageIsland';
import { shelfLabelFor, splitOrbitEntries } from './orbitLayout';

// The grid and its form builders load only when a user shows the grid (own chunk).
const BoardGrid = lazy(() => import('../board/BoardGrid').then((m) => ({ default: m.BoardGrid })));

const updatesText = (count: number): string => `${count} ${count === 1 ? 'update' : 'updates'}`;

export interface OrbitFullscreenViewProps {
  readonly onExitFullscreen: () => void;
  readonly onOpenBrief?: () => void;
  readonly glanceOpen?: boolean;
  readonly onToggleGlance?: () => void;
  readonly onRunGlancePrompt?: (prompt: string) => void;
}

/**
 * Fullscreen Spatial Orbit view (`/next/orbit`) — Wave 5.
 * Matches user's declutter spec:
 * - Left rail: Ranked `In orbit` list (DOM order = `BoardEnginePort` salience order = Orbit node
 *   order), the calm shelf after the board under "Calm shelf · N" (D-16)
 * - Center stage: Full-height 60fps `OrbitStageIsland`
 *   - Top left: ONE unified `Satellites · N` pill
 *   - Top right: `Overview` minimize button
 *   - Bottom left: `Fullscreen Orbit` indicator
 *   - Bottom center: `Previous` / `All interests · N` / `Next`
 *   - Zero floating HUD summary callout
 * - Right rail: Focused Story Inspector with engine `whySummary` + Pin/Mute/Bookmark/Read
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
    focusWatch,
    toggleBookmark,
    isBookmarked,
  } = useBoard();
  const dispatch = useDispatch();
  const view = useStageView();
  const { filterEntries, activeSatellites } = useScenarios();
  const [imageFailed, setImageFailed] = useState<Record<string, boolean>>({});
  const fallbackSatellites = useMemo(() => loadSatellites(), []);
  const scopedEntries = useMemo(() => filterEntries(entries), [entries, filterEntries]);
  const scopedShelved = useMemo(
    () => filterEntries(shelvedEntries),
    [shelvedEntries, filterEntries],
  );
  // The same split the Orbit stage places, so the list reads in Orbit node order.
  const orbit = useMemo(
    () => splitOrbitEntries(scopedEntries, scopedShelved),
    [scopedEntries, scopedShelved],
  );
  const orbitTotal = orbit.board.length + orbit.shelf.length;
  const satellites = useMemo(
    () => activeSatellites(fallbackSatellites),
    [activeSatellites, fallbackSatellites],
  );

  // TUNE-04: curtained Watches show MASK for names, headlines and deks (05-25).
  const curtainOn = state.tuning.privacy;
  const focusedMasked = focusedEntry ? isCurtained(focusedEntry.watch, curtainOn) : false;
  const focusedName = focusedMasked ? HIDDEN_WATCH : (focusedEntry?.watch.name ?? '');
  const lead = focusedEntry?.leadStory ?? null;
  const leadHasImage = Boolean(lead?.image && !imageFailed[lead.id]) && !focusedMasked;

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
        data-masked={rowMasked ? 'true' : undefined}
        data-action="widget:open"
        onClick={() => {
          // The row focuses its Watch and opens the same spread as its Orbit node (D-13).
          focusWatch(entry.watch.id);
          dispatch('widget:open', { targetId: entry.watch.id, source: 'button' });
        }}
      >
        <span className="df-headline-row__top">
          <strong>
            {entry.rankItem.pinned ? '★ ' : ''}
            <MaskedText text={entry.watch.name} masked={rowMasked} />
          </strong>
          {shelfLabel !== null ? (
            <small className="df-ws-badge">{shelfLabel}</small>
          ) : (
            <small className="df-ws-tabular">{updatesText(entry.stories.length)}</small>
          )}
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
            onToggle={onToggleGlance}
            {...(onRunGlancePrompt ? { onRunPrompt: onRunGlancePrompt } : {})}
          />
        ) : null}

        <div className="df-orbit-panel__head">
          {/* BOARD-09: in the head row, before the stage in DOM order, on both faces. */}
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

      {/* Right rail: Focused Story Inspector */}
      <article className="df-bento-card df-orbit-fs-rail" aria-live="polite">
        {focusedEntry ? (
          <>
            <div className="df-bento-card__head">
              <div className="df-bento-title-group">
                <span className="df-ws-dot" aria-hidden="true" />
                <h2 className="df-bento-title">
                  <MaskedText text={focusedEntry.watch.name} masked={focusedMasked} />
                </h2>
              </div>
              <div className="df-bento-head-actions">
                <button
                  type="button"
                  className={
                    focusedEntry.rankItem.pinned ? 'df-ws-icon-btn active' : 'df-ws-icon-btn'
                  }
                  aria-label={
                    focusedEntry.rankItem.pinned
                      ? `Unpin ${focusedName}`
                      : `Pin ${focusedName} as hero`
                  }
                  data-action="widget:pin"
                  onClick={() =>
                    dispatch('widget:pin', { targetId: focusedEntry.watch.id, source: 'button' })
                  }
                >
                  <Icon name="sparkles" size={14} />
                </button>
                <button
                  type="button"
                  className="df-ws-icon-btn"
                  aria-label={`Mute ${focusedName} for 24 hours`}
                  data-action="topic:mute24h"
                  onClick={() =>
                    dispatch('topic:mute24h', { targetId: focusedEntry.watch.id, source: 'button' })
                  }
                >
                  <Icon name="bell-off" size={14} />
                </button>
              </div>
            </div>

            <div className="df-why-banner">
              <span className="df-ws-badge">
                {focusedEntry.rankItem.tier} · {focusedEntry.rankItem.salienceScore.toFixed(2)}
              </span>
              <span>{focusedEntry.rankItem.whySummary}</span>
            </div>

            {lead ? (
              <div className="df-inspector-story">
                {leadHasImage && lead.image ? (
                  <img
                    className="df-inspector-art"
                    src={lead.image}
                    alt=""
                    onError={() => setImageFailed((prev) => ({ ...prev, [lead.id]: true }))}
                  />
                ) : null}
                <h3 className="df-inspector-headline">
                  <MaskedText text={lead.headline} masked={focusedMasked} />
                </h3>
                <p className="df-bento-muted">
                  {lead.source} · {lead.age}
                </p>
                <p className="df-inspector-dek">
                  <MaskedText text={lead.dek} masked={focusedMasked} />
                </p>
                <div className="df-inspector-cta">
                  {lead.url ? (
                    <a
                      className="df-bento-cta"
                      href={lead.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <span>Read at {lead.source}</span>
                      <Icon name="arrow-up-right" size={15} />
                    </a>
                  ) : null}
                  <button
                    type="button"
                    className={isBookmarked(lead.id) ? 'df-ws-icon-btn active' : 'df-ws-icon-btn'}
                    aria-label={isBookmarked(lead.id) ? 'Remove bookmark' : 'Save bookmark'}
                    aria-pressed={isBookmarked(lead.id)}
                    onClick={() => toggleBookmark(lead)}
                  >
                    <Icon name="bookmark" size={15} />
                  </button>
                </div>
              </div>
            ) : (
              <p className="df-bento-muted">Quiet watch — no new updates yet.</p>
            )}
          </>
        ) : (
          <p className="df-bento-muted">No active watches selected.</p>
        )}
      </article>
    </section>
  );
}
