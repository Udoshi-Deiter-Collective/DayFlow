import { type JSX, memo, useEffect, useRef, useState } from 'react';
import './login-swirl.css';

export type LoginSwirlVariant = 'page' | 'banner';

export interface LoginSwirlProps {
  readonly paused?: boolean;
  /** Full-viewport login backdrop (`page`) or compact horizontal header panel (`banner`). */
  readonly variant?: LoginSwirlVariant;
  readonly className?: string;
}

type ParticleTier = 'dust' | 'swirl' | 'orb' | 'bokeh';
type ColorRole = 'primary' | 'ice' | 'deep' | 'star' | 'silver' | 'amber' | 'mint';

interface SwirlPalette {
  readonly isDark: boolean;
  readonly colors: Readonly<Record<ColorRole, string>>;
}

interface GlowSprites {
  readonly orb: Readonly<Record<ColorRole, HTMLCanvasElement>>;
  readonly bokeh: Readonly<Record<ColorRole, HTMLCanvasElement>>;
}

interface Particle {
  readonly tier: ParticleTier;
  readonly role: ColorRole;
  /** Normalized radial distance from galaxy center (0..1.18). */
  readonly u: number;
  /** Base azimuthal angle along the 3-arm logarithmic spiral or orbital shell. */
  readonly baseAngle: number;
  /** Vertical offset from the galactic plane (normalized to maxR). */
  readonly zOffset: number;
  /** Angular swirl speed (rad/s); inner orbits turn faster than outer arms. */
  readonly angularSpeed: number;
  /** Base visual radius in CSS pixels before perspective and mouse bloom. */
  readonly size: number;
  /** Base opacity before depth, twinkle, and hover excitation. */
  readonly baseAlpha: number;
  /** Depth parallax multiplier for cursor tilt. */
  readonly depthLayer: number;
  /** Twinkle phase & frequency. */
  readonly phase: number;
  readonly twinkleRate: number;
  /** Spring-damped mouse displacement in screen pixels. */
  ox: number;
  oy: number;
  vx: number;
  vy: number;
  /** 0..1 mouse/ripple excitation energy (blooms size and luminosity). */
  energy: number;
}

interface Shockwave {
  readonly x: number;
  readonly y: number;
  radius: number;
  readonly maxRadius: number;
  strength: number;
}

const TAU = Math.PI * 2;
const COLOR_ROLES: readonly ColorRole[] = [
  'primary',
  'ice',
  'deep',
  'star',
  'silver',
  'amber',
  'mint',
];

/** Matches DayFlow /discover orbital ring inclination (-24 deg). */
const ORBIT_ROLL = (-24 * Math.PI) / 180;
const BANNER_ROLL = (-6 * Math.PI) / 180;
const BASE_PITCH = 0.72;
const DUST_COUNT = 520;
const SWIRL_COUNT = 380;
const ORB_COUNT = 92;
const BOKEH_COUNT = 22;
const BANNER_DUST_COUNT = 170;
const BANNER_SWIRL_COUNT = 165;
const BANNER_ORB_COUNT = 38;
const BANNER_BOKEH_COUNT = 12;

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickArmRole(arm: number, rand: () => number, allowAccents: boolean): ColorRole {
  if (allowAccents) {
    const accentRoll = rand();
    // Subtle nods to /discover Earth city-lights amber and telemetry emerald.
    if (accentRoll < 0.065) return 'amber';
    if (accentRoll < 0.105) return 'mint';
  }
  const shade = rand();
  if (arm === 0) return shade < 0.58 ? 'primary' : 'deep';
  if (arm === 1) return shade < 0.64 ? 'ice' : 'primary';
  return shade < 0.52 ? 'star' : 'silver';
}

function createParticles(variant: LoginSwirlVariant): Particle[] {
  const rand = createRng(0xdf0817);
  const particles: Particle[] = [];
  const isBanner = variant === 'banner';
  const dustCount = isBanner ? BANNER_DUST_COUNT : DUST_COUNT;
  const swirlCount = isBanner ? BANNER_SWIRL_COUNT : SWIRL_COUNT;
  const orbCount = isBanner ? BANNER_ORB_COUNT : ORB_COUNT;
  const bokehCount = isBanner ? BANNER_BOKEH_COUNT : BOKEH_COUNT;

  // 1. Deep-space micro stardust (power-law size contrast inspired by /discover starfield).
  for (let i = 0; i < dustCount; i += 1) {
    const arm = i % 3;
    const rawU = rand();
    const u = isBanner ? 0.06 + rawU ** 0.76 * 1.08 : 0.08 + rawU ** 0.72 * 1.12;
    const isSpiralDust = rand() < (isBanner ? 0.64 : 0.58);
    const spiralAngle =
      (arm / 3) * TAU + Math.log(u * 24 + 1) * 1.65 + (rand() - 0.5) * (0.45 + u * 0.9);
    const baseAngle = isSpiralDust ? spiralAngle : rand() * TAU;
    const powerSize = rand() ** 4;

    particles.push({
      tier: 'dust',
      role: pickArmRole(arm, rand, false),
      u,
      baseAngle,
      zOffset: (rand() - 0.5) * (0.12 + u * 0.18),
      angularSpeed: 0.035 + (1 - Math.min(1, u)) * 0.085,
      size: isBanner ? 0.45 + powerSize * 0.95 : 0.45 + powerSize * 1.15,
      baseAlpha: (isBanner ? 0.26 : 0.22) + rand() * 0.52,
      depthLayer: 0.45 + rand() * 0.35,
      phase: rand() * TAU,
      twinkleRate: 0.9 + rand() * 1.9,
      ox: 0,
      oy: 0,
      vx: 0,
      vy: 0,
      energy: 0,
    });
  }

  // 2. Three logarithmic galaxy swirl arms (fx-galaxy-swirl DNA in pure crisp particles).
  for (let i = 0; i < swirlCount; i += 1) {
    const arm = i % 3;
    const rawU = rand();
    const u = 0.05 + rawU ** 0.85 * 0.98;
    const spread = 0.16 + u * 0.38;
    const baseAngle = (arm / 3) * TAU + Math.log(u * 26 + 1) * 1.72 + (rand() - 0.5) * 2 * spread;
    // Wide organic size variation within the arms.
    const sizeCurve = rand() ** 2.1;

    particles.push({
      tier: 'swirl',
      role: pickArmRole(arm, rand, true),
      u,
      baseAngle,
      zOffset: (rand() - 0.5) * (0.04 + u * 0.08),
      angularSpeed: 0.11 + (1 - Math.min(1, u)) * 0.17,
      size: isBanner ? 0.9 + sizeCurve * 2.1 : 1.1 + sizeCurve * 2.9,
      baseAlpha: (isBanner ? 0.48 : 0.44) + rand() * 0.46,
      depthLayer: 0.85 + rand() * 0.35,
      phase: rand() * TAU,
      twinkleRate: 1.1 + rand() * 1.6,
      ox: 0,
      oy: 0,
      vx: 0,
      vy: 0,
      energy: 0,
    });
  }

  // 3. Luminous orbital satellite orbs & focal nodes (inspired by /discover orbit beads).
  for (let i = 0; i < orbCount; i += 1) {
    const arm = i % 3;
    const rawU = rand();
    // Bias slightly outward so luminous orbs frame the frosted glass login cards.
    const u = isBanner ? 0.14 + rawU ** 0.8 * 0.92 : 0.16 + rawU ** 0.78 * 0.92;
    const spread = 0.14 + u * 0.32;
    const baseAngle = (arm / 3) * TAU + Math.log(u * 26 + 1) * 1.72 + (rand() - 0.5) * 2 * spread;
    const sizeCurve = rand() ** 1.8;

    particles.push({
      tier: 'orb',
      role: pickArmRole(arm, rand, true),
      u,
      baseAngle,
      zOffset: (rand() - 0.5) * 0.09,
      angularSpeed: 0.09 + (1 - Math.min(1, u)) * 0.14,
      size: isBanner ? 2.1 + sizeCurve * 3.3 : 3.2 + sizeCurve * 5.2,
      baseAlpha: (isBanner ? 0.52 : 0.58) + rand() * 0.38,
      depthLayer: 1.05 + rand() * 0.4,
      phase: rand() * TAU,
      twinkleRate: 0.7 + rand() * 1.2,
      ox: 0,
      oy: 0,
      vx: 0,
      vy: 0,
      energy: 0,
    });
  }

  // 4. Large atmospheric depth-of-field bokeh particles drifting slowly in foreground/periphery.
  for (let i = 0; i < bokehCount; i += 1) {
    const arm = i % 3;
    const u = 0.28 + rand() * 0.84;
    const baseAngle = (arm / 3) * TAU + Math.log(u * 20 + 1) * 1.55 + (rand() - 0.5) * 0.8;

    particles.push({
      tier: 'bokeh',
      role: pickArmRole(arm, rand, i % 5 === 0),
      u,
      baseAngle,
      zOffset: (rand() - 0.5) * 0.16,
      angularSpeed: 0.045 + (1 - Math.min(1, u)) * 0.06,
      size: isBanner ? 6.5 + rand() * 9.5 : 10 + rand() * 16,
      baseAlpha: (isBanner ? 0.12 : 0.14) + rand() * (isBanner ? 0.13 : 0.16),
      depthLayer: 1.45 + rand() * 0.5,
      phase: rand() * TAU,
      twinkleRate: 0.45 + rand() * 0.55,
      ox: 0,
      oy: 0,
      vx: 0,
      vy: 0,
      energy: 0,
    });
  }

  return particles;
}

function detectDarkMode(): boolean {
  if (typeof document === 'undefined') return true;
  const themeAttr = document.documentElement.getAttribute('data-df-theme');
  if (themeAttr) return themeAttr.endsWith('-dark');
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  return false;
}

function readToken(styles: CSSStyleDeclaration, name: string): string {
  return styles.getPropertyValue(name).trim();
}

function readSwirlPalette(): SwirlPalette {
  const isDark = detectDarkMode();
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return {
      isDark,
      colors: {
        primary: '',
        ice: '',
        deep: '',
        star: '',
        silver: '',
        amber: '',
        mint: '',
      },
    };
  }
  const styles = window.getComputedStyle(document.documentElement);
  const primary = readToken(styles, '--df-ui-primary');
  const primaryHover = readToken(styles, '--df-ui-primary-hover');
  const tertiary = readToken(styles, '--df-ui-tertiary');
  const accent = readToken(styles, '--df-accent');
  const ctaTop = readToken(styles, '--df-ui-cta-top');
  const seqBlue300 = readToken(styles, '--df-seq-blue-300');
  const seqBlue400 = readToken(styles, '--df-seq-blue-400');
  const onBackground = readToken(styles, '--df-ui-on-background');
  const onSurfaceVariant = readToken(styles, '--df-ui-on-surface-variant');
  const warning = readToken(styles, '--df-ui-warning');
  const success = readToken(styles, '--df-ui-success');

  if (isDark) {
    return {
      isDark: true,
      colors: {
        primary: primary || accent,
        ice: tertiary || primaryHover || primary,
        deep: ctaTop || accent || primary,
        star: onBackground || primaryHover,
        silver: onSurfaceVariant || seqBlue300,
        amber: warning || primaryHover,
        mint: success || tertiary,
      },
    };
  }

  return {
    isDark: false,
    colors: {
      primary: primary || accent,
      ice: tertiary || seqBlue400 || primary,
      deep: ctaTop || primary,
      star: accent || primary,
      silver: onSurfaceVariant || seqBlue400,
      amber: warning || primary,
      mint: success || tertiary,
    },
  };
}

/**
 * Pre-renders a soft concentric radial particle sprite without using raw color literals
 * or transparent-black gradient interpolation (avoiding dark edge fringing on light themes).
 */
function buildParticleSprite(
  color: string,
  coreColor: string,
  withCrispCore: boolean,
  isDark: boolean,
): HTMLCanvasElement {
  const dim = 64;
  const half = dim / 2;
  const off = document.createElement('canvas');
  off.width = dim;
  off.height = dim;
  const ctx = off.getContext('2d');
  if (!ctx || !color) return off;

  // Soft Gaussian-like outer bloom from layered translucent discs in the exact token color.
  const rings = 14;
  ctx.fillStyle = color;
  for (let i = 0; i < rings; i += 1) {
    const t = i / (rings - 1);
    const radius = half * (1 - t * 0.72);
    const alpha = withCrispCore
      ? (isDark ? 0.022 : 0.018) + t * t * (isDark ? 0.065 : 0.048)
      : (isDark ? 0.018 : 0.015) + t * t * (isDark ? 0.048 : 0.036);
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.arc(half, half, radius, 0, TAU);
    ctx.fill();
  }

  if (withCrispCore) {
    // Crisp glowing particle body.
    ctx.globalAlpha = isDark ? 0.88 : 0.78;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(half, half, half * 0.29, 0, TAU);
    ctx.fill();

    // Specular starlight glint at the center (echoes /discover planetary glint & orbital beads).
    if (isDark && coreColor) {
      ctx.globalAlpha = 0.82;
      ctx.fillStyle = coreColor;
      ctx.beginPath();
      ctx.arc(half, half, half * 0.14, 0, TAU);
      ctx.fill();
    }
  }

  ctx.globalAlpha = 1;
  return off;
}

function buildGlowSprites(palette: SwirlPalette): GlowSprites {
  const orb = {} as Record<ColorRole, HTMLCanvasElement>;
  const bokeh = {} as Record<ColorRole, HTMLCanvasElement>;
  const coreColor = palette.colors.star;

  for (const role of COLOR_ROLES) {
    const color = palette.colors[role];
    orb[role] = buildParticleSprite(color, coreColor, true, palette.isDark);
    bokeh[role] = buildParticleSprite(color, coreColor, false, palette.isDark);
  }

  return { orb, bokeh };
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Pure multi-scale particle orbital galaxy backdrop inspired by DayFlow's `/discover` hero
 * ("Your day, in orbit.") and `fx-galaxy-swirl`. Renders four depth-sorted particle tiers
 * (micro stardust, logarithmic spiral particles, luminous satellite orbs, and soft bokeh
 * spheres) with 3D perspective, cursor gravity vortex, tilt parallax, and click ripple waves.
 */
export const LoginSwirl = memo(function LoginSwirl({
  paused = false,
  variant = 'page',
  className,
}: LoginSwirlProps): JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pausedRef = useRef(paused);
  const syncPauseRef = useRef<(() => void) | null>(null);
  const [hidden, setHidden] = useState(typeof document !== 'undefined' ? document.hidden : false);
  const [reducedMotion, setReducedMotion] = useState(prefersReducedMotion);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVis = (): void => setHidden(document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (): void => setReducedMotion(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const isPaused = paused || hidden || reducedMotion;
  pausedRef.current = isPaused;

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const isBanner = variant === 'banner';
    const particles = createParticles(variant);
    const shockwaves: Shockwave[] = [];
    let palette = readSwirlPalette();
    let sprites = buildGlowSprites(palette);
    let width = 0;
    let height = 0;
    let dpr = 1;
    let elapsed = 0;
    let lastNow = performance.now();
    let rafId = 0;
    let destroyed = false;

    const pointer = {
      targetX: 0,
      targetY: 0,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      nx: 0,
      ny: 0,
      active: false,
      energy: 0,
    };

    const fit = (): void => {
      const rect = container.getBoundingClientRect();
      width = Math.max(1, Math.round(rect.width));
      height = Math.max(1, Math.round(rect.height));
      dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (!pointer.active) {
        pointer.x = width * 0.5;
        pointer.y = height * 0.5;
        pointer.targetX = pointer.x;
        pointer.targetY = pointer.y;
      }
    };

    const drawFrame = (dt: number, animate: boolean): void => {
      if (width <= 0 || height <= 0) return;
      ctx.clearRect(0, 0, width, height);

      if (!palette.colors.primary) return;

      if (animate) {
        elapsed += dt;
        const smooth = 1 - Math.exp(-dt * 10);
        const nextX = pointer.x + (pointer.targetX - pointer.x) * smooth;
        const nextY = pointer.y + (pointer.targetY - pointer.y) * smooth;
        pointer.vx = (nextX - pointer.x) / Math.max(dt, 0.008);
        pointer.vy = (nextY - pointer.y) / Math.max(dt, 0.008);
        pointer.x = nextX;
        pointer.y = nextY;

        const targetEnergy = pointer.active ? 1 : 0;
        pointer.energy += (targetEnergy - pointer.energy) * (1 - Math.exp(-dt * 4.5));

        const targetNx = pointer.active ? (pointer.x / width - 0.5) * 2 : 0;
        const targetNy = pointer.active ? (pointer.y / height - 0.5) * 2 : 0;
        const tiltSmooth = 1 - Math.exp(-dt * 3.5);
        pointer.nx += (targetNx - pointer.nx) * tiltSmooth;
        pointer.ny += (targetNy - pointer.ny) * tiltSmooth;

        const waveSpeed = isBanner ? 320 : 460;
        for (let i = shockwaves.length - 1; i >= 0; i -= 1) {
          const wave = shockwaves[i];
          if (!wave) continue;
          wave.radius += dt * waveSpeed;
          wave.strength = Math.max(0, 1 - wave.radius / wave.maxRadius);
          if (wave.radius >= wave.maxRadius) {
            shockwaves.splice(i, 1);
          }
        }
      }

      const maxR = isBanner
        ? Math.max(width * 0.56, height * 2.4)
        : Math.hypot(width, height) * 0.54;
      const focal = Math.max(width, height) * (isBanner ? 1.65 : 1.45);
      // Offset center subtly toward the right showcase panel, echoing /discover's orbital framing.
      const cx = width * (isBanner ? 0.54 : 0.53);
      const cy = height * (isBanner ? 0.52 : 0.5);

      // Dynamic 3D galaxy inclination that tilts smoothly with cursor position.
      const basePitch = isBanner
        ? Math.acos(Math.max(0.11, Math.min(0.62, (height * 0.88) / maxR)))
        : BASE_PITCH;
      const roll = isBanner
        ? BANNER_ROLL + pointer.nx * 0.035
        : ORBIT_ROLL + pointer.nx * 0.08;
      const pitch = isBanner
        ? Math.max(0.45, Math.min(1.5, basePitch + pointer.ny * 0.06))
        : basePitch + pointer.ny * 0.14;
      const cosRoll = Math.cos(roll);
      const sinRoll = Math.sin(roll);
      const cosPitch = Math.cos(pitch);
      const sinPitch = Math.sin(pitch);

      const interactR = isBanner
        ? Math.min(150, Math.max(76, height * 1.45))
        : Math.min(280, Math.max(185, Math.min(width, height) * 0.28));
      const interactR2 = interactR * interactR;
      const stepScale = Math.min(dt * 60, 2);
      const damping = 0.88 ** stepScale;
      const spring = 0.036 * stepScale;
      const pointerSpeed = Math.hypot(pointer.vx, pointer.vy);
      // Slow/hovering cursor gently orbits nearby particles; fast sweeps stir a lively vortex wake.
      const hoverCalm = Math.max(0, 1 - pointerSpeed / 420);
      const zDepthScale = isBanner ? Math.max(height * 1.15, 76) : maxR;
      const parallaxScaleX = isBanner ? 14 : 24;
      const parallaxScaleY = isBanner ? 5 : 18;
      const waveBand = isBanner ? 42 : 68;

      for (const p of particles) {
        const angle = p.baseAngle + elapsed * p.angularSpeed;
        const radius = p.u * maxR;
        const gx = Math.cos(angle) * radius;
        const gy = Math.sin(angle) * radius;
        const gz = p.zOffset * zDepthScale;

        // 3D pitch (tilts the disc toward the viewer) then roll (orbital inclination).
        const py3 = gy * cosPitch - gz * sinPitch;
        const pz3 = gy * sinPitch + gz * cosPitch;
        const px3 = gx * cosRoll - py3 * sinRoll;
        const pyRot = gx * sinRoll + py3 * cosRoll;

        const perspective = focal / Math.max(focal * 0.45, focal - pz3);
        const parallaxX = pointer.nx * parallaxScaleX * p.depthLayer;
        const parallaxY = pointer.ny * parallaxScaleY * p.depthLayer;
        const homeX = cx + px3 * perspective + parallaxX;
        const homeY = cy + pyRot * perspective + parallaxY;

        if (animate) {
          const curX = homeX + p.ox;
          const curY = homeY + p.oy;
          const dx = curX - pointer.x;
          const dy = curY - pointer.y;
          const dist2 = dx * dx + dy * dy;

          if (pointer.energy > 0.01 && dist2 < interactR2 && dist2 > 0.01) {
            const dist = Math.sqrt(dist2);
            const norm = 1 - dist / interactR;
            const influence = norm * norm * pointer.energy;
            const invDist = 1 / dist;
            const rx = dx * invDist;
            const ry = dy * invDist;
            const tx = -ry;
            const ty = rx;

            // Smaller particles whip faster in the vortex; larger orbs glide with heavier inertia.
            const mobility = p.tier === 'bokeh' ? 0.35 : p.tier === 'orb' ? 0.62 : 1.05;
            const swirlForce = (2.7 + hoverCalm * 1.6) * influence * mobility * stepScale;
            // Inner zone gently parts particles; outer rim softly pulls toward an orbital ring.
            const radialSign = dist < interactR * 0.46 ? 1.55 : -0.45 * hoverCalm;
            const radialForce = radialSign * influence * mobility * stepScale;
            const wakeX =
              Math.max(-16, Math.min(16, pointer.vx * 0.011)) * influence * mobility * stepScale;
            const wakeY =
              Math.max(-16, Math.min(16, pointer.vy * 0.011)) * influence * mobility * stepScale;

            p.vx += tx * swirlForce + rx * radialForce + wakeX;
            p.vy += ty * swirlForce + ry * radialForce + wakeY;
            p.energy = Math.min(1, p.energy + influence * 0.28 * stepScale);
          } else {
            p.energy *= 0.945 ** stepScale;
          }

          // Expanding click shockwave ripples sweep particles outward and ignite a brief glow.
          for (const wave of shockwaves) {
            const wdx = curX - wave.x;
            const wdy = curY - wave.y;
            const wDist = Math.hypot(wdx, wdy);
            const band = Math.abs(wDist - wave.radius);
            if (band < waveBand && wDist > 1) {
              const waveHit = (1 - band / waveBand) * wave.strength;
              const invW = 1 / wDist;
              const impulse = waveHit * (p.tier === 'bokeh' ? 1.8 : 4.8) * stepScale;
              p.vx += (wdx * invW - wdy * invW * 0.45) * impulse;
              p.vy += (wdy * invW + wdx * invW * 0.45) * impulse;
              p.energy = Math.min(1, p.energy + waveHit * 0.72);
            }
          }

          p.vx = (p.vx - p.ox * spring) * damping;
          p.vy = (p.vy - p.oy * spring) * damping;
          p.ox += p.vx * stepScale;
          p.oy += p.vy * stepScale;
        }

        const x = homeX + p.ox;
        const y = homeY + p.oy;
        const pad = p.size * 4 + 12;
        if (x < -pad || x > width + pad || y < -pad || y > height + pad) continue;

        // Depth cue: particles on the near half of the tilted orbit look brighter and slightly larger.
        const depthFade = Math.max(0.45, Math.min(1.22, 0.78 + (perspective - 0.85) * 1.15));
        const twinkle = 0.8 + 0.2 * Math.sin(elapsed * p.twinkleRate + p.phase);
        const themeAlphaScale = palette.isDark ? 1 : 0.82;
        const alpha = Math.min(
          1,
          p.baseAlpha * depthFade * twinkle * themeAlphaScale + p.energy * 0.42,
        );
        const visualRadius = p.size * perspective * (1 + p.energy * 0.58);

        if (p.tier === 'bokeh') {
          const sprite = sprites.bokeh[p.role];
          const drawR = visualRadius * 2.4;
          ctx.globalAlpha = Math.min(0.62, alpha);
          ctx.drawImage(sprite, x - drawR, y - drawR, drawR * 2, drawR * 2);
        } else if (
          p.tier === 'orb' ||
          (p.tier === 'swirl' && (p.size > (isBanner ? 1.8 : 2.2) || p.energy > 0.35))
        ) {
          const sprite = sprites.orb[p.role];
          const drawR = visualRadius * (isBanner ? 2.85 : 3.1);
          ctx.globalAlpha = alpha;
          ctx.drawImage(sprite, x - drawR, y - drawR, drawR * 2, drawR * 2);
        } else {
          // Pure crisp circular micro-particles and fine arm stars.
          ctx.fillStyle = palette.colors[p.role];
          ctx.globalAlpha = alpha;
          ctx.beginPath();
          ctx.arc(x, y, visualRadius, 0, TAU);
          ctx.fill();
        }
      }

      // Soft pure-light particle aura at the pointer position when active.
      if (pointer.energy > 0.02) {
        const auraSprite = sprites.bokeh.ice;
        const auraR = isBanner ? 52 + pointer.energy * 18 : 96 + pointer.energy * 36;
        ctx.globalAlpha = (palette.isDark ? 0.16 : 0.1) * pointer.energy;
        ctx.drawImage(auraSprite, pointer.x - auraR, pointer.y - auraR, auraR * 2, auraR * 2);
      }

      ctx.globalAlpha = 1;
    };

    const tick = (now: number): void => {
      if (destroyed) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
      lastNow = now;

      if (!pausedRef.current) {
        drawFrame(dt, true);
        rafId = window.requestAnimationFrame(tick);
      } else {
        rafId = 0;
      }
    };

    const startLoop = (): void => {
      if (destroyed || pausedRef.current || rafId !== 0) return;
      lastNow = performance.now();
      rafId = window.requestAnimationFrame(tick);
    };

    const isInsideBanner = (rect: DOMRect, x: number, y: number): boolean => {
      const margin = 16;
      return (
        x >= -margin && x <= rect.width + margin && y >= -margin && y <= rect.height + margin
      );
    };

    const onPointerMove = (event: PointerEvent): void => {
      const rect = container.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      if (isBanner && !isInsideBanner(rect, x, y)) {
        pointer.active = false;
        return;
      }
      pointer.targetX = x;
      pointer.targetY = y;
      if (!pointer.active) {
        pointer.x = pointer.targetX;
        pointer.y = pointer.targetY;
      }
      pointer.active = true;
    };

    const onPointerDown = (event: PointerEvent): void => {
      const rect = container.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      if (isBanner && !isInsideBanner(rect, x, y)) {
        return;
      }
      pointer.targetX = x;
      pointer.targetY = y;
      pointer.active = true;
      if (!pausedRef.current && shockwaves.length < 4) {
        shockwaves.push({
          x,
          y,
          radius: 10,
          maxRadius: isBanner ? Math.min(width * 0.38, 280) : Math.max(width, height) * 0.45,
          strength: 1,
        });
      }
    };

    const onPointerLeave = (): void => {
      pointer.active = false;
    };

    const refreshTheme = (): void => {
      palette = readSwirlPalette();
      sprites = buildGlowSprites(palette);
      if (pausedRef.current) {
        drawFrame(0, false);
      }
    };

    fit();
    drawFrame(0, false);
    startLoop();

    const ro = new ResizeObserver(() => {
      fit();
      if (pausedRef.current) {
        drawFrame(0, false);
      }
    });
    ro.observe(container);

    const themeObserver = new MutationObserver(refreshTheme);
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-df-theme', 'style'],
    });

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointercancel', onPointerLeave, { passive: true });
    document.documentElement.addEventListener('mouseleave', onPointerLeave, { passive: true });
    window.addEventListener('blur', onPointerLeave, { passive: true });

    syncPauseRef.current = (): void => {
      if (pausedRef.current) {
        if (rafId !== 0) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else if (rafId === 0) {
        startLoop();
      }
    };

    return () => {
      destroyed = true;
      syncPauseRef.current = null;
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      ro.disconnect();
      themeObserver.disconnect();
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointercancel', onPointerLeave);
      document.documentElement.removeEventListener('mouseleave', onPointerLeave);
      window.removeEventListener('blur', onPointerLeave);
    };
  }, [variant]);

  useEffect(() => {
    void isPaused;
    syncPauseRef.current?.();
  }, [isPaused]);

  const backdropClass = [
    'df-auth-backdrop',
    variant === 'banner' ? 'df-auth-backdrop--banner' : '',
    isPaused ? 'is-paused' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      ref={containerRef}
      className={backdropClass}
      data-fx="galaxy-swirl"
      data-swirl-variant={variant}
      aria-hidden="true"
    >
      <canvas ref={canvasRef} className="df-auth-swirl-canvas" />
    </div>
  );
});
