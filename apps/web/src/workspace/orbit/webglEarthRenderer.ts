import {
  EARTH_BASE_RADIUS_FRAC,
  EARTH_CAM_DIST,
  EARTH_HALF_TAN_AT_ONE,
  type EarthCameraPose,
  solveEarthCamera,
} from './earthCamera';
import { type Basis3, earthToCam, sunVector, toEarthVector, type Vec3 } from './earthRenderer';

export { EARTH_BASE_RADIUS_FRAC, EARTH_CAM_DIST, EARTH_HALF_TAN_AT_ONE };

export type CloudDisplayMode = 'live' | 'ir' | 'clear';

export interface SatelliteCloudSyncInfo {
  readonly source: 'live' | 'fallback' | 'loading';
  readonly updatedAt: string | null;
}

export interface EarthImageryConfig {
  readonly imageryProvider: 'mapbox' | 'esri-clarity';
  readonly tileSize: 256 | 512;
  readonly maxZoom: number;
  readonly attribution: string;
}

const DEFAULT_IMAGERY_CONFIG: EarthImageryConfig = {
  imageryProvider: 'esri-clarity',
  tileSize: 256,
  maxZoom: 18,
  attribution: 'Esri World Imagery Clarity',
};

export interface WebglEarthFrameOptions {
  readonly basis: Basis3;
  readonly zoom: number;
  readonly locale: { readonly latitude: number; readonly longitude: number };
  readonly pulse: number;
  readonly cloudMode: CloudDisplayMode;
  readonly showLabels: boolean;
  /** When true (reduced-motion / Keep-still / pointer-hover freeze), hold visible texture commits. */
  readonly frozen?: boolean;
  /** Explicit user pose override (optional pre-solved camera pose). */
  readonly pose?: EarthCameraPose;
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

const SAT_NEAR_GRID_SIZE = 8; // 2048×2048 focal crisp atlas
const SAT_FAR_GRID_SIZE = 6; // 1536×1536 z-2 backdrop covering oblique horizon
const LABELS_GRID_SIZE = 6; // 1536×1536 CSS-pixel baked labels atlas
const RADAR_GRID_SIZE = 4; // 1024×1024 Doppler radar atlas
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
uniform vec3 uCamRo;
uniform vec3 uCamFwd;
uniform vec3 uCamRight;
uniform vec3 uCamDown;
uniform float uFovTan;
uniform vec2 uCenterSinCosLat;
uniform vec3 uSunCam;
uniform vec3 uUserEarth;
uniform float uZoom;
uniform float uPulse;
uniform float uCloudMode;
uniform float uShowLabels;
uniform float uHasDay;
uniform float uHasNight;
uniform float uHasClouds;
uniform float uHasSatNear;
uniform float uHasSatFar;
uniform float uHasLabels;
uniform float uHasRadar;
// RTC tile window descriptors: (relCenterTileX, relCenterTileY, n = 2^z, effGrid)
uniform vec4 uSatNearRtc;
uniform vec4 uSatFarRtc;
uniform vec4 uLabelsRtc;
uniform vec4 uRadarRtc;

uniform sampler2D uDayTex;
uniform sampler2D uNightTex;
uniform sampler2D uCloudTex;
uniform sampler2D uSatNearTex;
uniform sampler2D uSatFarTex;
uniform sampler2D uLabelsTex;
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

// Relative-to-center (RTC) Web Mercator tile mosaic sampling:
// All inputs stay small relative to camera center so deep 1000x zoom has full float32 precision.
vec4 sampleMercatorRtc(
  sampler2D tex,
  vec4 rtc,
  float dMercX,
  float dMercY,
  vec2 dMercDx,
  vec2 dMercDy,
  float edgeFeather
) {
  float n = rtc.z;
  float effGrid = rtc.w;
  float rawX = rtc.x + dMercX * n;
  float wrappedX = rawX - n * floor((rawX - effGrid * 0.5) / n + 0.5);
  float du = wrappedX / effGrid;
  float dv = (rtc.y + dMercY * n) / effGrid;
  if (du < 0.0 || du > 1.0 || dv < 0.0 || dv > 1.0) {
    return vec4(0.0);
  }
  float scale = n / effGrid;
  vec4 c = textureGrad(tex, vec2(du, dv), dMercDx * scale, dMercDy * scale);
  float uEdge =
    effGrid < n - 0.5
      ? smoothstep(0.0, edgeFeather, du) * smoothstep(1.0, 1.0 - edgeFeather, du)
      : 1.0;
  float vEdge = smoothstep(0.0, edgeFeather, dv) * smoothstep(1.0, 1.0 - edgeFeather, dv);
  return vec4(c.rgb, c.a * uEdge * vEdge);
}

void main() {
  float minDim = min(uResolution.x, uResolution.y);
  vec2 p = vec2(
    (gl_FragCoord.x - uResolution.x * 0.5) / minDim,
    -(gl_FragCoord.y - uResolution.y * 0.5) / minDim
  );

  vec3 rd = normalize(uCamFwd + p.x * uFovTan * uCamRight + p.y * uFovTan * uCamDown);

  // Cancellation-free ray-sphere intersection valid for oblique cameras and 1000x deep zoom
  float b = dot(uCamRo, rd);
  vec3 closest = uCamRo - b * rd;
  float disc = 1.0 - dot(closest, closest);

  if (b >= 0.0 || disc < 0.0) {
    float tClosest = max(0.0, -b);
    vec3 skyPt = uCamRo + rd * tClosest;
    float h = max(0.0, length(skyPt) - 1.0);
    float limbSun = smoothstep(-0.45, 0.55, dot(normalize(skyPt), uSunCam));
    float haloDecay = mix(22.0, 48.0, clamp((uZoom - 1.0) / 6.0, 0.0, 1.0));
    float glow = exp(-h * haloDecay) * (0.30 + 0.54 * limbSun);
    vec3 haloCol = mix(vec3(0.22, 0.44, 0.74), vec3(0.46, 0.78, 1.0), limbSun);
    if (glow < 0.004) discard;
    float a = clamp(glow, 0.0, 0.88);
    fragColor = vec4(haloCol * a, a);
    return;
  }

  float sqrtDisc = sqrt(disc);
  vec3 N = normalize(closest - rd * sqrtDisc);
  vec3 V = -rd;
  vec3 E = normalize(vec3(dot(N, uBasisU), dot(N, uBasisV), dot(N, uBasisW)));

  // Exact local-frame Mercator deltas relative to camera center (zero global float32 subtraction)
  float sinPhi0 = uCenterSinCosLat.x;
  float cosPhi0 = uCenterSinCosLat.y;
  float meridZ = sinPhi0 * N.y + cosPhi0 * N.z;
  float dLon = atan(N.x, meridZ);
  float nzMinusOne = -(N.x * N.x + N.y * N.y) / (1.0 + max(N.z, 0.0));
  float dSinLat = -cosPhi0 * N.y + sinPhi0 * nzMinusOne;
  float s1 = clamp(sinPhi0 + dSinLat, -0.9961, 0.9961);
  float dMercX = dLon / TAU;
  float mercArg = clamp(dSinLat / max(1.0 - s1 * sinPhi0, 1e-5), -0.999999, 0.999999);
  float dMercY = -(0.5 * log((1.0 + mercArg) / (1.0 - mercArg))) / TAU;
  vec2 dMerc = vec2(dMercX, dMercY);
  vec2 dMercDx = dFdx(dMerc);
  vec2 dMercDy = dFdy(dMerc);

  float ndotl = dot(N, uSunCam);
  float dayAmt = smoothstep(-0.15, 0.24, ndotl);
  float diffuse = clamp(ndotl * 0.92 + 0.10, 0.0, 1.0);

  vec3 dayTex = uHasDay > 0.5
    ? sampleEquirect(uDayTex, E).rgb
    : vec3(0.08, 0.20, 0.38);
  dayTex = pow(max(dayTex, vec3(0.0)), vec3(0.92)) * 1.16;

  // Dual-LOD high-DPI Esri satellite imagery:
  // Far (z-2) covers the oblique horizon; Near (z) delivers 1:1 Retina focal sharpness.
  float detailZoomFade = smoothstep(1.9, 2.45, uZoom);
  float satMix = 0.0;
  if (detailZoomFade > 0.01) {
    if (uHasSatFar > 0.5) {
      vec4 farS = sampleMercatorRtc(uSatFarTex, uSatFarRtc, dMercX, dMercY, dMercDx, dMercDy, 0.05);
      float fm = farS.a * detailZoomFade;
      dayTex = mix(dayTex, farS.rgb * 1.06, fm);
      satMix = max(satMix, fm);
    }
    if (uHasSatNear > 0.5) {
      vec4 nearS = sampleMercatorRtc(
        uSatNearTex,
        uSatNearRtc,
        dMercX,
        dMercY,
        dMercDx,
        dMercDy,
        0.035
      );
      float nm = nearS.a * detailZoomFade;
      dayTex = mix(dayTex, nearS.rgb * 1.06, nm);
      satMix = max(satMix, nm);
    }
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

  // Lift night-side visibility smoothly as user zooms in, and completely clear the low-res
  // 4K Black Marble glow above ~6.5x so high-DPI Mapbox/Esri city detail renders razor-sharp.
  float nightBaseLift = mix(0.18, 0.94, smoothstep(1.8, 9.5, uZoom));
  float cityFade = 1.0 - smoothstep(2.2, 6.5, uZoom);
  vec3 cityGlow = pow(max(nightTex, vec3(0.0)), vec3(0.84)) * vec3(1.45, 1.18, 0.84) * 1.45 * cityFade;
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
    vec4 rad = sampleMercatorRtc(uRadarTex, uRadarRtc, dMercX, dMercY, dMercDx, dMercDy, 0.05);
    float radStrength = uCloudMode > 1.5 ? 0.88 : mix(0.55, 0.78, smoothstep(2.0, 12.0, uZoom));
    if (rad.a > 0.02) {
      surfaceCol = mix(surfaceCol, rad.rgb, clamp(rad.a * radStrength, 0.0, 0.88));
    }
  }

  // Translucent Esri map labels & borders composited cleanly above lighting/clouds,
  // fading gracefully toward the foreshortened horizon limb so text never smears.
  float ndotv = max(dot(N, V), 0.0);
  if (uShowLabels > 0.5 && uHasLabels > 0.5 && uZoom >= 1.75) {
    float horizonLabelFade = smoothstep(0.22, 0.52, ndotv);
    float zoomLabelFade = smoothstep(1.75, 2.6, uZoom);
    if (horizonLabelFade * zoomLabelFade > 0.02) {
      vec4 lbl = sampleMercatorRtc(uLabelsTex, uLabelsRtc, dMercX, dMercY, dMercDx, dMercDy, 0.04);
      float la = clamp(lbl.a * 0.88 * horizonLabelFade * zoomLabelFade, 0.0, 0.92);
      if (la > 0.01) {
        surfaceCol = mix(surfaceCol, lbl.rgb, la);
      }
    }
  }

  float fresnel = pow(1.0 - ndotv, 3.0);
  vec3 atmoDay = vec3(0.36, 0.70, 1.0);
  vec3 atmoNight = vec3(0.18, 0.34, 0.58);
  vec3 atmoCol = mix(atmoNight, atmoDay, smoothstep(-0.35, 0.45, ndotl));
  float atmoStrength = mix(0.76, 0.14, clamp((uZoom - 1.0) / 16.0, 0.0, 1.0));
  surfaceCol += atmoCol * fresnel * atmoStrength;

  // Crisp glowing user-location beacon scaled cleanly with zoom; smoothly fades away
  // when zoomed into metro/street detail (22x–52x) so the map center is completely unobstructed.
  float beaconFade = 1.0 - smoothstep(22.0, 52.0, uZoom);
  float pxScale = 1.0 / max(uZoom, 1.0);
  if (beaconFade > 0.01) {
    float userAng = acos(clamp(dot(E, uUserEarth), -1.0, 1.0));
    float dotRadius = 0.016 * pxScale;
    float ringRadius = (0.036 + 0.008 * sin(uPulse)) * pxScale;
    float ringWidth = 0.006 * pxScale;

    if (userAng < ringRadius + ringWidth * 2.2) {
      float coreMask = (1.0 - smoothstep(dotRadius * 0.45, dotRadius, userAng)) * beaconFade;
      float ringMask = exp(-pow((userAng - ringRadius) / max(ringWidth, 1e-5), 2.0)) * 0.88 * beaconFade;
      vec3 beaconCol = vec3(0.34, 0.78, 1.0);
      surfaceCol = mix(surfaceCol, beaconCol, ringMask);
      surfaceCol = mix(surfaceCol, vec3(0.97, 0.99, 1.0), coreMask);
    }
  }

  float edgeAA = smoothstep(0.0, 0.018 * pxScale, sqrtDisc);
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

async function fetchEarthImageryConfig(): Promise<EarthImageryConfig> {
  try {
    const resp = await fetch('/api/earth/config', { signal: AbortSignal.timeout(4_000) });
    if (!resp.ok) return DEFAULT_IMAGERY_CONFIG;
    const raw = (await resp.json()) as Partial<EarthImageryConfig>;
    if (raw.imageryProvider === 'mapbox' && raw.tileSize === 512) {
      return {
        imageryProvider: 'mapbox',
        tileSize: 512,
        maxZoom: typeof raw.maxZoom === 'number' ? raw.maxZoom : 20,
        attribution: typeof raw.attribution === 'string' ? raw.attribution : 'Mapbox @2x · Maxar',
      };
    }
    return {
      imageryProvider: 'esri-clarity',
      tileSize: 256,
      maxZoom: typeof raw.maxZoom === 'number' ? raw.maxZoom : 18,
      attribution:
        typeof raw.attribution === 'string' ? raw.attribution : 'Esri World Imagery Clarity',
    };
  } catch {
    return DEFAULT_IMAGERY_CONFIG;
  }
}

interface MosaicWindow {
  readonly z: number;
  readonly x0: number;
  readonly y0: number;
  readonly effGrid: number;
}

class RegionalTileMosaic {
  readonly layer: 'sat' | 'radar' | 'labels';
  gridSize: number;
  tilePx: number;
  atlasPx: number;
  providerTag: string;
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly needCpuPixels: boolean;
  private readonly tileCache = new Map<string, HTMLImageElement>();
  private readonly missingTiles = new Set<string>();
  private readonly inFlight = new Set<string>();
  private activeWindow: MosaicWindow | null = null;
  private desiredWindow: MosaicWindow | null = null;
  private version = 0;
  private pendingCommit = false;
  private hasCommittedOnce = false;
  private cpuData: Uint8ClampedArray | null = null;
  private disposed = false;

  constructor(
    layer: 'sat' | 'radar' | 'labels',
    gridSize: number,
    needCpuPixels: boolean,
    tilePx = TILE_PX,
    providerTag = 'default',
  ) {
    this.layer = layer;
    this.gridSize = gridSize;
    this.tilePx = tilePx;
    this.atlasPx = gridSize * tilePx;
    this.providerTag = providerTag;
    this.needCpuPixels = needCpuPixels;
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.atlasPx;
    this.canvas.height = this.atlasPx;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: needCpuPixels });
  }

  reconfigure(gridSize: number, tilePx: number, providerTag = this.providerTag): void {
    const nextAtlas = gridSize * tilePx;
    const providerChanged = providerTag !== this.providerTag;
    if (
      !providerChanged &&
      this.gridSize === gridSize &&
      this.tilePx === tilePx &&
      this.atlasPx === nextAtlas
    ) {
      return;
    }
    this.gridSize = gridSize;
    this.tilePx = tilePx;
    this.atlasPx = nextAtlas;
    this.providerTag = providerTag;
    this.canvas.width = nextAtlas;
    this.canvas.height = nextAtlas;
    if (providerChanged) {
      this.tileCache.clear();
      this.missingTiles.clear();
      this.inFlight.clear();
    }
    this.activeWindow = null;
    this.desiredWindow = null;
    this.pendingCommit = false;
    this.cpuData = null;
    this.version += 1;
  }

  getVersion(): number {
    return this.version;
  }

  getActiveWindow(): MosaicWindow | null {
    return this.activeWindow;
  }

  /**
   * Computes float64 RTC uniform `(relCenterTileX, relCenterTileY, n, effGrid)` relative to the
   * current camera center `(centerLatRad, centerLonRad)` so the GPU never subtracts large global coords.
   */
  getRtcUniform(
    centerLatRad: number,
    centerLonRad: number,
  ): readonly [number, number, number, number] | null {
    const w = this.activeWindow;
    if (!w) return null;
    const n = 2 ** w.z;
    const cLat = Math.max(-1.4835, Math.min(1.4835, centerLatRad));
    const mercX = centerLonRad / (Math.PI * 2) + 0.5;
    const mercY = 0.5 - Math.log(Math.tan(Math.PI * 0.25 + cLat * 0.5)) / (Math.PI * 2);
    const centerTileX = mercX * n;
    const centerTileY = mercY * n;
    let relX = centerTileX - w.x0;
    relX = relX - n * Math.floor((relX - w.effGrid * 0.5) / n + 0.5);
    const relY = centerTileY - w.y0;
    return [relX, relY, n, w.effGrid];
  }

  getCpuPixels(): Uint8ClampedArray | null {
    return this.cpuData;
  }

  clearCache(): void {
    this.tileCache.clear();
    this.missingTiles.clear();
    this.activeWindow = null;
    this.desiredWindow = null;
    this.pendingCommit = false;
    this.ctx?.clearRect(0, 0, this.atlasPx, this.atlasPx);
    this.cpuData = null;
    this.version += 1;
  }

  dispose(): void {
    this.disposed = true;
    this.tileCache.clear();
    this.missingTiles.clear();
    this.inFlight.clear();
    this.cpuData = null;
  }

  /**
   * Updates the desired tile window. While `frozen` is true (and an initial frame has committed),
   * newly fetched tiles are staged in memory without altering displayed pixels until unfrozen.
   */
  update(centerLatRad: number, centerLonRad: number, z: number, frozen: boolean): void {
    if (this.disposed || !this.ctx) return;

    // Flush staged tile commits as soon as stage thaws
    if (!frozen && this.pendingCommit && this.desiredWindow) {
      this.pendingCommit = false;
      this.tryPaintWindow(this.desiredWindow);
    }

    const n = 2 ** z;
    const effGrid = Math.min(this.gridSize, n);
    const cLat = Math.max(-1.45, Math.min(1.45, centerLatRad));
    const mercX = centerLonRad / (Math.PI * 2) + 0.5;
    const mercY = 0.5 - Math.log(Math.tan(Math.PI * 0.25 + cLat * 0.5)) / (Math.PI * 2);
    const cx = mercX * n;
    const cy = Math.max(0, Math.min(n - 0.001, mercY * n));

    const cur = this.desiredWindow;
    if (cur && cur.z === z) {
      const curCenterX = cur.x0 + effGrid * 0.5;
      const curCenterY = cur.y0 + effGrid * 0.5;
      let dx = cx - curCenterX;
      if (dx > n * 0.5) dx -= n;
      if (dx < -n * 0.5) dx += n;
      const dy = cy - curCenterY;
      if (Math.abs(dx) < 0.85 && Math.abs(dy) < 0.85) {
        return;
      }
    }

    const x0 = n <= effGrid ? 0 : Math.floor(cx - effGrid * 0.5 + 0.5);
    const y0 =
      n <= effGrid ? 0 : Math.max(0, Math.min(n - effGrid, Math.floor(cy - effGrid * 0.5 + 0.5)));
    const nextWin: MosaicWindow = { z, x0, y0, effGrid };
    this.desiredWindow = nextWin;
    this.requestWindowTiles(nextWin, frozen);
  }

  private tileKey(z: number, wx: number, y: number): string {
    return `${z}/${wx}/${y}`;
  }

  private requestWindowTiles(win: MosaicWindow, frozen: boolean): void {
    const n = 2 ** win.z;
    const effGrid = win.effGrid;
    let missingCount = 0;

    // Fetch center tiles first so focal viewport sharpens immediately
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
      if (this.tileCache.has(key) || this.missingTiles.has(key)) continue;
      missingCount += 1;
      if (this.inFlight.has(key)) continue;
      this.inFlight.add(key);

      const url =
        this.layer === 'sat'
          ? `/api/earth/tile/${this.layer}/${win.z}/${wx}/${ty}?p=${encodeURIComponent(this.providerTag)}`
          : `/api/earth/tile/${this.layer}/${win.z}/${wx}/${ty}`;
      void fetch(url)
        .then(async (resp) => {
          if (resp.status === 404) {
            this.missingTiles.add(key);
            if (this.missingTiles.size > 600) {
              const first = this.missingTiles.values().next().value;
              if (first !== undefined) this.missingTiles.delete(first);
            }
            return null;
          }
          if (!resp.ok) return null;
          const blob = await resp.blob();
          const objUrl = URL.createObjectURL(blob);
          try {
            return await loadTextureImage(objUrl);
          } finally {
            URL.revokeObjectURL(objUrl);
          }
        })
        .then((img) => {
          this.inFlight.delete(key);
          if (this.disposed || !img) return;
          this.tileCache.set(key, img);
          while (this.tileCache.size > 420) {
            const oldest = this.tileCache.keys().next().value;
            if (oldest === undefined) break;
            this.tileCache.delete(oldest);
          }
          if (this.desiredWindow === win) {
            if (frozen && this.hasCommittedOnce) {
              this.pendingCommit = true;
            } else {
              this.tryPaintWindow(win);
            }
          }
        })
        .catch(() => {
          this.inFlight.delete(key);
        });
    }

    if (missingCount < effGrid * effGrid) {
      if (frozen && this.hasCommittedOnce) {
        this.pendingCommit = true;
      } else {
        this.tryPaintWindow(win);
      }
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
        const srcW = pImg.naturalWidth || this.tilePx;
        const srcH = pImg.naturalHeight || this.tilePx;
        const subW = srcW / factor;
        const subH = srcH / factor;
        const sx = (wx - px * factor) * subW;
        const sy = (ty - py * factor) * subH;
        this.ctx.drawImage(pImg, sx, sy, subW, subH, dstX, dstY, dstSize, dstSize);
        return true;
      }
    }
    return false;
  }

  private tryPaintWindow(win: MosaicWindow): void {
    if (!this.ctx || this.disposed) return;
    const n = 2 ** win.z;
    const effGrid = win.effGrid;
    const cellPx = this.atlasPx / effGrid;
    const cMin = Math.floor(effGrid * 0.5) - 1;
    const cMax = cMin + 1;

    let centerReady = 0;
    let totalReady = 0;
    for (let gy = 0; gy < effGrid; gy += 1) {
      for (let gx = 0; gx < effGrid; gx += 1) {
        const wx = (((win.x0 + gx) % n) + n) % n;
        const ty = win.y0 + gy;
        const key = this.tileKey(win.z, wx, ty);
        if (this.tileCache.has(key)) {
          totalReady += 1;
          if (gx >= cMin && gx <= cMax && gy >= cMin && gy <= cMax) centerReady += 1;
        }
      }
    }
    if (totalReady === 0) return;
    if (this.activeWindow && this.activeWindow !== win && centerReady < 2) {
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
    this.hasCommittedOnce = true;
    if (this.needCpuPixels) {
      this.cpuData = this.ctx.getImageData(0, 0, this.atlasPx, this.atlasPx).data;
    }
    this.version += 1;
  }
}

/**
 * Computes optimal Web Mercator tile zoom `z` from actual screen pixels (physical px for Retina
 * satellite imagery, CSS px for baked Esri labels) with hysteresis to avoid wheel churn.
 */
function computeDesiredTileZoom(
  centerLatRad: number,
  pose: EarthCameraPose,
  targetSpanPx: number,
  minDimPx: number,
  gridSize: number,
  maxZ: number,
  minZ: number,
  prevZ: number | null,
  tilePx = TILE_PX,
  oversample = 1.0,
): number {
  const cosLat = Math.max(0.22, Math.cos(centerLatRad));
  // Ground arc across `targetSpanPx` along the central horizontal window at target distance
  const spanFrac = targetSpanPx / Math.max(1, minDimPx);
  const groundArcRad = pose.targetDist * pose.fovTan * spanFrac;
  // Oversample imagery tiles (~1.45×) and bias upward so Retina pixels never upscale soft tiles,
  // while keeping the active `gridSize` atlas covering the focal viewport cleanly.
  const desiredTiles = Math.min(
    gridSize - 0.85,
    Math.max(2.8, (targetSpanPx * oversample) / tilePx),
  );
  const exact = Math.log2((desiredTiles * 2 * Math.PI * cosLat) / Math.max(groundArcRad, 1e-6));

  let z: number;
  if (prevZ !== null && Math.abs(exact - prevZ) < 0.32) {
    z = prevZ;
  } else {
    z = oversample > 1.05 ? Math.ceil(exact - 0.12) : Math.round(exact);
  }
  return Math.max(minZ, Math.min(maxZ, z));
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
  onImageryConfig?: (cfg: EarthImageryConfig) => void,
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
  const satNearTex = createPlaceholderTexture(gl, true);
  const satFarTex = createPlaceholderTexture(gl, true);
  const labelsTex = createPlaceholderTexture(gl, true);
  const radarTex = createPlaceholderTexture(gl, true);
  if (
    !vao ||
    !dayTex ||
    !nightTex ||
    !cloudTex ||
    !satNearTex ||
    !satFarTex ||
    !labelsTex ||
    !radarTex
  ) {
    return null;
  }

  const anisoExt = gl.getExtension('EXT_texture_filter_anisotropic');
  const maxTexSize = (gl.getParameter(gl.MAX_TEXTURE_SIZE) as number) || 4096;
  const bindShaderProgram = gl.useProgram.bind(gl);

  let imageryConfig: EarthImageryConfig = DEFAULT_IMAGERY_CONFIG;
  let configReady = false;
  const satNearMosaic = new RegionalTileMosaic(
    'sat',
    SAT_NEAR_GRID_SIZE,
    false,
    TILE_PX,
    'esri-clarity',
  );
  const satFarMosaic = new RegionalTileMosaic(
    'sat',
    SAT_FAR_GRID_SIZE,
    false,
    TILE_PX,
    'esri-clarity',
  );
  const labelsMosaic = new RegionalTileMosaic('labels', LABELS_GRID_SIZE, false, TILE_PX);
  const radarMosaic = new RegionalTileMosaic('radar', RADAR_GRID_SIZE, false, TILE_PX);
  let uploadedSatNearVer = -1;
  let uploadedSatFarVer = -1;
  let uploadedLabelsVer = -1;
  let uploadedRadarVer = -1;
  let lastSatNearZ: number | null = null;
  let lastLabelsZ: number | null = null;
  let lastRadarZ: number | null = null;
  let currentDpr = 1;
  let cssWidth = 600;
  let cssHeight = 400;

  const loc = {
    resolution: gl.getUniformLocation(program, 'uResolution'),
    basisU: gl.getUniformLocation(program, 'uBasisU'),
    basisV: gl.getUniformLocation(program, 'uBasisV'),
    basisW: gl.getUniformLocation(program, 'uBasisW'),
    camRo: gl.getUniformLocation(program, 'uCamRo'),
    camFwd: gl.getUniformLocation(program, 'uCamFwd'),
    camRight: gl.getUniformLocation(program, 'uCamRight'),
    camDown: gl.getUniformLocation(program, 'uCamDown'),
    fovTan: gl.getUniformLocation(program, 'uFovTan'),
    centerSinCosLat: gl.getUniformLocation(program, 'uCenterSinCosLat'),
    sunCam: gl.getUniformLocation(program, 'uSunCam'),
    userEarth: gl.getUniformLocation(program, 'uUserEarth'),
    zoom: gl.getUniformLocation(program, 'uZoom'),
    pulse: gl.getUniformLocation(program, 'uPulse'),
    cloudMode: gl.getUniformLocation(program, 'uCloudMode'),
    showLabels: gl.getUniformLocation(program, 'uShowLabels'),
    hasDay: gl.getUniformLocation(program, 'uHasDay'),
    hasNight: gl.getUniformLocation(program, 'uHasNight'),
    hasClouds: gl.getUniformLocation(program, 'uHasClouds'),
    hasSatNear: gl.getUniformLocation(program, 'uHasSatNear'),
    hasSatFar: gl.getUniformLocation(program, 'uHasSatFar'),
    hasLabels: gl.getUniformLocation(program, 'uHasLabels'),
    hasRadar: gl.getUniformLocation(program, 'uHasRadar'),
    satNearRtc: gl.getUniformLocation(program, 'uSatNearRtc'),
    satFarRtc: gl.getUniformLocation(program, 'uSatFarRtc'),
    labelsRtc: gl.getUniformLocation(program, 'uLabelsRtc'),
    radarRtc: gl.getUniformLocation(program, 'uRadarRtc'),
    dayTex: gl.getUniformLocation(program, 'uDayTex'),
    nightTex: gl.getUniformLocation(program, 'uNightTex'),
    cloudTex: gl.getUniformLocation(program, 'uCloudTex'),
    satNearTex: gl.getUniformLocation(program, 'uSatNearTex'),
    satFarTex: gl.getUniformLocation(program, 'uSatFarTex'),
    labelsTex: gl.getUniformLocation(program, 'uLabelsTex'),
    radarTex: gl.getUniformLocation(program, 'uRadarTex'),
  };

  let disposed = false;
  let hasDay = false;
  let hasNight = false;
  let hasClouds = false;
  let pendingCloudImg: HTMLImageElement | null = null;
  let isFrozenNow = false;

  const loadClouds = async (): Promise<void> => {
    try {
      const res = await fetchCloudTextureImage();
      if (disposed) return;
      if (isFrozenNow && hasClouds) {
        pendingCloudImg = res.img;
      } else {
        uploadSourceToTexture(gl, cloudTex, res.img, anisoExt);
        hasClouds = true;
        radarMosaic.clearCache();
      }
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

  void fetchEarthImageryConfig().then((cfg) => {
    if (disposed) return;
    imageryConfig = cfg;
    configReady = true;
    if (cfg.tileSize === 512) {
      // 8×8 @ 512px = 4096×4096 (16.7 MP focal Retina atlas) on standard WebGL2 GPUs
      const nearGrid = maxTexSize >= 4096 ? 8 : maxTexSize >= 3072 ? 6 : 4;
      const farGrid = maxTexSize >= 3072 ? 6 : 4;
      satNearMosaic.reconfigure(nearGrid, 512, cfg.imageryProvider);
      satFarMosaic.reconfigure(farGrid, 512, cfg.imageryProvider);
      lastSatNearZ = null;
    } else {
      satNearMosaic.reconfigure(SAT_NEAR_GRID_SIZE, 256, cfg.imageryProvider);
      satFarMosaic.reconfigure(SAT_FAR_GRID_SIZE, 256, cfg.imageryProvider);
    }
    canvas.setAttribute('data-earth-provider', cfg.imageryProvider);
    onImageryConfig?.(cfg);
  });
  canvas.setAttribute('data-renderer', 'webgl2');

  void loadClouds();
  const timer = window.setInterval(() => void loadClouds(), 10 * 60_000);

  return {
    kind: 'webgl2',
    isReady: () => hasDay,
    resize(width, height, dpr) {
      if (disposed) return;
      currentDpr = Math.max(1, Math.min(2.5, dpr));
      cssWidth = Math.max(1, width);
      cssHeight = Math.max(1, height);
      const w = Math.max(1, Math.round(cssWidth * currentDpr));
      const h = Math.max(1, Math.round(cssHeight * currentDpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
    },
    render(opts) {
      if (disposed) return;
      const frozen = Boolean(opts.frozen);
      isFrozenNow = frozen;

      if (!frozen && pendingCloudImg) {
        uploadSourceToTexture(gl, cloudTex, pendingCloudImg, anisoExt);
        pendingCloudImg = null;
        hasClouds = true;
        radarMosaic.clearCache();
      }

      const pose = opts.pose ?? solveEarthCamera(opts.zoom, cssWidth, cssHeight);
      const centerLat = Math.asin(Math.max(-1, Math.min(1, opts.basis[1][2])));
      const centerLon = Math.atan2(opts.basis[0][2], opts.basis[2][2]);

      const physMinDim = Math.max(1, Math.min(canvas.width, canvas.height));
      const physMaxDim = Math.max(canvas.width, canvas.height);
      const cssMinDim = Math.max(1, Math.min(cssWidth, cssHeight));
      const cssMaxDim = Math.max(cssWidth, cssHeight);

      if (configReady && opts.zoom >= 1.85) {
        // Imagery uses physical (DPR) pixels + 1.45× supersampling so Mapbox @2x / Esri tiles stay razor-sharp
        const zNear = computeDesiredTileZoom(
          centerLat,
          pose,
          physMaxDim,
          physMinDim,
          satNearMosaic.gridSize,
          imageryConfig.maxZoom,
          4,
          lastSatNearZ,
          imageryConfig.tileSize,
          1.45,
        );
        lastSatNearZ = zNear;
        canvas.setAttribute('data-tile-z', String(zNear));
        const zFar = Math.max(3, zNear - 2);
        satNearMosaic.update(centerLat, centerLon, zNear, frozen);
        satFarMosaic.update(centerLat, centerLon, zFar, frozen);
      }

      if (opts.showLabels && opts.zoom >= 1.75) {
        // Baked Esri labels use CSS pixels so text stays comfortably legible on 2×/3× Retina displays
        const zLabels = computeDesiredTileZoom(
          centerLat,
          pose,
          cssMaxDim,
          cssMinDim,
          LABELS_GRID_SIZE,
          17,
          3,
          lastLabelsZ,
        );
        lastLabelsZ = zLabels;
        labelsMosaic.update(centerLat, centerLon, zLabels, frozen);
      }

      if (opts.cloudMode !== 'clear') {
        const zRad =
          opts.zoom < 1.8
            ? 2
            : computeDesiredTileZoom(
                centerLat,
                pose,
                cssMaxDim,
                cssMinDim,
                RADAR_GRID_SIZE,
                7,
                2,
                lastRadarZ,
              );
        lastRadarZ = zRad;
        radarMosaic.update(centerLat, centerLon, zRad, frozen);
      }

      if (satNearMosaic.getVersion() !== uploadedSatNearVer && satNearMosaic.getActiveWindow()) {
        uploadedSatNearVer = satNearMosaic.getVersion();
        uploadSourceToTexture(gl, satNearTex, satNearMosaic.canvas, anisoExt, true);
      }
      if (satFarMosaic.getVersion() !== uploadedSatFarVer && satFarMosaic.getActiveWindow()) {
        uploadedSatFarVer = satFarMosaic.getVersion();
        uploadSourceToTexture(gl, satFarTex, satFarMosaic.canvas, anisoExt, true);
      }
      if (labelsMosaic.getVersion() !== uploadedLabelsVer && labelsMosaic.getActiveWindow()) {
        uploadedLabelsVer = labelsMosaic.getVersion();
        uploadSourceToTexture(gl, labelsTex, labelsMosaic.canvas, anisoExt, true);
      }
      if (radarMosaic.getVersion() !== uploadedRadarVer && radarMosaic.getActiveWindow()) {
        uploadedRadarVer = radarMosaic.getVersion();
        uploadSourceToTexture(gl, radarTex, radarMosaic.canvas, anisoExt, true);
      }

      const sunCam: Vec3 = earthToCam(sunVector(opts.now), opts.basis);
      const userEarth: Vec3 = toEarthVector(opts.locale.latitude, opts.locale.longitude);
      const satNearRtc = satNearMosaic.getRtcUniform(centerLat, centerLon);
      const satFarRtc = satFarMosaic.getRtcUniform(centerLat, centerLon);
      const labelsRtc = labelsMosaic.getRtcUniform(centerLat, centerLon);
      const radarRtc = radarMosaic.getRtcUniform(centerLat, centerLon);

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
      gl.bindTexture(gl.TEXTURE_2D, satNearTex);
      gl.uniform1i(loc.satNearTex, 3);

      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, satFarTex);
      gl.uniform1i(loc.satFarTex, 4);

      gl.activeTexture(gl.TEXTURE5);
      gl.bindTexture(gl.TEXTURE_2D, labelsTex);
      gl.uniform1i(loc.labelsTex, 5);

      gl.activeTexture(gl.TEXTURE6);
      gl.bindTexture(gl.TEXTURE_2D, radarTex);
      gl.uniform1i(loc.radarTex, 6);

      gl.uniform2f(loc.resolution, canvas.width, canvas.height);
      gl.uniform3f(loc.basisU, opts.basis[0][0], opts.basis[0][1], opts.basis[0][2]);
      gl.uniform3f(loc.basisV, opts.basis[1][0], opts.basis[1][1], opts.basis[1][2]);
      gl.uniform3f(loc.basisW, opts.basis[2][0], opts.basis[2][1], opts.basis[2][2]);
      gl.uniform3f(loc.camRo, pose.ro[0], pose.ro[1], pose.ro[2]);
      gl.uniform3f(loc.camFwd, pose.fwd[0], pose.fwd[1], pose.fwd[2]);
      gl.uniform3f(loc.camRight, pose.right[0], pose.right[1], pose.right[2]);
      gl.uniform3f(loc.camDown, pose.down[0], pose.down[1], pose.down[2]);
      gl.uniform1f(loc.fovTan, pose.fovTan);
      gl.uniform2f(loc.centerSinCosLat, Math.sin(centerLat), Math.cos(centerLat));
      gl.uniform3f(loc.sunCam, sunCam[0], sunCam[1], sunCam[2]);
      gl.uniform3f(loc.userEarth, userEarth[0], userEarth[1], userEarth[2]);
      gl.uniform1f(loc.zoom, opts.zoom);
      gl.uniform1f(loc.pulse, opts.pulse);
      gl.uniform1f(loc.cloudMode, opts.cloudMode === 'clear' ? 0 : opts.cloudMode === 'ir' ? 2 : 1);
      gl.uniform1f(loc.showLabels, opts.showLabels ? 1 : 0);
      gl.uniform1f(loc.hasDay, hasDay ? 1 : 0);
      gl.uniform1f(loc.hasNight, hasNight ? 1 : 0);
      gl.uniform1f(loc.hasClouds, hasClouds ? 1 : 0);
      gl.uniform1f(loc.hasSatNear, satNearRtc ? 1 : 0);
      gl.uniform1f(loc.hasSatFar, satFarRtc ? 1 : 0);
      gl.uniform1f(loc.hasLabels, labelsRtc ? 1 : 0);
      gl.uniform1f(loc.hasRadar, radarRtc ? 1 : 0);

      const setRtc = (
        uLoc: WebGLUniformLocation | null,
        rtc: readonly [number, number, number, number] | null,
      ): void => {
        if (rtc) gl.uniform4f(uLoc, rtc[0], rtc[1], rtc[2], rtc[3]);
        else gl.uniform4f(uLoc, 0, 0, 1, 1);
      };
      setRtc(loc.satNearRtc, satNearRtc);
      setRtc(loc.satFarRtc, satFarRtc);
      setRtc(loc.labelsRtc, labelsRtc);
      setRtc(loc.radarRtc, radarRtc);

      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    refreshLiveClouds: loadClouds,
    dispose() {
      disposed = true;
      window.clearInterval(timer);
      satNearMosaic.dispose();
      satFarMosaic.dispose();
      labelsMosaic.dispose();
      radarMosaic.dispose();
      gl.deleteTexture(dayTex);
      gl.deleteTexture(nightTex);
      gl.deleteTexture(cloudTex);
      gl.deleteTexture(satNearTex);
      gl.deleteTexture(satFarTex);
      gl.deleteTexture(labelsTex);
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

function sampleBilinearRtc(
  data: Uint8ClampedArray,
  atlasPx: number,
  rtc: readonly [number, number, number, number],
  dMercX: number,
  dMercY: number,
  outRgba: [number, number, number, number],
): boolean {
  const n = rtc[2];
  const effGrid = rtc[3];
  const rawX = rtc[0] + dMercX * n;
  const wrappedX = rawX - n * Math.floor((rawX - effGrid * 0.5) / n + 0.5);
  const du = wrappedX / effGrid;
  const dv = (rtc[1] + dMercY * n) / effGrid;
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

  const uEdge = effGrid < n - 0.5 ? smoothstep(0, 0.04, du) * smoothstep(1, 0.96, du) : 1;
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
 * Shares the exact `earthCamera.ts` curved-horizon pose, RTC tiles, labels toggle, and freeze policy.
 */
function createSoftwarePhotoRenderer(
  canvas: HTMLCanvasElement,
  onCloudSync?: (info: SatelliteCloudSyncInfo) => void,
  onImageryConfig?: (cfg: EarthImageryConfig) => void,
): PhotoEarthRenderer | null {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  let disposed = false;
  let dayBuf: TextureBuffer | null = null;
  let nightBuf: TextureBuffer | null = null;
  let cloudBuf: TextureBuffer | null = null;
  let imageryConfig: EarthImageryConfig = DEFAULT_IMAGERY_CONFIG;
  let configReady = false;
  const satMosaic = new RegionalTileMosaic('sat', 6, true, TILE_PX, 'esri-clarity');
  const labelsMosaic = new RegionalTileMosaic('labels', 4, true, TILE_PX);
  const radarMosaic = new RegionalTileMosaic('radar', RADAR_GRID_SIZE, true, TILE_PX);

  let imgData: ImageData | null = null;
  let renderW = 720;
  let renderH = 540;
  let cssW = 720;
  let cssH = 540;
  let lastRenderKey = '';
  let lastSatZ: number | null = null;
  let lastLblZ: number | null = null;
  let lastRadZ: number | null = null;
  canvas.setAttribute('data-renderer', 'canvas2d-photo');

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

  void fetchEarthImageryConfig().then((cfg) => {
    if (disposed) return;
    imageryConfig = cfg;
    configReady = true;
    if (cfg.tileSize === 512) {
      satMosaic.reconfigure(6, 512, cfg.imageryProvider);
    } else {
      satMosaic.reconfigure(6, 256, cfg.imageryProvider);
    }
    lastSatZ = null;
    lastRenderKey = '';
    canvas.setAttribute('data-earth-provider', cfg.imageryProvider);
    onImageryConfig?.(cfg);
  });

  void loadClouds();
  const timer = window.setInterval(() => void loadClouds(), 10 * 60_000);

  const tmpDay: [number, number, number] = [0, 0, 0];
  const tmpNight: [number, number, number] = [0, 0, 0];
  const tmpCloud: [number, number, number] = [0, 0, 0];
  const tmpSat: [number, number, number, number] = [0, 0, 0, 0];
  const tmpLbl: [number, number, number, number] = [0, 0, 0, 0];
  const tmpRad: [number, number, number, number] = [0, 0, 0, 0];

  return {
    kind: 'canvas2d-photo',
    isReady: () => dayBuf !== null,
    resize(width, height, dpr) {
      if (disposed) return;
      cssW = Math.max(240, width);
      cssH = Math.max(240, height);
      const effDpr = Math.max(1, Math.min(2, dpr || 1));
      const targetW = cssW * effDpr;
      const targetH = cssH * effDpr;
      const scale = Math.min(1, 1080 / Math.max(targetW, targetH, 1));
      const w = Math.max(240, Math.round(targetW * scale));
      const h = Math.max(240, Math.round(targetH * scale));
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

      const frozen = Boolean(opts.frozen);
      const pose = opts.pose ?? solveEarthCamera(opts.zoom, cssW, cssH);
      const centerLat = Math.asin(Math.max(-1, Math.min(1, opts.basis[1][2])));
      const centerLon = Math.atan2(opts.basis[0][2], opts.basis[2][2]);

      const minDimPx = Math.max(1, Math.min(renderW, renderH));
      const maxDimPx = Math.max(renderW, renderH);
      const minDimCss = Math.max(1, Math.min(cssW, cssH));
      const maxDimCss = Math.max(cssW, cssH);

      if (configReady && opts.zoom >= 1.85) {
        const zSat = computeDesiredTileZoom(
          centerLat,
          pose,
          maxDimPx,
          minDimPx,
          satMosaic.gridSize,
          imageryConfig.maxZoom,
          4,
          lastSatZ,
          imageryConfig.tileSize,
          1.45,
        );
        lastSatZ = zSat;
        canvas.setAttribute('data-tile-z', String(zSat));
        satMosaic.update(centerLat, centerLon, zSat, frozen);
      }
      if (opts.showLabels && opts.zoom >= 1.75) {
        const zLbl = computeDesiredTileZoom(
          centerLat,
          pose,
          maxDimCss,
          minDimCss,
          4,
          16,
          3,
          lastLblZ,
        );
        lastLblZ = zLbl;
        labelsMosaic.update(centerLat, centerLon, zLbl, frozen);
      }
      if (opts.cloudMode !== 'clear') {
        const zRad =
          opts.zoom < 1.8
            ? 2
            : computeDesiredTileZoom(
                centerLat,
                pose,
                maxDimCss,
                minDimCss,
                RADAR_GRID_SIZE,
                7,
                2,
                lastRadZ,
              );
        lastRadZ = zRad;
        radarMosaic.update(centerLat, centerLon, zRad, frozen);
      }

      const satVer = satMosaic.getVersion();
      const lblVer = labelsMosaic.getVersion();
      const radVer = radarMosaic.getVersion();
      const pulseStep = frozen ? 0 : Math.round(opts.pulse * 4);
      const key = `${opts.basis[0][0].toFixed(4)}|${opts.basis[1][2].toFixed(4)}|${opts.zoom.toFixed(3)}|${opts.cloudMode}|${opts.showLabels ? 1 : 0}|${pulseStep}|${satVer}|${lblVer}|${radVer}|${dayBuf ? 1 : 0}${nightBuf ? 1 : 0}${cloudBuf ? 1 : 0}`;
      if (key === lastRenderKey) return;
      lastRenderKey = key;

      const out = imgData.data;
      const w = renderW;
      const h = renderH;
      const minDim = Math.min(w, h);
      const halfW = w * 0.5;
      const halfH = h * 0.5;

      const u = opts.basis[0];
      const v = opts.basis[1];
      const wb = opts.basis[2];
      const roX = pose.ro[0];
      const roY = pose.ro[1];
      const roZ = pose.ro[2];
      const fwdX = pose.fwd[0];
      const fwdY = pose.fwd[1];
      const fwdZ = pose.fwd[2];
      const rightX = pose.right[0];
      const rightY = pose.right[1];
      const rightZ = pose.right[2];
      const downX = pose.down[0];
      const downY = pose.down[1];
      const downZ = pose.down[2];
      const fovTan = pose.fovTan;

      const sinPhi0 = Math.sin(centerLat);
      const cosPhi0 = Math.cos(centerLat);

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
      const satRtc = satMosaic.getRtcUniform(centerLat, centerLon);
      const lblData = labelsMosaic.getCpuPixels();
      const lblRtc = labelsMosaic.getRtcUniform(centerLat, centerLon);
      const radData = radarMosaic.getCpuPixels();
      const radRtc = radarMosaic.getRtcUniform(centerLat, centerLon);

      const invTwoPi = 1 / (Math.PI * 2);
      const invPi = 1 / Math.PI;
      const showClouds = opts.cloudMode !== 'clear' && cData !== null;
      const showRadar = opts.cloudMode !== 'clear' && radData !== null && radRtc !== null;
      const showLabels =
        opts.showLabels && opts.zoom >= 1.75 && lblData !== null && lblRtc !== null;
      const irBoost = opts.cloudMode === 'ir';

      const detailZoomFade = smoothstep(1.9, 2.45, opts.zoom);
      const useSatDetail = detailZoomFade > 0.01 && satData !== null && satRtc !== null;
      const zoomLabelFade = smoothstep(1.75, 2.6, opts.zoom);
      const cloudAltAtten = 1 - 0.68 * smoothstep(12, 75, opts.zoom);
      const nightBaseLift = 0.18 + (0.94 - 0.18) * smoothstep(1.8, 9.5, opts.zoom);
      const cityFade = 1 - smoothstep(2.2, 6.5, opts.zoom);
      const twZoomFade = 1 - 0.55 * smoothstep(8, 40, opts.zoom);
      const radStrength = irBoost ? 0.88 : 0.55 + 0.23 * smoothstep(2, 12, opts.zoom);

      const pxScale = 1 / Math.max(opts.zoom, 1);
      const beaconFade = 1 - smoothstep(22, 52, opts.zoom);
      const dotR = 0.016 * pxScale;
      const ringR = (0.036 + 0.008 * Math.sin(opts.pulse)) * pxScale;
      const ringW = 0.006 * pxScale;
      const beaconMaxAng = ringR + ringW * 2.2;
      const haloDecay = 22 + Math.min(1, (opts.zoom - 1) / 6) * 26;
      const atmoStrength = 0.76 - Math.min(1, (opts.zoom - 1) / 16) * 0.62;

      for (let py = 0; py < h; py += 1) {
        const ny = ((py - halfH) / minDim) * fovTan;
        const rowOff = py * w * 4;
        for (let px = 0; px < w; px += 1) {
          const nx = ((px - halfW) / minDim) * fovTan;
          const rdx0 = fwdX + nx * rightX + ny * downX;
          const rdy0 = fwdY + nx * rightY + ny * downY;
          const rdz0 = fwdZ + nx * rightZ + ny * downZ;
          const invLen = 1 / Math.hypot(rdx0, rdy0, rdz0);
          const rdx = rdx0 * invLen;
          const rdy = rdy0 * invLen;
          const rdz = rdz0 * invLen;

          const b = roX * rdx + roY * rdy + roZ * rdz;
          const clX = roX - b * rdx;
          const clY = roY - b * rdy;
          const clZ = roZ - b * rdz;
          const disc = 1 - (clX * clX + clY * clY + clZ * clZ);
          const idx = rowOff + px * 4;

          if (b >= 0 || disc < 0) {
            const tC = Math.max(-b, 0);
            const cx = roX + rdx * tC;
            const cy = roY + rdy * tC;
            const cz = roZ + rdz * tC;
            const clen = Math.hypot(cx, cy, cz);
            const distFromLimb = Math.max(0, clen - 1);
            if (distFromLimb > 0.24) {
              out[idx] = 0;
              out[idx + 1] = 0;
              out[idx + 2] = 0;
              out[idx + 3] = 0;
              continue;
            }
            const limbSun = smoothstep(-0.45, 0.55, (cx * sx + cy * sy + cz * sz) / clen);
            const glow = Math.exp(-distFromLimb * haloDecay) * (0.3 + 0.54 * limbSun);
            if (glow < 0.008) {
              out[idx] = 0;
              out[idx + 1] = 0;
              out[idx + 2] = 0;
              out[idx + 3] = 0;
              continue;
            }
            out[idx] = Math.round(56 + 61 * limbSun);
            out[idx + 1] = Math.round(112 + 86 * limbSun);
            out[idx + 2] = Math.round(188 + 67 * limbSun);
            out[idx + 3] = Math.min(224, Math.round(glow * 255));
            continue;
          }

          const sqrtDisc = Math.sqrt(disc);
          const hitX = clX - rdx * sqrtDisc;
          const hitY = clY - rdy * sqrtDisc;
          const hitZ = clZ - rdz * sqrtDisc;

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

          const needMerc = useSatDetail || showRadar || showLabels;
          let dMercX = 0;
          let dMercY = 0;
          if (needMerc) {
            const meridZ = sinPhi0 * hitY + cosPhi0 * hitZ;
            const dLon = Math.atan2(hitX, meridZ);
            const nzMinusOne = -(hitX * hitX + hitY * hitY) / (1 + Math.max(hitZ, 0));
            const dSinLat = -cosPhi0 * hitY + sinPhi0 * nzMinusOne;
            const s1 = Math.max(-0.9961, Math.min(0.9961, sinPhi0 + dSinLat));
            dMercX = dLon * invTwoPi;
            dMercY =
              -Math.atanh(
                Math.max(-0.999999, Math.min(0.999999, dSinLat / Math.max(1 - s1 * sinPhi0, 1e-5))),
              ) * invTwoPi;
          }

          if (useSatDetail && satData && satRtc) {
            if (sampleBilinearRtc(satData, satMosaic.atlasPx, satRtc, dMercX, dMercY, tmpSat)) {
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
            r += (cr - r) * cloudAlpha;
            g += (cg - g) * cloudAlpha;
            bl += (cb - bl) * cloudAlpha;
          }

          if (showRadar && radData && radRtc) {
            if (sampleBilinearRtc(radData, radarMosaic.atlasPx, radRtc, dMercX, dMercY, tmpRad)) {
              const ra = Math.min(0.88, tmpRad[3] * radStrength);
              if (ra > 0.015) {
                r += (tmpRad[0] - r) * ra;
                g += (tmpRad[1] - g) * ra;
                bl += (tmpRad[2] - bl) * ra;
              }
            }
          }

          const ndotv = Math.max(0, -(hitX * rdx + hitY * rdy + hitZ * rdz));
          if (showLabels && lblData && lblRtc) {
            const horFade = smoothstep(0.22, 0.52, ndotv);
            if (horFade * zoomLabelFade > 0.02) {
              if (
                sampleBilinearRtc(lblData, labelsMosaic.atlasPx, lblRtc, dMercX, dMercY, tmpLbl)
              ) {
                const la = Math.min(0.92, tmpLbl[3] * 0.88 * horFade * zoomLabelFade);
                if (la > 0.015) {
                  r += (tmpLbl[0] - r) * la;
                  g += (tmpLbl[1] - g) * la;
                  bl += (tmpLbl[2] - bl) * la;
                }
              }
            }
          }

          const fres = (1 - ndotv) ** 3.0 * atmoStrength;
          const sunRim = smoothstep(-0.35, 0.45, ndotl);
          r += (0.18 + 0.18 * sunRim) * fres;
          g += (0.34 + 0.36 * sunRim) * fres;
          bl += (0.58 + 0.42 * sunRim) * fres;

          if (beaconFade > 0.01) {
            const dotUser = ex * uex + ey * uey + ez * uez;
            if (dotUser > 0.92) {
              const ang = Math.acos(Math.min(1, dotUser));
              if (ang < beaconMaxAng) {
                const ringMask =
                  Math.exp(-(((ang - ringR) / Math.max(ringW, 1e-5)) ** 2)) * 0.88 * beaconFade;
                const coreMask = (1 - smoothstep(dotR * 0.45, dotR, ang)) * beaconFade;
                r = r + (0.34 - r) * ringMask;
                g = g + (0.78 - g) * ringMask;
                bl = bl + (1.0 - bl) * ringMask;
                r = r + (0.97 - r) * coreMask;
                g = g + (0.99 - g) * coreMask;
                bl = bl + (1.0 - bl) * coreMask;
              }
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
      labelsMosaic.dispose();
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
  onImageryConfig?: (cfg: EarthImageryConfig) => void,
): PhotoEarthRenderer | null {
  return (
    tryCreateWebgl2Renderer(canvas, onCloudSync, onImageryConfig) ??
    createSoftwarePhotoRenderer(canvas, onCloudSync, onImageryConfig)
  );
}
