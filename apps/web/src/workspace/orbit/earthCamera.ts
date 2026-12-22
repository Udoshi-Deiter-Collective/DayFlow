import { type Basis3, earthToCam, type Vec3 } from './earthRenderer';

/** Mean Earth radius in kilometers (for intuitive altitude / scale readouts). */
export const EARTH_RADIUS_KM = 6371;

/** Reference full-globe constants (zoom = 1.0 matches the classic centered planet view). */
export const EARTH_BASE_RADIUS_FRAC = 0.405;
export const EARTH_CAM_DIST = 3.85;
export const EARTH_HALF_TAN_AT_ONE =
  1 / (Math.sqrt(EARTH_CAM_DIST * EARTH_CAM_DIST - 1) * EARTH_BASE_RADIUS_FRAC);
/** Radians of Earth surface per `minDim` unit at the sub-camera point at zoom = 1.0. */
const GROUND_SCALE_AT_ONE = (EARTH_CAM_DIST - 1) * EARTH_HALF_TAN_AT_ONE;

/** Personalized Regional default zoom with subtle curved atmospheric horizon. */
export const DEFAULT_REGION_ZOOM = 3.8;
export const MIN_EARTH_ZOOM = 1.0;
export const MAX_EARTH_ZOOM = 1000.0;

/**
 * Exact camera pose in camera-aligned Earth space where:
 * - unit sphere is centered at (0,0,0) with R = 1
 * - sub-camera target T = (0, 0, 1)
 * - +X = East (screen right), +Y = South (screen down), +Z = Outward surface normal at T
 */
export interface EarthCameraPose {
  /** Camera origin in camera-aligned Earth space (`ro.x === 0`). */
  readonly ro: Vec3;
  /** Unit forward vector (`fwd.x === 0`). */
  readonly fwd: Vec3;
  /** Unit screen-right vector `(1, 0, 0)`. */
  readonly right: Vec3;
  /** Unit screen-down vector (`down.x === 0`). */
  readonly down: Vec3;
  /** Tangent half-FOV scale per `minDim` unit. */
  readonly fovTan: number;
  /** Distance from camera to Earth's center `|ro|` (> 1). */
  readonly radiusFromCenter: number;
  /** Distance from camera to the target surface point `T = (0,0,1)`. */
  readonly targetDist: number;
  /** Effective oblique blend in `[0, 1]` (0 at 1× Globe & >= 20× Nadir, 1 around Regional 3.8×). */
  readonly oblique: number;
  /** Effective orbital altitude in km for HUD readout. */
  readonly altitudeKm: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Smooth oblique horizon envelope:
 * - 0 at 1.0× (full centered globe)
 * - peaks at 1.0 across Regional zoom (~2.8×..5.2×, including default 3.8×)
 * - smoothly flattens back to 0 (pure nadir) by 20× so Metro & Street views are undistorted.
 */
export function obliqueWeightForZoom(zoom: number): number {
  const rise = smoothstep(1.25, 2.75, zoom);
  const flatten = 1 - smoothstep(5.8, 20.0, zoom);
  return rise * flatten;
}

/**
 * Analytically solves the oblique curved-horizon camera pose directly from screen-space
 * constraints:
 * - Home target `T = (0,0,1)` lands at `y = homeFrac * height` (`0.48` in Regional, `0.50` in Globe/Nadir)
 * - Top curved Earth limb lands at `y = limbFrac * height` (`0.13`) when `oblique = 1`
 * - Horizontal ground scale at `T` is strictly monotonic: `GROUND_SCALE_AT_ONE / zoom`.
 */
export function solveEarthCamera(
  zoom: number,
  width: number,
  height: number,
  limbFrac = 0.13,
  regionalHomeFrac = 0.48,
): EarthCameraPose {
  const z = clamp(zoom, MIN_EARTH_ZOOM, MAX_EARTH_ZOOM);
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const minDim = Math.min(w, h);
  const hNorm = h / minDim;

  const oblique = obliqueWeightForZoom(z);

  // Smooth orbital radius from Earth center:
  // 3.85 at 1× Globe → ~1.88 at Regional 3.8× (giving crisp ~45° incidence + subtle curved limb)
  // → smoothly approaches surface at deep nadir zoom while keeping float32 rays well-conditioned.
  const regionalR = 1.88;
  const nadirR = 1 + 2.85 / z ** 0.72;
  const globeBlend = smoothstep(1.0, 2.6, z);
  const regionToNadir = smoothstep(5.5, 20.0, z);
  const rAtGlobeToRegion = EARTH_CAM_DIST + (regionalR - EARTH_CAM_DIST) * globeBlend;
  const radiusFromCenter = Math.max(
    1.012,
    rAtGlobeToRegion + (nadirR - rAtGlobeToRegion) * regionToNadir,
  );

  // Target screen-space Y coordinates (in `minDim`-normalized coords, Y-down).
  const homeFrac = 0.5 + (regionalHomeFrac - 0.5) * oblique;
  const pyHome = (homeFrac - 0.5) * hNorm;
  const pyLimb = (limbFrac - 0.5) * hNorm;

  const desiredGroundScale = GROUND_SCALE_AT_ONE / z;

  let theta = 0;
  let pitchFwd = 0;

  if (oblique > 1e-4) {
    // Bisection for southward camera offset angle `theta` in `[0, maxTheta]` so that the exact
    // angular separation between the northern horizon cone (`theta + asin(1/R)`) and target `T`
    // matches the required screen-space angle between `pyLimb` and `pyHome`.
    const limbHalfAngle = Math.asin(1 / radiusFromCenter);
    const maxTheta = Math.acos(1 / radiusFromCenter) * 0.92;
    let lo = 0;
    let hi = maxTheta;

    for (let iter = 0; iter < 18; iter += 1) {
      const mid = (lo + hi) * 0.5;
      const roY = radiusFromCenter * Math.sin(mid);
      const roZ = radiusFromCenter * Math.cos(mid);
      const dT = Math.hypot(roY, roZ - 1);
      const fovMid = desiredGroundScale / Math.max(dT, 1e-4);

      const angT = Math.atan2(roY, roZ - 1);
      const angLimb = mid + limbHalfAngle;
      const deltaAng = angLimb - angT;
      const requiredDelta = Math.atan(-pyLimb * fovMid) - Math.atan(-pyHome * fovMid);

      // `deltaAng` strictly decreases as `mid` increases toward the limb.
      if (deltaAng > requiredDelta) {
        lo = mid;
      } else {
        hi = mid;
      }
    }

    const solvedTheta = (lo + hi) * 0.5;
    theta = solvedTheta * oblique;

    const roY = radiusFromCenter * Math.sin(theta);
    const roZ = radiusFromCenter * Math.cos(theta);
    const dT = Math.hypot(roY, roZ - 1);
    const fovSolved = desiredGroundScale / Math.max(dT, 1e-4);
    const angT = Math.atan2(roY, roZ - 1);
    // `angT` is already computed for the blended `theta`, so `pitchFwd` aims directly at `pyHome`
    // without double-scaling by `oblique` (keeps Home dead-center across every intermediate zoom).
    pitchFwd = angT - Math.atan(-pyHome * fovSolved);
  }

  const ro: Vec3 = [0, radiusFromCenter * Math.sin(theta), radiusFromCenter * Math.cos(theta)];
  const targetDist = Math.hypot(ro[1], ro[2] - 1);
  const fovTan = desiredGroundScale / Math.max(targetDist, 1e-4);

  // Camera basis in the Y-Z plane:
  // `pitchFwd > 0` tilts forward slightly northward (-Y) toward the top horizon.
  const cp = Math.cos(pitchFwd);
  const sp = Math.sin(pitchFwd);
  const fwd: Vec3 = [0, -sp, -cp];
  const right: Vec3 = [1, 0, 0];
  // `down = cross(fwd, right)` = (0, cp, -sp) — preserves screen Y-down (+Y south at pitch=0).
  const down: Vec3 = [0, cp, -sp];

  // Effective altitude readout tracks monotonic ground scale cleanly (from ~18,000 km at 1× down to ~150 m at 1000×)
  const altitudeKm = (GROUND_SCALE_AT_ONE / z) * EARTH_RADIUS_KM * 0.58;

  return {
    ro,
    fwd,
    right,
    down,
    fovTan,
    radiusFromCenter,
    targetDist,
    oblique,
    altitudeKm,
  };
}

/**
 * Projects a unit Earth-fixed vector `earthVec` into pixel coordinates `(x, y)` on a stage of size
 * `(width, height)`, with exact geometric horizon occlusion (`visible = dot(camPos - ro, camPos) < 0`
 * equivalent to `dot(camPos, ro) > 1` on the unit sphere).
 */
export function projectEarthToScreen(
  earthVec: Vec3,
  basis: Basis3,
  pose: EarthCameraPose,
  width: number,
  height: number,
): { readonly x: number; readonly y: number; readonly visible: boolean; readonly depth: number } {
  const cam = earthToCam(earthVec, basis);
  // Exact unit-sphere horizon test: point P on |P|=1 is on the camera-facing side iff dot(P, ro) > 1
  const horizonDot = cam[0] * pose.ro[0] + cam[1] * pose.ro[1] + cam[2] * pose.ro[2];
  const vx = cam[0] - pose.ro[0];
  const vy = cam[1] - pose.ro[1];
  const vz = cam[2] - pose.ro[2];

  const depth = vx * pose.fwd[0] + vy * pose.fwd[1] + vz * pose.fwd[2];
  if (depth <= 1e-4) {
    return { x: -9999, y: -9999, visible: false, depth };
  }

  const rx = vx * pose.right[0] + vy * pose.right[1] + vz * pose.right[2];
  const dy = vx * pose.down[0] + vy * pose.down[1] + vz * pose.down[2];
  const invScale = 1 / (depth * pose.fovTan);
  const minDim = Math.min(Math.max(1, width), Math.max(1, height));

  const x = width * 0.5 + rx * invScale * minDim;
  const y = height * 0.5 + dy * invScale * minDim;
  const visible = horizonDot > 1.001 && x >= -48 && x <= width + 48 && y >= -48 && y <= height + 48;

  return { x, y, visible, depth };
}

/**
 * Intersects a screen pixel `(x, y)` with the unit Earth sphere using the exact same cancellation-free
 * ray formula as the WebGL2 fragment shader (`p = ro - b * rd`, `hit = p - rd * sqrt(1 - |p|^2)`).
 * Returns the Earth-fixed unit vector and incidence cosine `dot(hit, -rd)`, or `null` if the ray misses.
 */
export function unprojectScreenToEarth(
  x: number,
  y: number,
  basis: Basis3,
  pose: EarthCameraPose,
  width: number,
  height: number,
): {
  readonly earthVec: Vec3;
  readonly latDeg: number;
  readonly lonDeg: number;
  readonly cosIncidence: number;
} | null {
  const minDim = Math.min(Math.max(1, width), Math.max(1, height));
  const px = (x - width * 0.5) / minDim;
  const py = (y - height * 0.5) / minDim;

  const rdx0 = pose.fwd[0] + px * pose.fovTan * pose.right[0] + py * pose.fovTan * pose.down[0];
  const rdy0 = pose.fwd[1] + px * pose.fovTan * pose.right[1] + py * pose.fovTan * pose.down[1];
  const rdz0 = pose.fwd[2] + px * pose.fovTan * pose.right[2] + py * pose.fovTan * pose.down[2];
  const invLen = 1 / Math.hypot(rdx0, rdy0, rdz0);
  const rdx = rdx0 * invLen;
  const rdy = rdy0 * invLen;
  const rdz = rdz0 * invLen;

  const b = pose.ro[0] * rdx + pose.ro[1] * rdy + pose.ro[2] * rdz;
  if (b >= 0) return null; // Sphere is behind camera

  const cx = pose.ro[0] - b * rdx;
  const cy = pose.ro[1] - b * rdy;
  const cz = pose.ro[2] - b * rdz;
  const disc = 1 - (cx * cx + cy * cy + cz * cz);
  if (disc <= 0) return null;

  const s = Math.sqrt(disc);
  const hx = cx - rdx * s;
  const hy = cy - rdy * s;
  const hz = cz - rdz * s;
  const cosIncidence = -(hx * rdx + hy * rdy + hz * rdz);

  // Transform from camera-aligned sphere space back to Earth-fixed coordinates (`basis^T * hit`)
  const [u, v, w] = basis;
  const ex = hx * u[0] + hy * u[1] + hz * u[2];
  const ey = hx * v[0] + hy * v[1] + hz * v[2];
  const ez = hx * w[0] + hy * w[1] + hz * w[2];
  const eInv = 1 / Math.hypot(ex, ey, ez);
  const earthVec: Vec3 = [ex * eInv, ey * eInv, ez * eInv];

  const latDeg = (Math.asin(clamp(earthVec[1], -1, 1)) * 180) / Math.PI;
  const lonDeg = (Math.atan2(earthVec[0], earthVec[2]) * 180) / Math.PI;
  return { earthVec, latDeg, lonDeg, cosIncidence };
}

/** Human-readable orbital altitude / scale readout for the HUD. */
export function formatAltitudeKm(altitudeKm: number): string {
  if (altitudeKm >= 100) {
    return `${Math.round(altitudeKm / 10) * 10} km`;
  }
  if (altitudeKm >= 10) {
    return `${Math.round(altitudeKm)} km`;
  }
  if (altitudeKm >= 1) {
    return `${altitudeKm.toFixed(1)} km`;
  }
  const meters = Math.max(50, Math.round((altitudeKm * 1000) / 50) * 50);
  return `${meters} m`;
}
