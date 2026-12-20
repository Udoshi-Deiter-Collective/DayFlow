(() => {
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let backdrop = null;
  let playing = true;

  const label = () => (playing ? 'Pause background motion' : 'Play background motion');

  function updateControl() {
    const control = document.querySelector('[data-action="login-video-toggle"]');
    if (control) control.textContent = label();
  }

  function buildBackdrop() {
    const wrap = document.createElement('div');
    wrap.className = 'login-backdrop login-svg-backdrop';
    wrap.setAttribute('aria-hidden', 'true');

    // Multi-layered ghostly blue / white / silver-grey swirling atmospheric SVG.
    // Every color resolves strictly from alpha/generated/theme.css (--df-ui-* tokens).
    wrap.innerHTML = `
      <svg class="login-swirl-svg" xmlns="${SVG_NS}" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice">
        <defs>
          <filter id="df-ghost-blur-xl" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="52" />
          </filter>
          <filter id="df-ghost-blur-md" x="-25%" y="-25%" width="150%" height="150%">
            <feGaussianBlur stdDeviation="18" />
          </filter>
          <filter id="df-ghost-blur-sm" x="-15%" y="-15%" width="130%" height="130%">
            <feGaussianBlur stdDeviation="4" />
          </filter>
          <filter id="df-ghost-mist" x="-15%" y="-15%" width="130%" height="130%">
            <feTurbulence type="fractalNoise" baseFrequency="0.0042 0.0068" numOctaves="4" seed="7" result="noise" />
            <feDisplacementMap in="SourceGraphic" in2="noise" scale="95" xChannelSelector="R" yChannelSelector="G" />
            <feGaussianBlur stdDeviation="14" />
          </filter>

          <!-- Ghostly nebula radial washes -->
          <radialGradient id="df-neb-blue" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="var(--df-ui-primary)" stop-opacity="0.34" />
            <stop offset="46%" stop-color="var(--df-ui-cta-top)" stop-opacity="0.18" />
            <stop offset="100%" stop-color="var(--df-ui-primary-container)" stop-opacity="0" />
          </radialGradient>

          <radialGradient id="df-neb-white" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="var(--df-ui-on-background)" stop-opacity="0.20" />
            <stop offset="42%" stop-color="var(--df-ui-secondary)" stop-opacity="0.11" />
            <stop offset="100%" stop-color="var(--df-ui-on-surface-variant)" stop-opacity="0" />
          </radialGradient>

          <radialGradient id="df-neb-grey" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="var(--df-ui-on-surface-variant)" stop-opacity="0.24" />
            <stop offset="52%" stop-color="var(--df-ui-outline)" stop-opacity="0.13" />
            <stop offset="100%" stop-color="var(--df-ui-outline)" stop-opacity="0" />
          </radialGradient>

          <!-- Sweeping ghostly silk ribbon gradients (blue / white / silver-grey) -->
          <linearGradient id="df-ribbon-1" x1="0%" y1="15%" x2="100%" y2="85%">
            <stop offset="0%" stop-color="var(--df-ui-cta-top)" stop-opacity="0" />
            <stop offset="22%" stop-color="var(--df-ui-primary)" stop-opacity="0.38" />
            <stop offset="48%" stop-color="var(--df-ui-on-background)" stop-opacity="0.28" />
            <stop offset="74%" stop-color="var(--df-ui-on-surface-variant)" stop-opacity="0.22" />
            <stop offset="100%" stop-color="var(--df-ui-cta-bottom)" stop-opacity="0" />
          </linearGradient>

          <linearGradient id="df-ribbon-2" x1="100%" y1="10%" x2="0%" y2="90%">
            <stop offset="0%" stop-color="var(--df-ui-outline)" stop-opacity="0" />
            <stop offset="26%" stop-color="var(--df-ui-secondary)" stop-opacity="0.26" />
            <stop offset="54%" stop-color="var(--df-ui-tertiary)" stop-opacity="0.34" />
            <stop offset="80%" stop-color="var(--df-ui-on-surface-disabled)" stop-opacity="0.18" />
            <stop offset="100%" stop-color="var(--df-ui-primary-container)" stop-opacity="0" />
          </linearGradient>

          <linearGradient id="df-ribbon-3" x1="10%" y1="100%" x2="90%" y2="0%">
            <stop offset="0%" stop-color="var(--df-ui-inverse-primary)" stop-opacity="0" />
            <stop offset="32%" stop-color="var(--df-ui-on-surface-variant)" stop-opacity="0.24" />
            <stop offset="60%" stop-color="var(--df-ui-on-tertiary-container)" stop-opacity="0.30" />
            <stop offset="100%" stop-color="var(--df-ui-on-background)" stop-opacity="0" />
          </linearGradient>

          <!-- Delicate harmonic ghostly filament gradients -->
          <linearGradient id="df-silk-line-a" x1="0%" y1="50%" x2="100%" y2="50%">
            <stop offset="0%" stop-color="var(--df-ui-primary)" stop-opacity="0" />
            <stop offset="20%" stop-color="var(--df-ui-tertiary)" stop-opacity="0.34" />
            <stop offset="50%" stop-color="var(--df-ui-on-background)" stop-opacity="0.46" />
            <stop offset="78%" stop-color="var(--df-ui-on-surface-variant)" stop-opacity="0.28" />
            <stop offset="100%" stop-color="var(--df-ui-cta-top)" stop-opacity="0" />
          </linearGradient>

          <linearGradient id="df-silk-line-b" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="var(--df-ui-outline)" stop-opacity="0" />
            <stop offset="28%" stop-color="var(--df-ui-secondary-hover)" stop-opacity="0.30" />
            <stop offset="58%" stop-color="var(--df-ui-primary)" stop-opacity="0.36" />
            <stop offset="100%" stop-color="var(--df-ui-on-tertiary-container)" stop-opacity="0" />
          </linearGradient>

          <linearGradient id="df-arc-halo" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="var(--df-ui-on-background)" stop-opacity="0.24" />
            <stop offset="50%" stop-color="var(--df-ui-primary)" stop-opacity="0.18" />
            <stop offset="100%" stop-color="var(--df-ui-outline)" stop-opacity="0.04" />
          </linearGradient>
        </defs>

        <!-- Layer 1: Deep atmospheric ghostly blue, white & silver-grey nebula pools -->
        <g class="swirl-layer swirl-layer--nebula-a" filter="url(#df-ghost-blur-xl)">
          <ellipse cx="260" cy="210" rx="540" ry="340" fill="url(#df-neb-blue)" />
          <ellipse cx="1280" cy="790" rx="580" ry="360" fill="url(#df-neb-grey)" />
          <ellipse cx="960" cy="180" rx="440" ry="270" fill="url(#df-neb-white)" />
        </g>

        <g class="swirl-layer swirl-layer--nebula-b" filter="url(#df-ghost-blur-xl)">
          <ellipse cx="1360" cy="240" rx="500" ry="330" fill="url(#df-neb-blue)" />
          <ellipse cx="360" cy="820" rx="500" ry="310" fill="url(#df-neb-white)" />
          <ellipse cx="780" cy="500" rx="460" ry="280" fill="url(#df-neb-grey)" />
        </g>

        <!-- Layer 2: Organic swirling turbulent smoke & ghostly mist currents -->
        <g class="swirl-layer swirl-layer--mist" filter="url(#df-ghost-mist)" opacity="0.72">
          <path d="M -180 700 C 160 320, 540 900, 920 440 C 1180 120, 1460 460, 1780 180" fill="none" stroke="url(#df-ribbon-1)" stroke-width="190" stroke-linecap="round" />
          <path d="M -140 240 C 260 560, 620 100, 1000 560 C 1280 900, 1490 600, 1780 780" fill="none" stroke="url(#df-ribbon-2)" stroke-width="165" stroke-linecap="round" />
          <path d="M 80 -120 C 420 260, 260 660, 740 720 C 1160 770, 1280 280, 1680 420" fill="none" stroke="url(#df-ribbon-3)" stroke-width="140" stroke-linecap="round" />
        </g>

        <!-- Layer 3: Wide translucent swirling silk currents -->
        <g class="swirl-layer swirl-layer--ribbons-a" filter="url(#df-ghost-blur-md)">
          <path d="M -160 800 C 200 640, 390 180, 820 330 C 1190 460, 1320 160, 1760 90" fill="none" stroke="url(#df-ribbon-1)" stroke-width="86" stroke-linecap="round" />
          <path d="M -140 160 C 300 90, 530 620, 940 530 C 1270 456, 1400 810, 1760 710" fill="none" stroke="url(#df-ribbon-3)" stroke-width="72" stroke-linecap="round" />
        </g>

        <g class="swirl-layer swirl-layer--ribbons-b" filter="url(#df-ghost-blur-md)">
          <path d="M -120 510 C 270 260, 580 780, 1030 390 C 1300 160, 1490 420, 1740 330" fill="none" stroke="url(#df-ribbon-2)" stroke-width="60" stroke-linecap="round" />
          <path d="M 100 1090 C 410 730, 740 830, 1070 550 C 1350 315, 1470 100, 1680 -70" fill="none" stroke="url(#df-ribbon-1)" stroke-width="48" stroke-linecap="round" />
        </g>

        <!-- Layer 4: Complex harmonic ghostly silk filaments (woven contour splines) -->
        <g class="swirl-layer swirl-layer--filaments-a" fill="none" stroke-linecap="round">
          <path d="M -120 730 C 230 560, 450 205, 840 355 C 1185 488, 1365 230, 1740 145" stroke="url(#df-silk-line-a)" stroke-width="2.4" />
          <path d="M -120 758 C 242 584, 466 232, 852 380 C 1191 510, 1377 258, 1740 178" stroke="url(#df-silk-line-a)" stroke-width="1.7" opacity="0.86" />
          <path d="M -120 788 C 254 608, 482 262, 864 406 C 1197 534, 1389 286, 1740 212" stroke="url(#df-silk-line-b)" stroke-width="1.35" opacity="0.76" />
          <path d="M -120 820 C 266 634, 498 294, 876 434 C 1203 560, 1401 316, 1740 248" stroke="url(#df-silk-line-a)" stroke-width="1.1" opacity="0.62" />
          <path d="M -120 700 C 218 536, 434 180, 828 330 C 1177 464, 1353 202, 1740 112" stroke="url(#df-silk-line-b)" stroke-width="1.3" opacity="0.70" />
          <path d="M -120 670 C 206 512, 418 156, 816 306 C 1169 440, 1341 174, 1740 80" stroke="url(#df-silk-line-a)" stroke-width="1.0" opacity="0.52" />
          <path d="M -120 638 C 194 488, 402 132, 804 282 C 1161 416, 1329 146, 1740 48" stroke="url(#df-silk-line-b)" stroke-width="0.85" opacity="0.38" />
        </g>

        <g class="swirl-layer swirl-layer--filaments-b" fill="none" stroke-linecap="round">
          <path d="M -140 230 C 275 168, 515 625, 920 522 C 1265 434, 1425 745, 1760 642" stroke="url(#df-silk-line-b)" stroke-width="2.1" />
          <path d="M -140 258 C 287 194, 529 651, 932 546 C 1273 458, 1437 771, 1760 674" stroke="url(#df-silk-line-a)" stroke-width="1.55" opacity="0.82" />
          <path d="M -140 286 C 299 222, 543 677, 944 570 C 1281 482, 1449 797, 1760 706" stroke="url(#df-silk-line-b)" stroke-width="1.2" opacity="0.68" />
          <path d="M -140 202 C 263 142, 501 599, 908 498 C 1257 410, 1413 719, 1760 610" stroke="url(#df-silk-line-a)" stroke-width="1.3" opacity="0.72" />
          <path d="M -140 174 C 251 116, 487 573, 896 474 C 1249 386, 1401 693, 1760 578" stroke="url(#df-silk-line-b)" stroke-width="0.95" opacity="0.50" />
        </g>

        <!-- Layer 5: Whispered concentric orbital vortex arcs -->
        <g class="swirl-layer swirl-layer--orbit" fill="none" stroke="url(#df-arc-halo)">
          <ellipse cx="1040" cy="490" rx="540" ry="260" transform="rotate(-18 1040 490)" stroke-width="1.5" stroke-dasharray="18 12" opacity="0.62" />
          <ellipse cx="1040" cy="490" rx="700" ry="340" transform="rotate(-18 1040 490)" stroke-width="1.15" opacity="0.46" />
          <ellipse cx="460" cy="520" rx="620" ry="295" transform="rotate(14 460 520)" stroke-width="1.1" stroke-dasharray="10 16" opacity="0.38" />
        </g>

        <!-- Layer 6: Ethereal ghostly white & ice-blue bokeh motes -->
        <g class="swirl-layer swirl-layer--motes" filter="url(#df-ghost-blur-sm)">
          <circle cx="150" cy="180" r="5" fill="var(--df-ui-on-background)" opacity="0.42" />
          <circle cx="320" cy="410" r="3.5" fill="var(--df-ui-tertiary)" opacity="0.48" />
          <circle cx="520" cy="130" r="6" fill="var(--df-ui-secondary)" opacity="0.34" />
          <circle cx="670" cy="840" r="4.5" fill="var(--df-ui-on-background)" opacity="0.38" />
          <circle cx="830" cy="240" r="6.5" fill="var(--df-ui-primary)" opacity="0.42" />
          <circle cx="960" cy="760" r="4" fill="var(--df-ui-on-surface-variant)" opacity="0.44" />
          <circle cx="1180" cy="170" r="5.2" fill="var(--df-ui-on-background)" opacity="0.40" />
          <circle cx="1390" cy="390" r="4.6" fill="var(--df-ui-tertiary)" opacity="0.46" />
          <circle cx="1480" cy="720" r="6.5" fill="var(--df-ui-secondary)" opacity="0.34" />
          <circle cx="1240" cy="870" r="3.8" fill="var(--df-ui-on-background)" opacity="0.36" />
          <circle cx="210" cy="830" r="5.5" fill="var(--df-ui-primary)" opacity="0.38" />
          <circle cx="1070" cy="95" r="3.8" fill="var(--df-ui-on-tertiary-container)" opacity="0.44" />
          <circle cx="90" cy="540" r="4.2" fill="var(--df-ui-secondary)" opacity="0.38" />
          <circle cx="1510" cy="210" r="4.8" fill="var(--df-ui-primary)" opacity="0.40" />
        </g>
      </svg>`;

    return wrap;
  }

  function applyMotionState() {
    if (!backdrop) return;
    backdrop.classList.toggle('is-paused', !playing || document.hidden);
  }

  function isAuthPage() {
    const h = location.hash.split('?')[0];
    return h === '#login' || h === '#request-account';
  }

  function syncPage() {
    if (isAuthPage()) {
      if (!backdrop) backdrop = buildBackdrop();
      if (!backdrop.isConnected) {
        playing = !reducedMotion.matches;
        document.body.prepend(backdrop);
        backdrop.classList.add('is-playing');
        applyMotionState();
        updateControl();
      }
    } else if (backdrop && backdrop.isConnected) {
      backdrop.remove();
    }
  }

  window.alphaLoginVideo = {
    label,
    toggle() {
      playing = !playing;
      applyMotionState();
      updateControl();
    },
  };

  reducedMotion.addEventListener('change', (event) => {
    if (event.matches && playing) window.alphaLoginVideo.toggle();
  });
  document.addEventListener('visibilitychange', applyMotionState);
  window.addEventListener('hashchange', syncPage);
  syncPage();
})();
