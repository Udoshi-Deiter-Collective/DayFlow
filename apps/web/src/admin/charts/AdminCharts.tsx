/**
 * Custom DayFlow Lumen SVG visualization primitives for the System Administration Console.
 * Zero external charting libraries (ADR-0006 / ADR-0009 compliant: no pie/donut/dual-axis).
 * Uses exclusively --df-* design tokens, tabular numerals, interactive pointer scrubbing,
 * and accessible table twins.
 */

import { type JSX, useId, useState } from 'react';
import type { HeatmapCell } from '../api';

export function formatCompact(value: number): string {
  if (!Number.isFinite(value)) return '0';
  if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (Math.abs(value) >= 10_000) return `${(value / 1_000).toFixed(1)}k`;
  return value.toLocaleString();
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms)) return '0 ms';
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)} s`;
  return `${Math.round(ms)} ms`;
}

export function formatUptime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${s % 60}s`;
}

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const diffSec = Math.round((Date.now() - Date.parse(iso)) / 1000);
  if (!Number.isFinite(diffSec)) return 'Unknown';
  if (diffSec < 10) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

export function formatBucketLabel(iso: string, short = true): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  if (short) {
    const hasHour = d.getUTCHours() !== 0 || d.getUTCMinutes() !== 0;
    return hasHour
      ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  }
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

// ── 1. KPI Sparkline Card ───────────────────────────────────────────────────

export interface KpiSparkCardProps {
  readonly label: string;
  readonly value: string;
  readonly subtext?: string;
  readonly status?: 'good' | 'warning' | 'critical' | 'neutral';
  readonly statusLabel?: string;
  readonly sparkData?: readonly number[];
  readonly colorVar?: string;
  readonly onClick?: () => void;
}

export function KpiSparkCard({
  label,
  value,
  subtext,
  status = 'neutral',
  statusLabel,
  sparkData = [],
  colorVar = 'var(--df-cat-1)',
  onClick,
}: KpiSparkCardProps): JSX.Element {
  const gradId = useId();
  const w = 120;
  const h = 34;
  const hasSpark = sparkData.length >= 2;
  let linePath = '';
  let areaPath = '';

  if (hasSpark) {
    const min = Math.min(...sparkData);
    const max = Math.max(...sparkData);
    const span = max - min || 1;
    const pts = sparkData.map((v, i) => {
      const x = (i / (sparkData.length - 1)) * w;
      const y = h - 3 - ((v - min) / span) * (h - 6);
      return [x, y] as const;
    });
    linePath = pts
      .map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`)
      .join(' ');
    areaPath = `${linePath} L${w},${h} L0,${h} Z`;
  }

  const Tag = onClick ? 'button' : 'article';

  return (
    <Tag
      type={onClick ? 'button' : undefined}
      className={`adm-kpi-card${onClick ? ' adm-kpi-card--clickable' : ''}`}
      onClick={onClick}
    >
      <div className="adm-kpi-card__top">
        <span className="adm-kpi-card__label">{label}</span>
        {statusLabel && (
          <span className={`adm-status-pill adm-status-pill--${status}`}>
            <span className="adm-status-dot" aria-hidden="true" />
            {statusLabel}
          </span>
        )}
      </div>
      <div className="adm-kpi-card__mid">
        <div className="adm-kpi-card__value">{value}</div>
        {hasSpark && (
          <svg
            className="adm-kpi-card__spark"
            viewBox={`0 0 ${w} ${h}`}
            width={w}
            height={h}
            aria-hidden="true"
          >
            <defs>
              <linearGradient id={gradId} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor={colorVar} stopOpacity="0.32" />
                <stop offset="100%" stopColor={colorVar} stopOpacity="0.02" />
              </linearGradient>
            </defs>
            <path d={areaPath} fill={`url(#${gradId})`} />
            <path
              d={linePath}
              fill="none"
              stroke={colorVar}
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}
      </div>
      {subtext && <div className="adm-kpi-card__sub">{subtext}</div>}
    </Tag>
  );
}

// ── 2. Interactive Multi-Series Time-Series SVG Chart ───────────────────────

export interface SeriesConfig {
  readonly id: string;
  readonly label: string;
  readonly color: string;
  readonly values: readonly number[];
  readonly area?: boolean;
  readonly dashed?: boolean;
}

export interface TimeSeriesChartProps {
  readonly title: string;
  readonly subtitle?: string;
  readonly buckets: readonly string[];
  readonly series: readonly SeriesConfig[];
  readonly unit?: string;
  readonly height?: number;
  readonly emptyMessage?: string;
}

export function TimeSeriesChart({
  title,
  subtitle,
  buckets,
  series,
  unit = '',
  height = 230,
  emptyMessage = 'No telemetry recorded in this window yet.',
}: TimeSeriesChartProps): JSX.Element {
  const baseId = useId();
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [showTable, setShowTable] = useState(false);

  const width = 680;
  const pad = { top: 16, right: 18, bottom: 30, left: 48 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;

  const allVals = series.flatMap((s) => s.values);
  const maxVal = Math.max(1, ...allVals);
  const niceMax = maxVal <= 5 ? Math.ceil(maxVal) : Math.ceil(maxVal * 1.15);
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(niceMax * f * 10) / 10);

  const xOf = (i: number) =>
    buckets.length <= 1 ? pad.left + innerW / 2 : pad.left + (i / (buckets.length - 1)) * innerW;
  const yOf = (v: number) => pad.top + innerH - (Math.max(0, v) / niceMax) * innerH;

  const hasData = buckets.length > 0 && series.some((s) => s.values.length > 0);
  const labelStep = Math.max(1, Math.ceil(buckets.length / 6));

  return (
    <section className="adm-panel" aria-label={title}>
      <div className="adm-panel__head">
        <div>
          <h3 className="adm-panel__title">{title}</h3>
          {subtitle && <p className="adm-panel__sub">{subtitle}</p>}
        </div>
        <div className="adm-panel__head-actions">
          <div className="adm-legend">
            {series.map((s) => (
              <span key={s.id} className="adm-legend__item">
                <span className="adm-legend__swatch" style={{ background: s.color }} />
                {s.label}
              </span>
            ))}
          </div>
          <button
            type="button"
            className="df-btn df-btn--outline df-btn--sm"
            onClick={() => setShowTable((prev) => !prev)}
            aria-pressed={showTable}
          >
            {showTable ? 'Chart' : 'Table'}
          </button>
        </div>
      </div>

      {!hasData ? (
        <p className="adm-empty">{emptyMessage}</p>
      ) : showTable ? (
        <div className="adm-table-wrap adm-table-wrap--compact">
          <table className="adm-table">
            <thead>
              <tr>
                <th>Time</th>
                {series.map((s) => (
                  <th key={s.id} className="adm-num">
                    {s.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {buckets.map((b, i) => (
                <tr key={b}>
                  <td>{formatBucketLabel(b, false)}</td>
                  {series.map((s) => (
                    <td key={s.id} className="adm-num">
                      {(s.values[i] ?? 0).toLocaleString()}
                      {unit}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="adm-chart-shell">
          <svg
            className="adm-svg-chart"
            viewBox={`0 0 ${width} ${height}`}
            role="img"
            aria-label={`${title} time series chart`}
            onMouseMove={(ev) => {
              if (buckets.length === 0) return;
              const box = ev.currentTarget.getBoundingClientRect();
              const relX = ((ev.clientX - box.left) / Math.max(1, box.width)) * width;
              const norm = (relX - pad.left) / Math.max(1, innerW);
              const idx = Math.round(norm * (buckets.length - 1));
              setHoverIdx(Math.min(buckets.length - 1, Math.max(0, idx)));
            }}
            onMouseLeave={() => setHoverIdx(null)}
          >
            <defs>
              {series.map((s) => (
                <linearGradient key={s.id} id={`${baseId}-${s.id}`} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor={s.color} stopOpacity="0.28" />
                  <stop offset="100%" stopColor={s.color} stopOpacity="0.01" />
                </linearGradient>
              ))}
            </defs>

            {/* Horizontal gridlines & Y-axis ticks */}
            {yTicks.map((tick) => {
              const y = yOf(tick);
              return (
                <g key={tick}>
                  <line
                    x1={pad.left}
                    x2={width - pad.right}
                    y1={y}
                    y2={y}
                    stroke={tick === 0 ? 'var(--df-chrome-baseline)' : 'var(--df-chrome-gridline)'}
                    strokeOpacity={tick === 0 ? 0.9 : 0.45}
                    strokeDasharray={tick === 0 ? undefined : '3 4'}
                  />
                  <text x={pad.left - 8} y={y + 4} textAnchor="end" className="adm-axis-label">
                    {formatCompact(tick)}
                    {unit}
                  </text>
                </g>
              );
            })}

            {/* X-axis ticks */}
            {buckets.map((b, i) => {
              if (i % labelStep !== 0 && i !== buckets.length - 1) return null;
              return (
                <text
                  key={b}
                  x={xOf(i)}
                  y={height - 8}
                  textAnchor="middle"
                  className="adm-axis-label"
                >
                  {formatBucketLabel(b, true)}
                </text>
              );
            })}

            {/* Series paths */}
            {series.map((s) => {
              const pts = s.values.map((v, i) => [xOf(i), yOf(v)] as const);
              if (pts.length === 0) return null;
              const dLine = pts
                .map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`)
                .join(' ');
              const dArea = `${dLine} L${pts[pts.length - 1]?.[0].toFixed(1)},${(pad.top + innerH).toFixed(1)} L${pts[0]?.[0].toFixed(1)},${(pad.top + innerH).toFixed(1)} Z`;
              return (
                <g key={s.id}>
                  {s.area && <path d={dArea} fill={`url(#${baseId}-${s.id})`} />}
                  <path
                    d={dLine}
                    fill="none"
                    stroke={s.color}
                    strokeWidth="2.2"
                    strokeDasharray={s.dashed ? '5 4' : undefined}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </g>
              );
            })}

            {/* Interactive scrub indicator */}
            {hoverIdx !== null && (
              <g>
                <line
                  x1={xOf(hoverIdx)}
                  x2={xOf(hoverIdx)}
                  y1={pad.top}
                  y2={pad.top + innerH}
                  stroke="var(--df-ui-primary)"
                  strokeWidth="1.2"
                  strokeDasharray="3 3"
                />
                {series.map((s) => (
                  <circle
                    key={s.id}
                    cx={xOf(hoverIdx)}
                    cy={yOf(s.values[hoverIdx] ?? 0)}
                    r="4.5"
                    fill={s.color}
                    stroke="var(--df-ui-surface)"
                    strokeWidth="2"
                  />
                ))}
              </g>
            )}

            {/* Pointer hover handled smoothly at SVG level */}
          </svg>

          {hoverIdx !== null && buckets[hoverIdx] && (
            <div className="adm-scrub-bar" role="status">
              <strong>{formatBucketLabel(buckets[hoverIdx], false)}</strong>
              {series.map((s) => (
                <span key={s.id} className="adm-scrub-bar__item">
                  <span className="adm-legend__swatch" style={{ background: s.color }} />
                  {s.label}:{' '}
                  <b>
                    {(s.values[hoverIdx] ?? 0).toLocaleString()}
                    {unit}
                  </b>
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

// ── 3. Stacked / Grouped Bar Chart ──────────────────────────────────────────

export interface StackedBarChartProps {
  readonly title: string;
  readonly subtitle?: string;
  readonly buckets: readonly string[];
  readonly series: readonly SeriesConfig[];
  readonly height?: number;
}

export function StackedBarChart({
  title,
  subtitle,
  buckets,
  series,
  height = 210,
}: StackedBarChartProps): JSX.Element {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const width = 680;
  const pad = { top: 14, right: 16, bottom: 28, left: 42 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;

  const totals = buckets.map((_, i) =>
    series.reduce((acc, s) => acc + Math.max(0, s.values[i] ?? 0), 0),
  );
  const maxVal = Math.max(1, ...totals);
  const niceMax = Math.ceil(maxVal * 1.15);
  const stepW = innerW / Math.max(1, buckets.length);
  const barW = Math.max(4, Math.min(28, stepW * 0.68));
  const labelStep = Math.max(1, Math.ceil(buckets.length / 6));

  return (
    <section className="adm-panel" aria-label={title}>
      <div className="adm-panel__head">
        <div>
          <h3 className="adm-panel__title">{title}</h3>
          {subtitle && <p className="adm-panel__sub">{subtitle}</p>}
        </div>
        <div className="adm-legend">
          {series.map((s) => (
            <span key={s.id} className="adm-legend__item">
              <span className="adm-legend__swatch" style={{ background: s.color }} />
              {s.label}
            </span>
          ))}
        </div>
      </div>

      {buckets.length === 0 ? (
        <p className="adm-empty">No data recorded yet.</p>
      ) : (
        <div className="adm-chart-shell">
          <svg
            className="adm-svg-chart"
            viewBox={`0 0 ${width} ${height}`}
            role="img"
            aria-label={`${title} bar chart`}
            onMouseMove={(ev) => {
              if (buckets.length === 0) return;
              const box = ev.currentTarget.getBoundingClientRect();
              const relX = ((ev.clientX - box.left) / Math.max(1, box.width)) * width;
              const idx = Math.floor((relX - pad.left) / Math.max(1, stepW));
              setHoverIdx(Math.min(buckets.length - 1, Math.max(0, idx)));
            }}
            onMouseLeave={() => setHoverIdx(null)}
          >
            {[0, 0.5, 1].map((f) => {
              const val = Math.round(niceMax * f);
              const y = pad.top + innerH - f * innerH;
              return (
                <g key={f}>
                  <line
                    x1={pad.left}
                    x2={width - pad.right}
                    y1={y}
                    y2={y}
                    stroke="var(--df-chrome-gridline)"
                    strokeOpacity="0.45"
                    strokeDasharray={f === 0 ? undefined : '3 4'}
                  />
                  <text x={pad.left - 8} y={y + 4} textAnchor="end" className="adm-axis-label">
                    {formatCompact(val)}
                  </text>
                </g>
              );
            })}

            {buckets.map((b, i) => {
              const cx = pad.left + stepW * i + stepW / 2;
              let cursorY = pad.top + innerH;
              return (
                <g key={b}>
                  {series.map((s) => {
                    const val = Math.max(0, s.values[i] ?? 0);
                    const bh = (val / niceMax) * innerH;
                    cursorY -= bh;
                    if (bh <= 0.2) return null;
                    return (
                      <rect
                        key={s.id}
                        x={cx - barW / 2}
                        y={cursorY}
                        width={barW}
                        height={Math.max(1, bh)}
                        rx="2"
                        fill={s.color}
                        opacity={hoverIdx === null || hoverIdx === i ? 0.92 : 0.45}
                      />
                    );
                  })}
                  {(i % labelStep === 0 || i === buckets.length - 1) && (
                    <text x={cx} y={height - 8} textAnchor="middle" className="adm-axis-label">
                      {formatBucketLabel(b, true)}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>

          {hoverIdx !== null && buckets[hoverIdx] && (
            <div className="adm-scrub-bar" role="status">
              <strong>{formatBucketLabel(buckets[hoverIdx], false)}</strong>
              {series.map((s) => (
                <span key={s.id} className="adm-scrub-bar__item">
                  <span className="adm-legend__swatch" style={{ background: s.color }} />
                  {s.label}: <b>{(s.values[hoverIdx] ?? 0).toLocaleString()}</b>
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

// ── 4. 7×24 Activity Heatmap Matrix ─────────────────────────────────────────

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const HOURS_24 = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23,
] as const;
const SEQ_COLORS = [
  'var(--df-ui-surface-container)',
  'var(--df-seq-blue-100)',
  'var(--df-seq-blue-200)',
  'var(--df-seq-blue-300)',
  'var(--df-seq-blue-400)',
  'var(--df-seq-blue-500)',
  'var(--df-seq-blue-600)',
  'var(--df-seq-blue-700)',
] as const;

export function ActivityHeatmap({
  title,
  subtitle,
  cells,
}: {
  readonly title: string;
  readonly subtitle?: string;
  readonly cells: readonly HeatmapCell[];
}): JSX.Element {
  const [active, setActive] = useState<{ day: number; hour: number; count: number } | null>(null);
  const map = new Map<string, number>();
  let max = 0;
  for (const c of cells) {
    map.set(`${c.dayOfWeek}:${c.hour}`, c.count);
    if (c.count > max) max = c.count;
  }

  const colorFor = (count: number): string => {
    if (count <= 0 || max <= 0) return SEQ_COLORS[0];
    const idx = Math.min(
      SEQ_COLORS.length - 1,
      Math.max(1, Math.ceil((count / max) * (SEQ_COLORS.length - 1))),
    );
    return SEQ_COLORS[idx] ?? SEQ_COLORS[1];
  };

  return (
    <section className="adm-panel" aria-label={title}>
      <div className="adm-panel__head">
        <div>
          <h3 className="adm-panel__title">{title}</h3>
          {subtitle && <p className="adm-panel__sub">{subtitle}</p>}
        </div>
        <div className="adm-heatmap-scale" aria-hidden="true">
          <span>Low</span>
          {SEQ_COLORS.map((c) => (
            <span key={c} className="adm-heatmap-scale__chip" style={{ background: c }} />
          ))}
          <span>Peak</span>
        </div>
      </div>

      <div className="adm-heatmap-wrap">
        <svg
          className="adm-svg-chart"
          viewBox="0 0 600 176"
          role="img"
          aria-label="7 by 24 hourly activity heatmap"
          onMouseMove={(ev) => {
            const box = ev.currentTarget.getBoundingClientRect();
            const relX = ((ev.clientX - box.left) / Math.max(1, box.width)) * 600;
            const relY = ((ev.clientY - box.top) / Math.max(1, box.height)) * 176;
            const hr = Math.floor((relX - 42) / 22.8);
            const day = Math.floor((relY - 20) / 20.5);
            if (hr >= 0 && hr < 24 && day >= 0 && day < 7) {
              setActive({ day, hour: hr, count: map.get(`${day}:${hr}`) ?? 0 });
            } else {
              setActive(null);
            }
          }}
          onMouseLeave={() => setActive(null)}
        >
          {[0, 3, 6, 9, 12, 15, 18, 21].map((hr) => (
            <text
              key={hr}
              x={42 + hr * 22.8 + 10}
              y={12}
              textAnchor="middle"
              className="adm-axis-label"
            >
              {String(hr).padStart(2, '0')}h
            </text>
          ))}
          {DAY_LABELS.map((day, dIdx) => (
            <g key={day}>
              <text x={34} y={32 + dIdx * 20.5} textAnchor="end" className="adm-axis-label">
                {day}
              </text>
              {HOURS_24.map((hr) => {
                const count = map.get(`${dIdx}:${hr}`) ?? 0;
                return (
                  <rect
                    key={`${day}-h${hr}`}
                    x={42 + hr * 22.8}
                    y={20 + dIdx * 20.5}
                    width={19}
                    height={16}
                    rx="3"
                    fill={colorFor(count)}
                    stroke={
                      active?.day === dIdx && active?.hour === hr
                        ? 'var(--df-ink-primary)'
                        : 'transparent'
                    }
                    strokeWidth="1.2"
                  />
                );
              })}
            </g>
          ))}
        </svg>
        <div className="adm-scrub-bar adm-scrub-bar--subtle">
          {active ? (
            <span>
              <strong>
                {DAY_LABELS[active.day]} {String(active.hour).padStart(2, '0')}:00–
                {String(active.hour).padStart(2, '0')}:59 UTC
              </strong>{' '}
              · <b>{active.count.toLocaleString()}</b> requests
            </span>
          ) : (
            <span>
              Hover any cell to inspect UTC hourly traffic intensity (peak: {max.toLocaleString()}).
            </span>
          )}
        </div>
      </div>
    </section>
  );
}

// ── 5. Horizontal Ranked Bar List (ADR-0009 Pie/Donut Replacement) ──────────

export interface RankedBarItem {
  readonly id: string;
  readonly label: string;
  readonly value: number;
  readonly valueText?: string;
  readonly meta?: string;
  readonly color?: string;
  readonly onClick?: () => void;
}

const CAT_COLORS = [
  'var(--df-cat-1)',
  'var(--df-cat-2)',
  'var(--df-cat-3)',
  'var(--df-cat-4)',
  'var(--df-cat-5)',
  'var(--df-cat-6)',
  'var(--df-cat-7)',
  'var(--df-cat-8)',
] as const;

export function RankedBarList({
  title,
  subtitle,
  items,
  emptyMessage = 'No records yet.',
}: {
  readonly title: string;
  readonly subtitle?: string;
  readonly items: readonly RankedBarItem[];
  readonly emptyMessage?: string;
}): JSX.Element {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <section className="adm-panel" aria-label={title}>
      <div className="adm-panel__head">
        <div>
          <h3 className="adm-panel__title">{title}</h3>
          {subtitle && <p className="adm-panel__sub">{subtitle}</p>}
        </div>
      </div>
      {items.length === 0 ? (
        <p className="adm-empty">{emptyMessage}</p>
      ) : (
        <ul className="adm-ranked-list">
          {items.map((item, idx) => {
            const pct = Math.min(100, Math.max(2, (item.value / max) * 100));
            const color = item.color ?? CAT_COLORS[idx % CAT_COLORS.length] ?? 'var(--df-cat-1)';
            const content = (
              <>
                <div className="adm-ranked-row__head">
                  <span className="adm-ranked-row__label">{item.label}</span>
                  <span className="adm-ranked-row__val">
                    {item.valueText ?? item.value.toLocaleString()}
                    {item.meta ? (
                      <span className="adm-ranked-row__meta"> · {item.meta}</span>
                    ) : null}
                  </span>
                </div>
                <div className="adm-ranked-row__track" aria-hidden="true">
                  <div
                    className="adm-ranked-row__fill"
                    style={{ width: `${pct}%`, background: color }}
                  />
                </div>
              </>
            );
            return (
              <li key={item.id} className="adm-ranked-row">
                {item.onClick ? (
                  <button type="button" className="adm-ranked-row__btn" onClick={item.onClick}>
                    {content}
                  </button>
                ) : (
                  content
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// ── 6. Horizontal Capacity / Threshold Bullet Gauge ─────────────────────────

export function CapacityGauge({
  label,
  valueText,
  percent,
  subtext,
  warnAt = 75,
  critAt = 90,
}: {
  readonly label: string;
  readonly valueText: string;
  readonly percent: number;
  readonly subtext?: string;
  readonly warnAt?: number;
  readonly critAt?: number;
}): JSX.Element {
  const clamped = Math.min(100, Math.max(0, percent));
  const tone = clamped >= critAt ? 'critical' : clamped >= warnAt ? 'warning' : 'good';
  return (
    <div className="adm-gauge">
      <div className="adm-gauge__head">
        <span className="adm-gauge__label">{label}</span>
        <span className="adm-gauge__val">{valueText}</span>
      </div>
      <div
        className="adm-gauge__track"
        role="progressbar"
        aria-valuenow={Math.round(clamped)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label}
      >
        <div
          className={`adm-gauge__fill adm-gauge__fill--${tone}`}
          style={{ width: `${clamped}%` }}
        />
      </div>
      {subtext && <div className="adm-gauge__sub">{subtext}</div>}
    </div>
  );
}
