import { describe, expect, it } from 'vitest';
import {
  DEFAULT_REGION_ZOOM,
  formatAltitudeKm,
  obliqueWeightForZoom,
  projectEarthToScreen,
  solveEarthCamera,
  unprojectScreenToEarth,
} from './earthCamera';
import { basisForLocale, toEarthVector } from './earthRenderer';

describe('earthCamera', () => {
  it('solves Regional default (3.8×) with home at ~0.48h and curved limb at ~0.13h on both card and fullscreen', () => {
    const viewports = [
      { name: 'card 620×400', w: 620, h: 400 },
      { name: 'fullscreen 860×700', w: 860, h: 700 },
      { name: 'mobile 360×440', w: 360, h: 440 },
    ];
    const basis = basisForLocale(40.71, -74.01);
    const homeVec = toEarthVector(40.71, -74.01);

    for (const vp of viewports) {
      const pose = solveEarthCamera(DEFAULT_REGION_ZOOM, vp.w, vp.h);
      expect(pose.oblique, vp.name).toBeCloseTo(1, 3);

      // Home target projects right at horizontal center and 0.48h
      const proj = projectEarthToScreen(homeVec, basis, pose, vp.w, vp.h);
      expect(proj.visible, vp.name).toBe(true);
      expect(Math.abs(proj.x - vp.w * 0.5), vp.name).toBeLessThan(0.5);
      expect(Math.abs(proj.y - vp.h * 0.48), vp.name).toBeLessThan(1.0);

      // Above the limb (y = 0.08h) should miss the Earth (sky/space), while below the limb (y = 0.20h) hits Earth
      const aboveLimb = unprojectScreenToEarth(vp.w * 0.5, vp.h * 0.08, basis, pose, vp.w, vp.h);
      const belowLimb = unprojectScreenToEarth(vp.w * 0.5, vp.h * 0.2, basis, pose, vp.w, vp.h);
      expect(aboveLimb, `${vp.name} sky above limb`).toBeNull();
      expect(belowLimb, `${vp.name} Earth below limb`).not.toBeNull();

      // Subtle curvature: corners at y = 0.14h should be in sky while center at y = 0.14h hits Earth
      const centerJustBelow = unprojectScreenToEarth(
        vp.w * 0.5,
        vp.h * 0.15,
        basis,
        pose,
        vp.w,
        vp.h,
      );
      const cornerAtLimb = unprojectScreenToEarth(
        vp.w * 0.05,
        vp.h * 0.14,
        basis,
        pose,
        vp.w,
        vp.h,
      );
      expect(centerJustBelow, `${vp.name} center below limb`).not.toBeNull();
      expect(cornerAtLimb, `${vp.name} corner curved into sky`).toBeNull();
    }
  });

  it('keeps ground scale strictly monotonic and Home centered from 1× Globe through 16× Local to 1000× nadir', () => {
    const zooms = [1, 1.5, 2.2, 3.8, 6, 10, 16, 24, 100, 500, 1000];
    const basis = basisForLocale(40.71, -74.01);
    const homeVec = toEarthVector(40.71, -74.01);
    let prevScale = Number.POSITIVE_INFINITY;

    for (const z of zooms) {
      const pose = solveEarthCamera(z, 620, 400);
      const groundScale = pose.targetDist * pose.fovTan;
      expect(groundScale).toBeLessThan(prevScale);
      prevScale = groundScale;

      const homeProj = projectEarthToScreen(homeVec, basis, pose, 620, 400);
      expect(homeProj.visible, `zoom ${z}`).toBe(true);
      expect(Math.abs(homeProj.x - 310), `zoom ${z} x`).toBeLessThan(0.5);
      expect(homeProj.y, `zoom ${z} y`).toBeGreaterThan(400 * 0.47);
      expect(homeProj.y, `zoom ${z} y`).toBeLessThan(400 * 0.51);
    }

    expect(obliqueWeightForZoom(1.0)).toBe(0);
    expect(obliqueWeightForZoom(25.0)).toBe(0);
  });

  it('round-trips projectEarthToScreen and unprojectScreenToEarth accurately across zoom levels', () => {
    const basis = basisForLocale(35.68, 139.69); // Tokyo
    const probe = toEarthVector(34.69, 135.5); // Osaka

    for (const zoom of [1.0, 3.8, 18.0]) {
      const pose = solveEarthCamera(zoom, 800, 600);
      const pt = projectEarthToScreen(probe, basis, pose, 800, 600);
      if (!pt.visible) continue;
      const hit = unprojectScreenToEarth(pt.x, pt.y, basis, pose, 800, 600);
      expect(hit).not.toBeNull();
      if (hit) {
        expect(hit.latDeg).toBeCloseTo(34.69, 2);
        expect(hit.lonDeg).toBeCloseTo(135.5, 2);
      }
    }
  });

  it('correctly culls antipodal cities behind the curved horizon', () => {
    const basis = basisForLocale(40.71, -74.01); // NYC
    const pose = solveEarthCamera(DEFAULT_REGION_ZOOM, 620, 400);
    const perth = toEarthVector(-31.95, 115.86);
    const proj = projectEarthToScreen(perth, basis, pose, 620, 400);
    expect(proj.visible).toBe(false);
  });

  it('formats altitude readouts cleanly from orbital km down to street meters', () => {
    expect(formatAltitudeKm(1840)).toBe('1840 km');
    expect(formatAltitudeKm(24.3)).toBe('24 km');
    expect(formatAltitudeKm(3.46)).toBe('3.5 km');
    expect(formatAltitudeKm(0.42)).toBe('400 m');
  });
});
