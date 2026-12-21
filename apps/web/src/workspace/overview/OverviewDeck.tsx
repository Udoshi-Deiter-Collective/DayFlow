import { type JSX, lazy, Suspense, useEffect, useId, useMemo, useState } from 'react';
import { isSampleWatch } from '../board/watchBindings';
import { shelfLabelFor, splitOrbitEntries } from '../orbit/orbitLayout';
import { isCurtained } from '../privacy/curtain';
import { MaskedText } from '../privacy/MaskedText';
import type { WorkspaceRoute } from '../router';
import { useScenarios } from '../scenarios/scenariosStore';
import type { RankedWatchEntry } from '../state/boardModel';
import { useBoard } from '../state/boardStore';
import { Icon } from '../ui/Icon';
import { FocusedInspectorCard } from './FocusedInspectorCard';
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

interface LiveSpotTicker {
  readonly asset: string;
  readonly price: number;
  readonly changePct: number;
}

interface ReferenceQuote {
  readonly ticker: string;
  readonly name: string;
  readonly value: string;
  readonly change24h: string;
  readonly change7d: string;
  readonly points24h: readonly number[];
  readonly points7d: readonly number[];
}

const BUDGET_SLOTS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

const FALLBACK_SPOT_TICKERS: readonly LiveSpotTicker[] = [
  { asset: 'BTC', price: 45896, changePct: -2.29 },
  { asset: 'ETH', price: 1516, changePct: -2.95 },
  { asset: 'SOL', price: 58.85, changePct: -1.95 },
];

const REFERENCE_QUOTES: readonly ReferenceQuote[] = [
  {
    ticker: 'ETH / USD',
    name: 'Ethereum',
    value: '$3,248.60',
    change24h: '+2.14%',
    change7d: '+5.82%',
    points24h: [38, 41, 40, 46, 52, 49, 58, 63],
    points7d: [28, 34, 32, 41, 45, 53, 56, 67],
  },
  {
    ticker: 'SOL / USD',
    name: 'Solana',
    value: '$146.82',
    change24h: '+3.26%',
    change7d: '+8.40%',
    points24h: [30, 33, 39, 36, 48, 54, 57, 66],
    points7d: [22, 27, 25, 38, 44, 51, 60, 71],
  },
  {
    ticker: 'US 2Y',
    name: 'Treasury yield',
    value: '4.12%',
    change24h: '-0.04%',
    change7d: '-9 bp',
    points24h: [60, 58, 59, 55, 52, 53, 50, 48],
    points7d: [65, 62, 60, 57, 56, 52, 51, 46],
  },
];

function formatSpotPrice(price: number): string {
  return price.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: price >= 100 ? 0 : 2,
  });
}

function formatSpotDelta(pct: number): string {
  const sign = pct >= 0 ? '+' : '';
  return `${sign}${pct.toFixed(2)}%`;
}

function buildSparkGeometry(values: readonly number[]): {
  linePath: string;
  areaPath: string;
  endX: number;
  endY: number;
} {
  const W = 76;
  const H = 28;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(1, max - min);
  const coords = values.map((v, i): readonly [number, number] => [
    2 + (i / Math.max(1, values.length - 1)) * (W - 6),
    23 - ((v - min) / span) * 18,
  ]);
  const first = coords[0] ?? [2, 14];
  const last = coords[coords.length - 1] ?? [W - 4, 14];
  let linePath = `M ${first[0].toFixed(1)} ${first[1].toFixed(1)}`;
  for (let i = 0; i < coords.length - 1; i += 1) {
    const p0 = coords[i];
    const p1 = coords[i + 1];
    if (!p0 || !p1) continue;
    const midX = ((p0[0] + p1[0]) * 0.5).toFixed(1);
    linePath += ` C ${midX} ${p0[1].toFixed(1)}, ${midX} ${p1[1].toFixed(1)}, ${p1[0].toFixed(1)} ${p1[1].toFixed(1)}`;
  }
  const areaPath = `${linePath} L ${last[0].toFixed(1)} ${H - 1} L ${first[0].toFixed(1)} ${H - 1} Z`;
  return { linePath, areaPath, endX: last[0], endY: last[1] };
}

function buildWeatherSpline(temps: readonly number[]): {
  coords: readonly (readonly [number, number])[];
  linePath: string;
  areaPath: string;
} {
  const W = 240;
  const H = 56;
  if (temps.length === 0) {
    return { coords: [], linePath: '', areaPath: '' };
  }
  const low = Math.min(...temps);
  const span = Math.max(...temps) - low;
  const coords = temps.map((n, i): readonly [number, number] => [
    14 + (i * (W - 28)) / Math.max(1, temps.length - 1),
    span < 0.05 ? 26 : 41 - ((n - low) / span) * 26,
  ]);
  const first = coords[0] ?? [14, 26];
  const last = coords[coords.length - 1] ?? [W - 14, 26];
  let linePath = `M ${first[0].toFixed(1)} ${first[1].toFixed(1)}`;
  for (let i = 0; i < coords.length - 1; i += 1) {
    const p0 = coords[i];
    const p1 = coords[i + 1];
    if (!p0 || !p1) continue;
    const cx = ((p0[0] + p1[0]) * 0.5).toFixed(1);
    linePath += ` C ${cx} ${p0[1].toFixed(1)}, ${cx} ${p1[1].toFixed(1)}, ${p1[0].toFixed(1)} ${p1[1].toFixed(1)}`;
  }
  const areaPath = `${linePath} L ${last[0].toFixed(1)} ${H - 5} L ${first[0].toFixed(1)} ${H - 5} Z`;
  return { coords, linePath, areaPath };
}

/**
 * 3-Column Overview Bento Control Deck driven entirely by `BoardEnginePort` ranking.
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
  const { filterEntries } = useScenarios();
  const orbit = useMemo(
    () => splitOrbitEntries(filterEntries(entries), filterEntries(shelvedEntries)),
    [entries, shelvedEntries, filterEntries],
  );

  const svgIdPrefix = useId().replace(/:/g, '');
  const [weatherHorizon, setWeatherHorizon] = useState<'6h' | '24h'>('6h');
  const [weatherActiveIdx, setWeatherActiveIdx] = useState<number>(0);
  const [marketRange, setMarketRange] = useState<'24h' | '7d'>('24h');
  const [spotTickers, setSpotTickers] = useState<readonly LiveSpotTicker[]>(FALLBACK_SPOT_TICKERS);
  const [selectedChip, setSelectedChip] = useState<string>('All');
  const [feedFilter, setFeedFilter] = useState<'Everything' | 'Daily brief' | 'Alerts only'>(
    'Everything',
  );

  // Hydrate live BTC / ETH / SOL spot quotes from same-origin cached proxy
  useEffect(() => {
    let active = true;
    const loadSpot = async (): Promise<void> => {
      try {
        const resp = await fetch('/api/market/quotes', { signal: AbortSignal.timeout(6_000) });
        if (!resp.ok) return;
        const json = (await resp.json()) as { quotes?: LiveSpotTicker[] };
        if (active && Array.isArray(json.quotes) && json.quotes.length >= 3) {
          setSpotTickers(json.quotes.slice(0, 3));
        }
      } catch {
        /* Keep reference snapshot when offline or network stubbed */
      }
    };
    void loadSpot();
    const timer = window.setInterval(() => void loadSpot(), 120_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const masked = state.tuning.privacy;
  const slots = weatherHorizon === '24h' ? weather.hourly24 : weather.hourly6;
  const clampedWeatherIdx = Math.max(0, Math.min(Math.max(0, slots.length - 1), weatherActiveIdx));
  const activeWeatherSlot = slots[clampedWeatherIdx] ?? {
    label: 'Now',
    temp: weather.temp,
    precipPct: weather.precipPct,
  };
  const weatherSpline = useMemo(() => buildWeatherSpline(slots.map((s) => s.temp)), [slots]);
  const activeWeatherCoord = weatherSpline.coords[clampedWeatherIdx] ?? weatherSpline.coords[0];

  const categories = useMemo(
    () => ['All', ...Array.from(new Set(state.w.map((w) => w.kind)))],
    [state.w],
  );

  const watchById = useMemo(() => new Map(state.w.map((w) => [w.id, w])), [state.w]);

  const visibleFeed = useMemo(() => {
    const byChip =
      selectedChip === 'All'
        ? allStories
        : allStories.filter((story) => story.kind === selectedChip);
    const byMode =
      feedFilter === 'Everything'
        ? byChip
        : byChip.filter((story) => {
            if (feedFilter === 'Alerts only') return story.mode === 'Alert me';
            return story.mode !== 'Board only';
          });
    return byMode.slice(0, state.tuning.mindfulGate ? 4 : 12);
  }, [allStories, selectedChip, feedFilter, state.tuning.mindfulGate]);

  const cycleFeedFilter = (): void => {
    setFeedFilter((prev) =>
      prev === 'Everything' ? 'Daily brief' : prev === 'Daily brief' ? 'Alerts only' : 'Everything',
    );
  };

  const alertsUsed = Math.min(
    state.limit,
    entries.filter((e) => e.watch.mode === 'Alert me').length,
  );

  const renderOrbitRow = (entry: RankedWatchEntry, shelfLabel: string | null): JSX.Element => {
    const isCurrent = focusedEntry?.watch.id === entry.watch.id;
    const rowMasked = isCurtained(entry.watch, masked);
    const rowClass = [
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
        className={rowClass}
        aria-current={isCurrent ? 'true' : undefined}
        data-watch-id={entry.watch.id}
        data-hero={entry.rankItem.isHero ? 'true' : undefined}
        data-tier={entry.rankItem.tier}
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
      <aside className="df-bento-col df-bento-col--left" aria-label="Telemetry and ambient signals">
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
            <button type="button" className="df-kpi-tile df-kpi-tile--btn" onClick={onOpenBrief}>
              <span className="df-kpi-tile__label">
                <span className="df-ws-dot df-ws-dot--warn" aria-hidden="true" />
                In brief
              </span>
              <strong className="df-ws-tabular">{inBriefCount}</strong>
            </button>
            <button
              type="button"
              className="df-kpi-tile df-kpi-tile--btn"
              onClick={() => onNavigate('watches')}
            >
              <span className="df-kpi-tile__label">
                <span className="df-ws-dot df-ws-dot--rose" aria-hidden="true" />
                Filtered
              </span>
              <strong className="df-ws-tabular">{filteredTotal}</strong>
            </button>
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
                Feels {weather.feelsLike}° · {weather.condition}
              </small>
            </div>
            <div className="df-weather-hero-right">
              <span
                className={
                  weather.isLive ? 'df-origin-pill df-origin-pill--live' : 'df-origin-pill'
                }
              >
                {weather.isLive ? 'Live' : 'Sample'}
              </span>
              <fieldset className="df-mini-seg" aria-label="Weather horizon">
                <button
                  type="button"
                  className={
                    weatherHorizon === '6h' ? 'df-mini-seg__btn active' : 'df-mini-seg__btn'
                  }
                  aria-pressed={weatherHorizon === '6h'}
                  onClick={() => {
                    setWeatherHorizon('6h');
                    setWeatherActiveIdx(0);
                  }}
                >
                  6H
                </button>
                <button
                  type="button"
                  className={
                    weatherHorizon === '24h' ? 'df-mini-seg__btn active' : 'df-mini-seg__btn'
                  }
                  aria-pressed={weatherHorizon === '24h'}
                  onClick={() => {
                    setWeatherHorizon('24h');
                    setWeatherActiveIdx(0);
                  }}
                >
                  24H
                </button>
              </fieldset>
            </div>
          </div>

          <div className="df-weather-chart">
            <div className="df-weather-callout df-ws-tabular">
              {activeWeatherSlot.label} · {activeWeatherSlot.temp}
              {weather.unitSymbol} · {activeWeatherSlot.precipPct}% precip
            </div>
            {weatherSpline.coords.length > 1 ? (
              <svg
                className="df-weather-svg"
                viewBox="0 0 240 56"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <defs>
                  <linearGradient id={`${svgIdPrefix}-wx-fill`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="currentColor" stopOpacity="0.28" />
                    <stop offset="100%" stopColor="currentColor" stopOpacity="0.01" />
                  </linearGradient>
                </defs>
                <line
                  x1="10"
                  y1="51"
                  x2="230"
                  y2="51"
                  stroke="currentColor"
                  strokeOpacity="0.14"
                  strokeDasharray="2 3"
                />
                <path d={weatherSpline.areaPath} fill={`url(#${svgIdPrefix}-wx-fill)`} />
                {weatherSpline.coords.map(([cx, cy], idx) => (
                  <line
                    key={`stem-${slots[idx]?.label ?? idx}`}
                    x1={cx.toFixed(1)}
                    y1={cy.toFixed(1)}
                    x2={cx.toFixed(1)}
                    y2="51"
                    stroke="currentColor"
                    strokeOpacity={idx === clampedWeatherIdx ? '0.68' : '0.16'}
                    strokeWidth={idx === clampedWeatherIdx ? '1.5' : '1'}
                  />
                ))}
                <path
                  d={weatherSpline.linePath}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
                {activeWeatherCoord ? (
                  <>
                    <circle
                      cx={activeWeatherCoord[0].toFixed(1)}
                      cy={activeWeatherCoord[1].toFixed(1)}
                      r="6.5"
                      fill="currentColor"
                      opacity="0.24"
                    />
                    <circle
                      cx={activeWeatherCoord[0].toFixed(1)}
                      cy={activeWeatherCoord[1].toFixed(1)}
                      r="3.2"
                      fill="currentColor"
                    />
                  </>
                ) : null}
              </svg>
            ) : null}
          </div>

          <div className="df-weather-slots">
            {slots.map((slot, idx) => {
              const isSelected = idx === clampedWeatherIdx;
              return (
                <button
                  key={slot.label}
                  type="button"
                  className={isSelected ? 'df-weather-slot active' : 'df-weather-slot'}
                  aria-pressed={isSelected}
                  onMouseEnter={() => setWeatherActiveIdx(idx)}
                  onFocus={() => setWeatherActiveIdx(idx)}
                  onClick={() => setWeatherActiveIdx(idx)}
                >
                  <small>{slot.label}</small>
                  <strong className="df-ws-tabular">{slot.temp}°</strong>
                </button>
              );
            })}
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
            <button
              type="button"
              className="df-ws-icon-btn"
              aria-label="Open fintech watch"
              onClick={() => focusWatch('fintech')}
            >
              <Icon name="arrow-up-right" size={14} />
            </button>
          </div>

          {/* Live BTC / ETH / SOL summary tiles */}
          <div className="df-spot-trio">
            {spotTickers.map((t) => {
              const isUp = t.changePct >= 0;
              return (
                <div key={t.asset} className="df-spot-tile">
                  <small className="df-spot-tile__asset">{t.asset}</small>
                  {masked ? (
                    <>
                      <strong
                        className="df-spot-tile__price df-ws-tabular"
                        title="Masked while Privacy Curtain is active"
                      >
                        •••
                      </strong>
                      <span className="df-spot-tile__delta df-bento-muted">Hidden</span>
                    </>
                  ) : (
                    <>
                      <strong className="df-spot-tile__price df-ws-tabular">
                        {formatSpotPrice(t.price)}
                      </strong>
                      <span
                        className={
                          isUp
                            ? 'df-spot-tile__delta df-delta-up df-ws-tabular'
                            : 'df-spot-tile__delta df-delta-down df-ws-tabular'
                        }
                      >
                        {formatSpotDelta(t.changePct)}
                      </span>
                    </>
                  )}
                </div>
              );
            })}
          </div>

          <div className="df-quote-list">
            {REFERENCE_QUOTES.map((q, idx) => {
              const delta = marketRange === '7d' ? q.change7d : q.change24h;
              const isUp = delta.startsWith('+');
              const series = marketRange === '7d' ? q.points7d : q.points24h;
              const spark = buildSparkGeometry(series);
              const gradId = `${svgIdPrefix}-mk-${idx}`;
              return (
                <button
                  key={q.ticker}
                  type="button"
                  className="df-quote-row"
                  onClick={() => focusWatch('fintech')}
                >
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
                    <defs>
                      <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="currentColor" stopOpacity="0.34" />
                        <stop offset="100%" stopColor="currentColor" stopOpacity="0.02" />
                      </linearGradient>
                    </defs>
                    <path d={spark.areaPath} fill={`url(#${gradId})`} />
                    <path
                      d={spark.linePath}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={1.85}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <circle
                      cx={spark.endX.toFixed(1)}
                      cy={spark.endY.toFixed(1)}
                      r="2.2"
                      fill="currentColor"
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
                </button>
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
      <div className="df-bento-col df-bento-col--center">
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

        <section className="df-bento-card df-priority-card" aria-label="Priority updates">
          <div className="df-bento-card__head">
            <div className="df-bento-title-group">
              <h2 className="df-bento-title">Priority updates</h2>
              <span className="df-ws-badge df-ws-tabular">{visibleFeed.length}</span>
            </div>
            <div className="df-bento-head-actions">
              <button
                type="button"
                className="df-bento-pill-btn df-bento-pill-btn--compact"
                onClick={onOpenBrief}
              >
                <Icon name="newspaper" size={13} />
                <span>Daily brief</span>
              </button>
              <button
                type="button"
                className={
                  feedFilter === 'Everything'
                    ? 'df-bento-pill-btn df-bento-pill-btn--compact'
                    : 'df-bento-pill-btn df-bento-pill-btn--compact active'
                }
                aria-pressed={feedFilter !== 'Everything'}
                title="Cycle feed filter: Everything / Daily brief / Alerts only"
                onClick={cycleFeedFilter}
              >
                <Icon name="sliders-horizontal" size={13} />
                <span>{feedFilter === 'Everything' ? 'Filter' : feedFilter}</span>
              </button>
            </div>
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
                const parentWatch = watchById.get(story.parentId);
                const storyMasked = parentWatch ? isCurtained(parentWatch, masked) : false;
                const isAlerted = story.mode === 'Alert me';
                return (
                  <article key={story.id} className="df-feed-item">
                    <div className="df-feed-item__top">
                      <div className="df-feed-item__meta">
                        <span className="df-mini-tag">{story.kind}</span>
                        <span className="df-feed-source">{story.source}</span>
                        <span className="df-bento-muted">{story.age}</span>
                        {isAlerted ? <span className="df-alert-tag">Alerted</span> : null}
                      </div>
                      <div className="df-feed-item__actions">
                        <button
                          type="button"
                          className={
                            saved
                              ? 'df-ws-icon-btn df-ws-icon-btn--xs active'
                              : 'df-ws-icon-btn df-ws-icon-btn--xs'
                          }
                          aria-label={saved ? 'Remove bookmark' : 'Save bookmark'}
                          aria-pressed={saved}
                          onClick={() => toggleBookmark(story)}
                        >
                          <Icon name="bookmark" size={13} />
                        </button>
                        {story.url ? (
                          <a
                            className="df-ws-icon-btn df-ws-icon-btn--xs"
                            href={story.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Read at ${story.source}`}
                          >
                            <Icon name="arrow-up-right" size={13} />
                          </a>
                        ) : null}
                      </div>
                    </div>
                    <div className="df-feed-item__text">
                      {story.url ? (
                        <a
                          className="df-feed-item__link"
                          href={story.url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <h3>
                            <MaskedText text={story.headline} masked={storyMasked} />
                          </h3>
                        </a>
                      ) : (
                        <h3>
                          <MaskedText text={story.headline} masked={storyMasked} />
                        </h3>
                      )}
                      <p>
                        <MaskedText text={story.dek} masked={storyMasked} />
                      </p>
                    </div>
                  </article>
                );
              })
            ) : (
              <p className="df-bento-muted">No updates match this filter.</p>
            )}
          </div>
        </section>
      </div>

      {/* Right Column: Editorial Focused Inspector + Ranked In Orbit Headlines */}
      <div className="df-bento-col df-bento-col--right">
        <FocusedInspectorCard
          entry={focusedEntry}
          curtainOn={masked}
          isBookmarked={isBookmarked}
          onToggleBookmark={toggleBookmark}
        />

        <aside className="df-bento-card df-in-orbit-card" aria-label="In orbit ranked list">
          <div className="df-bento-card__head">
            <h2 className="df-bento-title">In orbit</h2>
            <button type="button" className="df-bento-pill-btn" onClick={onOpenBrief}>
              <span>Daily brief</span>
            </button>
          </div>
          <div className="df-headlines-scroll">
            {orbit.board.map((entry) => renderOrbitRow(entry, null))}
            {orbit.shelf.length > 0 ? (
              <>
                <h3 className="df-orbit-shelf-heading df-ws-tabular">
                  Calm shelf · {orbit.shelf.length}
                </h3>
                {orbit.shelf.map((entry) => renderOrbitRow(entry, shelfLabelFor(entry)))}
              </>
            ) : null}
          </div>
        </aside>
      </div>
    </section>
  );
}
