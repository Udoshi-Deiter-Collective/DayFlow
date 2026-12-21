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
import { motionFreeze, useMotionFrozen } from './motionFreeze';
import { type OrbitNodeSize, placeOrbitNodes, SHELF_RING, splitOrbitEntries } from './orbitLayout';
import './orbit-stage.css';

export interface OrbitStageIslandProps {
  /** On-board entries in engine (salience) order; engine-shelved ones included. */
  readonly entries: readonly RankedWatchEntry[];
  /** User-shelved entries (muted, snoozed, paused, essential-only): the calm-shelf ring (D-16). */
  readonly shelvedEntries?: readonly RankedWatchEntry[];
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

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/** Half the widest satellite pill (48) + half a shelved disc (14) + 2 px air. */
const SAT_CLEAR_X = 64;
/** Half a satellite pill (13) + half a shelved disc (14) + 3 px air. */
const SAT_CLEAR_Y = 30;

const ICON_SIZE: Readonly<Record<OrbitNodeSize, number>> = { xl: 20, lg: 16, md: 14, sm: 12 };

function reducedMotionQuery(): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null;
  return window.matchMedia(REDUCED_MOTION_QUERY);
}

function prefersReducedMotion(): boolean {
  return reducedMotionQuery()?.matches ?? false;
}

/** Freeze reasons that only mean "the user is attending to the stage" (ADR-0014). */
const isAttentionOnly = (reasons: readonly string[]): boolean =>
  reasons.length > 0 && reasons.every((r) => r === 'pointer' || r === 'focus');

const updatesText = (count: number): string => `${count} ${count === 1 ? 'update' : 'updates'}`;

/**
 * Strict imperative 60fps Spatial Orbit island (`useRef` + `useEffect`).
 * Runs the Natural Earth canvas globe + satellite orbital drift outside React's diff cycle,
 * keeping re-renders zero while dragging or rotating and cleaning up RAF cleanly on unmount.
 */
export function OrbitStageIsland({
  entries,
  shelvedEntries,
  focusedId,
  locale,
  satellites,
  stillMotion,
  fullscreen = false,
  onSelectWatch,
  onOpenFocused,
}: OrbitStageIslandProps): JSX.Element {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const satLayerRef = useRef<HTMLDivElement | null>(null);
  const [arranged, setArranged] = useState(false);
  const frozen = useMotionFrozen();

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

      // ADR-0014: ambient yaw and satellite drift hold still while any freeze reason holds.
      const reduced = motionFreeze.isFrozen() || stillRef.current || prefersReducedMotion();
      // The coast after a drag is the user's own gesture settling, not ambient motion: while the
      // only reasons are pointer/focus on the stage it may decay; every other reason stops it.
      const coastAllowed =
        !stillRef.current && !prefersReducedMotion() && isAttentionOnly(motionFreeze.reasons());
      const drag = dragRef.current;

      if (!drag.active) {
        if (reduced && !coastAllowed) {
          drag.vyaw = 0;
          drag.vpitch = 0;
        } else {
          drag.yaw += drag.vyaw * dt + (reduced ? 0 : 0.055 * dt);
          drag.pitch = Math.max(-0.55, Math.min(0.55, drag.pitch + drag.vpitch * dt));
          drag.vyaw *= 0.92;
          drag.vpitch *= 0.92;
        }
      }

      // Exposed for the motion audit (workspace-orbit.a11y.spec.ts); written only on change.
      const yawText = drag.yaw.toFixed(4);
      if (canvas.getAttribute('data-yaw') !== yawText) canvas.setAttribute('data-yaw', yawText);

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
        // Both satellite ellipses stay outside the calm-shelf ring (D-16), whatever the stage
        // size: no pill may cover a shelved node's disc (WCAG 2.5.8).
        const minRx = (rect.width * SHELF_RING.rxPct) / 100 + SAT_CLEAR_X;
        const minRy = (rect.height * SHELF_RING.ryPct) / 100 + SAT_CLEAR_Y;
        const rxOuter = Math.max(minRx, Math.min(rect.width * 0.44, fullscreen ? 365 : 300));
        const ryOuter = Math.max(minRy, Math.min(rect.height * 0.44, fullscreen ? 255 : 204));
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
          const rx = isOuter
            ? rxOuter * (arrangedRef.current ? 1.03 : 1.0)
            : Math.max(minRx, rxOuter * (arrangedRef.current ? 0.79 : 0.77));
          const ry = isOuter
            ? ryOuter * (arrangedRef.current ? 1.03 : 1.0)
            : Math.max(minRy, ryOuter * (arrangedRef.current ? 0.77 : 0.75));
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

  // ADR-0014 freeze sources owned by the stage: pointer or focus within it, reduced motion, a
  // hidden document. Spreads, popovers, the palette, dialogs and the Privacy Curtain set their own
  // reasons where they open. Every reason set here is cleared on unmount.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const query = reducedMotionQuery();
    const syncReduced = (): void => motionFreeze.set('reduced-motion', query?.matches ?? false);
    const syncHidden = (): void => motionFreeze.set('hidden', document.hidden);
    const onPointerEnter = (): void => motionFreeze.set('pointer', true);
    const onPointerLeave = (): void => motionFreeze.set('pointer', false);
    const onFocusIn = (): void => motionFreeze.set('focus', true);
    const onFocusOut = (ev: FocusEvent): void => {
      const next = ev.relatedTarget;
      if (!(next instanceof Node && stage.contains(next))) motionFreeze.set('focus', false);
    };

    syncReduced();
    syncHidden();
    motionFreeze.set('focus', stage.contains(document.activeElement));
    query?.addEventListener('change', syncReduced);
    document.addEventListener('visibilitychange', syncHidden);
    stage.addEventListener('pointerenter', onPointerEnter);
    stage.addEventListener('pointerleave', onPointerLeave);
    stage.addEventListener('focusin', onFocusIn);
    stage.addEventListener('focusout', onFocusOut);

    return () => {
      query?.removeEventListener('change', syncReduced);
      document.removeEventListener('visibilitychange', syncHidden);
      stage.removeEventListener('pointerenter', onPointerEnter);
      stage.removeEventListener('pointerleave', onPointerLeave);
      stage.removeEventListener('focusin', onFocusIn);
      stage.removeEventListener('focusout', onFocusOut);
      for (const reason of ['reduced-motion', 'hidden', 'pointer', 'focus'] as const) {
        motionFreeze.set(reason, false);
      }
    };
  }, []);

  // ADR-0014: Tune → Still motion ("Keep my layout still").
  useEffect(() => {
    motionFreeze.set('keep-still', stillMotion);
    return () => motionFreeze.set('keep-still', false);
  }, [stillMotion]);

  // Engine order in, engine order out (BOARD-02): the board, then the calm shelf (D-16).
  const orbitEntries = useMemo(() => {
    const { board, shelf } = splitOrbitEntries(entries, shelvedEntries);
    return [...board, ...shelf];
  }, [entries, shelvedEntries]);

  const placedNodes = useMemo(
    () =>
      placeOrbitNodes(orbitEntries, { focusedId }).map((node, idx) => ({
        node,
        entry: orbitEntries[idx] as RankedWatchEntry,
        accentClass: NODE_ACCENT_CLASSES[idx % NODE_ACCENT_CLASSES.length] ?? 'df-orb--cat-1',
      })),
    [orbitEntries, focusedId],
  );

  return (
    <div
      ref={stageRef}
      className={fullscreen ? 'df-orbit-stage df-orbit-stage--full' : 'df-orbit-stage'}
      data-motion={frozen ? 'frozen' : 'ambient'}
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

      {/*
        Interactive ranked interest nodes. In the DOM BEFORE the satellites so keyboard and screen
        reader order is salience order first (BOARD-02, Pitfall 6); nodes still paint above the
        satellite pills through z-index (orbit-stage.css), not through DOM order.
      */}
      <fieldset className="df-orbit-nodes" aria-label="Interests in orbit">
        {placedNodes.map(({ node, entry, accentClass }, idx) => {
          const iconName = NODE_ICONS[entry.watch.id] ?? 'radio';
          const name = entry.watch.name;
          const accessibleName = [
            `${idx + 1}. ${name}`,
            node.docked ? 'hero' : null,
            node.docked ? updatesText(entry.stories.length) : null,
            node.dimmed ? `shelved: ${node.shelfLabel}` : null,
          ]
            .filter((part): part is string => part !== null)
            .join(', ');
          const className = [
            'df-orb-node',
            `df-orb--${node.size}`,
            accentClass,
            node.docked ? 'df-orb-node--front' : null,
            node.focused ? 'is-focused' : null,
            node.dimmed ? 'df-orb--dimmed' : null,
          ]
            .filter(Boolean)
            .join(' ');
          return (
            <button
              key={entry.watch.id}
              type="button"
              className={className}
              style={{ left: `${node.leftPct}%`, top: `${node.topPct}%` }}
              data-widget-id={entry.watch.id}
              data-tier={entry.rankItem.tier}
              data-hero={node.docked ? 'true' : 'false'}
              aria-label={accessibleName}
              title={node.dimmed ? `${name} · ${node.shelfLabel}` : undefined}
              aria-current={node.focused ? 'true' : undefined}
              onClick={() => {
                if (node.focused) onOpenFocused?.();
                else onSelectWatch(entry.watch.id);
              }}
            >
              <span className="df-orb-node__disc">
                <Icon name={iconName} size={ICON_SIZE[node.size]} />
              </span>
              <span className="df-orb-node__label">{name}</span>
              {node.docked ? (
                <span className="df-orb-node__meta df-ws-tabular">
                  {updatesText(entry.stories.length)}
                </span>
              ) : null}
            </button>
          );
        })}
      </fieldset>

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
    </div>
  );
}
