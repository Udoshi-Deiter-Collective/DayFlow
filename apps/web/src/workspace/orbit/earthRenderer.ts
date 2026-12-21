import { EARTH_INSTRUMENT_PALETTE } from '@dayflow/tokens';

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

export type EarthPalette = typeof EARTH_INSTRUMENT_PALETTE;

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
  if (!closed && raw.length > 0) {
    const last = raw[raw.length - 1];
    if (last) out.push(last);
  }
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

/** Canonical DayFlow 3D Earth instrument palette directly from `@dayflow/tokens`. */
export function readEarthPalette(): EarthPalette {
  return EARTH_INSTRUMENT_PALETTE;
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

function drawTerminatorBand(
  ctx: CanvasRenderingContext2D,
  sunCam: Vec3,
  cosOffset: number,
  fillStyle: string,
  strokeStyle: string | null,
): void {
  const [sx, sy, sz] = sunCam;
  if (sz >= 0.996 - cosOffset) return;
  if (sz <= -0.996 - cosOffset) {
    ctx.fillStyle = fillStyle;
    ctx.beginPath();
    ctx.arc(CX, CY, LIMB_R, 0, TAU);
    ctx.fill();
    return;
  }

  // Orthonormal tangent basis perpendicular to sunCam
  const ref: Vec3 = Math.abs(sy) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let ux = ref[1] * sz - ref[2] * sy;
  let uy = ref[2] * sx - ref[0] * sz;
  let uz = ref[0] * sy - ref[1] * sx;
  const uLen = Math.hypot(ux, uy, uz) || 1;
  ux /= uLen;
  uy /= uLen;
  uz /= uLen;
  const vx = sy * uz - sz * uy;
  const vy = sz * ux - sx * uz;
  const vz = sx * uy - sy * ux;

  const r = Math.sqrt(Math.max(0, 1 - cosOffset * cosOffset));
  const samples = 96;
  const circle: Vec3[] = [];
  for (let i = 0; i < samples; i += 1) {
    const a = (i / samples) * TAU;
    const ca = Math.cos(a) * r;
    const sa = Math.sin(a) * r;
    circle.push([
      sx * cosOffset + ux * ca + vx * sa,
      sy * cosOffset + uy * ca + vy * sa,
      sz * cosOffset + uz * ca + vz * sa,
    ]);
  }

  let entryIdx = -1;
  for (let i = 0; i < samples; i += 1) {
    const prev = circle[(i + samples - 1) % samples];
    const cur = circle[i];
    if (prev && cur && prev[2] < HORIZON && cur[2] >= HORIZON) {
      entryIdx = i;
      break;
    }
  }

  const visiblePts: Array<readonly [number, number]> = [];
  let startAng = 0;
  let endAng = 0;

  if (entryIdx !== -1) {
    const prev = circle[(entryIdx + samples - 1) % samples];
    const entry = circle[entryIdx];
    if (!prev || !entry) return;
    const hpStart = horizonPoint(prev, entry);
    startAng = hpStart.ang;
    visiblePts.push([hpStart.x, hpStart.y]);
    let idx = entryIdx;
    for (let k = 0; k < samples; k += 1) {
      const cur = circle[idx];
      const next = circle[(idx + 1) % samples];
      if (!cur || !next) break;
      visiblePts.push(projectCam(cur[0], cur[1], cur[2]));
      if (next[2] < HORIZON) {
        const hpEnd = horizonPoint(cur, next);
        endAng = hpEnd.ang;
        visiblePts.push([hpEnd.x, hpEnd.y]);
        break;
      }
      idx = (idx + 1) % samples;
    }
  } else if ((circle[0]?.[2] ?? -1) >= HORIZON) {
    ctx.fillStyle = fillStyle;
    ctx.beginPath();
    for (let i = 0; i < samples; i += 1) {
      const pt = circle[i];
      if (!pt) continue;
      const [x, y] = projectCam(pt[0], pt[1], pt[2]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    if (sz > 0) {
      ctx.arc(CX, CY, LIMB_R, 0, TAU, true);
      ctx.fill('evenodd');
    } else {
      ctx.fill();
    }
    return;
  } else {
    return;
  }

  if (visiblePts.length < 2) return;
  const cwDelta = (((startAng - endAng) % TAU) + TAU) % TAU;
  const midCw = endAng + cwDelta / 2;
  const limbR = Math.sqrt(1 - HORIZON * HORIZON);
  const midVec: Vec3 = [limbR * Math.cos(midCw), limbR * Math.sin(midCw), HORIZON];
  const cwIsNight = midVec[0] * sx + midVec[1] * sy + midVec[2] * sz < cosOffset;

  const first = visiblePts[0];
  if (!first) return;
  ctx.fillStyle = fillStyle;
  ctx.beginPath();
  ctx.moveTo(first[0], first[1]);
  for (let i = 1; i < visiblePts.length; i += 1) {
    const pt = visiblePts[i];
    if (pt) ctx.lineTo(pt[0], pt[1]);
  }
  ctx.arc(CX, CY, LIMB_R, endAng, startAng, !cwIsNight);
  ctx.closePath();
  ctx.fill();

  if (strokeStyle) {
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(first[0], first[1]);
    for (let i = 1; i < visiblePts.length; i += 1) {
      const pt = visiblePts[i];
      if (pt) ctx.lineTo(pt[0], pt[1]);
    }
    ctx.stroke();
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
  const sunCam = earthToCam(sunVector(), basis);
  const lightX = CX + sunCam[0] * 78;
  const lightY = CY + sunCam[1] * 78;

  ctx.clearRect(0, 0, 400, 400);
  ctx.save();
  ctx.beginPath();
  ctx.arc(CX, CY, LIMB_R, 0, TAU);
  ctx.clip();

  // 1. Deep ocean sphere with solar-aware directional illumination (Alpha shader parity)
  const ocean = ctx.createRadialGradient(lightX, lightY, 10, CX, CY, LIMB_R + 14);
  ocean.addColorStop(0, palette.oceanBright);
  ocean.addColorStop(0.52, palette.oceanMid);
  ocean.addColorStop(0.92, palette.globe);
  ocean.addColorStop(1, palette.oceanDeep);
  ctx.fillStyle = ocean;
  ctx.fillRect(CX - LIMB_R - 2, CY - LIMB_R - 2, LIMB_R * 2 + 4, LIMB_R * 2 + 4);

  // 2. Real geographic graticule (meridians & parallels every 30°, highlighted Equator)
  const drawGraticule = (pathFn: (t: number) => Vec3, stroke: string, width: number): void => {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.beginPath();
    let drawing = false;
    for (let i = 0; i <= 72; i += 1) {
      const p = earthToCam(pathFn((i * TAU) / 72), basis);
      if (p[2] < HORIZON) {
        drawing = false;
        continue;
      }
      const [sx, sy] = projectCam(p[0], p[1], p[2]);
      if (drawing) ctx.lineTo(sx, sy);
      else ctx.moveTo(sx, sy);
      drawing = true;
    }
    ctx.stroke();
  };

  for (let lon = 0; lon < 180; lon += 30) {
    const sl = Math.sin(lon * DEG);
    const cl = Math.cos(lon * DEG);
    drawGraticule((t) => [Math.cos(t) * sl, Math.sin(t), Math.cos(t) * cl], palette.graticule, 0.5);
  }
  for (const lat of [-60, -30, 0, 30, 60]) {
    const slat = Math.sin(lat * DEG);
    const clat = Math.cos(lat * DEG);
    drawGraticule(
      (t) => [clat * Math.sin(t), slat, clat * Math.cos(t)],
      lat === 0 ? palette.equatorLine : palette.graticule,
      lat === 0 ? 0.95 : 0.5,
    );
  }

  // 3. Natural Earth 110m continents, glowing coastlines & country borders
  if (atlas) {
    const landFill = new Path2D();
    const coastStroke = new Path2D();
    for (const poly of atlas.landPolys) {
      traceLandPoly(landFill, coastStroke, poly, basis);
    }
    const landGrad = ctx.createRadialGradient(lightX, lightY, 12, CX, CY, LIMB_R + 12);
    landGrad.addColorStop(0, palette.landBright);
    landGrad.addColorStop(0.55, palette.landMid);
    landGrad.addColorStop(1, palette.landDeep);
    ctx.fillStyle = landGrad;
    ctx.fill(landFill);

    ctx.strokeStyle = palette.coast;
    ctx.lineWidth = 0.78;
    ctx.lineJoin = 'round';
    ctx.stroke(coastStroke);

    const borderPath = new Path2D();
    for (const line of atlas.borderLines) {
      tracePolyline(borderPath, line, basis);
    }
    ctx.strokeStyle = palette.border;
    ctx.lineWidth = 0.45;
    ctx.stroke(borderPath);

    // 4. Two-band solar day/night terminator + twilight glow
    drawTerminatorBand(ctx, sunCam, 0.06, palette.twilightShadow, palette.twilightGlow);
    drawTerminatorBand(ctx, sunCam, -0.08, palette.nightShadow, null);

    // 5. Night hemisphere metro city lights
    ctx.save();
    ctx.fillStyle = palette.cityLight;
    for (const city of atlas.cityVectors) {
      const c = earthToCam(city, basis);
      if (c[2] < HORIZON + 0.02) continue;
      const insolation = c[0] * sunCam[0] + c[1] * sunCam[1] + c[2] * sunCam[2];
      if (insolation > 0.04) continue;
      const darkness = Math.min(1, (0.04 - insolation) / 0.24);
      const [px, py] = projectCam(c[0], c[1], c[2]);
      ctx.globalAlpha = 0.22 + 0.52 * darkness;
      ctx.beginPath();
      ctx.arc(px, py, 1.35, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  // 6. Live user-location beacon
  const userCam = earthToCam(toEarthVector(locale.latitude, locale.longitude), basis);
  if (userCam[2] >= HORIZON + 0.01) {
    const [px, py] = projectCam(userCam[0], userCam[1], userCam[2]);
    const distFromCenter = Math.hypot(px - CX, py - CY);
    const ringBoost = distFromCenter < 22 ? 15 : 0;
    const haloR = (9 + ringBoost) * (1 + 0.14 * Math.sin(pulse));

    const glow = ctx.createRadialGradient(px, py, 1, px, py, haloR + 6);
    glow.addColorStop(0, palette.beaconGlowInner);
    glow.addColorStop(0.65, palette.beaconGlowMid);
    glow.addColorStop(1, palette.beaconGlowOuter);
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(px, py, haloR + 6, 0, TAU);
    ctx.fill();

    ctx.strokeStyle = palette.beaconRing;
    ctx.lineWidth = distFromCenter < 22 ? 1.15 : 1.35;
    ctx.beginPath();
    ctx.arc(px, py, distFromCenter < 22 ? 23 : 7.5, 0, TAU);
    ctx.stroke();

    ctx.fillStyle = palette.beaconCore;
    ctx.beginPath();
    ctx.arc(px, py, 3.8, 0, TAU);
    ctx.fill();

    ctx.fillStyle = palette.beaconCenter;
    ctx.beginPath();
    ctx.arc(px, py, 1.8, 0, TAU);
    ctx.fill();
  }

  // 7. Fresnel atmospheric limb halo
  const limb = ctx.createRadialGradient(CX, CY, LIMB_R - 18, CX, CY, LIMB_R);
  limb.addColorStop(0, palette.limbInner);
  limb.addColorStop(0.75, palette.limbMid);
  limb.addColorStop(1, palette.limbOuter);
  ctx.fillStyle = limb;
  ctx.beginPath();
  ctx.arc(CX, CY, LIMB_R, 0, TAU);
  ctx.fill();

  ctx.restore();

  // 8. Crisp outer rim stroke
  ctx.strokeStyle = palette.near;
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.arc(CX, CY, LIMB_R, 0, TAU);
  ctx.stroke();
}
