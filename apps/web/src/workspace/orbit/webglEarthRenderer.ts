import { type Basis3, earthToCam, sunVector, toEarthVector, type Vec3 } from './earthRenderer';

export type CloudDisplayMode = 'live' | 'ir' | 'clear';

export interface SatelliteCloudSyncInfo {
  readonly source: 'live' | 'fallback' | 'loading';
  readonly updatedAt: string | null;
}

export interface WebglEarthFrameOptions {
  readonly basis: Basis3;
  readonly zoom: number;
  readonly locale: { readonly latitude: number; readonly longitude: number };
  readonly pulse: number;
  readonly cloudMode: CloudDisplayMode;
  readonly now?: Date;
}

export interface PhotoEarthRenderer {
  readonly kind: 'webgl2' | 'canvas2d-photo';
  readonly isReady: () => boolean;
  readonly resize: (width: number, height: number, dpr: number) => void;
  readonly render: (opts: WebglEarthFrameOptions) => void;
  readonly refreshLiveClouds: () => Promise<void>;
  readonly dispose: () => void;
}

export const EARTH_BASE_RADIUS_FRAC = 0.405;
export const EARTH_CAM_DIST = 3.85;
export const EARTH_HALF_TAN_AT_ONE =
  1 / (Math.sqrt(EARTH_CAM_DIST * EARTH_CAM_DIST - 1) * EARTH_BASE_RADIUS_FRAC);
const BASE_RADIUS_FRAC = EARTH_BASE_RADIUS_FRAC;
const CAM_DIST = EARTH_CAM_DIST;
const HALF_TAN_AT_ONE = EARTH_HALF_TAN_AT_ONE;
const SAT_GRID_SIZE = 6;
const RADAR_GRID_SIZE = 4;
const TILE_PX = 256;

const VERT_SRC = `#version 300 es
precision highp float;
const vec2 POS[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
void main() {
  gl_Position = vec4(POS[gl_VertexID], 0.0, 1.0);
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;

uniform vec2 uResolution;
uniform vec3 uBasisU;
uniform vec3 uBasisV;
uniform vec3 uBasisW;
uniform vec3 uSunCam;
uniform vec3 uUserEarth;
uniform float uZoom;
uniform float uBaseRadiusFrac;
uniform float uPulse;
uniform float uCloudMode;
uniform float uHasDay;
uniform float uHasNight;
uniform float uHasClouds;
uniform float uHasSatDetail;
uniform float uHasRadar;
uniform vec4 uSatBounds;
uniform vec4 uRadarBounds;

uniform sampler2D uDayTex;
uniform sampler2D uNightTex;
uniform sampler2D uCloudTex;
uniform sampler2D uSatDetailTex;
uniform sampler2D uRadarTex;

out vec4 fragColor;

const float PI = 3.14159265359;
const float TAU = 6.28318530718;

// Seamless equirectangular sampling using continuous 3D derivatives to prevent
// antimeridian mipmap seam artifacts across lon = +-180 deg.
vec4 sampleEquirect(sampler2D tex, vec3 e) {
  float lon = atan(e.x, e.z);
  float lat = asin(clamp(e.y, -1.0, 1.0));
  vec2 uv = vec2(lon / TAU + 0.5, 0.5 - lat / PI);

  vec3 deDx = dFdx(e);
  vec3 deDy = dFdy(e);
  float horiz2 = max(e.x * e.x + e.z * e.z, 1e-4);
  float cosLat = max(sqrt(max(1.0 - e.y * e.y, 0.0)), 1e-3);

  float dLonDx = (e.z * deDx.x - e.x * deDx.z) / horiz2;
  float dLonDy = (e.z * deDy.x - e.x * deDy.z) / horiz2;
  float dLatDx = deDx.y / cosLat;
  float dLatDy = deDy.y / cosLat;

  vec2 ddx = vec2(dLonDx / TAU, -dLatDx / PI);
  vec2 ddy = vec2(dLonDy / TAU, -dLatDy / PI);
  return textureGrad(tex, uv, ddx, ddy);
}

// Sample a regional Web Mercator 4x4 tile mosaic seamlessly across the antimeridian.
vec4 sampleMercatorMosaic(sampler2D tex, vec4 bounds, float lon, float lat) {
  float cLat = clamp(lat, -1.4835, 1.4835);
  float mercX = lon / TAU + 0.5;
  float mercY = 0.5 - log(tan(PI * 0.25 + cLat * 0.5)) / TAU;
  float du = fract(mercX - bounds.x) / max(bounds.y, 1e-6);
  float dv = (mercY - bounds.z) / max(bounds.w, 1e-6);
  if (du < 0.0 || du > 1.0 || dv < 0.0 || dv > 1.0) {
    return vec4(0.0);
  }
  vec4 c = texture(tex, vec2(du, dv));
  float uEdge = bounds.y < 0.99 ? smoothstep(0.0, 0.04, du) * smoothstep(1.0, 0.96, du) : 1.0;
  float vEdge = smoothstep(0.0, 0.04, dv) * smoothstep(1.0, 0.96, dv);
  return vec4(c.rgb, c.a * uEdge * vEdge);
}

void main() {
  float minDim = min(uResolution.x, uResolution.y);
  vec2 p = vec2(
    (gl_FragCoord.x - uResolution.x * 0.5) / minDim,
    -(gl_FragCoord.y - uResolution.y * 0.5) / minDim
  );

  float camDist = 3.85;
  float halfTanAtOne = 1.0 / (sqrt(camDist * camDist - 1.0) * uBaseRadiusFrac);
  float fovTan = halfTanAtOne / max(uZoom, 1.0);

  vec3 ro = vec3(0.0, 0.0, camDist);
  vec3 rd = normalize(vec3(p * fovTan, -1.0));

  // Cancellation-free discriminant accurate even at 400x+ deep zoom in float32
  float disc = 1.0 - camDist * camDist * (rd.x * rd.x + rd.y * rd.y);
  float b = camDist * rd.z;

  if (disc < 0.0) {
    float tClosest = max(0.0, -b);
    vec3 closest = ro + rd * tClosest;
    float h = length(closest) - 1.0;
    float limbSun = smoothstep(-0.45, 0.55, dot(normalize(closest), uSunCam));
    float haloDecay = mix(22.0, 56.0, clamp((uZoom - 1.0) / 8.0, 0.0, 1.0));
    float glow = exp(-h * haloDecay) * (0.28 + 0.52 * limbSun);
    vec3 haloCol = mix(vec3(0.24, 0.44, 0.72), vec3(0.45, 0.75, 1.0), limbSun);
    if (glow < 0.004) discard;
    float a = clamp(glow, 0.0, 0.85);
    fragColor = vec4(haloCol * a, a);
    return;
  }

  float t = -b - sqrt(disc);
  vec3 N = normalize(ro + rd * t);
  vec3 V = -rd;
  vec3 E = normalize(vec3(dot(N, uBasisU), dot(N, uBasisV), dot(N, uBasisW)));
  float lon = atan(E.x, E.z);
  float lat = asin(clamp(E.y, -1.0, 1.0));

  float ndotl = dot(N, uSunCam);
  float dayAmt = smoothstep(-0.15, 0.24, ndotl);
  float diffuse = clamp(ndotl * 0.92 + 0.10, 0.0, 1.0);

  vec3 dayTex = uHasDay > 0.5
    ? sampleEquirect(uDayTex, E).rgb
    : vec3(0.08, 0.20, 0.38);
  dayTex = pow(max(dayTex, vec3(0.0)), vec3(0.92)) * 1.16;

  // Blend streamed high-resolution Esri World Imagery seamlessly starting at 1.25x zoom
  float detailZoomFade = smoothstep(1.25, 1.85, uZoom);
  float satMix = 0.0;
  if (uHasSatDetail > 0.5 && detailZoomFade > 0.01) {
    vec4 satS = sampleMercatorMosaic(uSatDetailTex, uSatBounds, lon, lat);
    satMix = satS.a * detailZoomFade;
    dayTex = mix(dayTex, satS.rgb * 1.06, satMix);
  }

  float waterMask =
    smoothstep(0.015, 0.11, dayTex.b - max(dayTex.r, dayTex.g) * 0.86) *
    smoothstep(0.42, 0.14, dayTex.r);

  vec3 nightTex = uHasNight > 0.5
    ? sampleEquirect(uNightTex, E).rgb
    : vec3(0.02, 0.03, 0.05);

  float cloudRaw = 0.0;
  float cloudShadowRaw = 0.0;
  if (uHasClouds > 0.5 && uCloudMode > 0.5) {
    cloudRaw = sampleEquirect(uCloudTex, E).r;
    vec3 sunEarth = normalize(vec3(dot(uSunCam, uBasisU), dot(uSunCam, uBasisV), dot(uSunCam, uBasisW)));
    vec3 sunTang = sunEarth - E * dot(sunEarth, E);
    float stLen = length(sunTang);
    vec3 shadowE = stLen > 0.001 ? normalize(E + (sunTang / stLen) * 0.0038) : E;
    cloudShadowRaw = sampleEquirect(uCloudTex, shadowE).r;
  }

  // Softly thin global cloud deck below ~14x altitude so city blocks & live Doppler radar stay legible
  float cloudAltAtten = 1.0 - 0.68 * smoothstep(12.0, 75.0, uZoom);
  float cloudAlpha =
    smoothstep(0.16, 0.88, cloudRaw) *
    (uCloudMode > 1.5 ? 0.94 : 0.86) *
    cloudAltAtten;
  float cloudShadow = smoothstep(0.24, 0.85, cloudShadowRaw) * 0.28 * dayAmt * cloudAltAtten;

  vec3 H = normalize(uSunCam + V);
  float spec = pow(max(dot(N, H), 0.0), 46.0) * waterMask * dayAmt * (1.0 - cloudAlpha * 0.9) * (1.0 - satMix * 0.7);
  vec3 dayLit = dayTex * (0.18 + 0.92 * diffuse) * (1.0 - cloudShadow) + vec3(0.75, 0.86, 1.0) * spec * 0.34;

  // Lift moonlight illumination gently as user zooms deep into night-side cities
  float nightBaseLift = mix(0.11, 0.56, smoothstep(3.0, 22.0, uZoom));
  float cityFade = mix(1.0, 0.28, smoothstep(10.0, 60.0, uZoom));
  vec3 cityGlow = pow(max(nightTex, vec3(0.0)), vec3(0.84)) * vec3(1.5, 1.2, 0.84) * 1.55 * cityFade;
  vec3 nightLit = dayTex * nightBaseLift + cityGlow * (1.0 - cloudAlpha * 0.6);

  vec3 surfaceCol = mix(nightLit, dayLit, dayAmt);

  float twilightBand = exp(-pow((ndotl + 0.015) * 8.0, 2.0));
  surfaceCol += vec3(0.96, 0.44, 0.18) * twilightBand * 0.20 * (1.0 - 0.55 * smoothstep(8.0, 40.0, uZoom));

  if (cloudAlpha > 0.005) {
    vec3 cloudDay = vec3(0.95, 0.97, 1.0) * (0.32 + 0.76 * diffuse) + vec3(0.98, 0.56, 0.28) * twilightBand * 0.25;
    vec3 cloudNight = vec3(0.27, 0.33, 0.43) * (0.55 + 0.45 * cloudRaw);
    vec3 cloudCol = mix(cloudNight, cloudDay, dayAmt);

    if (uCloudMode > 1.5) {
      float core = smoothstep(0.74, 0.96, cloudRaw);
      vec3 irTint = mix(
        vec3(0.24, 0.86, 0.98),
        mix(vec3(0.99, 0.70, 0.20), vec3(0.96, 0.30, 0.44), smoothstep(0.88, 0.98, cloudRaw)),
        smoothstep(0.80, 0.95, cloudRaw)
      );
      cloudCol = mix(cloudCol, irTint, core * 0.85);
    }
    surfaceCol = mix(surfaceCol, cloudCol, cloudAlpha);
  }

  // Live RainViewer global Doppler precipitation radar overlay
  if (uHasRadar > 0.5 && uCloudMode > 0.5) {
    vec4 rad = sampleMercatorMosaic(uRadarTex, uRadarBounds, lon, lat);
    float radStrength = uCloudMode > 1.5 ? 0.88 : mix(0.55, 0.78, smoothstep(2.0, 12.0, uZoom));
    if (rad.a > 0.02) {
      surfaceCol = mix(surfaceCol, rad.rgb, clamp(rad.a * radStrength, 0.0, 0.88));
    }
  }

  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.2);
  vec3 atmoDay = vec3(0.36, 0.68, 1.0);
  vec3 atmoNight = vec3(0.16, 0.30, 0.52);
  vec3 atmoCol = mix(atmoNight, atmoDay, smoothstep(-0.35, 0.45, ndotl));
  float atmoStrength = mix(0.68, 0.14, clamp((uZoom - 1.0) / 16.0, 0.0, 1.0));
  surfaceCol += atmoCol * fresnel * atmoStrength;

  // Pulsing live user-location beacon scaled cleanly with zoom
  float userAng = acos(clamp(dot(E, uUserEarth), -1.0, 1.0));
  float pxScale = 1.0 / max(uZoom, 1.0);
  float dotRadius = 0.020 * pxScale;
  float ringRadius = (0.044 + 0.011 * sin(uPulse)) * pxScale;
  float ringWidth = 0.0075 * pxScale;

  if (userAng < ringRadius + ringWidth * 2.2) {
    float coreMask = 1.0 - smoothstep(dotRadius * 0.45, dotRadius, userAng);
    float ringMask = exp(-pow((userAng - ringRadius) / max(ringWidth, 1e-5), 2.0)) * 0.85;
    vec3 beaconCol = vec3(0.34, 0.72, 1.0);
    surfaceCol = mix(surfaceCol, beaconCol, ringMask);
    surfaceCol = mix(surfaceCol, vec3(0.96, 0.99, 1.0), coreMask);
  }

  float edgeAA = smoothstep(0.0, 0.018 * pxScale, sqrt(max(disc, 0.0)));
  fragColor = vec4(surfaceCol * edgeAA, edgeAA);
}
`;

function loadTextureImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load ${url}`));
    img.src = url;
  });
}

async function fetchCloudTextureImage(): Promise<{
  img: HTMLImageElement;
  source: 'live' | 'fallback';
  updatedAt: string | null;
}> {
  try {
    const resp = await fetch(`/api/earth/clouds?t=${Math.floor(Date.now() / 900_000)}`, {
      signal: AbortSignal.timeout(15_000),
    });
    if (!resp.ok) throw new Error('Cloud proxy failed');
    const sourceHeader = resp.headers.get('X-DayFlow-Clouds-Source');
    const updatedHeader = resp.headers.get('X-DayFlow-Clouds-Updated');
    const blob = await resp.blob();
    const objUrl = URL.createObjectURL(blob);
    try {
      const img = await loadTextureImage(objUrl);
      return {
        img,
        source: sourceHeader === 'live-global-wx-sat' ? 'live' : 'fallback',
        updatedAt: updatedHeader,
      };
    } finally {
      URL.revokeObjectURL(objUrl);
    }
  } catch {
    const img = await loadTextureImage('/textures/earth-clouds-fallback.jpg');
    return { img, source: 'fallback', updatedAt: null };
  }
}

interface MosaicWindow {
  readonly z: number;
  readonly x0: number;
  readonly y0: number;
  readonly uMin: number;
  readonly uSpan: number;
  readonly vMin: number;
  readonly vSpan: number;
}

class RegionalTileMosaic {
  readonly layer: 'sat' | 'radar';
  readonly gridSize: number;
  readonly atlasPx: number;
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly needCpuPixels: boolean;
  private readonly tileCache = new Map<string, HTMLImageElement>();
  private readonly inFlight = new Set<string>();
  private activeWindow: MosaicWindow | null = null;
  private desiredWindow: MosaicWindow | null = null;
  private version = 0;
  private cpuData: Uint8ClampedArray | null = null;
  private disposed = false;

  constructor(layer: 'sat' | 'radar', gridSize: number, needCpuPixels: boolean) {
    this.layer = layer;
    this.gridSize = gridSize;
    this.atlasPx = gridSize * TILE_PX;
    this.needCpuPixels = needCpuPixels;
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.atlasPx;
    this.canvas.height = this.atlasPx;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: needCpuPixels });
  }

  getVersion(): number {
    return this.version;
  }

  getBounds(): readonly [number, number, number, number] | null {
    const w = this.activeWindow;
    if (!w) return null;
    return [w.uMin, w.uSpan, w.vMin, w.vSpan];
  }

  getCpuPixels(): Uint8ClampedArray | null {
    return this.cpuData;
  }

  clearCache(): void {
    this.tileCache.clear();
    this.activeWindow = null;
    this.desiredWindow = null;
    this.ctx?.clearRect(0, 0, this.atlasPx, this.atlasPx);
    this.cpuData = null;
    this.version += 1;
  }

  dispose(): void {
    this.disposed = true;
    this.tileCache.clear();
    this.inFlight.clear();
    this.cpuData = null;
  }

  update(centerLatRad: number, centerLonRad: number, z: number): void {
    if (this.disposed || !this.ctx) return;
    const n = 2 ** z;
    const effGrid = Math.min(this.gridSize, n);
    const cLat = Math.max(-1.45, Math.min(1.45, centerLatRad));
    const mercX = centerLonRad / (Math.PI * 2) + 0.5;
    const mercY = 0.5 - Math.log(Math.tan(Math.PI * 0.25 + cLat * 0.5)) / (Math.PI * 2);
    const cx = mercX * n;
    const cy = Math.max(0, Math.min(n - 0.001, mercY * n));

    // Keep current window steady until camera pans > 0.75 tiles off center or zoom level changes
    const cur = this.desiredWindow;
    if (cur && cur.z === z) {
      const curCenterX = cur.x0 + effGrid * 0.5;
      const curCenterY = cur.y0 + effGrid * 0.5;
      let dx = cx - curCenterX;
      if (dx > n * 0.5) dx -= n;
      if (dx < -n * 0.5) dx += n;
      const dy = cy - curCenterY;
      if (Math.abs(dx) < 0.75 && Math.abs(dy) < 0.75) {
        return;
      }
    }

    const x0 = n <= effGrid ? 0 : Math.floor(cx - effGrid * 0.5 + 0.5);
    const y0 =
      n <= effGrid ? 0 : Math.max(0, Math.min(n - effGrid, Math.floor(cy - effGrid * 0.5 + 0.5)));
    const nextWin: MosaicWindow = {
      z,
      x0,
      y0,
      uMin: (((x0 / n) % 1) + 1) % 1,
      uSpan: effGrid / n,
      vMin: y0 / n,
      vSpan: effGrid / n,
    };
    this.desiredWindow = nextWin;
    this.requestWindowTiles(nextWin, effGrid);
  }

  private tileKey(z: number, wx: number, y: number): string {
    return `${z}/${wx}/${y}`;
  }

  private requestWindowTiles(win: MosaicWindow, effGrid: number): void {
    const n = 2 ** win.z;
    let missingCount = 0;

    // Fetch center tiles first so the focal viewport sharpens immediately
    const order: Array<{ gx: number; gy: number; dist: number }> = [];
    const mid = (effGrid - 1) * 0.5;
    for (let gy = 0; gy < effGrid; gy += 1) {
      for (let gx = 0; gx < effGrid; gx += 1) {
        order.push({ gx, gy, dist: Math.hypot(gx - mid, gy - mid) });
      }
    }
    order.sort((a, b) => a.dist - b.dist);

    for (const { gx, gy } of order) {
      const wx = (((win.x0 + gx) % n) + n) % n;
      const ty = win.y0 + gy;
      if (ty < 0 || ty >= n) continue;
      const key = this.tileKey(win.z, wx, ty);
      if (this.tileCache.has(key)) continue;
      missingCount += 1;
      if (this.inFlight.has(key)) continue;
      this.inFlight.add(key);

      const url = `/api/earth/tile/${this.layer}/${win.z}/${wx}/${ty}`;
      void loadTextureImage(url)
        .then((img) => {
          this.inFlight.delete(key);
          if (this.disposed) return;
          this.tileCache.set(key, img);
          while (this.tileCache.size > 360) {
            const oldest = this.tileCache.keys().next().value;
            if (oldest === undefined) break;
            this.tileCache.delete(oldest);
          }
          if (this.desiredWindow === win) {
            this.tryPaintWindow(win, effGrid);
          }
        })
        .catch(() => {
          this.inFlight.delete(key);
        });
    }

    if (missingCount < effGrid * effGrid) {
      this.tryPaintWindow(win, effGrid);
    }
  }

  // Paint highest-available cached ancestor tile underneath any missing/loading high-z cell
  private drawAncestorFallback(
    z: number,
    wx: number,
    ty: number,
    dstX: number,
    dstY: number,
    dstSize: number,
  ): boolean {
    if (!this.ctx) return false;
    for (let dz = 1; dz <= 4 && z - dz >= 2; dz += 1) {
      const pz = z - dz;
      const factor = 2 ** dz;
      const px = Math.floor(wx / factor);
      const py = Math.floor(ty / factor);
      const pImg = this.tileCache.get(this.tileKey(pz, px, py));
      if (pImg) {
        const subPx = TILE_PX / factor;
        const sx = (wx - px * factor) * subPx;
        const sy = (ty - py * factor) * subPx;
        this.ctx.drawImage(pImg, sx, sy, subPx, subPx, dstX, dstY, dstSize, dstSize);
        return true;
      }
    }
    return false;
  }

  private tryPaintWindow(win: MosaicWindow, effGrid: number): void {
    if (!this.ctx || this.disposed) return;
    const n = 2 ** win.z;
    const cellPx = this.atlasPx / effGrid;
    const cMin = Math.floor(effGrid * 0.5) - 1;
    const cMax = cMin + 1;

    let centerReady = 0;
    let totalReady = 0;
    for (let gy = 0; gy < effGrid; gy += 1) {
      for (let gx = 0; gx < effGrid; gx += 1) {
        const wx = (((win.x0 + gx) % n) + n) % n;
        const ty = win.y0 + gy;
        if (this.tileCache.has(this.tileKey(win.z, wx, ty))) {
          totalReady += 1;
          if (gx >= cMin && gx <= cMax && gy >= cMin && gy <= cMax) centerReady += 1;
        }
      }
    }
    if (totalReady === 0) return;
    if (this.activeWindow && this.activeWindow !== win && centerReady < 3) {
      return;
    }

    this.ctx.clearRect(0, 0, this.atlasPx, this.atlasPx);
    for (let gy = 0; gy < effGrid; gy += 1) {
      for (let gx = 0; gx < effGrid; gx += 1) {
        const wx = (((win.x0 + gx) % n) + n) % n;
        const ty = win.y0 + gy;
        const dstX = gx * cellPx;
        const dstY = gy * cellPx;
        const img = this.tileCache.get(this.tileKey(win.z, wx, ty));
        if (img) {
          this.ctx.drawImage(img, dstX, dstY, cellPx, cellPx);
        } else {
          this.drawAncestorFallback(win.z, wx, ty, dstX, dstY, cellPx);
        }
      }
    }

    this.activeWindow = win;
    if (this.needCpuPixels) {
      this.cpuData = this.ctx.getImageData(0, 0, this.atlasPx, this.atlasPx).data;
    }
    this.version += 1;
  }
}

function computeDesiredTileZoom(
  centerLatRad: number,
  zoom: number,
  canvasWidthPx: number,
  canvasHeightPx: number,
  maxZ: number,
  minZ: number,
  isRadar = false,
): number {
  const cosLat = Math.max(0.2, Math.cos(centerLatRad));
  const minDim = Math.max(1, Math.min(canvasWidthPx, canvasHeightPx));
  const maxDim = Math.max(canvasWidthPx, canvasHeightPx);
  const aspect = Math.min(2.2, maxDim / minDim);
  // Surface arc along the WIDER viewport axis so the 6x6 tile mosaic covers 100% edge-to-edge
  const arcRadWide = ((CAM_DIST - 1) * (0.5 * HALF_TAN_AT_ONE * aspect)) / Math.max(zoom, 1);
  const tilesAcrossWide = isRadar ? 3.2 : 4.8;
  const raw = Math.floor(
    Math.log2((tilesAcrossWide * Math.PI * cosLat) / Math.max(arcRadWide, 1e-6)),
  );
  return Math.max(minZ, Math.min(maxZ, raw));
}

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function createPlaceholderTexture(
  gl: WebGL2RenderingContext,
  transparent = false,
): WebGLTexture | null {
  const tex = gl.createTexture();
  if (!tex) return null;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA,
    1,
    1,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    transparent ? new Uint8Array([0, 0, 0, 0]) : new Uint8Array([14, 24, 42, 255]),
  );
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, transparent ? gl.CLAMP_TO_EDGE : gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}

function uploadSourceToTexture(
  gl: WebGL2RenderingContext,
  tex: WebGLTexture,
  source: TexImageSource,
  anisoExt: EXT_texture_filter_anisotropic | null,
  clampEdge = false,
): void {
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, clampEdge ? gl.CLAMP_TO_EDGE : gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  if (anisoExt) {
    const maxAniso = gl.getParameter(anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number;
    gl.texParameterf(
      gl.TEXTURE_2D,
      anisoExt.TEXTURE_MAX_ANISOTROPY_EXT,
      Math.min(16, maxAniso || 1),
    );
  }
}

function tryCreateWebgl2Renderer(
  canvas: HTMLCanvasElement,
  onCloudSync?: (info: SatelliteCloudSyncInfo) => void,
): PhotoEarthRenderer | null {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: true,
    powerPreference: 'high-performance',
    premultipliedAlpha: true,
  });
  if (!gl) return null;

  const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }

  const program = gl.createProgram();
  if (!program) return null;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }

  const vao = gl.createVertexArray();
  const dayTex = createPlaceholderTexture(gl);
  const nightTex = createPlaceholderTexture(gl);
  const cloudTex = createPlaceholderTexture(gl);
  const satDetailTex = createPlaceholderTexture(gl, true);
  const radarTex = createPlaceholderTexture(gl, true);
  if (!vao || !dayTex || !nightTex || !cloudTex || !satDetailTex || !radarTex) return null;

  const anisoExt = gl.getExtension('EXT_texture_filter_anisotropic');
  const bindShaderProgram = gl.useProgram.bind(gl);

  const satMosaic = new RegionalTileMosaic('sat', SAT_GRID_SIZE, false);
  const radarMosaic = new RegionalTileMosaic('radar', RADAR_GRID_SIZE, false);
  let uploadedSatVersion = -1;
  let uploadedRadarVersion = -1;

  const loc = {
    resolution: gl.getUniformLocation(program, 'uResolution'),
    basisU: gl.getUniformLocation(program, 'uBasisU'),
    basisV: gl.getUniformLocation(program, 'uBasisV'),
    basisW: gl.getUniformLocation(program, 'uBasisW'),
    sunCam: gl.getUniformLocation(program, 'uSunCam'),
    userEarth: gl.getUniformLocation(program, 'uUserEarth'),
    zoom: gl.getUniformLocation(program, 'uZoom'),
    baseRadiusFrac: gl.getUniformLocation(program, 'uBaseRadiusFrac'),
    pulse: gl.getUniformLocation(program, 'uPulse'),
    cloudMode: gl.getUniformLocation(program, 'uCloudMode'),
    hasDay: gl.getUniformLocation(program, 'uHasDay'),
    hasNight: gl.getUniformLocation(program, 'uHasNight'),
    hasClouds: gl.getUniformLocation(program, 'uHasClouds'),
    hasSatDetail: gl.getUniformLocation(program, 'uHasSatDetail'),
    hasRadar: gl.getUniformLocation(program, 'uHasRadar'),
    satBounds: gl.getUniformLocation(program, 'uSatBounds'),
    radarBounds: gl.getUniformLocation(program, 'uRadarBounds'),
    dayTex: gl.getUniformLocation(program, 'uDayTex'),
    nightTex: gl.getUniformLocation(program, 'uNightTex'),
    cloudTex: gl.getUniformLocation(program, 'uCloudTex'),
    satDetailTex: gl.getUniformLocation(program, 'uSatDetailTex'),
    radarTex: gl.getUniformLocation(program, 'uRadarTex'),
  };

  let disposed = false;
  let hasDay = false;
  let hasNight = false;
  let hasClouds = false;

  const loadClouds = async (): Promise<void> => {
    try {
      const res = await fetchCloudTextureImage();
      if (disposed) return;
      uploadSourceToTexture(gl, cloudTex, res.img, anisoExt);
      hasClouds = true;
      radarMosaic.clearCache();
      onCloudSync?.({ source: res.source, updatedAt: res.updatedAt });
    } catch {
      /* Stay clear if offline */
    }
  };

  void loadTextureImage('/textures/earth-day-4k.jpg')
    .then((img) => {
      if (disposed) return;
      uploadSourceToTexture(gl, dayTex, img, anisoExt);
      hasDay = true;
    })
    .catch(() => undefined);

  void loadTextureImage('/textures/earth-night-4k.jpg')
    .then((img) => {
      if (disposed) return;
      uploadSourceToTexture(gl, nightTex, img, anisoExt);
      hasNight = true;
    })
    .catch(() => undefined);

  void loadClouds();
  const timer = window.setInterval(() => void loadClouds(), 10 * 60_000);

  return {
    kind: 'webgl2',
    isReady: () => hasDay,
    resize(width, height, dpr) {
      if (disposed) return;
      const w = Math.max(1, Math.round(width * dpr));
      const h = Math.max(1, Math.round(height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
    },
    render(opts) {
      if (disposed) return;
      const centerLat = Math.asin(Math.max(-1, Math.min(1, opts.basis[1][2])));
      const centerLon = Math.atan2(opts.basis[0][2], opts.basis[2][2]);

      if (opts.zoom >= 1.25) {
        const zSat = computeDesiredTileZoom(
          centerLat,
          opts.zoom,
          canvas.width,
          canvas.height,
          18,
          3,
          false,
        );
        satMosaic.update(centerLat, centerLon, zSat);
      }
      if (opts.cloudMode !== 'clear') {
        const zRad =
          opts.zoom < 1.8
            ? 2
            : computeDesiredTileZoom(centerLat, opts.zoom, canvas.width, canvas.height, 7, 2, true);
        radarMosaic.update(centerLat, centerLon, zRad);
      }

      if (satMosaic.getVersion() !== uploadedSatVersion && satMosaic.getBounds()) {
        uploadedSatVersion = satMosaic.getVersion();
        uploadSourceToTexture(gl, satDetailTex, satMosaic.canvas, anisoExt, true);
      }
      if (radarMosaic.getVersion() !== uploadedRadarVersion && radarMosaic.getBounds()) {
        uploadedRadarVersion = radarMosaic.getVersion();
        uploadSourceToTexture(gl, radarTex, radarMosaic.canvas, anisoExt, true);
      }

      const sunCam: Vec3 = earthToCam(sunVector(opts.now), opts.basis);
      const userEarth: Vec3 = toEarthVector(opts.locale.latitude, opts.locale.longitude);
      const satBounds = satMosaic.getBounds();
      const radarBounds = radarMosaic.getBounds();

      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      bindShaderProgram(program);
      gl.bindVertexArray(vao);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, dayTex);
      gl.uniform1i(loc.dayTex, 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, nightTex);
      gl.uniform1i(loc.nightTex, 1);

      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, cloudTex);
      gl.uniform1i(loc.cloudTex, 2);

      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, satDetailTex);
      gl.uniform1i(loc.satDetailTex, 3);

      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, radarTex);
      gl.uniform1i(loc.radarTex, 4);

      gl.uniform2f(loc.resolution, canvas.width, canvas.height);
      gl.uniform3f(loc.basisU, opts.basis[0][0], opts.basis[0][1], opts.basis[0][2]);
      gl.uniform3f(loc.basisV, opts.basis[1][0], opts.basis[1][1], opts.basis[1][2]);
      gl.uniform3f(loc.basisW, opts.basis[2][0], opts.basis[2][1], opts.basis[2][2]);
      gl.uniform3f(loc.sunCam, sunCam[0], sunCam[1], sunCam[2]);
      gl.uniform3f(loc.userEarth, userEarth[0], userEarth[1], userEarth[2]);
      gl.uniform1f(loc.zoom, opts.zoom);
      gl.uniform1f(loc.baseRadiusFrac, BASE_RADIUS_FRAC);
      gl.uniform1f(loc.pulse, opts.pulse);
      gl.uniform1f(loc.cloudMode, opts.cloudMode === 'clear' ? 0 : opts.cloudMode === 'ir' ? 2 : 1);
      gl.uniform1f(loc.hasDay, hasDay ? 1 : 0);
      gl.uniform1f(loc.hasNight, hasNight ? 1 : 0);
      gl.uniform1f(loc.hasClouds, hasClouds ? 1 : 0);
      gl.uniform1f(loc.hasSatDetail, satBounds ? 1 : 0);
      gl.uniform1f(loc.hasRadar, radarBounds ? 1 : 0);
      if (satBounds) {
        gl.uniform4f(loc.satBounds, satBounds[0], satBounds[1], satBounds[2], satBounds[3]);
      } else {
        gl.uniform4f(loc.satBounds, 0, 1, 0, 1);
      }
      if (radarBounds) {
        gl.uniform4f(
          loc.radarBounds,
          radarBounds[0],
          radarBounds[1],
          radarBounds[2],
          radarBounds[3],
        );
      } else {
        gl.uniform4f(loc.radarBounds, 0, 1, 0, 1);
      }

      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    refreshLiveClouds: loadClouds,
    dispose() {
      disposed = true;
      window.clearInterval(timer);
      satMosaic.dispose();
      radarMosaic.dispose();
      gl.deleteTexture(dayTex);
      gl.deleteTexture(nightTex);
      gl.deleteTexture(cloudTex);
      gl.deleteTexture(satDetailTex);
      gl.deleteTexture(radarTex);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
    },
  };
}

interface TextureBuffer {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

function rasterizeImageToBuffer(img: HTMLImageElement, w: number, h: number): TextureBuffer | null {
  const off = document.createElement('canvas');
  off.width = w;
  off.height = h;
  const ctx = off.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, w, h);
  return { data: ctx.getImageData(0, 0, w, h).data, width: w, height: h };
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function sampleBilinearEquirect(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  uNorm: number,
  vNorm: number,
  outRgb: [number, number, number],
): void {
  const fx = uNorm * w - 0.5;
  const fy = vNorm * h - 0.5;
  let x0 = Math.floor(fx);
  const wx = fx - x0;
  x0 = ((x0 % w) + w) % w;
  const x1 = x0 + 1 >= w ? 0 : x0 + 1;

  let y0 = Math.floor(fy);
  const wy = fy - y0;
  if (y0 < 0) y0 = 0;
  else if (y0 >= h) y0 = h - 1;
  const y1 = y0 + 1 >= h ? h - 1 : y0 + 1;

  const i00 = (y0 * w + x0) * 4;
  const i10 = (y0 * w + x1) * 4;
  const i01 = (y1 * w + x0) * 4;
  const i11 = (y1 * w + x1) * 4;
  const w00 = (1 - wx) * (1 - wy);
  const w10 = wx * (1 - wy);
  const w01 = (1 - wx) * wy;
  const w11 = wx * wy;
  const inv = 1 / 255;

  outRgb[0] =
    ((data[i00] ?? 0) * w00 +
      (data[i10] ?? 0) * w10 +
      (data[i01] ?? 0) * w01 +
      (data[i11] ?? 0) * w11) *
    inv;
  outRgb[1] =
    ((data[i00 + 1] ?? 0) * w00 +
      (data[i10 + 1] ?? 0) * w10 +
      (data[i01 + 1] ?? 0) * w01 +
      (data[i11 + 1] ?? 0) * w11) *
    inv;
  outRgb[2] =
    ((data[i00 + 2] ?? 0) * w00 +
      (data[i10 + 2] ?? 0) * w10 +
      (data[i01 + 2] ?? 0) * w01 +
      (data[i11 + 2] ?? 0) * w11) *
    inv;
}

function sampleBilinearMercator(
  data: Uint8ClampedArray,
  atlasPx: number,
  bounds: readonly [number, number, number, number],
  mercX: number,
  mercY: number,
  outRgba: [number, number, number, number],
): boolean {
  let diffX = mercX - bounds[0];
  diffX = diffX - Math.floor(diffX);
  const du = diffX / bounds[1];
  const dv = (mercY - bounds[2]) / bounds[3];
  if (du < 0 || du > 1 || dv < 0 || dv > 1) return false;

  const fx = du * (atlasPx - 1);
  const fy = dv * (atlasPx - 1);
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(atlasPx - 1, x0 + 1);
  const y1 = Math.min(atlasPx - 1, y0 + 1);
  const wx = fx - x0;
  const wy = fy - y0;

  const i00 = (y0 * atlasPx + x0) * 4;
  const i10 = (y0 * atlasPx + x1) * 4;
  const i01 = (y1 * atlasPx + x0) * 4;
  const i11 = (y1 * atlasPx + x1) * 4;
  const w00 = (1 - wx) * (1 - wy);
  const w10 = wx * (1 - wy);
  const w01 = (1 - wx) * wy;
  const w11 = wx * wy;
  const inv = 1 / 255;

  const a =
    ((data[i00 + 3] ?? 0) * w00 +
      (data[i10 + 3] ?? 0) * w10 +
      (data[i01 + 3] ?? 0) * w01 +
      (data[i11 + 3] ?? 0) * w11) *
    inv;
  if (a < 0.01) return false;

  const uEdge = bounds[1] < 0.99 ? smoothstep(0, 0.04, du) * smoothstep(1, 0.96, du) : 1;
  const vEdge = smoothstep(0, 0.04, dv) * smoothstep(1, 0.96, dv);

  outRgba[0] =
    ((data[i00] ?? 0) * w00 +
      (data[i10] ?? 0) * w10 +
      (data[i01] ?? 0) * w01 +
      (data[i11] ?? 0) * w11) *
    inv;
  outRgba[1] =
    ((data[i00 + 1] ?? 0) * w00 +
      (data[i10 + 1] ?? 0) * w10 +
      (data[i01 + 1] ?? 0) * w01 +
      (data[i11 + 1] ?? 0) * w11) *
    inv;
  outRgba[2] =
    ((data[i00 + 2] ?? 0) * w00 +
      (data[i10 + 2] ?? 0) * w10 +
      (data[i01 + 2] ?? 0) * w01 +
      (data[i11 + 2] ?? 0) * w11) *
    inv;
  outRgba[3] = a * uEdge * vEdge;
  return true;
}

/**
 * Software ray-traced photorealistic 2D canvas renderer used automatically whenever WebGL2
 * is unavailable (e.g. hardware acceleration disabled, VMs, headless checks).
 * Uses the exact same 4K NASA Blue Marble, Black Marble night lights, live `/api/earth/clouds`,
 * bilinear sampling, Esri World Imagery deep zoom tiles, and RainViewer live Doppler radar.
 */
function createSoftwarePhotoRenderer(
  canvas: HTMLCanvasElement,
  onCloudSync?: (info: SatelliteCloudSyncInfo) => void,
): PhotoEarthRenderer | null {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  let disposed = false;
  let dayBuf: TextureBuffer | null = null;
  let nightBuf: TextureBuffer | null = null;
  let cloudBuf: TextureBuffer | null = null;
  const satMosaic = new RegionalTileMosaic('sat', SAT_GRID_SIZE, true);
  const radarMosaic = new RegionalTileMosaic('radar', RADAR_GRID_SIZE, true);

  let imgData: ImageData | null = null;
  let renderW = 540;
  let renderH = 480;
  let lastRenderKey = '';

  const loadClouds = async (): Promise<void> => {
    try {
      const res = await fetchCloudTextureImage();
      if (disposed) return;
      cloudBuf = rasterizeImageToBuffer(res.img, 2048, 1024);
      radarMosaic.clearCache();
      lastRenderKey = '';
      onCloudSync?.({ source: res.source, updatedAt: res.updatedAt });
    } catch {
      /* Ignore offline */
    }
  };

  void loadTextureImage('/textures/earth-day-4k.jpg')
    .then((img) => {
      if (disposed) return;
      dayBuf = rasterizeImageToBuffer(img, 4096, 2048);
      lastRenderKey = '';
    })
    .catch(() => undefined);

  void loadTextureImage('/textures/earth-night-4k.jpg')
    .then((img) => {
      if (disposed) return;
      nightBuf = rasterizeImageToBuffer(img, 2048, 1024);
      lastRenderKey = '';
    })
    .catch(() => undefined);

  void loadClouds();
  const timer = window.setInterval(() => void loadClouds(), 10 * 60_000);

  const tmpDay: [number, number, number] = [0, 0, 0];
  const tmpNight: [number, number, number] = [0, 0, 0];
  const tmpCloud: [number, number, number] = [0, 0, 0];
  const tmpSat: [number, number, number, number] = [0, 0, 0, 0];
  const tmpRad: [number, number, number, number] = [0, 0, 0, 0];

  return {
    kind: 'canvas2d-photo',
    isReady: () => dayBuf !== null,
    resize(width, height) {
      if (disposed) return;
      const scale = Math.min(1, 760 / Math.max(width, height, 1));
      const w = Math.max(240, Math.round(width * scale));
      const h = Math.max(240, Math.round(height * scale));
      if (w !== renderW || h !== renderH || canvas.width !== w || canvas.height !== h) {
        renderW = w;
        renderH = h;
        canvas.width = w;
        canvas.height = h;
        imgData = ctx.createImageData(w, h);
        lastRenderKey = '';
      }
    },
    render(opts) {
      if (disposed || !dayBuf) return;
      if (!imgData) {
        canvas.width = renderW;
        canvas.height = renderH;
        imgData = ctx.createImageData(renderW, renderH);
      }

      const centerLat = Math.asin(Math.max(-1, Math.min(1, opts.basis[1][2])));
      const centerLon = Math.atan2(opts.basis[0][2], opts.basis[2][2]);

      if (opts.zoom >= 1.25) {
        const zSat = computeDesiredTileZoom(
          centerLat,
          opts.zoom,
          canvas.width,
          canvas.height,
          18,
          3,
          false,
        );
        satMosaic.update(centerLat, centerLon, zSat);
      }
      if (opts.cloudMode !== 'clear') {
        const zRad =
          opts.zoom < 1.8
            ? 2
            : computeDesiredTileZoom(centerLat, opts.zoom, canvas.width, canvas.height, 7, 2, true);
        radarMosaic.update(centerLat, centerLon, zRad);
      }

      const satVer = satMosaic.getVersion();
      const radVer = radarMosaic.getVersion();
      const pulseStep = Math.round(opts.pulse * 4);
      const key = `${opts.basis[0][0].toFixed(4)}|${opts.basis[1][2].toFixed(4)}|${opts.zoom.toFixed(3)}|${opts.cloudMode}|${pulseStep}|${satVer}|${radVer}|${dayBuf ? 1 : 0}${nightBuf ? 1 : 0}${cloudBuf ? 1 : 0}`;
      if (key === lastRenderKey) return;
      lastRenderKey = key;

      const out = imgData.data;
      const w = renderW;
      const h = renderH;
      const minDim = Math.min(w, h);
      const halfW = w * 0.5;
      const halfH = h * 0.5;

      const fovTan = HALF_TAN_AT_ONE / Math.max(opts.zoom, 1);

      const u = opts.basis[0];
      const v = opts.basis[1];
      const wb = opts.basis[2];
      const sunCam = earthToCam(sunVector(opts.now), opts.basis);
      const sx = sunCam[0];
      const sy = sunCam[1];
      const sz = sunCam[2];
      const userE = toEarthVector(opts.locale.latitude, opts.locale.longitude);
      const uex = userE[0];
      const uey = userE[1];
      const uez = userE[2];

      const dData = dayBuf.data;
      const nData = nightBuf?.data ?? null;
      const nTexW = nightBuf?.width ?? 2048;
      const nTexH = nightBuf?.height ?? 1024;
      const cData = cloudBuf?.data ?? null;
      const cTexW = cloudBuf?.width ?? 2048;
      const cTexH = cloudBuf?.height ?? 1024;
      const texW = dayBuf.width;
      const texH = dayBuf.height;
      const satData = satMosaic.getCpuPixels();
      const satBounds = satMosaic.getBounds();
      const radData = radarMosaic.getCpuPixels();
      const radBounds = radarMosaic.getBounds();

      const invTwoPi = 1 / (Math.PI * 2);
      const invPi = 1 / Math.PI;
      const showClouds = opts.cloudMode !== 'clear' && cData !== null;
      const showRadar = opts.cloudMode !== 'clear' && radData !== null && radBounds !== null;
      const irBoost = opts.cloudMode === 'ir';

      const detailZoomFade = smoothstep(1.25, 1.85, opts.zoom);
      const useSatDetail = detailZoomFade > 0.01 && satData !== null && satBounds !== null;
      const cloudAltAtten = 1 - 0.68 * smoothstep(12, 75, opts.zoom);
      const nightBaseLift = 0.11 + (0.56 - 0.11) * smoothstep(3, 22, opts.zoom);
      const cityFade = 1 - 0.72 * smoothstep(10, 60, opts.zoom);
      const twZoomFade = 1 - 0.55 * smoothstep(8, 40, opts.zoom);
      const radStrength = irBoost ? 0.88 : 0.55 + 0.23 * smoothstep(2, 12, opts.zoom);

      const pxScale = 1 / Math.max(opts.zoom, 1);
      const dotR = 0.02 * pxScale;
      const ringR = (0.044 + 0.011 * Math.sin(opts.pulse)) * pxScale;
      const ringW = 0.0075 * pxScale;
      const beaconMaxAng = ringR + ringW * 2.2;
      const haloDecay = 22 + Math.min(1, (opts.zoom - 1) / 8) * 34;
      const atmoStrength = 0.68 - Math.min(1, (opts.zoom - 1) / 16) * 0.54;
      const camDist2 = CAM_DIST * CAM_DIST;

      for (let py = 0; py < h; py += 1) {
        const ny = (py - halfH) / minDim;
        const rdy0 = ny * fovTan;
        const rowOff = py * w * 4;
        for (let px = 0; px < w; px += 1) {
          const nx = (px - halfW) / minDim;
          const rdx0 = nx * fovTan;
          const invLen = 1 / Math.hypot(rdx0, rdy0, -1);
          const rdx = rdx0 * invLen;
          const rdy = rdy0 * invLen;
          const rdz = -invLen;

          const disc = 1 - camDist2 * (rdx * rdx + rdy * rdy);
          const b = CAM_DIST * rdz;
          const idx = rowOff + px * 4;

          if (disc < 0) {
            const tC = Math.max(-b, 0);
            const cx = rdx * tC;
            const cy = rdy * tC;
            const cz = CAM_DIST + rdz * tC;
            const clen = Math.hypot(cx, cy, cz);
            const distFromLimb = clen - 1;
            if (distFromLimb > 0.24) {
              out[idx] = 0;
              out[idx + 1] = 0;
              out[idx + 2] = 0;
              out[idx + 3] = 0;
              continue;
            }
            const limbSun = smoothstep(-0.45, 0.55, (cx * sx + cy * sy + cz * sz) / clen);
            const glow = Math.exp(-distFromLimb * haloDecay) * (0.28 + 0.52 * limbSun);
            if (glow < 0.008) {
              out[idx] = 0;
              out[idx + 1] = 0;
              out[idx + 2] = 0;
              out[idx + 3] = 0;
              continue;
            }
            out[idx] = Math.round(62 + 52 * limbSun);
            out[idx + 1] = Math.round(112 + 80 * limbSun);
            out[idx + 2] = Math.round(184 + 71 * limbSun);
            out[idx + 3] = Math.min(220, Math.round(glow * 255));
            continue;
          }

          const sqrtDisc = Math.sqrt(disc);
          const t = -b - sqrtDisc;
          const hitX = rdx * t;
          const hitY = rdy * t;
          const hitZ = CAM_DIST + rdz * t;

          const ex = hitX * u[0] + hitY * u[1] + hitZ * u[2];
          const ey = hitX * v[0] + hitY * v[1] + hitZ * v[2];
          const ez = hitX * wb[0] + hitY * wb[1] + hitZ * wb[2];

          const lon = Math.atan2(ex, ez);
          const lat = Math.asin(Math.max(-1, Math.min(1, ey)));
          const uNorm = lon * invTwoPi + 0.5;
          const vNorm = 0.5 - lat * invPi;

          sampleBilinearEquirect(dData, texW, texH, uNorm, vNorm, tmpDay);
          let dayR = tmpDay[0] * 1.16;
          let dayG = tmpDay[1] * 1.16;
          let dayB = tmpDay[2] * 1.16;

          const needMerc = useSatDetail || showRadar;
          let mercX = 0;
          let mercY = 0;
          if (needMerc) {
            const cLat = Math.max(-1.4835, Math.min(1.4835, lat));
            mercX = uNorm;
            mercY = 0.5 - Math.log(Math.tan(Math.PI * 0.25 + cLat * 0.5)) * invTwoPi;
          }

          if (useSatDetail && satData && satBounds) {
            if (
              sampleBilinearMercator(satData, satMosaic.atlasPx, satBounds, mercX, mercY, tmpSat)
            ) {
              const sm = tmpSat[3] * detailZoomFade;
              dayR += (tmpSat[0] * 1.06 - dayR) * sm;
              dayG += (tmpSat[1] * 1.06 - dayG) * sm;
              dayB += (tmpSat[2] * 1.06 - dayB) * sm;
            }
          }

          const ndotl = hitX * sx + hitY * sy + hitZ * sz;
          const dayAmt = smoothstep(-0.15, 0.24, ndotl);
          const diffuse = Math.max(0, Math.min(1, ndotl * 0.92 + 0.1));

          let cloudAlpha = 0;
          let cloudRaw = 0;
          if (showClouds && cData) {
            sampleBilinearEquirect(cData, cTexW, cTexH, uNorm, vNorm, tmpCloud);
            cloudRaw = tmpCloud[0];
            cloudAlpha = smoothstep(0.16, 0.88, cloudRaw) * (irBoost ? 0.94 : 0.86) * cloudAltAtten;
          }

          const dayMul = 0.18 + 0.92 * diffuse;
          const litDayR = dayR * dayMul;
          const litDayG = dayG * dayMul;
          const litDayB = dayB * dayMul;

          let nr = 0;
          let ng = 0;
          let nb = 0;
          if (nData && dayAmt < 0.99) {
            sampleBilinearEquirect(nData, nTexW, nTexH, uNorm, vNorm, tmpNight);
            const cDim = (1 - cloudAlpha * 0.6) * cityFade;
            nr = tmpNight[0] * 1.9 * cDim;
            ng = tmpNight[1] * 1.5 * cDim;
            nb = tmpNight[2] * 1.05 * cDim;
          }

          const litNightR = dayR * nightBaseLift + nr;
          const litNightG = dayG * nightBaseLift + ng;
          const litNightB = dayB * nightBaseLift + nb;

          let r = litNightR + (litDayR - litNightR) * dayAmt;
          let g = litNightG + (litDayG - litNightG) * dayAmt;
          let bl = litNightB + (litDayB - litNightB) * dayAmt;

          const twArg = (ndotl + 0.015) * 8;
          const tw = Math.exp(-(twArg * twArg)) * twZoomFade;
          r += 0.2 * tw;
          g += 0.09 * tw;
          bl += 0.038 * tw;

          if (cloudAlpha > 0.01) {
            const cDay = 0.32 + 0.76 * diffuse;
            let cr = 0.95 * cDay + 0.24 * tw;
            let cg = 0.97 * cDay + 0.13 * tw;
            let cb = 1.0 * cDay + 0.055 * tw;
            const cNightScale = 0.55 + 0.45 * cloudRaw;
            const cnr = 0.27 * cNightScale;
            const cng = 0.33 * cNightScale;
            const cnb = 0.43 * cNightScale;
            cr = cnr + (cr - cnr) * dayAmt;
            cg = cng + (cg - cng) * dayAmt;
            cb = cnb + (cb - cnb) * dayAmt;

            if (irBoost && cloudRaw > 0.74) {
              const core = smoothstep(0.74, 0.96, cloudRaw) * 0.85;
              const hi = smoothstep(0.8, 0.95, cloudRaw);
              const extreme = smoothstep(0.88, 0.98, cloudRaw);
              const midR = 0.99 + (0.96 - 0.99) * extreme;
              const midG = 0.7 + (0.3 - 0.7) * extreme;
              const midB = 0.2 + (0.44 - 0.2) * extreme;
              const irR = 0.24 + (midR - 0.24) * hi;
              const irG = 0.86 + (midG - 0.86) * hi;
              const irB = 0.98 + (midB - 0.98) * hi;
              cr += (irR - cr) * core;
              cg += (irG - cg) * core;
              cb += (irB - cb) * core;
            }
            r += (cr - r) * cloudAlpha;
            g += (cg - g) * cloudAlpha;
            bl += (cb - bl) * cloudAlpha;
          }

          if (showRadar && radData && radBounds) {
            if (
              sampleBilinearMercator(radData, radarMosaic.atlasPx, radBounds, mercX, mercY, tmpRad)
            ) {
              const ra = Math.min(0.88, tmpRad[3] * radStrength);
              if (ra > 0.015) {
                r += (tmpRad[0] - r) * ra;
                g += (tmpRad[1] - g) * ra;
                bl += (tmpRad[2] - bl) * ra;
              }
            }
          }

          const ndotv = Math.max(0, -(hitX * rdx + hitY * rdy + hitZ * rdz));
          const fres = (1 - ndotv) ** 3.2 * atmoStrength;
          const sunRim = smoothstep(-0.35, 0.45, ndotl);
          r += (0.16 + 0.2 * sunRim) * fres;
          g += (0.3 + 0.38 * sunRim) * fres;
          bl += (0.52 + 0.48 * sunRim) * fres;

          const dotUser = ex * uex + ey * uey + ez * uez;
          if (dotUser > 0.92) {
            const ang = Math.acos(Math.min(1, dotUser));
            if (ang < beaconMaxAng) {
              const ringMask = Math.exp(-(((ang - ringR) / Math.max(ringW, 1e-5)) ** 2)) * 0.85;
              const coreMask = 1 - smoothstep(dotR * 0.45, dotR, ang);
              r = r + (0.34 - r) * ringMask;
              g = g + (0.72 - g) * ringMask;
              bl = bl + (1.0 - bl) * ringMask;
              r = r + (0.96 - r) * coreMask;
              g = g + (0.99 - g) * coreMask;
              bl = bl + (1.0 - bl) * coreMask;
            }
          }

          const edgeAA = smoothstep(0, 0.022 * pxScale, sqrtDisc);
          out[idx] = Math.min(255, Math.max(0, Math.round(r * 255)));
          out[idx + 1] = Math.min(255, Math.max(0, Math.round(g * 255)));
          out[idx + 2] = Math.min(255, Math.max(0, Math.round(bl * 255)));
          out[idx + 3] = Math.round(edgeAA * 255);
        }
      }

      ctx.putImageData(imgData, 0, 0);
    },
    refreshLiveClouds: loadClouds,
    dispose() {
      disposed = true;
      window.clearInterval(timer);
      satMosaic.dispose();
      radarMosaic.dispose();
      dayBuf = null;
      nightBuf = null;
      cloudBuf = null;
      imgData = null;
    },
  };
}

export function createWebglEarthRenderer(
  canvas: HTMLCanvasElement,
  onCloudSync?: (info: SatelliteCloudSyncInfo) => void,
): PhotoEarthRenderer | null {
  return (
    tryCreateWebgl2Renderer(canvas, onCloudSync) ?? createSoftwarePhotoRenderer(canvas, onCloudSync)
  );
}
