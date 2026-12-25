(() => {
  const $ = (sel, ctx = document) => ctx.querySelector(sel);
  const $$ = (sel, ctx = document) => [...ctx.querySelectorAll(sel)];

  const root = document.documentElement;
  root.classList.remove('no-js');

  const reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const compactQuery = window.matchMedia('(max-width: 959px)');
  let paused = reducedQuery.matches;

  const motionBtn = $('#motion');
  const starCanvas = $('.starfield');
  const sky = $('.sky');
  const world = $('#orbit-world');
  const intro = $('.intro');
  const satellites = $$('.sat');

  /* ========================================================================
     1. STARFIELD CANVAS & SCROLL PARALLAX
     ======================================================================== */
  function drawStars() {
    if (!starCanvas || !sky) return;
    const ctx = starCanvas.getContext('2d');
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(sky.clientWidth * dpr));
    const height = Math.max(1, Math.round(sky.clientHeight * dpr));
    starCanvas.width = width;
    starCanvas.height = height;
    const palette = getComputedStyle(root);
    const glow = palette.getPropertyValue('--c-66bfff').trim();
    ctx.fillStyle = palette.getPropertyValue('--c-cee8ff').trim();
    let seed = 73;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const count = Math.min(520, Math.floor((width * height) / 3600));
    for (let i = 0; i < count; i++) {
      const x = rand() * width;
      const y = rand() * height;
      const mag = rand() ** 5;
      const radius = (0.45 + mag * 1.45) * dpr * 0.72;
      ctx.globalAlpha = 0.18 + mag * 0.72;
      if (mag > 0.75) {
        ctx.shadowBlur = 8 * dpr;
        ctx.shadowColor = glow;
      } else {
        ctx.shadowBlur = 0;
      }
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /* ========================================================================
     2. REAL-TIME WEBGL2 LIVING EARTH SHADER (WITH DRAG + SOLAR TERMINATOR)
     ======================================================================== */
  let earthCtrl = null;

  function initWebglEarth() {
    const canvas = $('#earth-gl');
    const shell = $('.globe-shell');
    if (!canvas || !shell) return null;
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
    });
    if (!gl) return null;

    const vertSrc = `#version 300 es
precision highp float;
const vec2 POS[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
void main() {
  gl_Position = vec4(POS[gl_VertexID], 0.0, 1.0);
}`;

    const fragSrc = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform float uLon;
uniform float uLat;
uniform float uSunLon;
uniform float uCloudShift;
uniform sampler2D uDay;
uniform sampler2D uNight;
uniform sampler2D uClouds;
uniform float uHasTextures;
out vec4 fragColor;

const float PI = 3.14159265359;
const float TAU = 6.28318530718;

vec3 rotateY(vec3 p, float a) {
  float c = cos(a), s = sin(a);
  return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
}

vec3 rotateX(vec3 p, float a) {
  float c = cos(a), s = sin(a);
  return vec3(p.x, c * p.y - s * p.z, s * p.y + c * p.z);
}

vec4 sampleSphereTex(sampler2D tex, vec3 n, float lonOffset) {
  float lon = atan(n.x, n.z) + lonOffset;
  float lat = asin(clamp(n.y, -1.0, 1.0));
  vec2 uv = vec2(fract(lon / TAU + 0.5), 0.5 - lat / PI);
  vec3 dnDx = dFdx(n);
  vec3 dnDy = dFdy(n);
  float horiz2 = max(n.x * n.x + n.z * n.z, 1e-4);
  float cosLat = max(sqrt(max(1.0 - n.y * n.y, 0.0)), 1e-3);
  vec2 ddx = vec2((n.z * dnDx.x - n.x * dnDx.z) / (horiz2 * TAU), -dnDx.y / (cosLat * PI));
  vec2 ddy = vec2((n.z * dnDy.x - n.x * dnDy.z) / (horiz2 * TAU), -dnDy.y / (cosLat * PI));
  return textureGrad(tex, uv, ddx, ddy);
}

void main() {
  vec2 uv = (gl_FragCoord.xy / uRes) * 2.0 - 1.0;
  float r2 = dot(uv, uv);
  float radius = 0.87;
  float dist = sqrt(r2);

  // Outer Rayleigh atmospheric halo outside globe limb
  if (dist >= radius) {
    float limb = smoothstep(radius + 0.13, radius - 0.004, dist);
    float glow = pow(limb, 3.2) * 0.88;
    vec3 haloCol = mix(vec3(0.14, 0.45, 0.92), vec3(0.56, 0.84, 1.0), pow(limb, 1.8));
    fragColor = vec4(haloCol * glow, glow);
    return;
  }

  vec2 p = uv / radius;
  float z = sqrt(max(0.0, 1.0 - dot(p, p)));
  vec3 camN = vec3(p.x, p.y, z);

  // Rotate normal into Earth space
  vec3 earthN = rotateY(rotateX(camN, -uLat), -uLon);

  // Sun direction in camera space (sweeps gently with scroll)
  vec3 sunDir = normalize(vec3(cos(uSunLon) * 0.86, 0.28, sin(uSunLon) * 0.72 + 0.25));
  float ndl = dot(camN, sunDir);
  float dayFactor = smoothstep(-0.14, 0.26, ndl);
  float twilight = exp(-pow((ndl + 0.02) * 5.2, 2.0));

  vec3 dayCol = vec3(0.08, 0.22, 0.46);
  vec3 nightCol = vec3(0.02, 0.04, 0.10);
  float cloudMask = 0.0;

  if (uHasTextures > 0.5) {
    dayCol = sampleSphereTex(uDay, earthN, 0.0).rgb;
    nightCol = sampleSphereTex(uNight, earthN, 0.0).rgb;
    cloudMask = sampleSphereTex(uClouds, earthN, uCloudShift).r;
  }

  // Enrich day tone + subtle ocean specular highlight
  vec3 viewDir = vec3(0.0, 0.0, 1.0);
  vec3 halfVec = normalize(sunDir + viewDir);
  float isOcean = smoothstep(0.16, 0.02, max(dayCol.r, dayCol.g) - dayCol.b);
  float spec = pow(max(dot(camN, halfVec), 0.0), 42.0) * isOcean * dayFactor * 0.48;

  vec3 litDay = dayCol * (0.28 + 0.95 * max(ndl, 0.0)) + vec3(0.65, 0.86, 1.0) * spec;
  vec3 litNight = nightCol * 1.45 + vec3(0.015, 0.035, 0.085);

  // Blend clouds across day and twilight
  vec3 cloudCol = mix(vec3(0.07, 0.12, 0.24), vec3(0.92, 0.96, 1.0), dayFactor);
  vec3 surface = mix(litNight, litDay, dayFactor);
  surface = mix(surface, cloudCol, cloudMask * (0.16 + 0.42 * dayFactor));

  // Twilight scattering band
  surface += vec3(0.32, 0.62, 1.0) * twilight * 0.22;

  // Fresnel inner atmospheric rim
  float fresnel = pow(1.0 - max(camN.z, 0.0), 3.1);
  vec3 rimCol = mix(vec3(0.18, 0.54, 0.98), vec3(0.62, 0.88, 1.0), dayFactor * 0.7 + 0.3);
  surface += rimCol * fresnel * 0.72;

  // Crisp anti-aliased edge (premultiplied alpha)
  float edge = smoothstep(radius, radius - 0.008, dist);
  fragColor = vec4(surface * edge, edge);
}`;

    function compile(type, source) {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, source);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    }

    const vs = compile(gl.VERTEX_SHADER, vertSrc);
    const fs = compile(gl.FRAGMENT_SHADER, fragSrc);
    if (!vs || !fs) return null;
    const prog = gl.createProgram();
    if (!prog) return null;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;

    const locs = {
      res: gl.getUniformLocation(prog, 'uRes'),
      lon: gl.getUniformLocation(prog, 'uLon'),
      lat: gl.getUniformLocation(prog, 'uLat'),
      sunLon: gl.getUniformLocation(prog, 'uSunLon'),
      cloudShift: gl.getUniformLocation(prog, 'uCloudShift'),
      day: gl.getUniformLocation(prog, 'uDay'),
      night: gl.getUniformLocation(prog, 'uNight'),
      clouds: gl.getUniformLocation(prog, 'uClouds'),
      hasTex: gl.getUniformLocation(prog, 'uHasTextures'),
    };

    const texUrls = [
      '/textures/earth-day-4k.jpg',
      '/textures/earth-night-4k.jpg',
      '/textures/earth-clouds-fallback.jpg',
    ];
    let loaded = 0;
    let ready = false;

    function loadTex(unit, url) {
      const tex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + unit);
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
        new Uint8Array([8, 18, 38, 255]),
      );
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        gl.generateMipmap(gl.TEXTURE_2D);
        loaded += 1;
        if (loaded === texUrls.length) {
          ready = true;
          shell.classList.add('gl-ready');
          renderFrame(performance.now());
        }
      };
      img.src = url;
    }

    for (let i = 0; i < texUrls.length; i++) {
      loadTex(i, texUrls[i]);
    }
    const activateProgram = gl.useProgram.bind(gl);

    const state = {
      lon: 1.15,
      lat: 0.42,
      targetLon: null,
      targetLat: null,
      velLon: 0,
      velLat: 0,
      sunLon: -2.05,
      cloudShift: 0,
      dragging: false,
      lastX: 0,
      lastY: 0,
      lastTime: performance.now(),
    };

    function resize() {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(2, Math.round(rect.width * dpr));
      const h = Math.max(2, Math.round(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
    }

    function renderFrame(now) {
      if (!ready) return;
      const dt = Math.min(0.05, (now - state.lastTime) / 1000);
      state.lastTime = now;

      if (!state.dragging) {
        if (state.targetLon !== null && state.targetLat !== null) {
          state.lon += (state.targetLon - state.lon) * Math.min(1, dt * 4.5);
          state.lat += (state.targetLat - state.lat) * Math.min(1, dt * 4.5);
          if (
            Math.abs(state.targetLon - state.lon) < 0.004 &&
            Math.abs(state.targetLat - state.lat) < 0.004
          ) {
            state.targetLon = null;
            state.targetLat = null;
          }
        } else {
          state.lon += state.velLon;
          state.lat = Math.max(-1.05, Math.min(1.05, state.lat + state.velLat));
          state.velLon *= 0.94;
          state.velLat *= 0.92;
          if (!paused) {
            state.lon += dt * 0.085;
            state.cloudShift += dt * 0.018;
          }
        }
      }

      resize();
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      activateProgram(prog);
      gl.uniform2f(locs.res, canvas.width, canvas.height);
      gl.uniform1f(locs.lon, state.lon);
      gl.uniform1f(locs.lat, state.lat);
      gl.uniform1f(locs.sunLon, state.sunLon);
      gl.uniform1f(locs.cloudShift, state.cloudShift);
      gl.uniform1i(locs.day, 0);
      gl.uniform1i(locs.night, 1);
      gl.uniform1i(locs.clouds, 2);
      gl.uniform1f(locs.hasTex, 1.0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    canvas.addEventListener('pointerdown', (e) => {
      state.dragging = true;
      state.targetLon = null;
      state.targetLat = null;
      state.lastX = e.clientX;
      state.lastY = e.clientY;
      canvas.setPointerCapture(e.pointerId);
    });

    canvas.addEventListener('pointermove', (e) => {
      if (!state.dragging) return;
      const dx = e.clientX - state.lastX;
      const dy = e.clientY - state.lastY;
      state.lastX = e.clientX;
      state.lastY = e.clientY;
      state.velLon = -dx * 0.0065;
      state.velLat = dy * 0.0055;
      state.lon += state.velLon;
      state.lat = Math.max(-1.05, Math.min(1.05, state.lat + state.velLat));
      if (paused) renderFrame(performance.now());
    });

    const endDrag = () => {
      state.dragging = false;
    };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);

    return {
      renderFrame,
      focusLatLon(latDeg, lonDeg) {
        state.targetLat = (latDeg * Math.PI) / 180;
        state.targetLon = (-lonDeg * Math.PI) / 180;
        if (paused) {
          state.lat = state.targetLat;
          state.lon = state.targetLon;
          state.targetLat = null;
          state.targetLon = null;
          renderFrame(performance.now());
        }
      },
      setSunProgress(progress) {
        state.sunLon = -2.05 + progress * 0.95;
      },
    };
  }

  /* ========================================================================
     3. HERO SATELLITE FOCUS CALLOUT
     ======================================================================== */
  const satData = {
    weather: {
      dot: 'dot-amber',
      tag: 'Weather & day · Example',
      title: 'Rain arrives by 5 PM — take the train today',
      desc: '80% chance of rain before your usual bike commute (+50 pts above your 30-day baseline).',
    },
    market: {
      dot: 'dot-emerald',
      tag: 'Markets · Watch',
      title: 'S&P 500 +0.84% vs 24-hour open',
      desc: 'Within your normal volatility envelope — visible on your board without spending a daily alert.',
    },
    news: {
      dot: 'dot-world',
      tag: 'Top stories · Brief',
      title: '3 stories promoted · 18 quietly shelved',
      desc: '“Inside the new city observatory” matched your saved Space & science interest for the evening train.',
    },
    hub: {
      dot: 'dot-rose',
      tag: 'Hub · Work scenario',
      title: 'Maya Chen needs launch photos by 3:00 PM',
      desc: 'Deadline moved 90 minutes earlier ahead of your 3:30 PM Outlook launch review.',
    },
  };

  const calloutDot = $('#callout-dot');
  const calloutTag = $('#callout-tag');
  const calloutTitle = $('#callout-title');
  const calloutDesc = $('#callout-desc');

  satellites.forEach((sat) => {
    sat.addEventListener('click', () => {
      const key = sat.dataset.sat;
      const info = satData[key];
      if (!info) return;
      satellites.forEach((s) => {
        const active = s === sat;
        s.classList.toggle('is-focused', active);
        s.setAttribute('aria-pressed', String(active));
      });
      if (calloutDot) calloutDot.className = `dot ${info.dot}`;
      if (calloutTag) calloutTag.textContent = info.tag;
      if (calloutTitle) calloutTitle.textContent = info.title;
      if (calloutDesc) calloutDesc.textContent = info.desc;
      if (earthCtrl) {
        earthCtrl.focusLatLon(Number(sat.dataset.lat || 40), Number(sat.dataset.lon || -74));
      }
    });
  });

  /* ========================================================================
     4. ACT II: WATERFALL -> ORBIT COLLAPSE (FLIP PHYSICS)
     ======================================================================== */
  const lensWrap = $('#lens-controls');
  const collapseStage = $('#collapse-stage');
  const collapseStatus = $('#collapse-status');
  const kpiActive = $('#kpi-active');
  const kpiBrief = $('#kpi-brief');
  const kpiShelved = $('#kpi-shelved');

  if (lensWrap && collapseStage) {
    lensWrap.hidden = false;
    const lensBtns = $$('.lens-btn', lensWrap);
    const sigCards = $$('.signal-card', collapseStage);

    lensBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMode = btn.dataset.lens;
        if (collapseStage.dataset.mode === nextMode) return;

        const before = new Map(sigCards.map((el) => [el, el.getBoundingClientRect()]));
        collapseStage.dataset.mode = nextMode;

        lensBtns.forEach((b) => {
          const on = b === btn;
          b.classList.toggle('is-active', on);
          b.setAttribute('aria-pressed', String(on));
        });

        if (nextMode === 'waterfall') {
          collapseStatus.innerHTML =
            '<span class="dot dot-rose" aria-hidden="true"></span><strong>Recency waterfall</strong><span>22 equal-weight notifications — urgent items buried below newsletters</span>';
          kpiActive.textContent = '22';
          kpiBrief.textContent = '0';
          kpiShelved.textContent = '0';
        } else {
          collapseStatus.innerHTML =
            '<span class="dot live" aria-hidden="true"></span><strong>State-ordered surface</strong><span>2 active · 3 in brief · 17 quietly shelved</span>';
          kpiActive.textContent = '2';
          kpiBrief.textContent = '3';
          kpiShelved.textContent = '17';
        }

        if (!paused) {
          sigCards.forEach((el) => {
            const prev = before.get(el);
            const curr = el.getBoundingClientRect();
            const dx = prev.left - curr.left;
            const dy = prev.top - curr.top;
            if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
              el.animate(
                [
                  { transform: `translate(${dx}px, ${dy}px)`, opacity: 0.72 },
                  { transform: 'translate(0, 0)', opacity: 1 },
                ],
                { duration: 420, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
              );
            }
          });
        }
      });
    });
  }

  /* ========================================================================
     5. ACT III: 24-HOUR ORBITAL SUN DIAL (SCROLL + MANUAL SCRUB)
     ======================================================================== */
  const dayScene = $('#day-scene');
  const dayTime = $('#day-time');
  const dayPreview = $('#day-preview');
  const sunOrb = $('#sun-orb');
  const dayScrubber = $('#day-scrubber');
  const dayRange = $('#day-range');
  const dayStops = $$('#day-scrubber [data-phase]');
  const scenarioPills = $$('.scenario-strip .sc-pill');
  const moments = $$('#day-timeline .moment');

  const dayPhases = [
    {
      time: '7:15 AM',
      scenario: 'Personal',
      t: 0.14,
      dot: 'dot-amber',
      kicker: 'Daily brief · Example',
      tag: 'Commute shift',
      title: 'Rain arrives by 5 PM',
      desc: '80% chance of rain · Up from 30% baseline',
      bars: [22, 30, 42, 68, 86, 80],
      labels: ['1 PM', '2 PM', '3 PM', '4 PM', '5 PM', '6 PM'],
    },
    {
      time: '12:40 PM',
      scenario: 'Work',
      t: 0.5,
      dot: 'dot-rose',
      kicker: 'Hub · Example',
      tag: 'Due in 2h 20m',
      title: 'Send Maya the launch photos',
      desc: 'Due today at 3:00 PM · Outlook review at 3:30 PM',
      bars: [28, 45, 78, 92, 34, 20],
      labels: ['1 PM', '2 PM', '3 PM', '3:30', '4 PM', '5 PM'],
    },
    {
      time: '6:20 PM',
      scenario: 'Personal',
      t: 0.84,
      dot: 'dot-violet',
      kicker: 'Saved · Example',
      tag: 'Train read · 8 min',
      title: 'Inside the new city observatory',
      desc: 'Space & science · Saved from this morning’s brief',
      bars: [64, 48, 34, 24, 18, 14],
      labels: ['6 PM', '7 PM', '8 PM', '9 PM', '10 PM', '11 PM'],
    },
    {
      time: '10:15 PM',
      scenario: 'Quiet',
      t: 0.98,
      dot: 'dot-azure',
      kicker: 'Quiet hours · Example',
      tag: '22:00 – 07:00',
      title: 'Calm shelf engaged for the night',
      desc: '0 alerts allowed · Tomorrow’s brief builds quietly on-device',
      bars: [12, 10, 8, 8, 8, 12],
      labels: ['10 PM', '12 AM', '2 AM', '4 AM', '6 AM', '7 AM'],
    },
  ];

  let activePhase = -1;
  let manualScrubLock = false;
  let lockedScrollY = 0;

  function setSunOnArc(t) {
    if (!sunOrb) return;
    // Quadratic Bezier: P0=(48,216), P1=(300,-72), P2=(552,216)
    const u = 1 - t;
    const x = u * u * 48 + 2 * u * t * 300 + t * t * 552;
    const y = u * u * 216 + 2 * u * t * -72 + t * t * 216;
    sunOrb.setAttribute('transform', `translate(${x.toFixed(1)}, ${y.toFixed(1)})`);
  }

  function applyDayPhase(index, fromRange = false) {
    if (!dayScene || index === activePhase) return;
    activePhase = index;
    const data = dayPhases[index];
    dayScene.dataset.phase = String(index);
    if (dayTime) dayTime.textContent = data.time;
    if (!fromRange) {
      setSunOnArc(data.t);
      if (dayRange) dayRange.value = String(Math.round(data.t * 100));
    }

    scenarioPills.forEach((pill) => {
      pill.classList.toggle('is-active', pill.dataset.sc === data.scenario);
    });
    dayStops.forEach((btn, i) => {
      btn.setAttribute('aria-selected', String(i === index));
    });
    moments.forEach((m, i) => {
      m.classList.toggle('is-current', i === index);
    });

    if (dayPreview) {
      const hours = data.labels;
      const barsHtml = data.bars
        .map(
          (h, i) =>
            `<span class="${h >= 75 ? 'is-peak' : ''}" style="--h:${h}%">${hours[i]}</span>`,
        )
        .join('');
      dayPreview.innerHTML = `
        <div class="day-live-card">
          <div class="dlc-head">
            <span class="dot ${data.dot}"></span>
            <small>${data.kicker}</small>
            <span class="dlc-tag">${data.tag}</span>
          </div>
          <strong>${data.title}</strong>
          <p>${data.desc}</p>
          <div class="lumen-horizon-mini" aria-hidden="true">${barsHtml}</div>
        </div>
      `;
      if (!paused) {
        dayPreview.firstElementChild.animate(
          [
            { opacity: 0.25, transform: 'translateY(8px)' },
            { opacity: 1, transform: 'translateY(0)' },
          ],
          { duration: 300, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
        );
      }
    }
  }

  if (dayScrubber && dayRange) {
    dayScrubber.hidden = false;
    dayStops.forEach((btn) => {
      btn.addEventListener('click', () => {
        manualScrubLock = true;
        lockedScrollY = window.scrollY;
        applyDayPhase(Number(btn.dataset.phase));
      });
    });

    dayRange.addEventListener('input', () => {
      manualScrubLock = true;
      lockedScrollY = window.scrollY;
      const t = Math.max(0.04, Math.min(0.98, dayRange.valueAsNumber / 100));
      setSunOnArc(t);
      const phaseIdx = t < 0.34 ? 0 : t < 0.67 ? 1 : t < 0.9 ? 2 : 3;
      applyDayPhase(phaseIdx, true);
    });
  }

  function updateDayFromScroll() {
    if (manualScrubLock || compactQuery.matches || !moments.length) return;
    const pivot = window.innerHeight * 0.46;
    let idx = 0;
    for (let i = 0; i < moments.length; i++) {
      if (moments[i].getBoundingClientRect().top <= pivot) idx = i;
    }
    applyDayPhase(idx);
  }
  applyDayPhase(0);

  /* ========================================================================
     6. ACT IV: SPATIAL PRODUCT TOUR, THEME TOGGLE, HOTSPOTS & LUMEN STRIP
     ======================================================================== */
  const tourShell = $('#tour-shell');
  const tourChrome = $('#tour-chrome');
  const tourTabs = $$('.tour-tabs [data-view]');
  const tourPanels = $$('.tour-panel');
  const themeToggleWrap = $('#theme-toggle-wrap');
  const themeBtns = $$('[data-theme-view]');
  const overviewDark = $('#overview-img-dark');
  const overviewLight = $('#overview-img-light');
  const overviewLink = $('#overview-link');
  const tooltip = $('#hotspot-tooltip');
  const htTitle = $('#ht-title');
  const htText = $('#ht-text');
  const lightbox = $('#lightbox');
  const lbImg = $('#lightbox-img');
  const lbTitle = $('#lightbox-title');
  const lbClose = $('#lightbox-close');
  const expandBtn = $('#tour-expand');

  function hideHotspotTip() {
    if (tooltip) tooltip.hidden = true;
    for (const h of $$('.hotspot')) {
      h.setAttribute('aria-expanded', 'false');
    }
  }

  function selectTourView(viewName) {
    hideHotspotTip();
    tourTabs.forEach((t) => {
      t.setAttribute('aria-selected', String(t.dataset.view === viewName));
    });
    tourPanels.forEach((p) => {
      p.classList.toggle('is-active', p.dataset.view === viewName);
    });
  }

  if (tourShell && tourChrome) {
    tourShell.classList.add('is-enhanced');
    tourChrome.hidden = false;
    if (themeToggleWrap) themeToggleWrap.hidden = false;
    $$('.hotspots', tourShell).forEach((box) => {
      box.hidden = false;
    });

    tourTabs.forEach((tab, idx) => {
      tab.addEventListener('click', () => selectTourView(tab.dataset.view));
      tab.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault();
          const dir = e.key === 'ArrowRight' ? 1 : -1;
          const next = tourTabs[(idx + dir + tourTabs.length) % tourTabs.length];
          next.focus();
          selectTourView(next.dataset.view);
        }
      });
    });

    themeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const light = btn.dataset.themeView === 'light';
        for (const b of themeBtns) {
          b.setAttribute('aria-pressed', String(b === btn));
        }
        if (overviewDark && overviewLight && overviewLink) {
          overviewDark.hidden = light;
          overviewLight.hidden = !light;
          overviewLink.href = light
            ? '/discover/overview-light.webp'
            : '/discover/overview-dark.webp';
        }
        selectTourView('overview');
      });
    });

    $$('.hotspot', tourShell).forEach((spot) => {
      spot.addEventListener('click', (e) => {
        e.stopPropagation();
        const open = spot.getAttribute('aria-expanded') !== 'true';
        hideHotspotTip();
        if (open && tooltip && htTitle && htText) {
          spot.setAttribute('aria-expanded', 'true');
          htTitle.textContent = spot.dataset.title || '';
          htText.textContent = spot.dataset.text || '';
          tooltip.hidden = false;
        }
      });
    });

    document.addEventListener('click', (e) => {
      if (tooltip && !tooltip.hidden && !tooltip.contains(e.target)) {
        hideHotspotTip();
      }
    });

    function openActiveLightbox() {
      if (!lightbox || !lbImg || !lbTitle) return;
      const activePanel = $('.tour-panel.is-active', tourShell);
      if (!activePanel) return;
      const visibleImg = $$('img', activePanel).find((img) => !img.hidden);
      const heading = $('h3', activePanel);
      if (!visibleImg) return;
      lbImg.src = visibleImg.src;
      lbImg.alt = visibleImg.alt;
      lbTitle.textContent = heading ? `DayFlow — ${heading.textContent}` : 'DayFlow screenshot';
      lightbox.showModal();
    }

    if (expandBtn) expandBtn.addEventListener('click', openActiveLightbox);
    $$('.media-link', tourShell).forEach((link) => {
      link.addEventListener('click', (e) => {
        if (!lightbox || typeof lightbox.showModal !== 'function') return;
        e.preventDefault();
        openActiveLightbox();
      });
    });

    if (lbClose && lightbox) {
      lbClose.addEventListener('click', () => lightbox.close());
      lightbox.addEventListener('click', (e) => {
        if (e.target === lightbox) lightbox.close();
      });
    }
  }

  /* Lumen 9 Forms State Switcher */
  const lumenSwitch = $('#lumen-state-switch');
  const lumenGrid = $('#lumen-grid');
  if (lumenSwitch && lumenGrid) {
    lumenSwitch.hidden = false;
    const labels = {
      observed: [
        'Observed · 30d normal',
        'Observed · Daily cap',
        'Observed · Focus goal',
        'Observed · 7-day cadence',
      ],
      forecast: [
        'Forecast · Dashed line',
        'Forecast · Projected cap',
        'Forecast · EOD pace',
        'Forecast · Expected peak',
      ],
      provisional: [
        'Provisional · <7 days',
        'Provisional · Learning',
        'Provisional · Baseline',
        'Provisional · 3-day span',
      ],
      stale: [
        'Stale · 2h 14m old',
        'Stale · Last known',
        'Stale · Offline cache',
        'Stale · Retry ready',
      ],
    };
    const badges = $$('[data-lumen-badge]', lumenGrid);
    $$('button', lumenSwitch).forEach((btn) => {
      btn.addEventListener('click', () => {
        const stateName = btn.dataset.lumen;
        lumenGrid.dataset.state = stateName;
        for (const b of $$('button', lumenSwitch)) {
          b.setAttribute('aria-pressed', String(b === btn));
        }
        const set = labels[stateName] || labels.observed;
        badges.forEach((b, i) => {
          b.textContent = set[i] || set[0];
        });
      });
    });
  }

  /* ========================================================================
     7. ACT V: SALIENCE ENGINE LAB (RAIN WATCH + FLIP + REFLOW NARRATION)
     ======================================================================== */
  const rainInput = $('#rain');
  const rainOutput = $('#rain-output');
  const board = $('#priority-board');
  const labToggles = $('#lab-toggles');
  const reflowBanner = $('#reflow-banner');
  const reflowText = $('#reflow-text');
  const keepStillBtn = $('#keep-still-btn');
  const undoRainBtn = $('#undo-rain-btn');
  const budgetLabel = $('#budget-label');
  const budgetFill = $('#budget-fill');
  const weatherDesc = $('#weather-desc');
  const weatherBadge = $('#weather-badge');
  const weatherDelta = $('#weather-delta');
  const workBoostEl = $('#work-boost');
  const scenarioLabBtns = $$('[data-lab-scenario]');

  let labScenario = 'personal';
  let keepStill = false;
  let lastRainValue = 30;
  let prevCommittedRain = 30;

  function computeScores(rainPct, scenario) {
    const crossed = rainPct >= 50;
    const weatherScore = crossed
      ? Math.min(0.96, 0.72 + ((rainPct - 50) / 50) * 0.22)
      : 0.24 + (rainPct / 50) * 0.34;
    const trainScore = scenario === 'work' ? 0.62 : 0.68;
    const deadlineScore = scenario === 'work' ? 0.84 : 0.52;
    const marketsScore = 0.29;
    return {
      forecast: weatherScore,
      train: trainScore,
      deadline: deadlineScore,
      markets: marketsScore,
    };
  }

  function updateLab(animateReorder = true) {
    if (!rainInput || !board) return;
    const val = rainInput.valueAsNumber;
    const crossed = val >= 50;
    if (rainOutput) rainOutput.value = `${val}%`;

    const scores = computeScores(val, labScenario);
    const sigma = ((val - 30) / 18).toFixed(1);
    if (weatherDelta) weatherDelta.textContent = `${Number(sigma) >= 0 ? '+' : ''}${sigma}σ`;
    if (workBoostEl) workBoostEl.textContent = labScenario === 'work' ? 'Work (+0.32)' : 'Personal';

    if (weatherDesc) {
      weatherDesc.textContent = crossed
        ? `Rain watch triggered (${val}% at 5 PM) · Pack an umbrella or take the train`
        : `Below your 50% rain threshold (${val}% at 5 PM)`;
    }
    if (weatherBadge) {
      weatherBadge.textContent = crossed ? 'Watch triggered' : 'Watch 50%';
    }
    if (budgetLabel && budgetFill) {
      budgetLabel.textContent = crossed ? '2 of 3 daily alerts used' : '1 of 3 daily alerts used';
      budgetFill.style.width = crossed ? '67%' : '33%';
    }

    const rows = $$('.row', board);
    rows.forEach((row) => {
      const id = row.dataset.card;
      const sc = scores[id].toFixed(2);
      const pill = $(`[data-score-pill="${id}"]`, row);
      const whyVal = $(`[data-score="${id}"]`, row);
      if (pill) pill.textContent = sc;
      if (whyVal) whyVal.textContent = sc;
      if (id === 'forecast') row.classList.toggle('alert', crossed);
    });

    if (keepStill) {
      if (reflowText) {
        reflowText.textContent =
          'Focus locked (Keep still active) — scores updated without moving cards under your eyes.';
      }
      return;
    }

    const before = new Map(rows.map((el) => [el, el.getBoundingClientRect().top]));
    const sorted = [...rows].sort((a, b) => scores[b.dataset.card] - scores[a.dataset.card]);
    const orderChanged = sorted.some((el, i) => el !== rows[i]);

    if (orderChanged) {
      for (const el of sorted) {
        board.appendChild(el);
      }
    }

    sorted.forEach((el, i) => {
      const rankEl = $('.row-rank', el);
      if (rankEl) rankEl.textContent = `#${i + 1}`;
    });

    if (reflowText) {
      const topCard = sorted[0].dataset.card;
      if (topCard === 'forecast') {
        reflowText.textContent = `Weather rose to #1 — ${val}% rain crosses your 50% evening commute watch.`;
      } else if (topCard === 'deadline') {
        reflowText.textContent =
          'Launch review rose to #1 — Work scenario boosts your 3:00 PM deadline ahead of commute items.';
      } else {
        reflowText.textContent = 'Transit holds #1 — Weather is below your 50% rain threshold.';
      }
    }

    if (orderChanged && animateReorder && !paused) {
      sorted.forEach((el) => {
        const dy = before.get(el) - el.getBoundingClientRect().top;
        if (Math.abs(dy) > 1) {
          for (const a of el.getAnimations()) {
            a.cancel();
          }
          el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }], {
            duration: 380,
            easing: 'cubic-bezier(0.2, 0, 0, 1)',
          });
        }
      });
    }
  }

  if (rainInput) {
    rainInput.disabled = false;
    if (labToggles) labToggles.hidden = false;
    if (reflowBanner) reflowBanner.hidden = false;

    rainInput.addEventListener('pointerdown', () => {
      prevCommittedRain = rainInput.valueAsNumber;
    });
    rainInput.addEventListener('input', () => {
      if (rainInput.valueAsNumber !== prevCommittedRain && undoRainBtn) {
        undoRainBtn.hidden = false;
      }
      lastRainValue = prevCommittedRain;
      updateLab(true);
    });

    scenarioLabBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        labScenario = btn.dataset.labScenario;
        for (const b of scenarioLabBtns) {
          b.setAttribute('aria-pressed', String(b === btn));
        }
        updateLab(true);
      });
    });

    if (keepStillBtn) {
      keepStillBtn.addEventListener('click', () => {
        keepStill = !keepStill;
        keepStillBtn.setAttribute('aria-pressed', String(keepStill));
        keepStillBtn.textContent = keepStill ? 'Locked · Resume' : 'Keep still';
        updateLab(true);
      });
    }

    if (undoRainBtn) {
      undoRainBtn.addEventListener('click', () => {
        rainInput.value = String(lastRainValue);
        undoRainBtn.hidden = true;
        updateLab(true);
      });
    }

    updateLab(false);
  }

  /* ========================================================================
     8. ACT VI: HUB & GLANCE AI COCKPIT
     ======================================================================== */
  const commandsWrap = $('#glance-commands');
  const brainBar = $('#brain-mode-bar');
  const replyPanels = $$('[data-cmd-panel]');
  const modeTags = $$('[data-mode-tag]');
  const rcActions = $('.rc-actions');
  const saveTaskBtn = $('#save-task-btn');
  const saveFeedback = $('#save-feedback');

  if (commandsWrap) {
    commandsWrap.hidden = false;
    if (brainBar) brainBar.hidden = false;
    if (rcActions) rcActions.hidden = false;

    const cmdBtns = $$('button', commandsWrap);
    cmdBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.cmd;
        for (const b of cmdBtns) {
          b.setAttribute('aria-pressed', String(b === btn));
        }
        replyPanels.forEach((panel) => {
          const match = panel.dataset.cmdPanel === target;
          panel.hidden = !match;
          if (match && !paused) {
            panel.animate(
              [
                { opacity: 0.2, transform: 'translateY(6px)' },
                { opacity: 1, transform: 'translateY(0)' },
              ],
              { duration: 240, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
            );
          }
        });
      });
    });

    if (brainBar) {
      const brainBtns = $$('button', brainBar);
      brainBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          const isCloud = btn.dataset.brain === 'cloud';
          for (const b of brainBtns) {
            b.setAttribute('aria-pressed', String(b === btn));
          }
          modeTags.forEach((tag) => {
            tag.textContent = isCloud ? 'Cloud Gemini · Streaming' : 'Local brain · 0 ms network';
          });
        });
      });
    }

    let taskSaved = false;
    if (saveTaskBtn && saveFeedback) {
      saveTaskBtn.addEventListener('click', () => {
        taskSaved = !taskSaved;
        saveTaskBtn.textContent = taskSaved ? 'Undo save' : 'Save to Tasks';
        saveFeedback.textContent = taskSaved
          ? 'Saved to sample Tasks (Due 3:00 PM)'
          : 'Reverted draft';
      });
    }
  }

  /* ========================================================================
     9. ACT VII: PRIVACY CURTAIN (BUTTON + GLOBAL 'P' SHORTCUT)
     ======================================================================== */
  const curtainBtn = $('#curtain-btn');
  const curtainStatus = $('#curtain-status');
  const maskDemo = $('#mask-demo');
  const mdBadge = $('#md-state-badge');
  const privateRows = $$('[data-private]', maskDemo || document);
  const originalValues = privateRows.map((row) => $('[data-private-val]', row)?.textContent || '');
  let curtainClosed = false;

  function setCurtain(closed) {
    curtainClosed = closed;
    if (curtainBtn) {
      curtainBtn.setAttribute('aria-pressed', String(closed));
      const label = $('span', curtainBtn);
      if (label) label.textContent = closed ? 'Lift Privacy Curtain' : 'Draw Privacy Curtain';
    }
    if (curtainStatus) {
      curtainStatus.textContent = closed
        ? 'Private watches hidden · Weather & transit visible'
        : 'Showing all sample watches';
    }
    if (maskDemo) maskDemo.dataset.curtain = closed ? 'closed' : 'open';
    if (mdBadge) {
      mdBadge.textContent = closed ? 'Privacy Curtain active' : 'Public & Private visible';
    }
    privateRows.forEach((row, idx) => {
      row.classList.toggle('is-veiled', closed);
      const valEl = $('[data-private-val]', row);
      if (valEl) {
        valEl.textContent = closed ? 'Hidden by Privacy Curtain' : originalValues[idx];
      }
    });
  }

  if (curtainBtn) {
    curtainBtn.hidden = false;
    curtainBtn.addEventListener('click', () => setCurtain(!curtainClosed));
  }

  /* ========================================================================
     10. GLOBAL WHY OVERLAY ('?') & KEYBOARD INSTRUMENTATION
     ======================================================================== */
  const whyGlobalBtn = $('#why-global');
  const labWhyBtn = $('#lab-why-btn');
  const whyPanels = $$('.why-xray, .row-why');
  let whyActive = false;

  function setWhyMode(on) {
    whyActive = on;
    if (whyGlobalBtn) whyGlobalBtn.setAttribute('aria-pressed', String(on));
    if (labWhyBtn) {
      labWhyBtn.setAttribute('aria-pressed', String(on));
      labWhyBtn.innerHTML = on ? '<kbd>?</kbd> Hide math' : '<kbd>?</kbd> Show math';
    }
    whyPanels.forEach((p) => {
      p.hidden = !on;
    });
  }

  if (whyGlobalBtn) {
    whyGlobalBtn.hidden = false;
    whyGlobalBtn.addEventListener('click', () => setWhyMode(!whyActive));
  }
  if (labWhyBtn) {
    labWhyBtn.addEventListener('click', () => setWhyMode(!whyActive));
  }

  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.key === '?' || e.key === 'w' || e.key === 'W') {
      setWhyMode(!whyActive);
    } else if (e.key === 'p' || e.key === 'P') {
      setCurtain(!curtainClosed);
    }
  });

  /* ========================================================================
     11. MAIN ANIMATION & SCROLL COORDINATOR + MOTION PAUSE CONTROL
     ======================================================================== */
  let rafId = null;

  function applyScrollTransforms() {
    if (!sky || !world || !intro) return;
    updateDayFromScroll();
    if (paused || compactQuery.matches) return;
    const progress = Math.min(
      1,
      Math.max(0, window.scrollY / Math.max(1, sky.offsetHeight * 0.48)),
    );
    world.style.transform = `scale(${(1 + progress * 0.14).toFixed(4)}) translateY(${(-progress * 14).toFixed(1)}px)`;
    intro.style.opacity = String(Math.max(0.15, 1 - progress * 0.85));
    intro.style.transform = `translateY(${(-progress * 24).toFixed(1)}px)`;
    if (starCanvas) starCanvas.style.transform = `translateY(${(-progress * 28).toFixed(1)}px)`;
    if (earthCtrl) earthCtrl.setSunProgress(progress);
  }

  function tick(now) {
    rafId = null;
    if (earthCtrl) earthCtrl.renderFrame(now);
    if (!paused) {
      rafId = requestAnimationFrame(tick);
    }
  }

  function applyMotionState() {
    root.classList.toggle('still', paused);
    root.classList.toggle('scenic', !paused);
    if (motionBtn) {
      motionBtn.hidden = false;
      motionBtn.textContent = paused ? 'Enable motion' : 'Pause motion';
    }

    for (const el of satellites) {
      for (const a of el.getAnimations()) {
        a.cancel();
      }
    }
    [world, intro, starCanvas].forEach((el) => {
      if (el) el.removeAttribute('style');
    });

    if (paused) {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (earthCtrl) earthCtrl.renderFrame(performance.now());
    } else {
      applyScrollTransforms();
      if (!rafId) rafId = requestAnimationFrame(tick);
    }
  }

  if (motionBtn) {
    motionBtn.addEventListener('click', () => {
      paused = !paused;
      applyMotionState();
    });
  }

  reducedQuery.addEventListener('change', () => {
    paused = reducedQuery.matches;
    applyMotionState();
  });

  window.addEventListener(
    'scroll',
    () => {
      if (manualScrubLock && Math.abs(window.scrollY - lockedScrollY) > 72) {
        manualScrubLock = false;
      }
      applyScrollTransforms();
    },
    { passive: true },
  );

  window.addEventListener('resize', () => {
    drawStars();
    applyScrollTransforms();
    if (earthCtrl && paused) earthCtrl.renderFrame(performance.now());
  });

  function initFallbackGlobe() {
    const shell = $('.globe-shell');
    const img = $('.earth-fallback');
    if (!shell || !img) return null;
    let dragging = false;
    let startX = 0;
    let rot = 0;
    shell.addEventListener('pointerdown', (e) => {
      dragging = true;
      startX = e.clientX;
    });
    window.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      rot = Math.max(-18, Math.min(18, rot + (e.clientX - startX) * 0.14));
      startX = e.clientX;
      img.style.transform = `rotate(${rot.toFixed(1)}deg)`;
    });
    window.addEventListener('pointerup', () => {
      dragging = false;
    });
    return {
      renderFrame() {},
      focusLatLon(_lat, lon) {
        if (!paused) {
          img.style.transition = 'transform 480ms cubic-bezier(0.2, 0, 0, 1)';
          img.style.transform = `rotate(${Math.max(-12, Math.min(12, lon * 0.08)).toFixed(1)}deg)`;
        }
      },
      setSunProgress() {},
    };
  }

  drawStars();
  earthCtrl = initWebglEarth() || initFallbackGlobe();
  applyMotionState();
})();
