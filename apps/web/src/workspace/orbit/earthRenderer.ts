export type Vec3 = readonly [number, number, number];
export type Basis3 = readonly [Vec3, Vec3, Vec3];

export interface WorldAtlasData {
  readonly land: readonly (readonly number[])[];
  readonly borders: readonly (readonly number[])[];
  readonly cities: readonly number[];
}

interface UnpackedAtlas {
  readonly landPolys: readonly (readonly Vec3[])[];
  readonly borderLines: readonly (readonly Vec3[])[];
  readonly cityVectors: readonly Vec3[];
}

export interface EarthPalette {
  readonly oceanCenter: string;
  readonly oceanEdge: string;
  readonly graticule: string;
  readonly landFill: string;
  readonly landStroke: string;
  readonly borderStroke: string;
  readonly nightOverlay: string;
  readonly cityLight: string;
  readonly beaconGlow: string;
  readonly beaconCore: string;
  readonly rimStroke: string;
}

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;
const CX = 200;
const CY = 200;
const PERSP = 0.26;
const BASE_R = 148;
const LIMB_R = 153.3;
const HORIZON = PERSP;

let cachedAtlasPromise: Promise<UnpackedAtlas> | null = null;

export function toEarthVector(latDeg: number, lonDeg: number): Vec3 {
  const lat = latDeg * DEG;
  const lon = lonDeg * DEG;
  const clat = Math.cos(lat);
  return [clat * Math.sin(lon), Math.sin(lat), clat * Math.cos(lon)];
}

export function basisForLocale(latDeg = 40.71, lonDeg = -74.01): Basis3 {
  const phi = Math.max(-85, Math.min(85, Number(latDeg) || 0)) * DEG;
  const lam = (Number(lonDeg) || 0) * DEG;
  const sp = Math.sin(phi);
  const cp = Math.cos(phi);
  const sl = Math.sin(lam);
  const cl = Math.cos(lam);
  return [
    [cl, sp * sl, cp * sl],
    [0, -cp, sp],
    [-sl, sp * cl, cp * cl],
  ];
}

function rotateVecY(v: Vec3, angle: number): Vec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
}

function rotateVecX(v: Vec3, angle: number): Vec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [v[0], v[1] * c - v[2] * s, v[1] * s + v[2] * c];
}

export function rotateBasis(basis: Basis3, yaw: number, pitch: number): Basis3 {
  const apply = (v: Vec3): Vec3 => rotateVecX(rotateVecY(v, yaw), pitch);
  return [apply(basis[0]), apply(basis[1]), apply(basis[2])];
}

export function projectCam(x: number, y: number, z: number): readonly [number, number] {
  const r = BASE_R / (1 - PERSP * z);
  return [CX + r * x, CY + r * y];
}

export function earthToCam(e: Vec3, basis: Basis3): Vec3 {
  const [ex, ey, ez] = e;
  const [u, v, w] = basis;
  return [
    ex * u[0] + ey * v[0] + ez * w[0],
    ex * u[1] + ey * v[1] + ez * w[1],
    ex * u[2] + ey * v[2] + ez * w[2],
  ];
}

export function sunVector(date = new Date()): Vec3 {
  const yearStart = Date.UTC(date.getUTCFullYear(), 0, 1);
  const doy = (date.getTime() - yearStart) / 86_400_000;
  const utcHours = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  const dec = -23.44 * DEG * Math.cos((TAU * (doy + 10.2)) / 365.25);
  const lon = (12 - utcHours) * 15 * DEG;
  const cdec = Math.cos(dec);
  return [cdec * Math.sin(lon), Math.sin(dec), cdec * Math.cos(lon)];
}

function unpackRingVectors(flat: readonly number[], closed: boolean): readonly Vec3[] {
  const raw: Vec3[] = [];
  for (let i = 0; i < flat.length; i += 2) {
    const lon = (flat[i] ?? 0) / 10;
    const lat = (flat[i + 1] ?? 0) / 10;
    raw.push(toEarthVector(lat, lon));
  }
  const out: Vec3[] = [];
  const count = closed ? raw.length : Math.max(0, raw.length - 1);
  for (let i = 0; i < count; i += 1) {
    const a = raw[i];
    const b = raw[(i + 1) % raw.length];
    if (!a || !b) continue;
    out.push(a);
    const dot = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
    const ang = Math.acos(dot);
    if (ang > 8 * DEG) {
      const steps = Math.ceil(ang / (8 * DEG));
      for (let s = 1; s < steps; s += 1) {
        const t = s / steps;
        const mx = a[0] + (b[0] - a[0]) * t;
        const my = a[1] + (b[1] - a[1]) * t;
        const mz = a[2] + (b[2] - a[2]) * t;
        const inv = 1 / Math.hypot(mx, my, mz);
        out.push([mx * inv, my * inv, mz * inv]);
      }
    }
  }
  const last = raw[raw.length - 1];
  if (!closed && last) out.push(last);
  return out;
}

/** Lazy-loads and unpacks the 69 KB Natural Earth world-atlas JSON inside the Orbit chunk. */
export function loadWorldAtlas(): Promise<UnpackedAtlas> {
  if (!cachedAtlasPromise) {
    cachedAtlasPromise = import('./worldAtlasData').then((mod) => {
      const data: WorldAtlasData = mod.WORLD_ATLAS;
      const landPolys = data.land.map((ring) => unpackRingVectors(ring, true));
      const borderLines = data.borders.map((line) => unpackRingVectors(line, false));
      const cityVectors: Vec3[] = [];
      for (let i = 0; i < data.cities.length; i += 2) {
        cityVectors.push(toEarthVector((data.cities[i + 1] ?? 0) / 10, (data.cities[i] ?? 0) / 10));
      }
      return { landPolys, borderLines, cityVectors };
    });
  }
  return cachedAtlasPromise;
}

/** Resolves theme-aware canvas colors strictly from `--df-*` CSS custom properties. */
export function readEarthPalette(): EarthPalette {
  const cs = getComputedStyle(document.documentElement);
  const pick = (token: string, fallbackToken: string): string =>
    cs.getPropertyValue(token).trim() || cs.getPropertyValue(fallbackToken).trim();

  return {
    oceanCenter: pick('--df-ui-surface-container-high', '--df-ui-surface'),
    oceanEdge: pick('--df-ui-surface-container-low', '--df-ui-background'),
    graticule: pick('--df-ui-glass-border', '--df-chrome-gridline'),
    landFill: pick('--df-ui-primary-container', '--df-seq-blue-200'),
    landStroke: pick('--df-ui-primary', '--df-accent'),
    borderStroke: pick('--df-ui-glass-border-specular', '--df-chrome-gridline'),
    nightOverlay: pick('--df-ui-scrim', '--df-ui-background'),
    cityLight: pick('--df-ui-tertiary', '--df-accent'),
    beaconGlow: pick('--df-ui-primary', '--df-accent'),
    beaconCore: pick('--df-ui-on-primary', '--df-ink-primary'),
    rimStroke: pick('--df-ui-glass-border-specular', '--df-accent'),
  };
}

function horizonPoint(a: Vec3, b: Vec3): { ang: number; x: number; y: number } {
  const t = (HORIZON - a[2]) / (b[2] - a[2]);
  const x = a[0] + (b[0] - a[0]) * t;
  const y = a[1] + (b[1] - a[1]) * t;
  const ang = Math.atan2(y, x);
  return { ang, x: CX + LIMB_R * Math.cos(ang), y: CY + LIMB_R * Math.sin(ang) };
}

function signedAngleDelta(ax: number, ay: number, bx: number, by: number): number {
  return Math.atan2(ax * by - ay * bx, ax * bx + ay * by);
}

function traceLandPoly(
  fillPath: Path2D,
  strokePath: Path2D,
  poly: readonly Vec3[],
  basis: Basis3,
): void {
  const n = poly.length;
  if (n < 3) return;
  const cam: Vec3[] = new Array(n);
  let anyFront = false;
  let allFront = true;
  for (let i = 0; i < n; i += 1) {
    const pt = poly[i];
    if (!pt) continue;
    const p = earthToCam(pt, basis);
    cam[i] = p;
    if (p[2] >= HORIZON) anyFront = true;
    else allFront = false;
  }
  if (!anyFront) return;

  if (allFront) {
    const c0 = cam[0];
    if (!c0) return;
    const [x0, y0] = projectCam(c0[0], c0[1], c0[2]);
    fillPath.moveTo(x0, y0);
    strokePath.moveTo(x0, y0);
    for (let i = 1; i < n; i += 1) {
      const ci = cam[i];
      if (!ci) continue;
      const [x, y] = projectCam(ci[0], ci[1], ci[2]);
      fillPath.lineTo(x, y);
      strokePath.lineTo(x, y);
    }
    fillPath.closePath();
    strokePath.closePath();
    return;
  }

  let startIdx = 0;
  while (startIdx < n && (cam[startIdx]?.[2] ?? -1) < HORIZON) startIdx += 1;
  const p0 = cam[startIdx];
  if (!p0) return;
  const [sx0, sy0] = projectCam(p0[0], p0[1], p0[2]);
  fillPath.moveTo(sx0, sy0);
  strokePath.moveTo(sx0, sy0);

  let inFront = true;
  let exitAng = 0;
  let hiddenSweep = 0;

  for (let step = 0; step < n; step += 1) {
    const a = cam[(startIdx + step) % n];
    const b = cam[(startIdx + step + 1) % n];
    if (!a || !b) continue;
    const aFront = a[2] >= HORIZON;
    const bFront = b[2] >= HORIZON;

    if (aFront && bFront) {
      const [bx, by] = projectCam(b[0], b[1], b[2]);
      fillPath.lineTo(bx, by);
      strokePath.lineTo(bx, by);
    } else if (aFront && !bFront) {
      const hp = horizonPoint(a, b);
      fillPath.lineTo(hp.x, hp.y);
      strokePath.lineTo(hp.x, hp.y);
      exitAng = hp.ang;
      hiddenSweep = signedAngleDelta(Math.cos(hp.ang), Math.sin(hp.ang), b[0], b[1]);
      inFront = false;
    } else if (!aFront && !bFront) {
      hiddenSweep += signedAngleDelta(a[0], a[1], b[0], b[1]);
    } else {
      const hp = horizonPoint(a, b);
      hiddenSweep += signedAngleDelta(a[0], a[1], Math.cos(hp.ang), Math.sin(hp.ang));
      fillPath.arc(CX, CY, LIMB_R, exitAng, hp.ang, hiddenSweep < 0);
      const [bx, by] = projectCam(b[0], b[1], b[2]);
      fillPath.lineTo(bx, by);
      strokePath.moveTo(hp.x, hp.y);
      strokePath.lineTo(bx, by);
      inFront = true;
    }
  }
  if (inFront) fillPath.closePath();
}

function tracePolyline(path: Path2D, pts: readonly Vec3[], basis: Basis3): void {
  let prev: Vec3 | null = null;
  for (const pt of pts) {
    const cur = earthToCam(pt, basis);
    const curFront = cur[2] >= HORIZON;
    if (prev) {
      const prevFront = prev[2] >= HORIZON;
      if (prevFront && curFront) {
        const [x, y] = projectCam(cur[0], cur[1], cur[2]);
        path.lineTo(x, y);
      } else if (prevFront && !curFront) {
        const hp = horizonPoint(prev, cur);
        path.lineTo(hp.x, hp.y);
      } else if (!prevFront && curFront) {
        const hp = horizonPoint(prev, cur);
        const [x, y] = projectCam(cur[0], cur[1], cur[2]);
        path.moveTo(hp.x, hp.y);
        path.lineTo(x, y);
      }
    } else if (curFront) {
      const [x, y] = projectCam(cur[0], cur[1], cur[2]);
      path.moveTo(x, y);
    }
    prev = cur;
  }
}

export function paintEarthFrame(
  ctx: CanvasRenderingContext2D,
  basis: Basis3,
  atlas: UnpackedAtlas | null,
  palette: EarthPalette,
  locale: { readonly latitude: number; readonly longitude: number },
  pulse: number,
): void {
  ctx.clearRect(0, 0, 400, 400);
  ctx.save();
  ctx.beginPath();
  ctx.arc(CX, CY, LIMB_R, 0, TAU);
  ctx.clip();

  // 1. Ocean spherical gradient
  const ocean = ctx.createRadialGradient(CX - 34, CY - 42, 16, CX, CY, LIMB_R + 10);
  ocean.addColorStop(0, palette.oceanCenter);
  ocean.addColorStop(1, palette.oceanEdge);
  ctx.fillStyle = ocean;
  ctx.fillRect(0, 0, 400, 400);

  // 2. Subtle graticule lines
  ctx.save();
  ctx.strokeStyle = palette.graticule;
  ctx.globalAlpha = 0.25;
  ctx.lineWidth = 0.7;
  const gratPath = new Path2D();
  for (let lat = -60; lat <= 60; lat += 30) {
    const ring: Vec3[] = [];
    for (let lon = -180; lon <= 180; lon += 10) ring.push(toEarthVector(lat, lon));
    tracePolyline(gratPath, ring, basis);
  }
  for (let lon = -180; lon < 180; lon += 30) {
    const mer: Vec3[] = [];
    for (let lat = -80; lat <= 80; lat += 10) mer.push(toEarthVector(lat, lon));
    tracePolyline(gratPath, mer, basis);
  }
  ctx.stroke(gratPath);
  ctx.restore();

  // 3. Natural Earth continents & borders
  if (atlas) {
    const fillPath = new Path2D();
    const strokePath = new Path2D();
    for (const poly of atlas.landPolys) {
      traceLandPoly(fillPath, strokePath, poly, basis);
    }
    ctx.save();
    ctx.fillStyle = palette.landFill;
    ctx.globalAlpha = 0.26;
    ctx.fill(fillPath);
    ctx.strokeStyle = palette.landStroke;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 0.9;
    ctx.stroke(strokePath);
    ctx.restore();

    const borderPath = new Path2D();
    for (const line of atlas.borderLines) {
      tracePolyline(borderPath, line, basis);
    }
    ctx.save();
    ctx.strokeStyle = palette.borderStroke;
    ctx.globalAlpha = 0.28;
    ctx.lineWidth = 0.6;
    ctx.stroke(borderPath);
    ctx.restore();

    // 4. Night hemisphere metro city lights
    const sunCam = earthToCam(sunVector(), basis);
    ctx.save();
    ctx.fillStyle = palette.cityLight;
    for (const city of atlas.cityVectors) {
      const c = earthToCam(city, basis);
      if (c[2] < HORIZON + 0.02) continue;
      const insolation = c[0] * sunCam[0] + c[1] * sunCam[1] + c[2] * sunCam[2];
      if (insolation > 0.05) continue;
      const darkness = Math.min(1, (0.05 - insolation) / 0.26);
      const [px, py] = projectCam(c[0], c[1], c[2]);
      ctx.globalAlpha = 0.24 + 0.52 * darkness;
      ctx.beginPath();
      ctx.arc(px, py, 1.35, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  // 5. Live user-location beacon
  const userCam = earthToCam(toEarthVector(locale.latitude, locale.longitude), basis);
  if (userCam[2] >= HORIZON + 0.01) {
    const [px, py] = projectCam(userCam[0], userCam[1], userCam[2]);
    const haloR = 11 * (1 + 0.14 * Math.sin(pulse));
    ctx.save();
    ctx.strokeStyle = palette.beaconGlow;
    ctx.globalAlpha = 0.7;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(px, py, haloR, 0, TAU);
    ctx.stroke();

    ctx.fillStyle = palette.beaconGlow;
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(px, py, 3.8, 0, TAU);
    ctx.fill();

    ctx.fillStyle = palette.beaconCore;
    ctx.beginPath();
    ctx.arc(px, py, 1.7, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  ctx.restore();

  // 6. Crisp outer atmospheric rim
  ctx.save();
  ctx.strokeStyle = palette.rimStroke;
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.arc(CX, CY, LIMB_R, 0, TAU);
  ctx.stroke();
  ctx.restore();
}
