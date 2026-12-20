import { type JSX, useEffect, useMemo, useRef, useState } from 'react';
import type { WorkspaceLocale } from '../api/newsApi';
import type { RankedWatchEntry } from '../state/boardStore';
import type { SatelliteLink } from '../state/satellitesStore';
import { Icon, type IconName } from '../ui/Icon';
import {
  basisForLocale,
  loadWorldAtlas,
  paintEarthFrame,
  readEarthPalette,
  rotateBasis,
} from './earthRenderer';
import './orbit-stage.css';

export interface OrbitStageIslandProps {
  readonly entries: readonly RankedWatchEntry[];
  readonly focusedId: string | null;
  readonly locale: WorkspaceLocale;
  readonly satellites: readonly SatelliteLink[];
  readonly stillMotion: boolean;
  readonly fullscreen?: boolean;
  readonly onSelectWatch: (id: string) => void;
  readonly onOpenFocused?: () => void;
}

const NODE_ICONS: Readonly<Record<string, IconName>> = {
  local: 'landmark',
  weather: 'cloud-sun',
  world: 'globe',
  culture: 'music-2',
  fintech: 'wallet',
  social: 'radio',
  tech: 'layers',
  '0': 'music-2',
  '1': 'wallet',
  '2': 'chart-no-axes-combined',
  '3': 'headphones',
  '4': 'rocket',
  solana: 'orbit',
};

const NODE_ACCENT_CLASSES = [
  'df-orb--cat-1',
  'df-orb--cat-2',
  'df-orb--cat-3',
  'df-orb--cat-4',
  'df-orb--cat-5',
  'df-orb--cat-6',
  'df-orb--cat-7',
  'df-orb--cat-8',
] as const;

const SAT_PLANE_TONE: Readonly<Record<SatelliteLink['plane'], string>> = {
  'Social & video': 'df-sat--cat-5',
  'Banking & fintech': 'df-sat--cat-3',
  Feeds: 'df-sat--cat-4',
  'Work & tools': 'df-sat--cat-1',
};

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Strict imperative 60fps Spatial Orbit island (`useRef` + `useEffect`).
 * Runs the Natural Earth canvas globe + satellite orbital drift outside React's diff cycle,
 * keeping re-renders zero while dragging or rotating and cleaning up RAF cleanly on unmount.
 */
export function OrbitStageIsland({
  entries,
  focusedId,
  locale,
  satellites,
  stillMotion,
  fullscreen = false,
  onSelectWatch,
  onOpenFocused,
}: OrbitStageIslandProps): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const satLayerRef = useRef<HTMLDivElement | null>(null);
  const [arranged, setArranged] = useState(false);

  // Imperative refs so parent React updates never restart the RAF loop.
  const localeRef = useRef(locale);
  localeRef.current = locale;
  const stillRef = useRef(stillMotion);
  stillRef.current = stillMotion;
  const arrangedRef = useRef(arranged);
  arrangedRef.current = arranged;
  const satCountRef = useRef(satellites.length);
  satCountRef.current = satellites.length;

  const dragRef = useRef({
    active: false,
    lastX: 0,
    lastY: 0,
    yaw: 0,
    pitch: 0,
    vyaw: 0,
    vpitch: 0,
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let cancelled = false;
    let rafId = 0;
    let atlas: Awaited<ReturnType<typeof loadWorldAtlas>> | null = null;
    let lastTime = performance.now();
    let elapsed = 0;

    void loadWorldAtlas().then((loaded) => {
      if (!cancelled) atlas = loaded;
    });

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(400 * dpr);
    canvas.height = Math.round(400 * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const tick = (now: number): void => {
      if (cancelled) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const reduced = stillRef.current || prefersReducedMotion();
      const drag = dragRef.current;

      if (!drag.active) {
        if (reduced) {
          drag.vyaw = 0;
          drag.vpitch = 0;
        } else {
          drag.yaw += drag.vyaw * dt + 0.055 * dt;
          drag.pitch = Math.max(-0.55, Math.min(0.55, drag.pitch + drag.vpitch * dt));
          drag.vyaw *= 0.92;
          drag.vpitch *= 0.92;
        }
      }

      if (!reduced) elapsed += dt;

      const base = basisForLocale(localeRef.current.latitude, localeRef.current.longitude);
      const rotated = rotateBasis(base, drag.yaw, drag.pitch);
      const palette = readEarthPalette();
      paintEarthFrame(ctx, rotated, atlas, palette, localeRef.current, elapsed * 2.2);

      // Update orbiting satellite link coordinates imperatively on the DOM layer.
      // Distribute across two staggered concentric ellipses so pills stay well-separated
      // and always satisfy WCAG 2.2 AA target-size clearance.
      const satLayer = satLayerRef.current;
      if (satLayer) {
        const pills = satLayer.querySelectorAll<HTMLAnchorElement>('.df-sat-link');
        const count = pills.length;
        const rect = satLayer.getBoundingClientRect();
        const cx = rect.width / 2;
        const cy = rect.height / 2;
        const rxOuter = Math.min(rect.width * 0.44, fullscreen ? 365 : 300);
        const ryOuter = Math.min(rect.height * 0.44, fullscreen ? 255 : 204);
        const useTwoRings = count > 12;
        const outerTotal = useTwoRings ? Math.ceil(count / 2) : count;
        const innerTotal = useTwoRings ? Math.max(1, Math.floor(count / 2)) : 1;

        for (let i = 0; i < count; i += 1) {
          const el = pills[i];
          if (!el) continue;
          const isOuter = !useTwoRings || i % 2 === 0;
          const slotIdx = useTwoRings ? Math.floor(i / 2) : i;
          const ringTotal = isOuter ? outerTotal : innerTotal;
          const ringOffset = isOuter ? 0 : Math.PI / Math.max(1, ringTotal);
          const rx =
            rxOuter *
            (isOuter ? (arrangedRef.current ? 1.03 : 1.0) : arrangedRef.current ? 0.79 : 0.77);
          const ry =
            ryOuter *
            (isOuter ? (arrangedRef.current ? 1.03 : 1.0) : arrangedRef.current ? 0.77 : 0.75);
          const speed = arrangedRef.current || reduced ? 0 : isOuter ? 0.045 : 0.065;
          const baseAngle =
            (slotIdx / Math.max(1, ringTotal)) * Math.PI * 2 - Math.PI / 2 + ringOffset;
          const angle = baseAngle + elapsed * speed;
          const x = cx + Math.cos(angle) * rx;
          const y = cy + Math.sin(angle) * ry;
          el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%)`;
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [fullscreen]);

  // Deterministic placement of ranked interest nodes around the globe (focused node center-front).
  const placedNodes = useMemo(() => {
    const nonFocused = entries.filter((e) => e.watch.id !== focusedId);
    const total = Math.max(1, nonFocused.length);
    return entries.map((entry, idx) => {
      const isFocused = entry.watch.id === focusedId || (!focusedId && idx === 0);
      if (isFocused) {
        return {
          entry,
          isFocused: true,
          leftPct: 50,
          topPct: 50,
          accentClass: NODE_ACCENT_CLASSES[idx % NODE_ACCENT_CLASSES.length] ?? 'df-orb--cat-1',
        };
      }
      const posIdx = nonFocused.indexOf(entry);
      const angle = (posIdx / total) * Math.PI * 2 - Math.PI / 2;
      const radiusX = posIdx % 2 === 0 ? 18 : 11;
      const radiusY = posIdx % 2 === 0 ? 20 : 12;
      return {
        entry,
        isFocused: false,
        leftPct: 50 + Math.cos(angle) * radiusX,
        topPct: 50 + Math.sin(angle) * radiusY,
        accentClass: NODE_ACCENT_CLASSES[idx % NODE_ACCENT_CLASSES.length] ?? 'df-orb--cat-1',
      };
    });
  }, [entries, focusedId]);

  return (
    <div
      className={fullscreen ? 'df-orbit-stage df-orbit-stage--full' : 'df-orbit-stage'}
      onPointerDown={(ev) => {
        if ((ev.target as HTMLElement).closest('button, a')) return;
        dragRef.current.active = true;
        dragRef.current.lastX = ev.clientX;
        dragRef.current.lastY = ev.clientY;
        ev.currentTarget.setPointerCapture?.(ev.pointerId);
      }}
      onPointerMove={(ev) => {
        if (!dragRef.current.active) return;
        const dx = ev.clientX - dragRef.current.lastX;
        const dy = ev.clientY - dragRef.current.lastY;
        dragRef.current.lastX = ev.clientX;
        dragRef.current.lastY = ev.clientY;
        dragRef.current.yaw += dx * 0.008;
        dragRef.current.pitch = Math.max(-0.55, Math.min(0.55, dragRef.current.pitch + dy * 0.006));
        dragRef.current.vyaw = dx * 0.16;
        dragRef.current.vpitch = dy * 0.12;
      }}
      onPointerUp={() => {
        dragRef.current.active = false;
      }}
      onPointerCancel={() => {
        dragRef.current.active = false;
      }}
    >
      {/* ONE unified satellite count pill at top left of the Orbit panel */}
      {satellites.length > 0 ? (
        <button
          type="button"
          className="df-sat-all-pill"
          aria-pressed={arranged}
          onClick={() => setArranged((prev) => !prev)}
        >
          <Icon name="orbit" size={15} />
          <span className="df-ws-tabular">Satellites · {satellites.length}</span>
        </button>
      ) : null}

      {/* Decorative elliptical orbital track SVG */}
      <svg
        className="df-orbit-tracks"
        viewBox="-500 -500 1000 1000"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <ellipse
          cx="0"
          cy="0"
          rx="420"
          ry="340"
          transform="rotate(-12)"
          className="df-orbit-track df-orbit-track--1"
        />
        <ellipse
          cx="0"
          cy="0"
          rx="445"
          ry="365"
          transform="rotate(14)"
          className="df-orbit-track df-orbit-track--2"
        />
        <ellipse
          cx="0"
          cy="0"
          rx="395"
          ry="315"
          transform="rotate(-24)"
          className="df-orbit-track df-orbit-track--3"
        />
      </svg>

      {/* Imperative Natural Earth 3D Canvas */}
      <canvas ref={canvasRef} className="df-orbit-earth-canvas" />

      {/* Orbiting external satellite links */}
      <div ref={satLayerRef} className={arranged ? 'df-sat-layer is-arranged' : 'df-sat-layer'}>
        {satellites.map((site) => (
          <a
            key={site.url}
            href={site.url}
            target="_blank"
            rel="noopener noreferrer"
            className={`df-sat-link ${SAT_PLANE_TONE[site.plane]}`}
            aria-label={`${site.name} · ${site.plane} (opens in new tab)`}
          >
            <span className="df-sat-dot" aria-hidden="true" />
            <span>{site.name}</span>
          </a>
        ))}
      </div>

      {/* Interactive Ranked Interest Nodes */}
      <fieldset className="df-orbit-nodes" aria-label="Interests in orbit">
        {placedNodes.map(({ entry, isFocused, leftPct, topPct, accentClass }) => {
          const iconName = NODE_ICONS[entry.watch.id] ?? 'radio';
          return (
            <button
              key={entry.watch.id}
              type="button"
              className={
                isFocused
                  ? `df-orb-node df-orb-node--front ${accentClass}`
                  : `df-orb-node ${accentClass}`
              }
              style={{ left: `${leftPct.toFixed(1)}%`, top: `${topPct.toFixed(1)}%` }}
              aria-current={isFocused ? 'true' : undefined}
              onClick={() => {
                if (isFocused) onOpenFocused?.();
                else onSelectWatch(entry.watch.id);
              }}
            >
              <span className="df-orb-node__disc">
                <Icon name={iconName} size={isFocused ? 18 : 14} />
              </span>
              <span className="df-orb-node__label">{entry.watch.name}</span>
              {isFocused ? (
                <span className="df-orb-node__meta df-ws-tabular">
                  {entry.stories.length} {entry.stories.length === 1 ? 'update' : 'updates'}
                </span>
              ) : null}
            </button>
          );
        })}
      </fieldset>
    </div>
  );
}
