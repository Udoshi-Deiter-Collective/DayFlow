import { type JSX, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDispatch } from '../actions/ActionDispatchProvider';
import type { WorkspaceLocale } from '../api/newsApi';
import { showInPanel } from '../board/showInPanel';
import { HIDDEN_WATCH, isCurtained } from '../privacy/curtain';
import { MaskedText } from '../privacy/MaskedText';
import { type RankedWatchEntry, useBoard } from '../state/boardStore';
import type { SatelliteLink } from '../state/satellitesStore';
import { Icon, type IconName } from '../ui/Icon';
import { useWhyOverlay } from '../why/whyOverlayStore';
import '../why/why.css';
import {
  DEFAULT_REGION_ZOOM,
  type EarthCameraPose,
  formatAltitudeKm,
  MAX_EARTH_ZOOM,
  MIN_EARTH_ZOOM,
  projectEarthToScreen,
  solveEarthCamera,
  unprojectScreenToEarth,
} from './earthCamera';
import {
  basisForLocale,
  earthToCam,
  loadWorldAtlas,
  paintEarthFrame,
  readEarthPalette,
  toEarthVector,
  type Vec3,
} from './earthRenderer';
import { MAJOR_METROS } from './majorMetros';
import { motionFreeze, useMotionFrozen } from './motionFreeze';
import {
  isShelvedEntry,
  type OrbitBox,
  type OrbitNodeSize,
  satellitePoint,
  satelliteRings,
  shelfLabelFor,
  splitOrbitEntries,
} from './orbitLayout';
import { SatelliteIcon } from './satelliteIcons';
import {
  type CloudDisplayMode,
  createWebglEarthRenderer,
  type EarthImageryConfig,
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

const LOCAL_PRESET_ZOOM = 16.0;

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

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function wrapDeg(deg: number): number {
  let d = deg;
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return d;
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

/**
 * Generates symmetric halo angles that keep BOTH:
 * - top-center (`-π/2`) clear for the curved glowing horizon & drag zone `(0.5w, 0.36h)`
 * - bottom-center (`+π/2`) clear for the docked Hero node.
 */
function haloArcAngle(
  slot: number,
  total: number,
  topGapRad: number,
  bottomGapRad: number,
): number {
  if (total <= 0) return -Math.PI / 2;
  const leftCount = Math.ceil(total / 2);
  const rightCount = total - leftCount;
  const isLeft = slot < leftCount;

  if (isLeft) {
    const start = -Math.PI / 2 - topGapRad;
    const end = -Math.PI * 1.5 + bottomGapRad;
    const frac = (slot + 0.5) / Math.max(1, leftCount);
    return start + (end - start) * frac;
  }
  const rIdx = slot - leftCount;
  const start = -Math.PI / 2 + topGapRad;
  const end = Math.PI / 2 - bottomGapRad;
  const frac = (rIdx + 0.5) / Math.max(1, rightCount);
  return start + (end - start) * frac;
}

/**
 * Draws screen-space-decluttered warm-yellow global major metro dots (with 1px dark contrast halo
 * against night lights) and a subtle user-home reticle on the shared 2D overlay canvas.
 */
function paintMetroOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  basis: ReturnType<typeof basisForLocale>,
  pose: EarthCameraPose,
  zoom: number,
  locale: WorkspaceLocale,
  showLabels: boolean,
  cleanMap: boolean,
  fullscreen: boolean,
): { readonly homeX: number; readonly homeY: number; readonly homeVisible: boolean } {
  ctx.clearRect(0, 0, width, height);

  const homeVec = toEarthVector(locale.latitude, locale.longitude);
  const homeProj = projectEarthToScreen(homeVec, basis, pose, width, height);

  // Fade global yellow metro pinpoints smoothly out between 10× and 18× zoom
  const metroFade = 1 - smoothstep(10.0, 18.0, zoom);
  if (metroFade > 0.02) {
    const minSep = fullscreen ? (zoom < 2.2 ? 12 : 15) : zoom < 2.2 ? 15 : 18;
    const minSep2 = minSep * minSep;
    const placed: Array<{ x: number; y: number }> = [];
    if (homeProj.visible) {
      placed.push({ x: homeProj.x, y: homeProj.y });
    }

    const coreRadius = zoom < 2.2 ? 1.85 : zoom < 6.0 ? 2.2 : 2.5;
    const haloAlpha = (showLabels ? 0.22 : 0.42) * metroFade;

    for (const metro of MAJOR_METROS) {
      // On compact card at full globe zoom, prioritize Tier 1 megacities for calm legibility
      if (!fullscreen && zoom < 1.8 && metro.tier > 1) continue;

      const proj = projectEarthToScreen(metro.vec, basis, pose, width, height);
      if (!proj.visible) continue;
      if (proj.x < 10 || proj.x > width - 10 || proj.y < 10 || proj.y > height - 10) continue;

      let tooClose = false;
      for (const p of placed) {
        const dx = proj.x - p.x;
        const dy = proj.y - p.y;
        if (dx * dx + dy * dy < minSep2) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;
      placed.push({ x: proj.x, y: proj.y });

      const r = metro.tier === 1 ? coreRadius : coreRadius * 0.82;
      const palette = readEarthPalette();

      // Soft warm glow halo
      if (haloAlpha > 0.04) {
        ctx.globalAlpha = haloAlpha;
        ctx.fillStyle = palette.metroHalo;
        ctx.beginPath();
        ctx.arc(proj.x, proj.y, r + 2.4, 0, Math.PI * 2);
        ctx.fill();
      }

      // 1px dark contrast ring so yellow dots stay crisp over Black Marble city lights
      ctx.globalAlpha = 0.78 * metroFade;
      ctx.fillStyle = palette.metroRing;
      ctx.beginPath();
      ctx.arc(proj.x, proj.y, r + 1.0, 0, Math.PI * 2);
      ctx.fill();

      // Warm amber-yellow core pinpoint
      ctx.globalAlpha = 0.95 * metroFade;
      ctx.fillStyle = palette.metroCore;
      ctx.beginPath();
      ctx.arc(proj.x, proj.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // Subtle personalized Home range ring & city micro-caption around user's location;
  // smoothly fades away as user zooms into metro/street detail (22x–52x) for an unobstructed map.
  const homeMarkerFade = 1 - smoothstep(22.0, 52.0, zoom);
  if (homeProj.visible && zoom >= 1.75 && homeMarkerFade > 0.02) {
    const hx = homeProj.x;
    const hy = homeProj.y;
    const inSafeBox = hx > 44 && hx < width - 44 && hy > 36 && hy < height - 44;

    if (inSafeBox) {
      const palette = readEarthPalette();
      ctx.save();
      ctx.globalAlpha = homeMarkerFade;
      ctx.strokeStyle = palette.homeReticle;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.arc(hx, hy, 18, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Quiet city callout tucked cleanly above the home ring when uncluttered
      if (!cleanMap && locale.name) {
        const label = locale.name;
        ctx.font = '600 10.5px system-ui, -apple-system, sans-serif';
        const metrics = ctx.measureText(label);
        const padX = 6;
        const pillW = metrics.width + padX * 2;
        const pillH = 17;
        const px = hx - pillW * 0.5;
        const py = hy - 36;
        if (py > 12) {
          ctx.fillStyle = palette.homePillFill;
          ctx.strokeStyle = palette.homePillStroke;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.roundRect(px, py, pillW, pillH, 9);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = palette.homePillText;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, hx, py + pillH * 0.5 + 0.5);
        }
      }
      ctx.restore();
    }
  }

  return { homeX: homeProj.x, homeY: homeProj.y, homeVisible: homeProj.visible };
}

/**
 * Strict imperative 60fps Spatial Orbit island (`useRef` + `useEffect`).
 * Opens in a personalized Regional curved-horizon view (~3.8×) centered on the user's location,
 * with Retina dual-LOD Esri satellite imagery, toggleable translucent labels, ~116 global yellow
 * metro dots, live weather satellite/radar, and always-visible zero-overlap interests & satellites.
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
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fallbackCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const satLayerRef = useRef<HTMLElement | null>(null);
  const nodesLayerRef = useRef<HTMLFieldSetElement | null>(null);
  const tetherLocalRef = useRef<SVGPathElement | null>(null);
  const tetherWeatherRef = useRef<SVGPathElement | null>(null);
  const hudRef = useRef<HTMLFieldSetElement | null>(null);
  const mapTriggerRef = useRef<HTMLButtonElement | null>(null);

  const [arranged, setArranged] = useState(false);
  const [cloudMode, setCloudMode] = useState<CloudDisplayMode>('clear');
  const [showLabels, setShowLabels] = useState(false);
  const [cleanMap, setCleanMap] = useState(false);
  const [mapMenuOpen, setMapMenuOpen] = useState(false);
  const [isOffHome, setIsOffHome] = useState(false);
  const [cloudSync, setCloudSync] = useState<SatelliteCloudSyncInfo>({
    source: 'loading',
    updatedAt: null,
  });
  const [imageryAttribution, setImageryAttribution] = useState('Esri World Imagery Clarity');
  const [displayZoom, setDisplayZoom] = useState(DEFAULT_REGION_ZOOM);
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
  const showLabelsRef = useRef(showLabels);
  showLabelsRef.current = showLabels;
  const cleanMapRef = useRef(cleanMap);
  cleanMapRef.current = cleanMap;
  const pausedHoverRef = useRef(false);
  const satellitesRef = useRef(satellites);
  satellitesRef.current = satellites;

  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchDistRef = useRef<number | null>(null);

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
    zoom: DEFAULT_REGION_ZOOM,
    targetZoom: DEFAULT_REGION_ZOOM,
    lastReportedZoom: DEFAULT_REGION_ZOOM,
    lastOffHome: false,
  });

  // Close the floating Map layers popover on Escape or outside click
  useEffect(() => {
    if (!mapMenuOpen) return;
    const onPointerDown = (ev: PointerEvent): void => {
      if (hudRef.current && ev.target instanceof Node && !hudRef.current.contains(ev.target)) {
        setMapMenuOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent): void => {
      if (ev.key === 'Escape') {
        ev.stopPropagation();
        setMapMenuOpen(false);
        mapTriggerRef.current?.focus();
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [mapMenuOpen]);

  // Engine order in, engine order out (BOARD-02): on-board first, then calm shelf (D-16).
  const orbitEntries = useMemo(() => {
    const { board, shelf } = splitOrbitEntries(entries, shelvedEntries);
    return [...board, ...shelf];
  }, [entries, shelvedEntries]);

  // Dual coordinates for every ranked interest:
  // 1) 3D Earth-fixed LEO vectors for full-globe (1×) view
  // 2) Normalized viewport-stabilized perimeter halo coords `(hxNorm, hyNorm)` for Regional/Metro/Street
  // Preserves exact BoardEnginePort DOM order & strict board < shelf ring separation.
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

    const orderedBoardRest = [...onBoardRest];
    const weatherIdx = orderedBoardRest.findIndex((e) => e.watch.id === 'weather');
    if (weatherIdx > 0) {
      const [wItem] = orderedBoardRest.splice(weatherIdx, 1);
      if (wItem) orderedBoardRest.unshift(wItem);
    }

    const primaryCount = Math.min(5, orderedBoardRest.length);
    const primaryRing = orderedBoardRest.slice(0, primaryCount);
    const innerRing = orderedBoardRest.slice(primaryCount);

    interface NodeSlot {
      readonly earthVec: Vec3;
      readonly hxNorm: number;
      readonly hyNorm: number;
      readonly compact: boolean;
      readonly accentClass: string;
    }
    const slotById = new Map<string, NodeSlot>();

    // Hero docked front-center, cleanly below midline (`+0.125h`) leaving user's center location open
    const heroEntry = orbitEntries[heroIdx];
    if (heroEntry) {
      slotById.set(heroEntry.watch.id, {
        earthVec: toEarthFromLocal(0, 0.125, 0.992),
        hxNorm: 0,
        hyNorm: 0.125,
        compact: false,
        accentClass: NODE_ACCENT_BY_ID[heroEntry.watch.id] ?? 'df-orb--cat-1',
      });
    }

    // Primary board halo: open top-center crown (for curved horizon + drag zone) & open bottom Hero dock.
    // On the compact Overview card, keep normalized radii compact so both satellite rings stay strictly
    // inside the stage bounds with zero WCAG 2.5.8 crowding at every orbital phase.
    const primaryRx = fullscreen ? 0.195 : 0.148;
    const primaryRy = fullscreen ? 0.2 : 0.152;
    const innerRx = fullscreen ? 0.14 : 0.108;
    const innerRy = fullscreen ? 0.148 : 0.112;
    const shelfRx = fullscreen ? 0.245 : 0.185;
    const shelfRy = fullscreen ? 0.25 : 0.185;

    const primaryTheta = (27 * Math.PI) / 180;
    const sinP = Math.sin(primaryTheta);
    const cosP = Math.cos(primaryTheta);
    primaryRing.forEach((entry, idx) => {
      const az = haloArcAngle(idx, primaryRing.length, 0.42, 0.72);
      slotById.set(entry.watch.id, {
        earthVec: toEarthFromLocal(Math.cos(az) * sinP, Math.sin(az) * sinP, cosP),
        hxNorm: Math.cos(az) * primaryRx,
        hyNorm: Math.sin(az) * primaryRy,
        compact: false,
        accentClass:
          NODE_ACCENT_BY_ID[entry.watch.id] ??
          NODE_ACCENT_CLASSES[(idx + 1) % NODE_ACCENT_CLASSES.length] ??
          'df-orb--cat-2',
      });
    });

    // Secondary on-board ring: slightly tighter inside primary ring, keeping center beacon open
    const innerTheta = (19 * Math.PI) / 180;
    const sinI = Math.sin(innerTheta);
    const cosI = Math.cos(innerTheta);
    innerRing.forEach((entry, idx) => {
      const az = haloArcAngle(idx, innerRing.length, 0.56, 0.84);
      slotById.set(entry.watch.id, {
        earthVec: toEarthFromLocal(Math.cos(az) * sinI, Math.sin(az) * sinI, cosI),
        hxNorm: Math.cos(az) * innerRx,
        hyNorm: Math.sin(az) * innerRy,
        compact: true,
        accentClass:
          NODE_ACCENT_BY_ID[entry.watch.id] ??
          NODE_ACCENT_CLASSES[(idx + 4) % NODE_ACCENT_CLASSES.length] ??
          'df-orb--cat-6',
      });
    });

    // Calm shelf ring: strictly outermost among interest nodes while leaving ample perimeter space
    // for guaranteed zero-overlap `satelliteRings` on both compact card and fullscreen viewports.
    const shelfTheta = (38 * Math.PI) / 180;
    const sinS = Math.sin(shelfTheta);
    const cosS = Math.cos(shelfTheta);
    onShelf.forEach((entry, idx) => {
      const step = (Math.PI * 2) / Math.max(1, onShelf.length);
      const az = idx * step - Math.PI / 2 + step * 0.38;
      slotById.set(entry.watch.id, {
        earthVec: toEarthFromLocal(Math.cos(az) * sinS, Math.sin(az) * sinS, cosS),
        hxNorm: Math.cos(az) * shelfRx,
        hyNorm: Math.sin(az) * shelfRy,
        compact: true,
        accentClass:
          NODE_ACCENT_BY_ID[entry.watch.id] ??
          NODE_ACCENT_CLASSES[(idx + 3) % NODE_ACCENT_CLASSES.length] ??
          'df-orb--cat-7',
      });
    });

    return orbitEntries.map((entry, idx) => {
      const slot = slotById.get(entry.watch.id) ?? {
        earthVec: toEarthFromLocal(0, 0.135, 0.991),
        hxNorm: 0,
        hyNorm: 0.135,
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
        hxNorm: slot.hxNorm,
        hyNorm: slot.hyNorm,
        accentClass: slot.accentClass,
      };
    });
  }, [orbitEntries, focusedId, locale.latitude, locale.longitude, fullscreen]);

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

  // Smoothly re-center on user's new home city when changed in location picker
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
      cameraRef.current.targetZoom = DEFAULT_REGION_ZOOM;
      if (motionFreeze.isFrozen() || stillRef.current || prefersReducedMotion()) {
        cameraRef.current.zoom = DEFAULT_REGION_ZOOM;
      }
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
    const clamped = clamp(nextZoom, MIN_EARTH_ZOOM, MAX_EARTH_ZOOM);
    cameraRef.current.targetZoom = clamped;
    if (clamped <= 1.02) {
      cameraRef.current.vlonDeg = 0;
      cameraRef.current.vlatDeg = 0;
    }
    if (motionFreeze.isFrozen() || stillRef.current || prefersReducedMotion()) {
      cameraRef.current.zoom = clamped;
    }
  }, []);

  const flyHome = useCallback((targetZoom = DEFAULT_REGION_ZOOM): void => {
    const cam = cameraRef.current;
    cam.vlonDeg = 0;
    cam.vlatDeg = 0;
    cam.targetZoom = clamp(targetZoom, MIN_EARTH_ZOOM, MAX_EARTH_ZOOM);
    if (motionFreeze.isFrozen() || stillRef.current || prefersReducedMotion()) {
      cam.lonOffsetDeg = 0;
      cam.latOffsetDeg = 0;
      cam.zoom = cam.targetZoom;
      cam.glideActive = false;
    } else {
      cam.glideTargetLonOffset = 0;
      cam.glideTargetLatOffset = 0;
      cam.glideActive = true;
    }
  }, []);

  // Non-passive wheel listener with cursor-anchored zoom (iterative oblique solver)
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const handleWheel = (ev: WheelEvent): void => {
      if (ev.deltaY > 0 && cameraRef.current.targetZoom <= MIN_EARTH_ZOOM + 0.01) {
        return;
      }
      ev.preventDefault();
      const cam = cameraRef.current;
      const delta = ev.ctrlKey ? ev.deltaY * 2.4 : ev.deltaY;
      const factor = Math.exp(-delta * 0.0028);
      const prevZoom = cam.targetZoom;
      const nextRaw = clamp(prevZoom * factor, MIN_EARTH_ZOOM, MAX_EARTH_ZOOM);
      const nextZoom = nextRaw < 1.04 ? MIN_EARTH_ZOOM : nextRaw;

      // Anchor zoom to cursor Earth point when clearly inside the globe (not sky/grazing limb)
      const rect = stage.getBoundingClientRect();
      const ptrX = ev.clientX - rect.left;
      const ptrY = ev.clientY - rect.top;
      const curLat = clamp(localeRef.current.latitude + cam.latOffsetDeg, -82, 82);
      const curLon = localeRef.current.longitude + cam.lonOffsetDeg;
      const curPose = solveEarthCamera(cam.zoom, rect.width, rect.height);
      const anchor =
        nextZoom >= 2.0
          ? unprojectScreenToEarth(
              ptrX,
              ptrY,
              basisForLocale(curLat, curLon),
              curPose,
              rect.width,
              rect.height,
            )
          : null;

      cam.targetZoom = nextZoom;
      cam.glideActive = false;

      if (anchor && anchor.cosIncidence > 0.42) {
        const nextPose = solveEarthCamera(nextZoom, rect.width, rect.height);
        let estLat = curLat;
        let estLon = curLon;
        // 3 damped iterations hold the surface anchor cleanly even through the oblique-to-nadir curve
        for (let iter = 0; iter < 3; iter += 1) {
          const hitAtNext = unprojectScreenToEarth(
            ptrX,
            ptrY,
            basisForLocale(estLat, estLon),
            nextPose,
            rect.width,
            rect.height,
          );
          if (!hitAtNext || hitAtNext.cosIncidence < 0.35) break;
          const dLat = clamp(anchor.latDeg - hitAtNext.latDeg, -18, 18);
          const dLon = clamp(wrapDeg(anchor.lonDeg - hitAtNext.lonDeg), -28, 28);
          estLat = clamp(estLat + dLat * 0.85, -82, 82);
          estLon = estLon + dLon * 0.85;
        }
        cam.latOffsetDeg = clamp(estLat, -82, 82) - localeRef.current.latitude;
        cam.lonOffsetDeg = wrapDeg(estLon - localeRef.current.longitude);
      }

      if (motionFreeze.isFrozen() || stillRef.current || prefersReducedMotion()) {
        cam.zoom = nextZoom;
      }
    };

    const handleDblClick = (ev: MouseEvent): void => {
      if ((ev.target as HTMLElement).closest('button, a')) return;
      const cur = cameraRef.current.targetZoom;
      if (cur > 40) {
        flyHome(DEFAULT_REGION_ZOOM);
      } else {
        setZoomTarget(Math.min(MAX_EARTH_ZOOM, Math.max(LOCAL_PRESET_ZOOM, cur * 2.8)));
      }
    };

    stage.addEventListener('wheel', handleWheel, { passive: false });
    stage.addEventListener('dblclick', handleDblClick);
    return () => {
      stage.removeEventListener('wheel', handleWheel);
      stage.removeEventListener('dblclick', handleDblClick);
    };
  }, [flyHome, setZoomTarget]);

  useEffect(() => {
    const stage = stageRef.current;
    const glCanvas = webglCanvasRef.current;
    const ovCanvas = overlayCanvasRef.current;
    const fbCanvas = fallbackCanvasRef.current;
    if (!stage || !glCanvas || !ovCanvas || !fbCanvas) return;

    const webgl = createWebglEarthRenderer(
      glCanvas,
      (info) => {
        setCloudSync(info);
      },
      (cfg: EarthImageryConfig) => {
        setImageryAttribution(cfg.attribution);
      },
    );
    const ovCtx = ovCanvas.getContext('2d');
    const fbCtx = webgl ? null : fbCanvas.getContext('2d');

    let cancelled = false;
    let rafId = 0;
    let atlas: Awaited<ReturnType<typeof loadWorldAtlas>> | null = null;
    let lastTime = performance.now();
    let elapsed = 0;
    let glMarkedReady = false;
    let stageCssW = 600;
    let stageCssH = 400;
    let stageDpr = 1;
    let lastOverlayKey = '';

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
      const rect = stage.getBoundingClientRect();
      stageCssW = Math.max(240, rect.width);
      stageCssH = Math.max(240, rect.height);
      stageDpr = Math.min(2.5, window.devicePixelRatio || 1);

      webgl?.resize(stageCssW, stageCssH, stageDpr);

      const ow = Math.max(1, Math.round(stageCssW * stageDpr));
      const oh = Math.max(1, Math.round(stageCssH * stageDpr));
      if (ovCanvas.width !== ow || ovCanvas.height !== oh) {
        ovCanvas.width = ow;
        ovCanvas.height = oh;
      }
      ovCtx?.setTransform(stageDpr, 0, 0, stageDpr, 0, 0);
      lastOverlayKey = '';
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

      // Smooth exponential zoom damping (instant settle under reduced motion)
      if (reduced) {
        cam.zoom = cam.targetZoom;
      } else {
        const zoomBlend = 1 - Math.exp(-12 * dt);
        cam.zoom += (cam.targetZoom - cam.zoom) * zoomBlend;
        if (Math.abs(cam.zoom - cam.targetZoom) < 0.004) cam.zoom = cam.targetZoom;
      }

      const quantized = cam.zoom >= 10 ? Math.round(cam.zoom) : Math.round(cam.zoom * 10) / 10;
      const threshold = cam.zoom >= 10 ? 1 : 0.1;
      if (Math.abs(quantized - cam.lastReportedZoom) >= threshold) {
        cam.lastReportedZoom = quantized;
        setDisplayZoom(quantized);
      }

      const offHomeNow =
        Math.hypot(cam.lonOffsetDeg, cam.latOffsetDeg) > 0.4 ||
        Math.abs(cam.zoom - DEFAULT_REGION_ZOOM) > 0.35;
      if (offHomeNow !== cam.lastOffHome) {
        cam.lastOffHome = offHomeNow;
        setIsOffHome(offHomeNow);
      }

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
            Math.abs(cam.glideTargetLonOffset - cam.lonOffsetDeg) < 0.12 &&
            Math.abs(cam.glideTargetLatOffset - cam.latOffsetDeg) < 0.12
          ) {
            cam.lonOffsetDeg = cam.glideTargetLonOffset;
            cam.latOffsetDeg = cam.glideTargetLatOffset;
            cam.glideActive = false;
          }
        } else {
          cam.lonOffsetDeg = wrapDeg(cam.lonOffsetDeg + cam.vlonDeg * dt);
          const baseLat = localeRef.current.latitude;
          const nextLat = clamp(baseLat + cam.latOffsetDeg + cam.vlatDeg * dt, -82, 82);
          cam.latOffsetDeg = nextLat - baseLat;
          cam.vlonDeg *= 0.88;
          cam.vlatDeg *= 0.88;
          if (Math.abs(cam.vlonDeg) < 0.02) cam.vlonDeg = 0;
          if (Math.abs(cam.vlatDeg) < 0.02) cam.vlatDeg = 0;
        }
      }

      // Orbits stay alive at every zoom level! Frozen only by ADR-0014 sources, arrange, hover, or drag.
      const freezeOrbits = reduced || arrangedRef.current || pausedHoverRef.current || cam.active;
      if (!freezeOrbits) elapsed += dt;

      const camLat = clamp(localeRef.current.latitude + cam.latOffsetDeg, -82, 82);
      const camLon = localeRef.current.longitude + cam.lonOffsetDeg;
      const yawText = cam.lonOffsetDeg.toFixed(4);
      if (fbCanvas.getAttribute('data-yaw') !== yawText) {
        fbCanvas.setAttribute('data-yaw', yawText);
      }
      const rotated = basisForLocale(camLat, camLon);
      const pose = solveEarthCamera(cam.zoom, stageCssW, stageCssH);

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
          showLabels: showLabelsRef.current,
          frozen: reduced && !cam.active,
          pose,
        });
      } else if (fbCtx) {
        const palette = readEarthPalette();
        paintEarthFrame(fbCtx, rotated, atlas, palette, localeRef.current, elapsed * 2.2);
      }

      // Shared 2D overlay: decluttered warm-yellow global major metros + home range reticle
      let homeScreen = { homeX: stageCssW * 0.5, homeY: stageCssH * 0.48, homeVisible: false };
      if (ovCtx) {
        const ovKey = `${camLat.toFixed(4)}|${camLon.toFixed(4)}|${cam.zoom.toFixed(3)}|${showLabelsRef.current ? 1 : 0}|${cleanMapRef.current ? 1 : 0}|${localeRef.current.name}|${stageCssW.toFixed(0)}x${stageCssH.toFixed(0)}`;
        if (ovKey !== lastOverlayKey) {
          lastOverlayKey = ovKey;
          homeScreen = paintMetroOverlay(
            ovCtx,
            stageCssW,
            stageCssH,
            rotated,
            pose,
            cam.zoom,
            localeRef.current,
            showLabelsRef.current,
            cleanMapRef.current,
            fullscreen,
          );
        } else {
          const homeProj = projectEarthToScreen(
            toEarthVector(localeRef.current.latitude, localeRef.current.longitude),
            rotated,
            pose,
            stageCssW,
            stageCssH,
          );
          homeScreen = {
            homeX: homeProj.x,
            homeY: homeProj.y,
            homeVisible: homeProj.visible,
          };
        }
      }

      // Zoom-invariant Interest Node choreography:
      // Smoothly blends between 3D Earth-wrapped LEO (at 1.0×) and viewport-stabilized perimeter
      // halo (at >= 1.9×, including default Regional 3.8× through 1000×) so nodes NEVER disappear.
      const nodesLayer = nodesLayerRef.current;
      const currentNodes = leoNodesRef.current;
      const nodeBoxes: OrbitBox[] = [];
      let localNodePos: { x: number; y: number; r: number } | null = null;
      let weatherNodePos: { x: number; y: number; r: number } | null = null;
      let heroNodePos: { x: number; y: number; r: number } | null = null;

      if (nodesLayer && currentNodes.length > 0) {
        const btns = nodesLayer.querySelectorAll<HTMLButtonElement>('.df-orb-node');
        const rect = nodesLayer.getBoundingClientRect();
        const w = Math.max(260, rect.width);
        const h = Math.max(260, rect.height);
        const cx = w * 0.5;
        const cy = h * 0.5;
        const haloT = smoothstep(1.05, 1.95, cam.zoom);

        interface ProjectedNode {
          btn: HTMLButtonElement;
          id: string;
          x: number;
          y: number;
          half: number;
          docked: boolean;
          dimmed: boolean;
          isBack: boolean;
          depthScale: number;
          limbFade: number;
        }
        const projected: ProjectedNode[] = [];

        for (let i = 0; i < btns.length; i += 1) {
          const btn = btns[i];
          const item = currentNodes[i];
          if (!btn || !item) continue;

          // 1) Viewport-stabilized halo coordinates (used at Regional / Metro / Street zooms)
          const hx = item.hxNorm * w;
          const hy = item.hyNorm * h;

          // 2) Full-globe 3D LEO coordinates (blended in only near 1.0× full planet view)
          let gx = hx;
          let gy = hy;
          let isBack = false;
          let depthScale = 1;
          let limbFade = 1;

          if (haloT < 0.999) {
            const [camX, camY, camZ] = earthToCam(item.earthVec, rotated);
            const leoShellR = 1.02;
            const globePose = solveEarthCamera(1.0, w, h);
            const denom = Math.max(
              0.25,
              (globePose.radiusFromCenter - camZ * leoShellR) * globePose.fovTan,
            );
            const minDim = Math.min(w, h);
            gx = ((camX * leoShellR) / denom) * minDim;
            gy = ((camY * leoShellR) / denom) * minDim;
            depthScale = 1 - (1 - haloT) * (0.05 * (1 - Math.max(0, (camZ + 1) * 0.5)));
            const globeBack = camZ < -0.06;
            isBack = globeBack && haloT < 0.35;
            const globeFade = globeBack
              ? 0.2
              : camZ < 0.14
                ? 0.45 + ((camZ + 0.06) / 0.2) * 0.55
                : 1;
            limbFade = globeFade + (1 - globeFade) * haloT;
          }

          const px = gx + (hx - gx) * haloT;
          const py = gy + (hy - gy) * haloT;
          const baseHalf = item.docked
            ? 24
            : item.size === 'lg'
              ? 19
              : item.size === 'md'
                ? 17
                : 14;

          projected.push({
            btn,
            id: item.entry.watch.id,
            x: px,
            y: py,
            half: baseHalf * depthScale,
            docked: item.docked,
            dimmed: item.dimmed,
            isBack,
            depthScale,
            limbFade,
          });
        }

        // Strict normalized-band clamp preserving `min(shelfRadius) > max(boardRadius)`
        // and keeping calm-shelf nodes well inside satellite ring clearance bounds.
        const boardMaxNorm = fullscreen ? 0.21 : 0.16;
        const shelfMinNorm = fullscreen ? 0.236 : 0.178;
        const shelfMaxNorm = fullscreen ? 0.256 : 0.196;
        const clampBands = (): void => {
          for (const a of projected) {
            if (!a || a.isBack || a.docked) continue;
            const nx = a.x / w;
            const ny = a.y / h;
            const nr = Math.hypot(nx, ny);
            if (nr < 1e-4) continue;
            if (a.dimmed) {
              if (nr < shelfMinNorm) {
                const s = shelfMinNorm / nr;
                a.x *= s;
                a.y *= s;
              } else if (nr > shelfMaxNorm) {
                const s = shelfMaxNorm / nr;
                a.x *= s;
                a.y *= s;
              }
            } else if (nr > boardMaxNorm) {
              const s = boardMaxNorm / nr;
              a.x *= s;
              a.y *= s;
            }
          }
        };

        for (let pass = 0; pass < 24; pass += 1) {
          clampBands();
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
              const minDist = a.half + b.half + 8;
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
          }
          if (!moved) break;
        }
        clampBands();

        for (const p of projected) {
          const sx = cx + p.x;
          const sy = cy + p.y;
          p.btn.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%) scale(${p.depthScale.toFixed(3)})`;
          p.btn.style.opacity = p.limbFade.toFixed(2);
          p.btn.setAttribute('data-hemisphere', p.isBack ? 'back' : 'front');
          nodeBoxes.push({ cx: p.x, cy: p.y, halfWidth: p.half, halfHeight: p.half });
          if (p.docked) heroNodePos = { x: sx, y: sy, r: p.half };
          if (p.id === 'local' && !p.isBack) localNodePos = { x: sx, y: sy, r: p.half };
          if (p.id === 'weather' && !p.isBack) weatherNodePos = { x: sx, y: sy, r: p.half };
        }
      }

      // Subtle hairline spatial tethers from Home beacon to `Around town` & `Weather`
      const tetherFade = 1 - smoothstep(22.0, 52.0, cam.zoom);
      const updateTether = (
        pathEl: SVGPathElement | null,
        target: { x: number; y: number; r: number } | null,
      ): void => {
        if (!pathEl) return;
        const showTether =
          !cleanMapRef.current &&
          cam.zoom >= 1.8 &&
          tetherFade > 0.02 &&
          homeScreen.homeVisible &&
          target !== null &&
          homeScreen.homeX > 24 &&
          homeScreen.homeX < stageCssW - 24 &&
          homeScreen.homeY > 24 &&
          homeScreen.homeY < stageCssH - 24;
        if (!showTether || !target) {
          pathEl.setAttribute('d', '');
          return;
        }
        pathEl.style.opacity = ((fullscreen ? 0.36 : 0.28) * tetherFade).toFixed(3);
        const dx = target.x - homeScreen.homeX;
        const dy = target.y - homeScreen.homeY;
        const dist = Math.hypot(dx, dy);
        if (dist < target.r + 22) {
          pathEl.setAttribute('d', '');
          return;
        }
        // Omit tether if it crosses directly over the docked Hero disc (unless targeting Hero itself)
        if (
          heroNodePos &&
          (Math.abs(target.x - heroNodePos.x) > 2 || Math.abs(target.y - heroNodePos.y) > 2)
        ) {
          const tProj = clamp(
            ((heroNodePos.x - homeScreen.homeX) * dx + (heroNodePos.y - homeScreen.homeY) * dy) /
              (dist * dist),
            0,
            1,
          );
          const nearX = homeScreen.homeX + dx * tProj;
          const nearY = homeScreen.homeY + dy * tProj;
          if (Math.hypot(nearX - heroNodePos.x, nearY - heroNodePos.y) < heroNodePos.r + 6) {
            pathEl.setAttribute('d', '');
            return;
          }
        }
        const ux = dx / dist;
        const uy = dy / dist;
        const x1 = homeScreen.homeX + ux * 16;
        const y1 = homeScreen.homeY + uy * 16;
        const x2 = target.x - ux * (target.r + 6);
        const y2 = target.y - uy * (target.r + 6);
        // Gentle outward quadratic bow so the hairline feels orbital, not rigid
        const mx = (x1 + x2) * 0.5 - uy * Math.min(18, dist * 0.1);
        const my = (y1 + y2) * 0.5 + ux * Math.min(18, dist * 0.1);
        pathEl.setAttribute(
          'd',
          `M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`,
        );
      };
      updateTether(tetherLocalRef.current, localNodePos);
      updateTether(tetherWeatherRef.current, weatherNodePos);

      // Orbiting satellites on guaranteed zero-overlap concentric ellipses at ALL zoom levels
      const satLayer = satLayerRef.current;
      const currentSats = satellitesRef.current;
      if (satLayer && currentSats.length > 0) {
        const pills = satLayer.querySelectorAll<HTMLAnchorElement>('.df-sat-link');
        const rect = satLayer.getBoundingClientRect();
        const cx = rect.width / 2;
        const cy = rect.height / 2;

        let pillHalfWidth = 0;
        let pillHalfHeight = 0;
        for (const pill of pills) {
          pillHalfWidth = Math.max(pillHalfWidth, pill.offsetWidth / 2);
          pillHalfHeight = Math.max(pillHalfHeight, pill.offsetHeight / 2);
        }

        const rings = satelliteRings({
          stage: { width: rect.width, height: rect.height },
          nodes: nodeBoxes,
          pill: { halfWidth: pillHalfWidth, halfHeight: pillHalfHeight },
          count: pills.length,
          fullscreen,
          arranged: arrangedRef.current,
        });
        // Arranged or reduced motion: pills never drift apart again, so park them evenly spaced.
        const moving = !arrangedRef.current && !prefersReducedMotion();
        pills.forEach((el, i) => {
          const pt = satellitePoint(i, pills.length, elapsed, rings, moving);
          el.style.transform = `translate3d(${(cx + pt.x).toFixed(1)}px, ${(cy + pt.y).toFixed(1)}px, 0) translate(-50%, -50%)`;
          el.setAttribute('data-depth', pt.y < 0 ? 'far' : 'near');
        });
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

  const cycleZoomPreset = (): void => {
    if (displayZoom < 2.2) {
      flyHome(DEFAULT_REGION_ZOOM);
    } else if (displayZoom < 10) {
      setZoomTarget(LOCAL_PRESET_ZOOM);
    } else {
      flyHome(MIN_EARTH_ZOOM);
    }
  };

  const hasActiveMapLayer = showLabels || cloudMode !== 'clear' || cleanMap;
  const activePreset = displayZoom <= 1.5 ? 'globe' : displayZoom >= 10 ? 'local' : 'region';

  const altitudeText = useMemo(() => {
    const pose = solveEarthCamera(displayZoom, 620, 400);
    return formatAltitudeKm(pose.altitudeKm);
  }, [displayZoom]);

  return (
    <div className="df-orbit-stage-shell">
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

      <div
        ref={stageRef}
        data-motion={frozen ? 'frozen' : 'ambient'}
        className={[
          'df-orbit-stage',
          fullscreen ? 'df-orbit-stage--full' : '',
          cleanMap ? 'is-clean-map' : '',
          displayZoom > 1.8 ? 'is-regional' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        onPointerDown={(ev) => {
          if ((ev.target as HTMLElement).closest('button, a')) return;
          pointersRef.current.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
          ev.currentTarget.setPointerCapture?.(ev.pointerId);

          if (pointersRef.current.size === 2) {
            const pts = [...pointersRef.current.values()];
            const a = pts[0];
            const b = pts[1];
            if (a && b) {
              pinchDistRef.current = Math.hypot(b.x - a.x, b.y - a.y);
            }
            cameraRef.current.active = false;
            return;
          }

          cameraRef.current.active = true;
          cameraRef.current.glideActive = false;
          cameraRef.current.lastX = ev.clientX;
          cameraRef.current.lastY = ev.clientY;
        }}
        onPointerMove={(ev) => {
          if (pointersRef.current.has(ev.pointerId)) {
            pointersRef.current.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
          }

          // Two-finger pinch-to-zoom on touch/trackpad devices
          if (pointersRef.current.size === 2) {
            const pts = [...pointersRef.current.values()];
            const a = pts[0];
            const b = pts[1];
            if (a && b) {
              const dist = Math.hypot(b.x - a.x, b.y - a.y);
              if (pinchDistRef.current && pinchDistRef.current > 10) {
                const ratio = dist / pinchDistRef.current;
                setZoomTarget(cameraRef.current.targetZoom * ratio);
              }
              pinchDistRef.current = dist;
            }
            return;
          }

          if (!cameraRef.current.active) return;
          const dx = ev.clientX - cameraRef.current.lastX;
          const dy = ev.clientY - cameraRef.current.lastY;
          cameraRef.current.lastX = ev.clientX;
          cameraRef.current.lastY = ev.clientY;
          const stageEl = stageRef.current;
          const minDim = stageEl
            ? Math.max(320, Math.min(stageEl.clientWidth, stageEl.clientHeight))
            : 520;
          const degPerPx = 112 / (minDim * Math.max(1, cameraRef.current.zoom));
          const curLat = clamp(
            localeRef.current.latitude + cameraRef.current.latOffsetDeg,
            -82,
            82,
          );
          const cosLat = Math.max(0.22, Math.cos((curLat * Math.PI) / 180));
          const dLon = (-dx * degPerPx) / cosLat;
          const dLat = dy * degPerPx;

          cameraRef.current.lonOffsetDeg = wrapDeg(cameraRef.current.lonOffsetDeg + dLon);
          const clampedLat = clamp(curLat + dLat, -82, 82);
          cameraRef.current.latOffsetDeg = clampedLat - localeRef.current.latitude;
          cameraRef.current.vlonDeg = dLon * 12;
          cameraRef.current.vlatDeg = dLat * 12;
        }}
        onPointerUp={(ev) => {
          pointersRef.current.delete(ev.pointerId);
          if (pointersRef.current.size < 2) pinchDistRef.current = null;
          if (pointersRef.current.size === 0) cameraRef.current.active = false;
        }}
        onPointerCancel={(ev) => {
          pointersRef.current.delete(ev.pointerId);
          if (pointersRef.current.size < 2) pinchDistRef.current = null;
          if (pointersRef.current.size === 0) cameraRef.current.active = false;
        }}
      >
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

        {/* Full-stage Photorealistic WebGL2 Curved-Horizon Earth Canvas (1×–1000×) */}
        <canvas ref={webglCanvasRef} className="df-orbit-earth-webgl" />

        {/* Shared 2D Overlay: Decluttered Global Yellow Major Metros + Home Range Reticle */}
        <canvas ref={overlayCanvasRef} className="df-orbit-earth-overlay" />

        {/* Seamless 2D Natural Earth Canvas Fallback (when WebGL2 unavailable) */}
        <canvas
          ref={fallbackCanvasRef}
          className={webglActive ? 'df-orbit-earth-canvas is-hidden' : 'df-orbit-earth-canvas'}
        />

        {/* Hairline spatial tethers linking local & weather watches to user's home beacon */}
        <svg className="df-orbit-tethers" aria-hidden="true">
          <path ref={tetherLocalRef} className="df-orbit-tether df-orbit-tether--local" d="" />
          <path ref={tetherWeatherRef} className="df-orbit-tether df-orbit-tether--weather" d="" />
        </svg>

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
          Interactive Ranked Interest Nodes — always visible & interactive from 1× to 1000×.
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
                  aria-label={accessibleName}
                  title={dimmed && shelfLabel ? `${name} · ${shelfLabel}` : undefined}
                  aria-current={isFocused ? 'true' : undefined}
                  onClick={(event) => {
                    onSelectWatch(entry.watch.id);
                    // A pointer only shows the interest in the panel. Enter also opens its details.
                    if (event.detail === 0) {
                      dispatch('widget:open', { targetId: entry.watch.id, source: 'button' });
                    } else showInPanel();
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
      </div>

      {/* Streamlined Earth HUD: Contextual Recenter (only when moved), Map Layers popover, & Zoom capsule */}
      <fieldset ref={hudRef} className="df-earth-hud" aria-label="Satellite Earth controls">
        {isOffHome ? (
          <button
            type="button"
            className="df-earth-hud__btn"
            title={`Recenter Regional horizon view on ${locale.name}`}
            aria-label={`Recenter on ${locale.name}`}
            onClick={() => flyHome(DEFAULT_REGION_ZOOM)}
          >
            <Icon name="map-pin" size={12} />
            <span className="df-earth-hud__city">{locale.name}</span>
          </button>
        ) : null}

        <div className="df-earth-menu-anchor">
          <button
            ref={mapTriggerRef}
            type="button"
            className="df-earth-hud__btn"
            aria-expanded={mapMenuOpen}
            aria-haspopup="dialog"
            aria-label="Map layers and view options"
            title="Map layers, weather radar, and view presets"
            onClick={() => setMapMenuOpen((prev) => !prev)}
          >
            <Icon name="layers" size={13} />
            <span>Map</span>
            {hasActiveMapLayer ? (
              <span className="df-earth-hud__dot df-earth-hud__dot--live" aria-hidden="true" />
            ) : null}
          </button>

          {mapMenuOpen ? (
            <div className="df-earth-menu" role="dialog" aria-label="Map options">
              <div className="df-earth-menu__section">
                <span className="df-earth-menu__label">View</span>
                <fieldset className="df-earth-seg" aria-label="Earth zoom presets">
                  <button
                    type="button"
                    className="df-earth-seg__btn"
                    aria-pressed={activePreset === 'local'}
                    onClick={() => setZoomTarget(LOCAL_PRESET_ZOOM)}
                  >
                    Local
                  </button>
                  <button
                    type="button"
                    className="df-earth-seg__btn"
                    aria-pressed={activePreset === 'region'}
                    onClick={() => flyHome(DEFAULT_REGION_ZOOM)}
                  >
                    Region
                  </button>
                  <button
                    type="button"
                    className="df-earth-seg__btn"
                    aria-pressed={activePreset === 'globe'}
                    onClick={() => flyHome(MIN_EARTH_ZOOM)}
                  >
                    Globe
                  </button>
                </fieldset>
              </div>

              <div className="df-earth-menu__section">
                <span
                  className="df-earth-menu__label"
                  title={
                    cloudSync.updatedAt
                      ? `Synced ${new Date(cloudSync.updatedAt).toLocaleTimeString()}`
                      : undefined
                  }
                >
                  Weather
                </span>
                <fieldset className="df-earth-seg" aria-label="Weather satellite layer">
                  <button
                    type="button"
                    className="df-earth-seg__btn"
                    aria-pressed={cloudMode === 'clear'}
                    onClick={() => setCloudMode('clear')}
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    className="df-earth-seg__btn"
                    aria-pressed={cloudMode === 'live'}
                    onClick={() => setCloudMode('live')}
                  >
                    {cloudSync.source === 'live' ? 'Live Sat' : 'Clouds'}
                  </button>
                  <button
                    type="button"
                    className="df-earth-seg__btn"
                    aria-pressed={cloudMode === 'ir'}
                    onClick={() => setCloudMode('ir')}
                  >
                    Storm IR
                  </button>
                </fieldset>
              </div>

              <div className="df-earth-menu__toggles">
                <button
                  type="button"
                  className="df-earth-menu__row"
                  aria-pressed={showLabels}
                  onClick={() => setShowLabels((prev) => !prev)}
                >
                  <span>Labels &amp; borders</span>
                  <span className="df-earth-menu__state">{showLabels ? 'On' : 'Off'}</span>
                </button>
                <button
                  type="button"
                  className="df-earth-menu__row"
                  aria-pressed={cleanMap}
                  onClick={() => setCleanMap((prev) => !prev)}
                >
                  <span>Clean map</span>
                  <span className="df-earth-menu__state">{cleanMap ? 'On' : 'Off'}</span>
                </button>
              </div>

              <div className="df-earth-menu__foot">Imagery · {imageryAttribution}</div>
            </div>
          ) : null}
        </div>

        <div className="df-earth-zoom">
          <button
            type="button"
            className="df-earth-zoom__btn"
            aria-label="Zoom out Earth"
            disabled={displayZoom <= MIN_EARTH_ZOOM + 0.05}
            onClick={() => setZoomTarget(cameraRef.current.targetZoom / 2.1)}
          >
            <span aria-hidden="true">−</span>
          </button>
          <button
            type="button"
            className="df-earth-zoom__readout df-ws-tabular"
            aria-label={`Earth altitude ${altitudeText} — cycle Region, Local, or Globe view`}
            title="Scroll to zoom · Drag to explore · Click to cycle Region / Local / Globe"
            onClick={cycleZoomPreset}
          >
            {altitudeText}
          </button>
          <button
            type="button"
            className="df-earth-zoom__btn"
            aria-label="Zoom in Earth"
            disabled={displayZoom >= MAX_EARTH_ZOOM - 1}
            onClick={() => setZoomTarget(cameraRef.current.targetZoom * 2.1)}
          >
            <span aria-hidden="true">+</span>
          </button>
        </div>
      </fieldset>
    </div>
  );
}
