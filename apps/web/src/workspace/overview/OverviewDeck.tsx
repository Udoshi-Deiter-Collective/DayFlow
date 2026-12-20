import { type JSX, useMemo, useState } from 'react';
import type { WorkspaceRoute } from '../router';
import { type RankedWatchEntry, useBoard } from '../state/boardStore';
import { Icon } from '../ui/Icon';
import './overview.css';

export interface OverviewDeckProps {
  readonly onNavigate: (route: WorkspaceRoute) => void;
  readonly onOpenTune: () => void;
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

function OrbitSummaryHero({
  focused,
  totalCount,
  onStep,
  onExpand,
}: {
  readonly focused: RankedWatchEntry | null;
  readonly totalCount: number;
  readonly onStep: (delta: -1 | 1) => void;
  readonly onExpand: () => void;
}): JSX.Element {
  return (
    <section className="df-bento-card df-orbit-hero" aria-label="Spatial Orbit summary">
      <div className="df-bento-card__head">
        <div className="df-bento-title-group">
          <span className="df-ws-eyebrow">
            <span className="df-ws-dot" aria-hidden="true" />
            Spatial Orbit
          </span>
          <span className="df-ws-badge df-ws-tabular">All interests · {totalCount}</span>
        </div>
        <div className="df-bento-head-actions">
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
      </div>

      <div className="df-orbit-stage-preview">
        <div className="df-orbit-ring df-orbit-ring--outer" aria-hidden="true" />
        <div className="df-orbit-ring df-orbit-ring--inner" aria-hidden="true" />
        <div className="df-orbit-center-pill">
          <span className="df-orbit-center-pill__tier">
            {focused
              ? `${focused.rankItem.tier.toUpperCase()} · #${focused.rankItem.rank + 1}`
              : 'ORBIT'}
          </span>
          <strong>{focused?.watch.name ?? 'Quiet watch'}</strong>
          <small>{focused?.rankItem.whySummary ?? 'Standing by'}</small>
        </div>
        <p className="df-orbit-stage-note">
          3D Globe &amp; Satellite Links island docks here in Wave 5
        </p>
      </div>

      <div className="df-orbit-transport">
        <button type="button" className="df-bento-pill-btn" onClick={() => onStep(-1)}>
          <Icon name="arrow-left" size={14} />
          <span>Previous</span>
        </button>
        <div className="df-orbit-transport__focus">
          <span className="df-ws-dot" aria-hidden="true" />
          <strong>{focused?.watch.name ?? '—'}</strong>
          <small className="df-ws-tabular">
            {focused ? `${focused.stories.length} updates` : ''}
          </small>
        </div>
        <button type="button" className="df-bento-pill-btn" onClick={() => onStep(1)}>
          <span>Next</span>
          <Icon name="arrow-right" size={14} />
        </button>
      </div>
    </section>
  );
}

/**
 * 3-Column Overview Bento Control Deck driven entirely by `BoardEnginePort` ranking.
 */
export function OverviewDeck({ onNavigate, onOpenTune }: OverviewDeckProps): JSX.Element {
  const {
    state,
    entries,
    focusedEntry,
    allStories,
    weather,
    activeCount,
    inBriefCount,
    filteredTotal,
    focusWatch,
    stepFocus,
    toggleBookmark,
    isBookmarked,
    togglePinWatch,
    muteTopic24h,
    toggleQuietHours,
  } = useBoard();

  const [weatherHorizon, setWeatherHorizon] = useState<'6h' | '24h'>('6h');
  const [marketRange, setMarketRange] = useState<'24h' | '7d'>('24h');
  const [selectedChip, setSelectedChip] = useState<string>('All');
  const [imageFailed, setImageFailed] = useState<Record<string, boolean>>({});

  const masked = state.tuning.privacy;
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
            <span className="df-ws-badge">
              <Icon name="map-pin" size={12} />
              {state.locale.name}
            </span>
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
                        <b title="Masked while Privacy Curtain is active">••••</b>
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
        <OrbitSummaryHero
          focused={focusedEntry}
          totalCount={entries.length}
          onStep={stepFocus}
          onExpand={() => onNavigate('orbit')}
        />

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
                return (
                  <article key={story.id} className="df-feed-item">
                    <div className="df-feed-item__meta">
                      <span className="df-ws-badge">{story.source}</span>
                      <span className="df-bento-muted">{story.kind}</span>
                      <span className="df-bento-muted">{story.age}</span>
                    </div>
                    <div className="df-feed-item__row">
                      <div className="df-feed-item__text">
                        <h3>{story.headline}</h3>
                        <p>{story.dek}</p>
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
                    title={focusedEntry.rankItem.pinned ? 'Unpin' : 'Pin as hero'}
                    onClick={() => togglePinWatch(focusedEntry.watch.id)}
                  >
                    <Icon name="sparkles" size={14} />
                  </button>
                  <button
                    type="button"
                    className="df-ws-icon-btn"
                    aria-label={`Mute ${focusedEntry.watch.name} for 24 hours`}
                    title="Mute topic for 24h"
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

        <aside className="df-bento-card" aria-label="In orbit ranked list">
          <div className="df-bento-card__head">
            <h2 className="df-bento-title">In orbit</h2>
            <span className="df-ws-badge df-ws-tabular">{entries.length} ranked</span>
          </div>
          <div className="df-headlines-scroll">
            {entries.map((entry) => {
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
      </div>
    </section>
  );
}
