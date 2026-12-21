import { type JSX, lazy, Suspense, useMemo, useState } from 'react';
import { useDispatch } from '../actions/ActionDispatchProvider';
import { isSampleWatch } from '../board/watchBindings';
import { shelfLabelFor, splitOrbitEntries } from '../orbit/orbitLayout';
import { HIDDEN_WATCH, isCurtained } from '../privacy/curtain';
import { MaskedText } from '../privacy/MaskedText';
import type { WorkspaceRoute } from '../router';
import { useScenarios } from '../scenarios/scenariosStore';
import type { RankedWatchEntry } from '../state/boardModel';
import { useBoard } from '../state/boardStore';
import { Icon } from '../ui/Icon';
import './overview.css';

const OrbitCard = lazy(() => import('../orbit/OrbitCard').then((m) => ({ default: m.OrbitCard })));

export interface OverviewDeckProps {
  readonly onNavigate: (route: WorkspaceRoute) => void;
  readonly onOpenTune: () => void;
  readonly onOpenBrief: () => void;
  readonly onOpenLocation: () => void;
  readonly glanceOpen: boolean;
  readonly onToggleGlance: () => void;
  readonly onRunGlancePrompt: (prompt: string) => void;
}

interface ReferenceQuote {
  readonly ticker: string;
  readonly name: string;
  readonly value: string;
  readonly change24h: string;
  readonly change7d: string;
  readonly points: readonly number[];
}

const BUDGET_SLOTS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

const REFERENCE_QUOTES: readonly ReferenceQuote[] = [
  {
    ticker: 'ETH / USD',
    name: 'Reference spot',
    value: '$3,248.60',
    change24h: '+2.14%',
    change7d: '+5.82%',
    points: [38, 41, 40, 46, 52, 49, 58, 63],
  },
  {
    ticker: 'SOL / USD',
    name: 'Reference spot',
    value: '$146.82',
    change24h: '+3.26%',
    change7d: '+8.40%',
    points: [30, 33, 39, 36, 48, 54, 57, 66],
  },
  {
    ticker: 'US 2Y',
    name: 'Treasury yield',
    value: '4.12%',
    change24h: '-0.04%',
    change7d: '-9 bp',
    points: [60, 58, 59, 55, 52, 53, 50, 48],
  },
];

function sparklinePoints(values: readonly number[]): string {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(1, max - min);
  return values
    .map((v, i) => {
      const x = (i / Math.max(1, values.length - 1)) * 76;
      const y = 24 - ((v - min) / span) * 20;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

/**
 * 3-Column Overview Bento Control Deck driven entirely by `BoardEnginePort` ranking.
 *
 * Privacy Curtain (TUNE-04, 05-25): Market pulse figures, and the names, headlines and deks of
 * curtained Watches (financial, or marked private), are MASK in the DOM wherever this deck shows
 * them: the priority feed, the inspector and the In-orbit list. Never CSS blur.
 */
export function OverviewDeck({
  onNavigate,
  onOpenTune,
  onOpenBrief,
  onOpenLocation,
  glanceOpen,
  onToggleGlance,
  onRunGlancePrompt,
}: OverviewDeckProps): JSX.Element {
  const {
    state,
    entries,
    shelvedEntries,
    focusedEntry,
    allStories,
    weather,
    activeCount,
    inBriefCount,
    filteredTotal,
    focusWatch,
    toggleBookmark,
    isBookmarked,
    toggleQuietHours,
  } = useBoard();
  const dispatch = useDispatch();
  const { filterEntries } = useScenarios();
  // The same split the Orbit ring, the calm-shelf strip and the header chip use (D-16).
  const orbit = useMemo(
    () => splitOrbitEntries(filterEntries(entries), filterEntries(shelvedEntries)),
    [entries, shelvedEntries, filterEntries],
  );

  const [weatherHorizon, setWeatherHorizon] = useState<'6h' | '24h'>('6h');
  const [marketRange, setMarketRange] = useState<'24h' | '7d'>('24h');
  const [selectedChip, setSelectedChip] = useState<string>('All');
  const [imageFailed, setImageFailed] = useState<Record<string, boolean>>({});

  const masked = state.tuning.privacy;
  const hiddenWatchIds = useMemo(
    () => new Set(state.w.filter((w) => isCurtained(w, masked)).map((w) => w.id)),
    [state.w, masked],
  );
  const focusedMasked = focusedEntry ? hiddenWatchIds.has(focusedEntry.watch.id) : false;
  const focusedName = focusedMasked ? HIDDEN_WATCH : (focusedEntry?.watch.name ?? '');
  const slots = weatherHorizon === '24h' ? weather.hourly24 : weather.hourly6;

  const categories = useMemo(
    () => ['All', ...Array.from(new Set(state.w.map((w) => w.kind)))],
    [state.w],
  );

  const visibleFeed = useMemo(() => {
    const filtered =
      selectedChip === 'All'
        ? allStories
        : allStories.filter((story) => story.kind === selectedChip);
    return filtered.slice(0, state.tuning.mindfulGate ? 4 : 12);
  }, [allStories, selectedChip, state.tuning.mindfulGate]);

  const lead = focusedEntry?.leadStory ?? null;
  const leadHasImage = Boolean(lead?.image && !imageFailed[lead.id]);
  const alertsUsed = Math.min(
    state.limit,
    entries.filter((e) => e.watch.mode === 'Alert me').length,
  );

  // One In-orbit row: J/K move `aria-current` here (D-19); a shelved row says why it is shelved.
  const renderRow = (entry: RankedWatchEntry, shelfLabel: string | null): JSX.Element => {
    const isCurrent = focusedEntry?.watch.id === entry.watch.id;
    const rowMasked = hiddenWatchIds.has(entry.watch.id);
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
        data-hero={entry.rankItem.isHero ? 'true' : undefined}
        data-tier={entry.rankItem.tier}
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
              `${entry.stories.length} ${entry.stories.length === 1 ? 'update' : 'updates'}`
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
    <section className="df-bento-deck" aria-label="Overview control deck">
      {/* Left Column: Telemetry & Ambient Signals */}
      <aside className="df-bento-col" aria-label="Telemetry and ambient signals">
        <section className="df-bento-card">
          <div className="df-bento-card__head">
            <h2 className="df-bento-title">Signal overview</h2>
            <button
              type="button"
              className="df-ws-icon-btn"
              aria-label="Open Watches"
              onClick={() => onNavigate('watches')}
            >
              <Icon name="arrow-up-right" size={14} />
            </button>
          </div>
          <div className="df-kpi-trio">
            <div className="df-kpi-tile">
              <span className="df-kpi-tile__label">
                <span className="df-ws-dot df-ws-dot--live" aria-hidden="true" />
                Active
              </span>
              <strong className="df-ws-tabular">{activeCount}</strong>
            </div>
            <div className="df-kpi-tile">
              <span className="df-kpi-tile__label">
                <span className="df-ws-dot df-ws-dot--warn" aria-hidden="true" />
                In brief
              </span>
              <strong className="df-ws-tabular">{inBriefCount}</strong>
            </div>
            <div className="df-kpi-tile">
              <span className="df-kpi-tile__label">
                <span className="df-ws-dot" aria-hidden="true" />
                Filtered
              </span>
              <strong className="df-ws-tabular">{filteredTotal}</strong>
            </div>
          </div>
        </section>

        <section className="df-bento-card">
          <div className="df-bento-card__head">
            <h2 className="df-bento-title">Local weather</h2>
            <button type="button" className="df-bento-pill-btn" onClick={onOpenLocation}>
              <Icon name="map-pin" size={12} />
              <span>{state.locale.name}</span>
            </button>
          </div>
          <div className="df-weather-hero">
            <div>
              <div className="df-weather-temp df-ws-tabular">
                {weather.temp}
                {weather.unitSymbol}
              </div>
              <small className="df-bento-muted">
                Feels {weather.feelsLike}
                {weather.unitSymbol} · {weather.condition}
              </small>
            </div>
            <fieldset className="df-mini-seg" aria-label="Weather horizon">
              <button
                type="button"
                className={weatherHorizon === '6h' ? 'df-mini-seg__btn active' : 'df-mini-seg__btn'}
                aria-pressed={weatherHorizon === '6h'}
                onClick={() => setWeatherHorizon('6h')}
              >
                6H
              </button>
              <button
                type="button"
                className={
                  weatherHorizon === '24h' ? 'df-mini-seg__btn active' : 'df-mini-seg__btn'
                }
                aria-pressed={weatherHorizon === '24h'}
                onClick={() => setWeatherHorizon('24h')}
              >
                24H
              </button>
            </fieldset>
          </div>
          <div className="df-weather-slots">
            {slots.map((slot) => (
              <div key={slot.label} className="df-weather-slot">
                <small>{slot.label}</small>
                <strong className="df-ws-tabular">{slot.temp}°</strong>
              </div>
            ))}
          </div>
        </section>

        <section className="df-bento-card">
          <div className="df-bento-card__head">
            <div className="df-bento-title-group">
              <h2 className="df-bento-title">Market pulse</h2>
              <fieldset className="df-mini-seg" aria-label="Market range">
                <button
                  type="button"
                  className={marketRange === '24h' ? 'df-mini-seg__btn active' : 'df-mini-seg__btn'}
                  aria-pressed={marketRange === '24h'}
                  onClick={() => setMarketRange('24h')}
                >
                  24H
                </button>
                <button
                  type="button"
                  className={marketRange === '7d' ? 'df-mini-seg__btn active' : 'df-mini-seg__btn'}
                  aria-pressed={marketRange === '7d'}
                  onClick={() => setMarketRange('7d')}
                >
                  7D
                </button>
              </fieldset>
            </div>
          </div>
          <div className="df-quote-list">
            {REFERENCE_QUOTES.map((q) => {
              const delta = marketRange === '7d' ? q.change7d : q.change24h;
              const isUp = delta.startsWith('+');
              return (
                <div key={q.ticker} className="df-quote-row">
                  <div className="df-quote-meta">
                    <strong>{q.ticker}</strong>
                    <small>{q.name}</small>
                  </div>
                  <svg
                    className={
                      isUp ? 'df-sparkline df-sparkline--up' : 'df-sparkline df-sparkline--down'
                    }
                    viewBox="0 0 76 28"
                    width={76}
                    height={28}
                    aria-hidden="true"
                  >
                    <polyline
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={2}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={sparklinePoints(q.points)}
                    />
                  </svg>
                  <div className="df-quote-reading">
                    {masked ? (
                      <>
                        <b>
                          <MaskedText text={q.value} masked />
                        </b>
                        <small>Masked</small>
                      </>
                    ) : (
                      <>
                        <b className="df-ws-tabular">{q.value}</b>
                        <small
                          className={
                            isUp ? 'df-delta-up df-ws-tabular' : 'df-delta-down df-ws-tabular'
                          }
                        >
                          {delta}
                        </small>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="df-bento-card">
          <div className="df-bento-card__head">
            <h2 className="df-bento-title">Alert budget</h2>
            <button
              type="button"
              className="df-ws-icon-btn"
              aria-label="Alert settings"
              onClick={onOpenTune}
            >
              <Icon name="settings-2" size={14} />
            </button>
          </div>
          <p className="df-budget-usage df-ws-tabular">
            <strong>{alertsUsed}</strong> of {state.limit} used today
          </p>
          <div className="df-budget-segments" aria-hidden="true">
            {BUDGET_SLOTS.slice(0, state.limit).map((slot) => (
              <span
                key={`seg-${slot}`}
                className={slot < alertsUsed ? 'df-budget-seg used' : 'df-budget-seg'}
              />
            ))}
          </div>
          <button
            type="button"
            className="df-quiet-row"
            aria-pressed={state.quiet}
            onClick={toggleQuietHours}
          >
            <Icon name="moon" size={15} />
            <span className="df-quiet-row__copy">
              <strong>Quiet hours</strong>
              <small className="df-ws-tabular">
                {state.start} – {state.end}
              </small>
            </span>
            <span className={state.quiet ? 'df-toggle on' : 'df-toggle'} aria-hidden="true" />
          </button>
        </section>
      </aside>

      {/* Center Column: Spatial Orbit Hero + Priority Updates */}
      <div className="df-bento-col">
        <Suspense
          fallback={
            <section className="df-bento-card" aria-label="Loading Spatial Orbit">
              <p className="df-bento-muted">Loading 3D Spatial Orbit…</p>
            </section>
          }
        >
          <OrbitCard
            onExpand={() => onNavigate('orbit')}
            glanceOpen={glanceOpen}
            onToggleGlance={onToggleGlance}
            onRunGlancePrompt={onRunGlancePrompt}
          />
        </Suspense>

        <section className="df-bento-card" aria-label="Priority updates">
          <div className="df-bento-card__head">
            <div className="df-bento-title-group">
              <h2 className="df-bento-title">Priority updates</h2>
              <span className="df-ws-badge df-ws-tabular">{visibleFeed.length}</span>
            </div>
            <button type="button" className="df-bento-pill-btn" onClick={onOpenTune}>
              <Icon name="sliders-horizontal" size={14} />
              <span>Tune</span>
            </button>
          </div>

          <fieldset className="df-chipset" aria-label="Category filters">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                className={selectedChip === cat ? 'df-chip active' : 'df-chip'}
                onClick={() => setSelectedChip(cat)}
              >
                {cat}
              </button>
            ))}
          </fieldset>

          <div className="df-feed-list">
            {visibleFeed.length > 0 ? (
              visibleFeed.map((story) => {
                const saved = isBookmarked(story.id);
                const storyMasked = hiddenWatchIds.has(story.parentId);
                return (
                  <article key={story.id} className="df-feed-item">
                    <div className="df-feed-item__meta">
                      <span className="df-ws-badge">{story.source}</span>
                      <span className="df-bento-muted">{story.kind}</span>
                      <span className="df-bento-muted">{story.age}</span>
                    </div>
                    <div className="df-feed-item__row">
                      <div className="df-feed-item__text">
                        <h3>
                          <MaskedText text={story.headline} masked={storyMasked} />
                        </h3>
                        <p>
                          <MaskedText text={story.dek} masked={storyMasked} />
                        </p>
                      </div>
                      <div className="df-feed-item__actions">
                        <button
                          type="button"
                          className={saved ? 'df-ws-icon-btn active' : 'df-ws-icon-btn'}
                          aria-label={saved ? 'Remove bookmark' : 'Save bookmark'}
                          aria-pressed={saved}
                          onClick={() => toggleBookmark(story)}
                        >
                          <Icon name="bookmark" size={14} />
                        </button>
                        {story.url ? (
                          <a
                            className="df-ws-icon-btn"
                            href={story.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Read at ${story.source}`}
                          >
                            <Icon name="arrow-up-right" size={14} />
                          </a>
                        ) : null}
                      </div>
                    </div>
                  </article>
                );
              })
            ) : (
              <p className="df-bento-muted">No updates match this category filter.</p>
            )}
          </div>
        </section>
      </div>

      {/* Right Column: Focused Story Inspector + Ranked In Orbit Headlines */}
      <div className="df-bento-col">
        <article className="df-bento-card df-inspector-card" aria-live="polite">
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
                    title={focusedEntry.rankItem.pinned ? 'Unpin' : 'Pin as hero'}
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
                    title="Mute topic for 24h"
                    data-action="topic:mute24h"
                    onClick={() =>
                      dispatch('topic:mute24h', {
                        targetId: focusedEntry.watch.id,
                        source: 'button',
                      })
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
                  {leadHasImage && lead.image && !focusedMasked ? (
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

        <aside className="df-bento-card" aria-label="In orbit ranked list">
          <div className="df-bento-card__head">
            <h2 className="df-bento-title">In orbit</h2>
            <button type="button" className="df-bento-pill-btn" onClick={onOpenBrief}>
              <span>Daily brief</span>
            </button>
          </div>
          <div className="df-headlines-scroll">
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
      </div>
    </section>
  );
}
