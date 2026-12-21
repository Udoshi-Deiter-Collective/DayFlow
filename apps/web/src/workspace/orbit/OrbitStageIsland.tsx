import { type JSX, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDispatch } from '../actions/ActionDispatchProvider';
import type { WorkspaceLocale } from '../api/newsApi';
import { HIDDEN_WATCH, isCurtained } from '../privacy/curtain';
import { MaskedText } from '../privacy/MaskedText';
import { type RankedWatchEntry, useBoard } from '../state/boardStore';
import type { SatelliteLink } from '../state/satellitesStore';
import { Icon, type IconName } from '../ui/Icon';
import { useWhyOverlay } from '../why/whyOverlayStore';
import '../why/why.css';
import {
  basisForLocale,
  earthToCam,
  loadWorldAtlas,
  paintEarthFrame,
  readEarthPalette,
  type Vec3,
} from './earthRenderer';
import { motionFreeze, useMotionFrozen } from './motionFreeze';
import {
  isShelvedEntry,
  type OrbitNodeSize,
  shelfLabelFor,
  splitOrbitEntries,
} from './orbitLayout';
import { SatelliteIcon } from './satelliteIcons';
import {
  type CloudDisplayMode,
  createWebglEarthRenderer,
  EARTH_CAM_DIST,
  EARTH_HALF_TAN_AT_ONE,
  type SatelliteCloudSyncInfo,
} from './webglEarthRenderer';
import './orbit-stage.css';

export interface OrbitStageIslandProps {
  readonly entries: readonly RankedWatchEntry[];
  readonly shelvedEntries?: readonly RankedWatchEntry[];
  readonly focusedId: string | null;
  readonly locale: WorkspaceLocale;
  readonly satellites: readonly SatelliteLink[];
  readonly stillMotion: boolean;
  readonly weatherTemp?: string | null;
  readonly fullscreen?: boolean;
  readonly onSelectWatch: (id: string) => void;
  readonly onOpenFocused?: () => void;
}

const MIN_ZOOM = 1.0;
const MAX_ZOOM = 1000.0;
const OVERLAY_FADE_ZOOM = 1.24;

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

const NODE_ACCENT_BY_ID: Readonly<Record<string, string>> = {
  local: 'df-orb--cat-1',
  weather: 'df-orb--cat-4',
  world: 'df-orb--cat-3',
  culture: 'df-orb--cat-5',
  fintech: 'df-orb--cat-7',
  social: 'df-orb--cat-2',
  tech: 'df-orb--cat-6',
  '0': 'df-orb--cat-5',
  '1': 'df-orb--cat-7',
  '2': 'df-orb--cat-3',
  '3': 'df-orb--cat-2',
  '4': 'df-orb--cat-8',
};

const NODE_ACCENT_CLASSES = [
  'df-orb--cat-1',
  'df-orb--cat-5',
  'df-orb--cat-3',
  'df-orb--cat-4',
  'df-orb--cat-6',
  'df-orb--cat-2',
  'df-orb--cat-7',
  'df-orb--cat-8',
] as const;

interface OrbitalPlaneSpec {
  readonly id: SatelliteLink['plane'];
  readonly angleDeg: number;
  readonly tiltDeg: number;
  readonly radius: number;
  readonly period: number;
  readonly phaseDeg: number;
  readonly toneClass: string;
  readonly trackClass: string;
}

const ORBITAL_PLANES: readonly OrbitalPlaneSpec[] = [
  {
    id: 'Social & video',
    angleDeg: -14,
    tiltDeg: 34,
    radius: 0.49,
    period: 92,
    phaseDeg: 10,
    toneClass: 'df-sat--cat-5',
    trackClass: 'df-orbit-track--5',
  },
  {
    id: 'Banking & fintech',
    angleDeg: 28,
    tiltDeg: 31,
    radius: 0.51,
    period: 118,
    phaseDeg: 58,
    toneClass: 'df-sat--cat-3',
    trackClass: 'df-orbit-track--3',
  },
  {
    id: 'Feeds',
    angleDeg: -42,
    tiltDeg: 36,
    radius: 0.48,
    period: 104,
    phaseDeg: 82,
    toneClass: 'df-sat--cat-4',
    trackClass: 'df-orbit-track--4',
  },
  {
    id: 'Work & tools',
    angleDeg: 12,
    tiltDeg: 28,
    radius: 0.5,
    period: 110,
    phaseDeg: 132,
    toneClass: 'df-sat--cat-1',
    trackClass: 'df-orbit-track--1',
  },
];

const PLANE_BY_ID = new Map(ORBITAL_PLANES.map((p) => [p.id, p]));

function projectOrbitalPlane(
  plane: OrbitalPlaneSpec,
  phaseRad: number,
): { x: number; y: number; z: number } {
  const angle = (plane.angleDeg * Math.PI) / 180;
  const tilt = (plane.tiltDeg * Math.PI) / 180;
  const u = plane.radius * Math.cos(phaseRad);
  const v = plane.radius * Math.sin(phaseRad);
  const z = v * Math.sin(tilt);
  const perspective = 1 / (1 - z * 0.28);
  return {
    x: perspective * (u * Math.cos(angle) - v * Math.cos(tilt) * Math.sin(angle)),
    y: perspective * (u * Math.sin(angle) + v * Math.cos(tilt) * Math.cos(angle)),
    z,
  };
}

function buildPlaneTrackPoints(plane: OrbitalPlaneSpec, backHalf: boolean): string {
  const pts: string[] = [];
  for (let i = 0; i <= 72; i += 1) {
    const rad = Math.PI * ((backHalf ? 1 : 0) + i / 72);
    const { x, y } = projectOrbitalPlane(plane, rad);
    pts.push(`${(x * 1120).toFixed(1)},${(y * 960).toFixed(1)}`);
  }
  return pts.join(' ');
}

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

const ICON_SIZE: Readonly<Record<OrbitNodeSize, number>> = { xl: 20, lg: 16, md: 14, sm: 13 };

function reducedMotionQuery(): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null;
  return window.matchMedia(REDUCED_MOTION_QUERY);
}

function prefersReducedMotion(): boolean {
  return reducedMotionQuery()?.matches ?? false;
}

const updatesText = (count: number): string => `${count} ${count === 1 ? 'update' : 'updates'}`;

const sizeForTier = (entry: RankedWatchEntry, docked: boolean, dimmed: boolean): OrbitNodeSize => {
  if (docked) return 'xl';
  if (dimmed) return 'sm';
  switch (entry.rankItem.tier) {
    case 'hero':
      return 'xl';
    case 'primary':
      return 'lg';
    case 'standard':
      return 'md';
    default:
      return 'sm';
  }
};

interface PlacedSat {
  el: HTMLAnchorElement;
  x: number;
  y: number;
  z: number;
  halfW: number;
  halfH: number;
}

interface OrbitBlocker {
  x: number;
  y: number;
  halfW: number;
  halfH: number;
}

function separateSatellites(
  items: PlacedSat[],
  w: number,
  h: number,
  globeHalfR: number,
  nodeBlockers: readonly OrbitBlocker[],
): void {
  const clamp = (val: number, min: number, max: number): number =>
    Math.max(min, Math.min(max, val));
  for (let pass = 0; pass < 64; pass += 1) {
    let maxPush = 0;
    for (let i = 0; i < items.length; i += 1) {
      const p = items[i];
      if (!p) continue;

      // Keep satellites cleanly outside Earth's glowing atmospheric halo with generous breathing room
      const minRx = globeHalfR + p.halfW * 0.92;
      const minRy = Math.min(h / 2 - p.halfH - 8, globeHalfR + p.halfH * 1.0);
      const normDist = Math.hypot(p.x / minRx, p.y / Math.max(40, minRy));
      if (normDist < 1) {
        const ang =
          normDist > 0.001 ? Math.atan2(p.y / Math.max(40, minRy), p.x / minRx) : i * 2.39996;
        p.x = Math.cos(ang) * minRx;
        p.y = Math.sin(ang) * minRy;
        maxPush = Math.max(maxPush, 2);
      }

      // Never overlap any visible LEO interest node disc (WCAG 2.5.8 / 2.4.11)
      for (const b of nodeBlockers) {
        const dx = p.halfW + b.halfW + 10 - Math.abs(p.x - b.x);
        const dy = p.halfH + b.halfH + 10 - Math.abs(p.y - b.y);
        if (dx <= 0 || dy <= 0) continue;
        const ux = p.x - b.x;
        const uy = p.y - b.y;
        const dist = Math.hypot(ux, uy);
        if (dist > 0.01) {
          const push = Math.min(dx, dy) + 1;
          p.x += (ux / dist) * push;
          p.y += (uy / dist) * push;
          maxPush = Math.max(maxPush, push);
        } else {
          p.y -= dy;
          maxPush = Math.max(maxPush, dy);
        }
      }

      // Keep clear of stage walls
      const padX = p.halfW + 6;
      const padY = p.halfH + 6;
      p.x = clamp(p.x, -w / 2 + padX, w / 2 - padX);
      p.y = clamp(p.y, -h / 2 + padY, h / 2 - padY);

      // Keep clear of top-left `Satellites · N` pill, top-right controls & bottom-right zoom HUD
      const topLeftRight = -w / 2 + 150 + p.halfW;
      const topZoneBottom = -h / 2 + 46 + p.halfH;
      if (p.x < topLeftRight && p.y < topZoneBottom) {
        p.y = topZoneBottom;
      }
      const topRightLeft = w / 2 - 120 - p.halfW;
      if (p.x > topRightLeft && p.y < topZoneBottom) {
        p.y = topZoneBottom;
      }
      const bottomRightLeft = w / 2 - 220 - p.halfW;
      const bottomZoneTop = h / 2 - 42 - p.halfH;
      if (p.x > bottomRightLeft && p.y > bottomZoneTop) {
        p.y = bottomZoneTop;
      }

      for (let j = 0; j < i; j += 1) {
        const q = items[j];
        if (!q) continue;
        const dx = p.halfW + q.halfW + 6 - Math.abs(p.x - q.x);
        const dy = p.halfH + q.halfH + 6 - Math.abs(p.y - q.y);
        if (dx <= 0 || dy <= 0) continue;
        if (dx < dy) {
          const shift = ((p.x < q.x ? -1 : 1) * dx) / 2;
          p.x += shift;
          q.x -= shift;
          maxPush = Math.max(maxPush, dx);
        } else {
          const shift = ((p.y < q.y ? -1 : 1) * dy) / 2;
          p.y += shift;
          q.y -= shift;
          maxPush = Math.max(maxPush, dy);
        }
      }
    }
    if (maxPush < 0.3) break;
  }
}

/**
 * Strict imperative 60fps Spatial Orbit island (`useRef` + `useEffect`).
 * Renders a photorealistic 4K NASA Blue Marble + Black Marble WebGL2 satellite globe
 * synced with live global geostationary weather satellite cloud cover (`/api/earth/clouds`),
 * deeply zoomable (1×–14×) by mouse scrollwheel, with automatic 2D Natural Earth fallback.
 */
export function OrbitStageIsland({
  entries,
  shelvedEntries,
  focusedId,
  locale,
  satellites,
  stillMotion,
  weatherTemp = null,
  fullscreen = false,
  onSelectWatch,
}: OrbitStageIslandProps): JSX.Element {
  const dispatch = useDispatch();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const webglCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fallbackCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const satLayerRef = useRef<HTMLElement | null>(null);
  const nodesLayerRef = useRef<HTMLFieldSetElement | null>(null);

  const [arranged, setArranged] = useState(false);
  const [cloudMode, setCloudMode] = useState<CloudDisplayMode>('clear');
  const [cloudSync, setCloudSync] = useState<SatelliteCloudSyncInfo>({
    source: 'loading',
    updatedAt: null,
  });
  const [displayZoom, setDisplayZoom] = useState(1.0);
  const [webglActive, setWebglActive] = useState(false);

  const frozen = useMotionFrozen();
  const why = useWhyOverlay();
  const curtainOn = useBoard().state.tuning.privacy;

  const localeRef = useRef(locale);
  localeRef.current = locale;
  const stillRef = useRef(stillMotion);
  stillRef.current = stillMotion;
  const arrangedRef = useRef(arranged);
  arrangedRef.current = arranged;
  const cloudModeRef = useRef<CloudDisplayMode>(cloudMode);
  cloudModeRef.current = cloudMode;
  const pausedHoverRef = useRef(false);
  const satellitesRef = useRef(satellites);
  satellitesRef.current = satellites;

  const cameraRef = useRef({
    active: false,
    lastX: 0,
    lastY: 0,
    baseLat: locale.latitude,
    baseLon: locale.longitude,
    lonOffsetDeg: 0,
    latOffsetDeg: 0,
    vlonDeg: 0,
    vlatDeg: 0,
    glideActive: false,
    glideTargetLonOffset: 0,
    glideTargetLatOffset: 0,
    zoom: 1.0,
    targetZoom: 1.0,
    lastReportedZoom: 1.0,
  });

  // Engine order in, engine order out (BOARD-02): on-board first, then calm shelf (D-16).
  const orbitEntries = useMemo(() => {
    const { board, shelf } = splitOrbitEntries(entries, shelvedEntries);
    return [...board, ...shelf];
  }, [entries, shelvedEntries]);

  // Stable 3D Earth-fixed Low Earth Orbit (LEO) coordinates for each ranked interest.
  // Preserves exact BoardEnginePort DOM order while anchoring each button onto Earth's 3D shell.
  const leoNodes = useMemo(() => {
    const homeBasis = basisForLocale(locale.latitude, locale.longitude);

    const toEarthFromLocal = (lx: number, ly: number, lz: number): Vec3 => {
      const [u, v, w] = homeBasis;
      const ex = lx * u[0] + ly * u[1] + lz * u[2];
      const ey = lx * v[0] + ly * v[1] + lz * v[2];
      const ez = lx * w[0] + ly * w[1] + lz * w[2];
      const inv = 1 / Math.hypot(ex, ey, ez);
      return [ex * inv, ey * inv, ez * inv];
    };

    const heroIdx = (() => {
      const explicit = orbitEntries.findIndex((e) => e.rankItem.isHero);
      if (explicit >= 0) return explicit;
      const firstBoard = orbitEntries.findIndex((e) => !isShelvedEntry(e));
      return Math.max(0, firstBoard);
    })();

    const onBoardRest: RankedWatchEntry[] = [];
    const onShelf: RankedWatchEntry[] = [];
    orbitEntries.forEach((entry, idx) => {
      if (idx === heroIdx) return;
      if (isShelvedEntry(entry)) onShelf.push(entry);
      else onBoardRest.push(entry);
    });

    // Prioritize Weather & day on the primary ring when it's on the board
    const orderedBoardRest = [...onBoardRest];
    const weatherIdx = orderedBoardRest.findIndex((e) => e.watch.id === 'weather');
    if (weatherIdx > 0) {
      const [wItem] = orderedBoardRest.splice(weatherIdx, 1);
      if (wItem) orderedBoardRest.unshift(wItem);
    }

    const primaryCount = Math.min(5, orderedBoardRest.length);
    const primaryRing = orderedBoardRest.slice(0, primaryCount);
    const innerRing = orderedBoardRest.slice(primaryCount);

    const slotById = new Map<string, { earthVec: Vec3; compact: boolean; accentClass: string }>();

    const heroEntry = orbitEntries[heroIdx];
    if (heroEntry) {
      // Hero docked front-center, slightly below midline (D-03)
      slotById.set(heroEntry.watch.id, {
        earthVec: toEarthFromLocal(0, 0.14, 0.99),
        compact: false,
        accentClass: NODE_ACCENT_BY_ID[heroEntry.watch.id] ?? 'df-orb--cat-1',
      });
    }

    // Primary LEO ring (~44° from sub-locale center — balanced across Earth's curved face)
    const primaryTheta = (44 * Math.PI) / 180;
    const sinP = Math.sin(primaryTheta);
    const cosP = Math.cos(primaryTheta);
    primaryRing.forEach((entry, idx) => {
      const az = (idx / Math.max(1, primaryRing.length)) * Math.PI * 2 - Math.PI / 2;
      slotById.set(entry.watch.id, {
        earthVec: toEarthFromLocal(Math.cos(az) * sinP, Math.sin(az) * sinP, cosP),
        compact: false,
        accentClass:
          NODE_ACCENT_BY_ID[entry.watch.id] ??
          NODE_ACCENT_CLASSES[(idx + 1) % NODE_ACCENT_CLASSES.length] ??
          'df-orb--cat-2',
      });
    });

    // Secondary staggered LEO ring (~27° — keeps extra active interests clear of hero & primary ring)
    const innerTheta = (27 * Math.PI) / 180;
    const sinI = Math.sin(innerTheta);
    const cosI = Math.cos(innerTheta);
    innerRing.forEach((entry, idx) => {
      const span = Math.PI * 1.4;
      const az = -Math.PI / 2 - span / 2 + (span * (idx + 0.5)) / Math.max(1, innerRing.length);
      slotById.set(entry.watch.id, {
        earthVec: toEarthFromLocal(Math.cos(az) * sinI, Math.sin(az) * sinI, cosI),
        compact: true,
        accentClass:
          NODE_ACCENT_BY_ID[entry.watch.id] ??
          NODE_ACCENT_CLASSES[(idx + 4) % NODE_ACCENT_CLASSES.length] ??
          'df-orb--cat-6',
      });
    });

    // Outermost calm-shelf LEO ring (~62° — strictly outside active board rings, inside sat moat)
    const shelfTheta = (62 * Math.PI) / 180;
    const sinS = Math.sin(shelfTheta);
    const cosS = Math.cos(shelfTheta);
    onShelf.forEach((entry, idx) => {
      const step = (Math.PI * 2) / Math.max(1, onShelf.length);
      const az = idx * step - Math.PI / 2 + step * 0.35;
      slotById.set(entry.watch.id, {
        earthVec: toEarthFromLocal(Math.cos(az) * sinS, Math.sin(az) * sinS, cosS),
        compact: true,
        accentClass:
          NODE_ACCENT_BY_ID[entry.watch.id] ??
          NODE_ACCENT_CLASSES[(idx + 3) % NODE_ACCENT_CLASSES.length] ??
          'df-orb--cat-7',
      });
    });

    return orbitEntries.map((entry, idx) => {
      const slot = slotById.get(entry.watch.id) ?? {
        earthVec: toEarthFromLocal(0, 0.14, 0.99),
        compact: false,
        accentClass: 'df-orb--cat-1',
      };
      const docked = idx === heroIdx;
      const dimmed = !docked && isShelvedEntry(entry);
      const isFocused = entry.watch.id === focusedId;
      const size = sizeForTier(entry, docked, dimmed);
      return {
        entry,
        docked,
        dimmed,
        shelfLabel: dimmed ? shelfLabelFor(entry) : undefined,
        isFocused,
        size,
        compact: slot.compact && !isFocused && !docked && !dimmed,
        earthVec: slot.earthVec,
        accentClass: slot.accentClass,
      };
    });
  }, [orbitEntries, focusedId, locale.latitude, locale.longitude]);

  const leoNodesRef = useRef(leoNodes);
  leoNodesRef.current = leoNodes;

  // ADR-0014 freeze sources owned by the stage: pointer/focus within it, reduced motion, hidden doc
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

  useEffect(() => {
    motionFreeze.set('keep-still', stillMotion);
    return () => motionFreeze.set('keep-still', false);
  }, [stillMotion]);

  // Re-center globe cleanly when user switches city in location picker
  useEffect(() => {
    if (
      cameraRef.current.baseLat !== locale.latitude ||
      cameraRef.current.baseLon !== locale.longitude
    ) {
      cameraRef.current.baseLat = locale.latitude;
      cameraRef.current.baseLon = locale.longitude;
      cameraRef.current.lonOffsetDeg = 0;
      cameraRef.current.latOffsetDeg = 0;
      cameraRef.current.vlonDeg = 0;
      cameraRef.current.vlatDeg = 0;
      cameraRef.current.glideActive = false;
    }
  }, [locale.latitude, locale.longitude]);

  const trackGeometries = useMemo(
    () =>
      ORBITAL_PLANES.map((plane) => ({
        id: plane.id,
        trackClass: plane.trackClass,
        back: buildPlaneTrackPoints(plane, true),
        front: buildPlaneTrackPoints(plane, false),
      })),
    [],
  );

  const setZoomTarget = useCallback((nextZoom: number): void => {
    const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoom));
    cameraRef.current.targetZoom = clamped;
    if (clamped <= 1.02) {
      cameraRef.current.vlonDeg = 0;
      cameraRef.current.vlatDeg = 0;
    }
  }, []);

  // Non-passive mouse wheel listener for smooth deep scrollwheel zoom (1× to 14×)
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const handleWheel = (ev: WheelEvent): void => {
      // If already fully zoomed out (1×) and scrolling down, allow natural page scroll
      if (ev.deltaY > 0 && cameraRef.current.targetZoom <= MIN_ZOOM + 0.01) {
        return;
      }
      ev.preventDefault();
      const delta = ev.ctrlKey ? ev.deltaY * 2.4 : ev.deltaY;
      const factor = Math.exp(-delta * 0.0028);
      const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, cameraRef.current.targetZoom * factor));
      cameraRef.current.targetZoom = next < 1.04 ? MIN_ZOOM : next;
    };

    const handleDblClick = (ev: MouseEvent): void => {
      if ((ev.target as HTMLElement).closest('button, a')) return;
      const cur = cameraRef.current.targetZoom;
      setZoomTarget(cur > 40 ? MIN_ZOOM : Math.min(MAX_ZOOM, Math.max(4.5, cur * 3.2)));
    };

    stage.addEventListener('wheel', handleWheel, { passive: false });
    stage.addEventListener('dblclick', handleDblClick);
    return () => {
      stage.removeEventListener('wheel', handleWheel);
      stage.removeEventListener('dblclick', handleDblClick);
    };
  }, [setZoomTarget]);

  useEffect(() => {
    const stage = stageRef.current;
    const glCanvas = webglCanvasRef.current;
    const fbCanvas = fallbackCanvasRef.current;
    if (!stage || !glCanvas || !fbCanvas) return;

    const webgl = createWebglEarthRenderer(glCanvas, (info) => {
      setCloudSync(info);
    });
    const fbCtx = webgl ? null : fbCanvas.getContext('2d');

    let cancelled = false;
    let rafId = 0;
    let atlas: Awaited<ReturnType<typeof loadWorldAtlas>> | null = null;
    let lastTime = performance.now();
    let elapsed = 0;
    let glMarkedReady = false;

    if (!webgl) {
      void loadWorldAtlas().then((loaded) => {
        if (!cancelled) atlas = loaded;
      });
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      fbCanvas.width = Math.round(400 * dpr);
      fbCanvas.height = Math.round(400 * dpr);
      fbCtx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    const syncSize = (): void => {
      if (!webgl) return;
      const rect = stage.getBoundingClientRect();
      const dpr = Math.min(2.5, window.devicePixelRatio || 1);
      webgl.resize(Math.max(240, rect.width), Math.max(240, rect.height), dpr);
    };
    syncSize();

    const resizeObserver = new ResizeObserver(syncSize);
    resizeObserver.observe(stage);

    const tick = (now: number): void => {
      if (cancelled) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const reduced = motionFreeze.isFrozen() || stillRef.current || prefersReducedMotion();
      const cam = cameraRef.current;

      // Smooth exponential zoom damping
      const zoomBlend = 1 - Math.exp(-12 * dt);
      cam.zoom += (cam.targetZoom - cam.zoom) * zoomBlend;
      if (Math.abs(cam.zoom - cam.targetZoom) < 0.004) cam.zoom = cam.targetZoom;

      // Report displayZoom to React only when quantized value changes (keeps re-renders minimal)
      const quantized = cam.zoom >= 10 ? Math.round(cam.zoom) : Math.round(cam.zoom * 10) / 10;
      const threshold = cam.zoom >= 10 ? 1 : 0.1;
      if (Math.abs(quantized - cam.lastReportedZoom) >= threshold) {
        cam.lastReportedZoom = quantized;
        setDisplayZoom(quantized);
      }

      const isZoomedIn = cam.zoom > OVERLAY_FADE_ZOOM;

      if (!cam.active) {
        if (reduced) {
          cam.vlonDeg = 0;
          cam.vlatDeg = 0;
          if (cam.glideActive) {
            cam.lonOffsetDeg = cam.glideTargetLonOffset;
            cam.latOffsetDeg = cam.glideTargetLatOffset;
            cam.glideActive = false;
          }
        } else if (cam.glideActive) {
          const ease = 1 - Math.exp(-7 * dt);
          cam.lonOffsetDeg += (cam.glideTargetLonOffset - cam.lonOffsetDeg) * ease;
          cam.latOffsetDeg += (cam.glideTargetLatOffset - cam.latOffsetDeg) * ease;
          if (
            Math.abs(cam.glideTargetLonOffset - cam.lonOffsetDeg) < 0.15 &&
            Math.abs(cam.glideTargetLatOffset - cam.latOffsetDeg) < 0.15
          ) {
            cam.lonOffsetDeg = cam.glideTargetLonOffset;
            cam.latOffsetDeg = cam.glideTargetLatOffset;
            cam.glideActive = false;
          }
        } else {
          // Keep Earth static unless the user chooses to move it (gentle post-drag coast only)
          cam.lonOffsetDeg += cam.vlonDeg * dt;
          if (cam.lonOffsetDeg > 180) cam.lonOffsetDeg -= 360;
          else if (cam.lonOffsetDeg < -180) cam.lonOffsetDeg += 360;

          const baseLat = localeRef.current.latitude;
          const nextLat = Math.max(
            -82,
            Math.min(82, baseLat + cam.latOffsetDeg + cam.vlatDeg * dt),
          );
          cam.latOffsetDeg = nextLat - baseLat;
          cam.vlonDeg *= 0.88;
          cam.vlatDeg *= 0.88;
          if (Math.abs(cam.vlonDeg) < 0.02) cam.vlonDeg = 0;
          if (Math.abs(cam.vlatDeg) < 0.02) cam.vlatDeg = 0;
        }
      }

      const freezeOrbits =
        reduced || arrangedRef.current || pausedHoverRef.current || cam.active || isZoomedIn;
      if (!freezeOrbits) elapsed += dt;

      const camLat = Math.max(-82, Math.min(82, localeRef.current.latitude + cam.latOffsetDeg));
      const camLon = localeRef.current.longitude + cam.lonOffsetDeg;
      const yawText = cam.lonOffsetDeg.toFixed(4);
      if (fbCanvas.getAttribute('data-yaw') !== yawText) {
        fbCanvas.setAttribute('data-yaw', yawText);
      }
      const rotated = basisForLocale(camLat, camLon);

      if (webgl) {
        if (!glMarkedReady && webgl.isReady()) {
          glMarkedReady = true;
          setWebglActive(true);
        }
        webgl.render({
          basis: rotated,
          zoom: cam.zoom,
          locale: localeRef.current,
          pulse: elapsed * 2.2,
          cloudMode: cloudModeRef.current,
        });
      } else if (fbCtx) {
        const palette = readEarthPalette();
        paintEarthFrame(fbCtx, rotated, atlas, palette, localeRef.current, elapsed * 2.2);
      }

      // Project Low Earth Orbit (LEO) interest buttons onto the 3D globe circumference
      const nodesLayer = nodesLayerRef.current;
      const currentNodes = leoNodesRef.current;
      const nodeBlockers: OrbitBlocker[] = [];
      if (nodesLayer && currentNodes.length > 0 && !isZoomedIn) {
        const btns = nodesLayer.querySelectorAll<HTMLButtonElement>('.df-orb-node');
        const rect = nodesLayer.getBoundingClientRect();
        const w = Math.max(260, rect.width);
        const h = Math.max(260, rect.height);
        const cx = w * 0.5;
        const cy = h * 0.5;
        const minDim = Math.min(w, h);
        const fovTan = EARTH_HALF_TAN_AT_ONE / Math.max(cam.zoom, 1);
        const leoShellR = 1.02;

        interface ProjectedNode {
          btn: HTMLButtonElement;
          x: number;
          y: number;
          half: number;
          docked: boolean;
          isBack: boolean;
          depthScale: number;
          limbFade: number;
        }
        const projected: ProjectedNode[] = [];
        for (let i = 0; i < btns.length; i += 1) {
          const btn = btns[i];
          const item = currentNodes[i];
          if (!btn || !item) continue;
          const [camX, camY, camZ] = earthToCam(item.earthVec, rotated);
          const denom = Math.max(0.25, (EARTH_CAM_DIST - camZ * leoShellR) * fovTan);
          const px = ((camX * leoShellR) / denom) * minDim;
          const py = ((camY * leoShellR) / denom) * minDim;
          const depthScale = 0.9 + 0.1 * Math.max(0, (camZ + 1) * 0.5);
          const isBack = camZ < -0.06;
          const limbFade = isBack ? 0.2 : camZ < 0.14 ? 0.45 + ((camZ + 0.06) / 0.2) * 0.55 : 1;
          const baseHalf = item.docked
            ? 24
            : item.size === 'lg'
              ? 19
              : item.size === 'md'
                ? 17
                : 14;
          projected.push({
            btn,
            x: px,
            y: py,
            half: baseHalf * depthScale,
            docked: item.docked,
            isBack,
            depthScale,
            limbFade,
          });
        }

        // Gentle 2D de-crowding among front-hemisphere LEO nodes so no two discs ever overlap
        const maxOrbitR = minDim * 0.415;
        for (let pass = 0; pass < 16; pass += 1) {
          let moved = false;
          for (let i = 0; i < projected.length; i += 1) {
            const a = projected[i];
            if (!a || a.isBack) continue;
            for (let j = i + 1; j < projected.length; j += 1) {
              const b = projected[j];
              if (!b || b.isBack) continue;
              const dx = b.x - a.x;
              const dy = b.y - a.y;
              const dist = Math.hypot(dx, dy);
              const minDist = a.half + b.half + 9;
              if (dist < minDist) {
                const ux = dist > 0.01 ? dx / dist : Math.cos((i + j) * 1.7);
                const uy = dist > 0.01 ? dy / dist : Math.sin((i + j) * 1.7);
                const overlap = minDist - dist;
                if (a.docked) {
                  b.x += ux * overlap;
                  b.y += uy * overlap;
                } else if (b.docked) {
                  a.x -= ux * overlap;
                  a.y -= uy * overlap;
                } else {
                  a.x -= ux * overlap * 0.5;
                  a.y -= uy * overlap * 0.5;
                  b.x += ux * overlap * 0.5;
                  b.y += uy * overlap * 0.5;
                }
                moved = true;
              }
            }
            if (!a.docked) {
              const r = Math.hypot(a.x, a.y);
              if (r > maxOrbitR) {
                a.x = (a.x / r) * maxOrbitR;
                a.y = (a.y / r) * maxOrbitR;
              }
            }
          }
          if (!moved) break;
        }

        for (const p of projected) {
          p.btn.style.transform = `translate3d(${(cx + p.x).toFixed(1)}px, ${(cy + p.y).toFixed(1)}px, 0) translate(-50%, -50%) scale(${p.depthScale.toFixed(3)})`;
          p.btn.style.opacity = p.limbFade.toFixed(2);
          p.btn.dataset['hemisphere'] = p.isBack ? 'back' : 'front';
          if (!p.isBack) {
            nodeBlockers.push({ x: p.x, y: p.y, halfW: p.half + 2, halfH: p.half + 2 });
          }
        }
      }

      // Update orbiting satellites along 3D tilted planes with collision separation (when at orbital zoom)
      const satLayer = satLayerRef.current;
      const currentSats = satellitesRef.current;
      if (satLayer && currentSats.length > 0 && !isZoomedIn) {
        const pills = satLayer.querySelectorAll<HTMLAnchorElement>('.df-sat-link');
        const rect = satLayer.getBoundingClientRect();
        const w = Math.max(260, rect.width);
        const h = Math.max(260, rect.height);
        const cx = w / 2;
        const cy = h / 2;
        const scaleX = Math.min(w * 0.98, fullscreen ? 960 : 760);
        const scaleY = Math.min(h * 0.98, fullscreen ? 740 : 590);

        const planeGroups = new Map<SatelliteLink['plane'], number[]>();
        for (let i = 0; i < currentSats.length; i += 1) {
          const sat = currentSats[i];
          if (!sat) continue;
          const arr = planeGroups.get(sat.plane) ?? [];
          arr.push(i);
          planeGroups.set(sat.plane, arr);
        }

        const placed: PlacedSat[] = [];
        for (let i = 0; i < pills.length; i += 1) {
          const el = pills[i];
          const sat = currentSats[i];
          if (!el || !sat) continue;
          const plane = PLANE_BY_ID.get(sat.plane) ?? ORBITAL_PLANES[0];
          if (!plane) continue;
          const peers = planeGroups.get(sat.plane) ?? [i];
          const slot = peers.indexOf(i);
          const slotFrac = slot / Math.max(1, peers.length);

          let x = 0;
          let y = 0;
          let z = 0.2;
          if (arrangedRef.current) {
            const angle = (i / Math.max(1, pills.length)) * Math.PI * 2 - Math.PI / 2;
            const ringScale = i % 2 === 0 ? 0.45 : 0.38;
            x = Math.cos(angle) * scaleX * ringScale;
            y = Math.sin(angle) * scaleY * ringScale;
            z = 0.25;
          } else {
            const phase =
              (plane.phaseDeg * Math.PI) / 180 +
              slotFrac * Math.PI * 2 +
              (elapsed / plane.period) * Math.PI * 2;
            const proj = projectOrbitalPlane(plane, phase);
            x = proj.x * scaleX;
            y = proj.y * scaleY;
            z = proj.z;
          }

          const halfW = Math.max(40, el.offsetWidth / 2);
          const halfH = Math.max(16, el.offsetHeight / 2);
          placed.push({ el, x, y, z, halfW, halfH });
        }

        const globeHalfR = Math.min(w * 0.43, h * 0.41);
        separateSatellites(placed, w, h, globeHalfR, nodeBlockers);

        for (const p of placed) {
          p.el.style.transform = `translate3d(${(cx + p.x).toFixed(1)}px, ${(cy + p.y).toFixed(1)}px, 0) translate(-50%, -50%)`;
          p.el.dataset['depth'] = p.z < -0.05 ? 'far' : 'near';
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      webgl?.dispose();
    };
  }, [fullscreen]);

  const isZoomed = displayZoom > OVERLAY_FADE_ZOOM;

  const cycleCloudMode = (): void => {
    setCloudMode((prev) => (prev === 'clear' ? 'live' : prev === 'live' ? 'ir' : 'clear'));
  };

  const cloudLabel =
    cloudMode === 'clear'
      ? 'WX Clear'
      : cloudMode === 'ir'
        ? 'WX Storm IR'
        : cloudSync.source === 'live'
          ? 'Live WX Sat'
          : 'WX Clouds';

  return (
    <div
      ref={stageRef}
      data-motion={frozen ? 'frozen' : 'ambient'}
      className={[
        'df-orbit-stage',
        fullscreen ? 'df-orbit-stage--full' : '',
        isZoomed ? 'is-zoomed' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      onPointerDown={(ev) => {
        if ((ev.target as HTMLElement).closest('button, a')) return;
        cameraRef.current.active = true;
        cameraRef.current.glideActive = false;
        cameraRef.current.lastX = ev.clientX;
        cameraRef.current.lastY = ev.clientY;
        ev.currentTarget.setPointerCapture?.(ev.pointerId);
      }}
      onPointerMove={(ev) => {
        if (!cameraRef.current.active) return;
        const dx = ev.clientX - cameraRef.current.lastX;
        const dy = ev.clientY - cameraRef.current.lastY;
        cameraRef.current.lastX = ev.clientX;
        cameraRef.current.lastY = ev.clientY;
        const stageEl = stageRef.current;
        const minDim = stageEl
          ? Math.max(320, Math.min(stageEl.clientWidth, stageEl.clientHeight))
          : 520;
        // Exact 1:1 grab-Earth pan: drag right moves Earth right, drag down moves Earth down
        const degPerPx = 112 / (minDim * Math.max(1, cameraRef.current.zoom));
        const curLat = Math.max(
          -82,
          Math.min(82, localeRef.current.latitude + cameraRef.current.latOffsetDeg),
        );
        const cosLat = Math.max(0.22, Math.cos((curLat * Math.PI) / 180));
        const dLon = (-dx * degPerPx) / cosLat;
        const dLat = dy * degPerPx;

        cameraRef.current.lonOffsetDeg += dLon;
        if (cameraRef.current.lonOffsetDeg > 180) cameraRef.current.lonOffsetDeg -= 360;
        else if (cameraRef.current.lonOffsetDeg < -180) cameraRef.current.lonOffsetDeg += 360;

        const clampedLat = Math.max(-82, Math.min(82, curLat + dLat));
        cameraRef.current.latOffsetDeg = clampedLat - localeRef.current.latitude;
        cameraRef.current.vlonDeg = dLon * 12;
        cameraRef.current.vlatDeg = dLat * 12;
      }}
      onPointerUp={() => {
        cameraRef.current.active = false;
      }}
      onPointerCancel={() => {
        cameraRef.current.active = false;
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

      {/* Back half of 3D tilted orbital rings (behind globe) */}
      <svg
        className="df-orbit-tracks df-orbit-tracks--back"
        viewBox="-580 -520 1160 1040"
        preserveAspectRatio="xMidYMid meet"
        aria-hidden="true"
      >
        {trackGeometries.map((t) => (
          <polyline
            key={`b-${t.id}`}
            points={t.back}
            className={`df-orbit-track ${t.trackClass}`}
          />
        ))}
      </svg>

      {/* Full-stage Photorealistic WebGL2 Satellite Earth Canvas (1×–400× deep zoom) */}
      <canvas ref={webglCanvasRef} className="df-orbit-earth-webgl" />

      {/* Seamless 2D Natural Earth Canvas Fallback (when WebGL2 unavailable) */}
      <canvas
        ref={fallbackCanvasRef}
        className={webglActive ? 'df-orbit-earth-canvas is-hidden' : 'df-orbit-earth-canvas'}
      />

      {/* Front half of 3D tilted orbital rings (in front of globe) */}
      <svg
        className="df-orbit-tracks df-orbit-tracks--front"
        viewBox="-580 -520 1160 1040"
        preserveAspectRatio="xMidYMid meet"
        aria-hidden="true"
      >
        {trackGeometries.map((t) => (
          <polyline
            key={`f-${t.id}`}
            points={t.front}
            className={`df-orbit-track df-orbit-track--near ${t.trackClass}`}
          />
        ))}
      </svg>

      {/*
        Interactive Ranked Low Earth Orbit (LEO) Interest Nodes — follow Earth's 3D circumference.
        Placed in DOM before satellites so keyboard & screen-reader order is salience order first
        (BOARD-02), while z-index handles visual layering.
      */}
      <fieldset ref={nodesLayerRef} className="df-orbit-nodes" aria-label="Interests in orbit">
        {leoNodes.map(
          ({ entry, docked, dimmed, shelfLabel, isFocused, size, compact, accentClass }, idx) => {
            const iconName = NODE_ICONS[entry.watch.id] ?? 'radio';
            const isWeather = entry.watch.id === 'weather';
            const whyRow = why.state.open ? why.byId.get(entry.watch.id) : undefined;
            const masked = isCurtained(entry.watch, curtainOn);
            const name = masked ? HIDDEN_WATCH : entry.watch.name;
            const showWeatherTemp =
              isWeather && Boolean(weatherTemp) && !docked && !dimmed && !masked;
            const accessibleName = [
              `${idx + 1}. ${showWeatherTemp && weatherTemp ? `${weatherTemp} ` : ''}${name}`,
              docked ? 'hero' : null,
              docked ? updatesText(entry.stories.length) : null,
              dimmed && shelfLabel ? `shelved: ${shelfLabel}` : null,
            ]
              .filter((part): part is string => part !== null)
              .join(', ');
            const className = [
              'df-orb-node',
              `df-orb--${size}`,
              accentClass,
              docked ? 'df-orb-node--front' : null,
              isFocused ? 'is-focused' : null,
              compact ? 'df-orb-node--compact' : null,
              dimmed ? 'df-orb--dimmed' : null,
            ]
              .filter(Boolean)
              .join(' ');
            return (
              <button
                key={entry.watch.id}
                type="button"
                className={className}
                data-widget-id={entry.watch.id}
                data-tier={entry.rankItem.tier}
                data-hero={docked ? 'true' : 'false'}
                data-masked={masked ? 'true' : undefined}
                data-action="widget:open"
                aria-label={accessibleName}
                title={dimmed && shelfLabel ? `${name} · ${shelfLabel}` : undefined}
                aria-current={isFocused ? 'true' : undefined}
                onClick={() => {
                  onSelectWatch(entry.watch.id);
                  dispatch('widget:open', { targetId: entry.watch.id, source: 'button' });
                }}
              >
                {whyRow !== undefined ? (
                  <span className="df-why-badge df-ws-tabular" aria-hidden="true">
                    {whyRow.rank} · {whyRow.badge}
                  </span>
                ) : null}
                <span className="df-orb-node__disc">
                  {showWeatherTemp && weatherTemp ? (
                    <span className="df-orb-node__temp df-ws-tabular" aria-hidden="true">
                      {weatherTemp}
                    </span>
                  ) : (
                    <Icon name={iconName} size={ICON_SIZE[size]} />
                  )}
                </span>
                <span className="df-orb-node__label">
                  <MaskedText text={entry.watch.name} masked={masked} />
                </span>
                {docked ? (
                  <span className="df-orb-node__meta df-ws-tabular">
                    {updatesText(entry.stories.length)}
                  </span>
                ) : null}
              </button>
            );
          },
        )}
      </fieldset>

      {/* Orbiting external satellite links with real crisp icons */}
      <nav
        ref={satLayerRef}
        aria-label="My satellites"
        className={arranged ? 'df-sat-layer is-arranged' : 'df-sat-layer'}
      >
        {satellites.map((site) => {
          const plane = PLANE_BY_ID.get(site.plane) ?? ORBITAL_PLANES[0];
          return (
            <a
              key={site.url}
              href={site.url}
              target="_blank"
              rel="noopener noreferrer"
              className={`df-sat-link ${plane?.toneClass ?? 'df-sat--cat-1'}`}
              aria-label={`${site.name} · ${site.plane} (opens in new tab)`}
              onPointerEnter={() => {
                pausedHoverRef.current = true;
              }}
              onPointerLeave={() => {
                pausedHoverRef.current = false;
              }}
              onFocus={() => {
                pausedHoverRef.current = true;
              }}
              onBlur={() => {
                pausedHoverRef.current = false;
              }}
            >
              <span className="df-sat-icon" aria-hidden="true">
                <SatelliteIcon name={site.name} />
              </span>
              <span className="df-sat-name">{site.name}</span>
            </a>
          );
        })}
      </nav>

      {/* Minimal Live Weather Satellite & Deep Scrollwheel Zoom HUD */}
      <fieldset className="df-earth-hud" aria-label="Satellite Earth controls">
        <button
          type="button"
          className="df-earth-hud__btn"
          aria-pressed={cloudMode !== 'clear'}
          title={
            cloudSync.updatedAt
              ? `Global weather satellite synced ${new Date(cloudSync.updatedAt).toLocaleTimeString()} — click to cycle Live / Storm IR / Clear`
              : 'Cycle Live Weather Satellite / Storm IR / Clear view'
          }
          onClick={cycleCloudMode}
        >
          <span
            className={
              cloudMode === 'clear'
                ? 'df-earth-hud__dot'
                : 'df-earth-hud__dot df-earth-hud__dot--live'
            }
            aria-hidden="true"
          />
          <span>{cloudLabel}</span>
        </button>

        <div className="df-earth-zoom">
          <button
            type="button"
            className="df-earth-zoom__btn"
            aria-label="Zoom out Earth"
            disabled={displayZoom <= MIN_ZOOM + 0.05}
            onClick={() => setZoomTarget(cameraRef.current.targetZoom / 2.1)}
          >
            <span aria-hidden="true">−</span>
          </button>
          <button
            type="button"
            className="df-earth-zoom__readout df-ws-tabular"
            aria-label={
              displayZoom > 1.05
                ? `Earth zoom ${displayZoom >= 10 ? `${Math.round(displayZoom)}×` : `${displayZoom.toFixed(1)}×`} — reset to 1.0×`
                : `Earth zoom ${displayZoom.toFixed(1)}×`
            }
            title="Scroll wheel over globe to zoom (1×–1000×) · Drag to explore · Click to reset"
            onClick={() => setZoomTarget(MIN_ZOOM)}
          >
            {displayZoom >= 10 ? `${Math.round(displayZoom)}×` : `${displayZoom.toFixed(1)}×`}
          </button>
          <button
            type="button"
            className="df-earth-zoom__btn"
            aria-label="Zoom in Earth"
            disabled={displayZoom >= MAX_ZOOM - 1}
            onClick={() => setZoomTarget(cameraRef.current.targetZoom * 2.1)}
          >
            <span aria-hidden="true">+</span>
          </button>
        </div>
      </fieldset>
    </div>
  );
}
