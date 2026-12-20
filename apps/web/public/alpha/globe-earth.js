window.orbitEarth = (() => {
  const DEG = Math.PI / 180;
  const TAU = Math.PI * 2;
  const CX = 200;
  const CY = 200;
  const PERSP = 0.26;
  const BASE_R = 148;
  const LIMB_R = 153.3;
  // Exact perspective horizon z-threshold where ray from camera is tangent to the unit sphere.
  const HORIZON = PERSP;

  function toEarthVector(latDeg, lonDeg) {
    const lat = latDeg * DEG;
    const lon = lonDeg * DEG;
    const clat = Math.cos(lat);
    return [clat * Math.sin(lon), Math.sin(lat), clat * Math.cos(lon)];
  }

  // Orthonormal camera-space positions of Earth's [+X (90°E), +Y (North Pole), +Z (0°)]
  // so that (latDeg, lonDeg) sits dead-center front [0, 0, 1] with geographic North up [0, -1, 0].
  function basisForLocale(latDeg = 40.71, lonDeg = -74.01) {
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

  function projectCam(x, y, z) {
    const r = BASE_R / (1 - PERSP * z);
    return [CX + r * x, CY + r * y];
  }

  function earthToCam(e, basis) {
    const [ex, ey, ez] = e;
    const [u, v, w] = basis;
    return [
      ex * u[0] + ey * v[0] + ez * w[0],
      ex * u[1] + ey * v[1] + ez * w[1],
      ex * u[2] + ey * v[2] + ez * w[2],
    ];
  }

  // Inverse of earthToCam for camera center [0, 0, 1]: returns { latitude, longitude }.
  function centerLatLon(basis) {
    const [u, v, w] = basis;
    const ex = u[2];
    const ey = Math.max(-1, Math.min(1, v[2]));
    const ez = w[2];
    const lat = Math.asin(ey) / DEG;
    const lon = Math.atan2(ex, ez) / DEG;
    return {
      latitude: Math.round(lat * 100) / 100,
      longitude: Math.round(lon * 100) / 100,
    };
  }

  function sunVector(date = new Date()) {
    const yearStart = Date.UTC(date.getUTCFullYear(), 0, 1);
    const doy = (date.getTime() - yearStart) / 86_400_000;
    const utcHours = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
    const dec = -23.44 * DEG * Math.cos((TAU * (doy + 10.2)) / 365.25);
    const lon = (12 - utcHours) * 15 * DEG;
    const cdec = Math.cos(dec);
    return [cdec * Math.sin(lon), Math.sin(dec), cdec * Math.cos(lon)];
  }

  // Pre-convert packed 0.1° integer arrays into 3D unit vectors once at load time,
  // subdividing any long edge (> 8°) along the sphere so horizon clipping stays exact.
  function unpackRingVectors(flat, closed) {
    const raw = [];
    for (let i = 0; i < flat.length; i += 2) {
      raw.push(toEarthVector(flat[i + 1] / 10, flat[i] / 10));
    }
    const out = [];
    const count = closed ? raw.length : raw.length - 1;
    for (let i = 0; i < count; i++) {
      const a = raw[i];
      const b = raw[(i + 1) % raw.length];
      out.push(a);
      const dot = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
      const ang = Math.acos(dot);
      if (ang > 8 * DEG) {
        const steps = Math.ceil(ang / (8 * DEG));
        for (let s = 1; s < steps; s++) {
          const t = s / steps;
          const mx = a[0] + (b[0] - a[0]) * t;
          const my = a[1] + (b[1] - a[1]) * t;
          const mz = a[2] + (b[2] - a[2]) * t;
          const inv = 1 / Math.hypot(mx, my, mz);
          out.push([mx * inv, my * inv, mz * inv]);
        }
      }
    }
    if (!closed && raw.length) out.push(raw[raw.length - 1]);
    return out;
  }

  const atlas = window.worldAtlas || { land: [], borders: [], cities: [] };
  const landPolys = atlas.land.map((ring) => unpackRingVectors(ring, true));
  const borderLines = atlas.borders.map((line) => unpackRingVectors(line, false));
  const cityVectors = [];
  for (let i = 0; i < atlas.cities.length; i += 2) {
    cityVectors.push(toEarthVector(atlas.cities[i + 1] / 10, atlas.cities[i] / 10));
  }

  function horizonPoint(a, b) {
    const t = (HORIZON - a[2]) / (b[2] - a[2]);
    const x = a[0] + (b[0] - a[0]) * t;
    const y = a[1] + (b[1] - a[1]) * t;
    const ang = Math.atan2(y, x);
    return { ang, x: CX + LIMB_R * Math.cos(ang), y: CY + LIMB_R * Math.sin(ang) };
  }

  function signedAngleDelta(ax, ay, bx, by) {
    return Math.atan2(ax * by - ay * bx, ax * bx + ay * by);
  }

  // Trace a closed spherical polygon clipped to the visible front hemisphere (z >= HORIZON)
  // for filling, AND emit visible-only coastline segments for stroking without limb artifacts.
  function traceLandPoly(fillPath, strokePath, poly, basis) {
    const n = poly.length;
    if (n < 3) return;
    const cam = new Array(n);
    let anyFront = false;
    let allFront = true;
    for (let i = 0; i < n; i++) {
      const p = earthToCam(poly[i], basis);
      cam[i] = p;
      if (p[2] >= HORIZON) anyFront = true;
      else allFront = false;
    }
    if (!anyFront) return;

    if (allFront) {
      const [x0, y0] = projectCam(cam[0][0], cam[0][1], cam[0][2]);
      fillPath.moveTo(x0, y0);
      strokePath.moveTo(x0, y0);
      for (let i = 1; i < n; i++) {
        const [x, y] = projectCam(cam[i][0], cam[i][1], cam[i][2]);
        fillPath.lineTo(x, y);
        strokePath.lineTo(x, y);
      }
      fillPath.closePath();
      strokePath.closePath();
      return;
    }

    // Start walking from the first vertex that is visible on the front hemisphere.
    let startIdx = 0;
    while (startIdx < n && cam[startIdx][2] < HORIZON) startIdx++;

    const p0 = cam[startIdx];
    const [sx0, sy0] = projectCam(p0[0], p0[1], p0[2]);
    fillPath.moveTo(sx0, sy0);
    strokePath.moveTo(sx0, sy0);

    let inFront = true;
    let exitAng = 0;
    let hiddenSweep = 0;

    for (let step = 0; step < n; step++) {
      const a = cam[(startIdx + step) % n];
      const b = cam[(startIdx + step + 1) % n];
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

  function tracePolyline(path, pts, basis) {
    let drawing = false;
    let prev = null;
    for (let i = 0; i < pts.length; i++) {
      const cur = earthToCam(pts[i], basis);
      const curFront = cur[2] >= HORIZON;
      if (prev) {
        const prevFront = prev[2] >= HORIZON;
        if (prevFront && curFront) {
          const [x, y] = projectCam(cur[0], cur[1], cur[2]);
          path.lineTo(x, y);
        } else if (prevFront && !curFront) {
          const hp = horizonPoint(prev, cur);
          path.lineTo(hp.x, hp.y);
          drawing = false;
        } else if (!prevFront && curFront) {
          const hp = horizonPoint(prev, cur);
          const [x, y] = projectCam(cur[0], cur[1], cur[2]);
          path.moveTo(hp.x, hp.y);
          path.lineTo(x, y);
          drawing = true;
        }
      } else if (curFront) {
        const [x, y] = projectCam(cur[0], cur[1], cur[2]);
        path.moveTo(x, y);
        drawing = true;
      }
      prev = cur;
    }
    return drawing;
  }

  function drawTerminatorBand(ctx, sunCam, cosOffset, fillStyle, strokeStyle) {
    const [sx, sy, sz] = sunCam;
    if (sz >= 0.996 - cosOffset) return;
    if (sz <= -0.996 - cosOffset) {
      ctx.fillStyle = fillStyle;
      ctx.beginPath();
      ctx.arc(CX, CY, LIMB_R, 0, TAU);
      ctx.fill();
      return;
    }

    // Build orthonormal basis (t1, t2) perpendicular to sunCam.
    const ref = Math.abs(sy) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    let t1x = sy * ref[2] - sz * ref[1];
    let t1y = sz * ref[0] - sx * ref[2];
    let t1z = sx * ref[1] - sy * ref[0];
    const inv1 = 1 / Math.hypot(t1x, t1y, t1z);
    t1x *= inv1;
    t1y *= inv1;
    t1z *= inv1;
    const t2x = sy * t1z - sz * t1y;
    const t2y = sz * t1x - sx * t1z;
    const t2z = sx * t1y - sy * t1x;

    const ringRadius = Math.sqrt(Math.max(0.0001, 1 - cosOffset * cosOffset));
    const samples = 120;
    const circle = new Array(samples);
    for (let i = 0; i < samples; i++) {
      const a = (i * TAU) / samples;
      const ca = Math.cos(a) * ringRadius;
      const sa = Math.sin(a) * ringRadius;
      circle[i] = [
        sx * cosOffset + t1x * ca + t2x * sa,
        sy * cosOffset + t1y * ca + t2y * sa,
        sz * cosOffset + t1z * ca + t2z * sa,
      ];
    }

    // Find visible arc segment along the terminator circle (z >= HORIZON).
    let entryIdx = -1;
    for (let i = 0; i < samples; i++) {
      const prev = circle[(i + samples - 1) % samples];
      const cur = circle[i];
      if (prev[2] < HORIZON && cur[2] >= HORIZON) {
        entryIdx = i;
        break;
      }
    }

    const visiblePts = [];
    let startAng = 0;
    let endAng = 0;
    if (entryIdx >= 0) {
      const prev = circle[(entryIdx + samples - 1) % samples];
      const first = circle[entryIdx];
      const hpStart = horizonPoint(prev, first);
      startAng = hpStart.ang;
      visiblePts.push([hpStart.x, hpStart.y]);
      let idx = entryIdx;
      for (let k = 0; k < samples; k++) {
        const cur = circle[idx];
        const next = circle[(idx + 1) % samples];
        visiblePts.push(projectCam(cur[0], cur[1], cur[2]));
        if (next[2] < HORIZON) {
          const hpEnd = horizonPoint(cur, next);
          endAng = hpEnd.ang;
          visiblePts.push([hpEnd.x, hpEnd.y]);
          break;
        }
        idx = (idx + 1) % samples;
      }
    } else if (circle[0][2] >= HORIZON) {
      // Entire terminator small-circle is visible on the front face.
      ctx.fillStyle = fillStyle;
      ctx.beginPath();
      for (let i = 0; i < samples; i++) {
        const [x, y] = projectCam(circle[i][0], circle[i][1], circle[i][2]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      if (sz > 0) {
        // Sun is on front side -> shade outside the sunlit circle (night ring around limb).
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

    // Pick whichever limb arc from endAng -> startAng passes through the night side (dot < cosOffset).
    const cwDelta = (((startAng - endAng) % TAU) + TAU) % TAU;
    const midCw = endAng + cwDelta / 2;
    const limbR = Math.sqrt(1 - HORIZON * HORIZON);
    const midVec = [limbR * Math.cos(midCw), limbR * Math.sin(midCw), HORIZON];
    const cwIsNight = midVec[0] * sx + midVec[1] * sy + midVec[2] * sz < cosOffset;

    ctx.fillStyle = fillStyle;
    ctx.beginPath();
    ctx.moveTo(visiblePts[0][0], visiblePts[0][1]);
    for (let i = 1; i < visiblePts.length; i++) ctx.lineTo(visiblePts[i][0], visiblePts[i][1]);
    ctx.arc(CX, CY, LIMB_R, endAng, startAng, !cwIsNight);
    ctx.closePath();
    ctx.fill();

    if (strokeStyle) {
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(visiblePts[0][0], visiblePts[0][1]);
      for (let i = 1; i < visiblePts.length; i++) ctx.lineTo(visiblePts[i][0], visiblePts[i][1]);
      ctx.stroke();
    }
  }

  function paintEarth(ctx, basis, options = {}) {
    const { palette, locale, isPreview = false, now = new Date(), pulse = 0 } = options;
    const sunEarth = sunVector(now);
    const sunCam = earthToCam(sunEarth, basis);

    ctx.save();
    ctx.beginPath();
    ctx.arc(CX, CY, LIMB_R, 0, TAU);
    ctx.clip();

    // 1. Deep ocean sphere with subtle solar-aware directional illumination.
    const lightX = CX + (isPreview ? -64 : sunCam[0] * 78);
    const lightY = CY + (isPreview ? -84 : sunCam[1] * 78);
    const ocean = ctx.createRadialGradient(lightX, lightY, 10, CX, CY, LIMB_R + 14);
    ocean.addColorStop(0, palette.oceanBright);
    ocean.addColorStop(0.52, palette.oceanMid);
    ocean.addColorStop(0.92, palette.globe);
    ocean.addColorStop(1, palette.oceanDeep);
    ctx.fillStyle = ocean;
    ctx.fillRect(CX - LIMB_R - 2, CY - LIMB_R - 2, LIMB_R * 2 + 4, LIMB_R * 2 + 4);

    // 2. Real geographic graticule (meridians every 30°, parallels every 30°, highlighted Equator).
    const [u, v, w] = basis;
    const drawGraticule = (pathFn, stroke, width) => {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width;
      ctx.beginPath();
      let drawing = false;
      for (let i = 0; i <= 72; i++) {
        const e = pathFn((i * TAU) / 72);
        const p = earthToCam(e, basis);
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
      drawGraticule(
        (t) => [Math.cos(t) * sl, Math.sin(t), Math.cos(t) * cl],
        palette.graticule,
        0.5,
      );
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
    // Keep unused references clean
    void u;
    void v;
    void w;

    // 3. Real Natural Earth 110m continents & islands.
    const landFill = new Path2D();
    const coastStroke = new Path2D();
    for (const poly of landPolys) traceLandPoly(landFill, coastStroke, poly, basis);

    const landGrad = ctx.createRadialGradient(lightX, lightY, 12, CX, CY, LIMB_R + 12);
    landGrad.addColorStop(0, palette.landBright);
    landGrad.addColorStop(0.55, palette.landMid);
    landGrad.addColorStop(1, palette.landDeep);
    ctx.fillStyle = landGrad;
    ctx.fill(landFill);

    ctx.strokeStyle = palette.coast;
    ctx.lineWidth = 0.72;
    ctx.lineJoin = 'round';
    ctx.stroke(coastStroke);

    // 4. Subtle interior country borders.
    if (!isPreview) {
      const borderPath = new Path2D();
      for (const line of borderLines) tracePolyline(borderPath, line, basis);
      ctx.strokeStyle = palette.border;
      ctx.lineWidth = 0.42;
      ctx.stroke(borderPath);
    }

    // 5. Live two-band solar day/night terminator shadow + twilight band.
    if (!isPreview) {
      drawTerminatorBand(ctx, sunCam, 0.06, palette.twilightShadow, palette.twilightGlow);
      drawTerminatorBand(ctx, sunCam, -0.08, palette.nightShadow, null);

      // 6. Subtle cool ice-cyan city lights on the night hemisphere.
      ctx.save();
      ctx.fillStyle = palette.cityLight;
      for (const city of cityVectors) {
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

    // 7. Live user-location beacon at (locale.latitude, locale.longitude).
    if (locale && Number.isFinite(locale.latitude) && Number.isFinite(locale.longitude)) {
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
    }

    // 8. Atmospheric Fresnel rim glow.
    const limb = ctx.createRadialGradient(CX, CY, LIMB_R - 18, CX, CY, LIMB_R);
    limb.addColorStop(0, palette.limbInner);
    limb.addColorStop(0.75, palette.limbMid);
    limb.addColorStop(1, palette.limbOuter);
    ctx.fillStyle = limb;
    ctx.beginPath();
    ctx.arc(CX, CY, LIMB_R, 0, TAU);
    ctx.fill();

    ctx.restore();

    // Crisp outer rim stroke.
    ctx.strokeStyle = palette.near;
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.arc(CX, CY, LIMB_R, 0, TAU);
    ctx.stroke();
  }

  return {
    basisForLocale,
    toEarthVector,
    centerLatLon,
    sunVector,
    paintEarth,
  };
})();
