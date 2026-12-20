import { type JSX, useMemo, useState } from 'react';
import { GlanceLauncher } from '../glance/GlanceLauncher';
import { useScenarios } from '../scenarios/scenariosStore';
import { useBoard } from '../state/boardStore';
import { loadSatellites } from '../state/satellitesStore';
import { Icon } from '../ui/Icon';
import { OrbitStageIsland } from './OrbitStageIsland';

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
 * - Left rail: Ranked `In orbit` list (DOM order = `BoardEnginePort` salience order)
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
    entries,
    focusedEntry,
    focusWatch,
    stepFocus,
    toggleBookmark,
    isBookmarked,
    togglePinWatch,
    muteTopic24h,
  } = useBoard();
  const { filterEntries, activeSatellites } = useScenarios();
  const [imageFailed, setImageFailed] = useState<Record<string, boolean>>({});
  const fallbackSatellites = useMemo(() => loadSatellites(), []);
  const scopedEntries = useMemo(() => filterEntries(entries), [entries, filterEntries]);
  const satellites = useMemo(
    () => activeSatellites(fallbackSatellites),
    [activeSatellites, fallbackSatellites],
  );

  const lead = focusedEntry?.leadStory ?? null;
  const leadHasImage = Boolean(lead?.image && !imageFailed[lead.id]);

  const handleOpenFocused = (): void => {
    if (lead?.url) window.open(lead.url, '_blank', 'noopener,noreferrer');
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
            <span className="df-ws-badge df-ws-tabular">{scopedEntries.length} ranked</span>
          )}
        </div>
        <div className="df-headlines-scroll df-headlines-scroll--tall">
          {scopedEntries.map((entry) => {
            const isCurrent = focusedEntry?.watch.id === entry.watch.id;
            return (
              <button
                key={entry.watch.id}
                type="button"
                className={isCurrent ? 'df-headline-row current' : 'df-headline-row'}
                onClick={() => focusWatch(entry.watch.id)}
              >
                <span className="df-headline-row__top">
                  <strong>
                    {entry.rankItem.pinned ? '★ ' : ''}
                    {entry.watch.name}
                  </strong>
                  <small className="df-ws-tabular">
                    {entry.stories.length} {entry.stories.length === 1 ? 'update' : 'updates'}
                  </small>
                </span>
                {entry.leadStory ? (
                  <span className="df-headline-row__sub">{entry.leadStory.headline}</span>
                ) : null}
              </button>
            );
          })}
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
          <button type="button" className="df-bento-pill-btn" onClick={onExitFullscreen}>
            <Icon name="minimize-2" size={14} />
            <span>Overview</span>
          </button>
        </div>

        <OrbitStageIsland
          entries={scopedEntries}
          focusedId={focusedEntry?.watch.id ?? null}
          locale={state.locale}
          satellites={satellites}
          stillMotion={state.tuning.stillMotion}
          fullscreen
          onSelectWatch={focusWatch}
          onOpenFocused={handleOpenFocused}
        />

        <div className="df-orbit-panel__foot">
          <span className="df-ws-eyebrow df-orbit-indicator">
            <span className="df-ws-dot" aria-hidden="true" />
            Fullscreen Orbit
          </span>

          <div className="df-orbit-transport">
            <button type="button" className="df-bento-pill-btn" onClick={() => stepFocus(-1)}>
              <Icon name="arrow-left" size={14} />
              <span>Previous</span>
            </button>
            <span className="df-ws-badge df-ws-tabular">
              All interests · {scopedEntries.length}
            </span>
            <button type="button" className="df-bento-pill-btn" onClick={() => stepFocus(1)}>
              <span>Next</span>
              <Icon name="arrow-right" size={14} />
            </button>
          </div>
        </div>
      </div>

      {/* Right rail: Focused Story Inspector */}
      <article className="df-bento-card df-orbit-fs-rail" aria-live="polite">
        {focusedEntry ? (
          <>
            <div className="df-bento-card__head">
              <div className="df-bento-title-group">
                <span className="df-ws-dot" aria-hidden="true" />
                <h2 className="df-bento-title">{focusedEntry.watch.name}</h2>
              </div>
              <div className="df-bento-head-actions">
                <button
                  type="button"
                  className={
                    focusedEntry.rankItem.pinned ? 'df-ws-icon-btn active' : 'df-ws-icon-btn'
                  }
                  aria-label={
                    focusedEntry.rankItem.pinned
                      ? `Unpin ${focusedEntry.watch.name}`
                      : `Pin ${focusedEntry.watch.name} as hero`
                  }
                  onClick={() => togglePinWatch(focusedEntry.watch.id)}
                >
                  <Icon name="sparkles" size={14} />
                </button>
                <button
                  type="button"
                  className="df-ws-icon-btn"
                  aria-label={`Mute ${focusedEntry.watch.name} for 24 hours`}
                  onClick={() => muteTopic24h(focusedEntry.watch.id)}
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
                <h3 className="df-inspector-headline">{lead.headline}</h3>
                <p className="df-bento-muted">
                  {lead.source} · {lead.age}
                </p>
                <p className="df-inspector-dek">{lead.dek}</p>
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
