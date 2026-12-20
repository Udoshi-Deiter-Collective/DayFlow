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

    // Pure GPU-friendly SVG: zero feTurbulence, zero feDisplacementMap, zero feGaussianBlur.
    // All soft ghostly blue/white/silver-grey glows come from native radial/linear gradients
    // so browsers composite layers smoothly at 60fps with zero stuttering or flashing.
    const makeLayer = (className, inner) => `
      <svg class="login-swirl-layer ${className}" xmlns="${SVG_NS}" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice">
        ${inner}
      </svg>`;

    const layerBase = makeLayer(
      'swirl-layer--base',
      `<defs>
        <radialGradient id="df-nb-blue-1" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="var(--df-ui-primary)" stop-opacity="0.30" />
          <stop offset="40%" stop-color="var(--df-ui-cta-top)" stop-opacity="0.16" />
          <stop offset="72%" stop-color="var(--df-ui-primary-container)" stop-opacity="0.06" />
          <stop offset="100%" stop-color="var(--df-ui-primary-container)" stop-opacity="0" />
        </radialGradient>
        <radialGradient id="df-nb-white-1" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="var(--df-ui-on-background)" stop-opacity="0.16" />
          <stop offset="38%" stop-color="var(--df-ui-secondary)" stop-opacity="0.09" />
          <stop offset="70%" stop-color="var(--df-ui-on-surface-variant)" stop-opacity="0.03" />
          <stop offset="100%" stop-color="var(--df-ui-on-surface-variant)" stop-opacity="0" />
        </radialGradient>
        <radialGradient id="df-nb-grey-1" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="var(--df-ui-on-surface-variant)" stop-opacity="0.22" />
          <stop offset="45%" stop-color="var(--df-ui-outline)" stop-opacity="0.11" />
          <stop offset="100%" stop-color="var(--df-ui-outline)" stop-opacity="0" />
        </radialGradient>
        <linearGradient id="df-wash-a" x1="0%" y1="10%" x2="100%" y2="90%">
          <stop offset="0%" stop-color="var(--df-ui-cta-top)" stop-opacity="0" />
          <stop offset="28%" stop-color="var(--df-ui-primary)" stop-opacity="0.18" />
          <stop offset="52%" stop-color="var(--df-ui-on-background)" stop-opacity="0.11" />
          <stop offset="76%" stop-color="var(--df-ui-on-surface-variant)" stop-opacity="0.12" />
          <stop offset="100%" stop-color="var(--df-ui-cta-bottom)" stop-opacity="0" />
        </linearGradient>
        <linearGradient id="df-wash-b" x1="100%" y1="15%" x2="0%" y2="85%">
          <stop offset="0%" stop-color="var(--df-ui-outline)" stop-opacity="0" />
          <stop offset="28%" stop-color="var(--df-ui-secondary)" stop-opacity="0.13" />
          <stop offset="56%" stop-color="var(--df-ui-tertiary)" stop-opacity="0.18" />
          <stop offset="100%" stop-color="var(--df-ui-primary-container)" stop-opacity="0" />
        </linearGradient>
      </defs>
      <ellipse cx="280" cy="220" rx="560" ry="380" fill="url(#df-nb-blue-1)" />
      <ellipse cx="1280" cy="760" rx="600" ry="390" fill="url(#df-nb-grey-1)" />
      <ellipse cx="980" cy="190" rx="460" ry="300" fill="url(#df-nb-white-1)" />
      <ellipse cx="1340" cy="270" rx="500" ry="340" fill="url(#df-nb-blue-1)" opacity="0.7" />
      <ellipse cx="380" cy="800" rx="520" ry="320" fill="url(#df-nb-white-1)" opacity="0.85" />
      <path d="M -180 760 C 200 520, 460 190, 860 360 C 1220 510, 1380 220, 1780 120" fill="none" stroke="url(#df-wash-a)" stroke-width="210" stroke-linecap="round" />
      <path d="M -140 200 C 280 140, 560 660, 960 540 C 1300 440, 1460 790, 1780 680" fill="none" stroke="url(#df-wash-b)" stroke-width="190" stroke-linecap="round" />`,
    );

    const layerSilkA = makeLayer(
      'swirl-layer--silk-a',
      `<defs>
        <linearGradient id="df-silk-a1" x1="0%" y1="50%" x2="100%" y2="50%">
          <stop offset="0%" stop-color="var(--df-ui-primary)" stop-opacity="0" />
          <stop offset="22%" stop-color="var(--df-ui-tertiary)" stop-opacity="0.28" />
          <stop offset="50%" stop-color="var(--df-ui-on-background)" stop-opacity="0.38" />
          <stop offset="78%" stop-color="var(--df-ui-on-surface-variant)" stop-opacity="0.22" />
          <stop offset="100%" stop-color="var(--df-ui-cta-top)" stop-opacity="0" />
        </linearGradient>
        <linearGradient id="df-silk-a2" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="var(--df-ui-outline)" stop-opacity="0" />
          <stop offset="28%" stop-color="var(--df-ui-secondary)" stop-opacity="0.24" />
          <stop offset="58%" stop-color="var(--df-ui-primary)" stop-opacity="0.30" />
          <stop offset="100%" stop-color="var(--df-ui-on-tertiary-container)" stop-opacity="0" />
        </linearGradient>
        <radialGradient id="df-mote-w" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="var(--df-ui-on-background)" stop-opacity="0.55" />
          <stop offset="45%" stop-color="var(--df-ui-secondary)" stop-opacity="0.18" />
          <stop offset="100%" stop-color="var(--df-ui-secondary)" stop-opacity="0" />
        </radialGradient>
        <radialGradient id="df-mote-b" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="var(--df-ui-tertiary)" stop-opacity="0.58" />
          <stop offset="48%" stop-color="var(--df-ui-primary)" stop-opacity="0.20" />
          <stop offset="100%" stop-color="var(--df-ui-primary)" stop-opacity="0" />
        </radialGradient>
      </defs>
      <!-- Sweeping translucent silk ribbons (no filter needed, soft layered widths) -->
      <g fill="none" stroke-linecap="round">
        <path d="M -160 760 C 210 580, 440 200, 840 350 C 1190 480, 1360 220, 1760 120" stroke="url(#df-silk-a1)" stroke-width="48" opacity="0.22" />
        <path d="M -160 760 C 210 580, 440 200, 840 350 C 1190 480, 1360 220, 1760 120" stroke="url(#df-silk-a1)" stroke-width="18" opacity="0.28" />
        <path d="M -120 730 C 230 560, 450 205, 840 355 C 1185 488, 1365 230, 1740 145" stroke="url(#df-silk-a1)" stroke-width="2.4" opacity="0.88" />
        <path d="M -120 758 C 242 584, 466 232, 852 380 C 1191 510, 1377 258, 1740 178" stroke="url(#df-silk-a1)" stroke-width="1.7" opacity="0.72" />
        <path d="M -120 788 C 254 608, 482 262, 864 406 C 1197 534, 1389 286, 1740 212" stroke="url(#df-silk-a2)" stroke-width="1.4" opacity="0.64" />
        <path d="M -120 820 C 266 634, 498 294, 876 434 C 1203 560, 1401 316, 1740 248" stroke="url(#df-silk-a1)" stroke-width="1.1" opacity="0.50" />
        <path d="M -120 700 C 218 536, 434 180, 828 330 C 1177 464, 1353 202, 1740 112" stroke="url(#df-silk-a2)" stroke-width="1.35" opacity="0.62" />
        <path d="M -120 670 C 206 512, 418 156, 816 306 C 1169 440, 1341 174, 1740 80" stroke="url(#df-silk-a1)" stroke-width="1.05" opacity="0.46" />
        <path d="M -120 638 C 194 488, 402 132, 804 282 C 1161 416, 1329 146, 1740 48" stroke="url(#df-silk-a2)" stroke-width="0.9" opacity="0.34" />
      </g>
      <g>
        <circle cx="150" cy="180" r="22" fill="url(#df-mote-w)" />
        <circle cx="320" cy="410" r="16" fill="url(#df-mote-b)" />
        <circle cx="670" cy="840" r="20" fill="url(#df-mote-w)" />
        <circle cx="830" cy="240" r="28" fill="url(#df-mote-b)" />
        <circle cx="1180" cy="170" r="24" fill="url(#df-mote-w)" />
        <circle cx="1390" cy="390" r="18" fill="url(#df-mote-b)" />
        <circle cx="1480" cy="720" r="26" fill="url(#df-mote-w)" />
      </g>`,
    );

    const layerSilkB = makeLayer(
      'swirl-layer--silk-b',
      `<defs>
        <linearGradient id="df-silk-b1" x1="100%" y1="10%" x2="0%" y2="90%">
          <stop offset="0%" stop-color="var(--df-ui-outline)" stop-opacity="0" />
          <stop offset="28%" stop-color="var(--df-ui-on-surface-variant)" stop-opacity="0.24" />
          <stop offset="56%" stop-color="var(--df-ui-tertiary)" stop-opacity="0.34" />
          <stop offset="82%" stop-color="var(--df-ui-on-background)" stop-opacity="0.24" />
          <stop offset="100%" stop-color="var(--df-ui-primary-container)" stop-opacity="0" />
        </linearGradient>
        <linearGradient id="df-arc-h" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="var(--df-ui-on-background)" stop-opacity="0.22" />
          <stop offset="50%" stop-color="var(--df-ui-primary)" stop-opacity="0.16" />
          <stop offset="100%" stop-color="var(--df-ui-outline)" stop-opacity="0.03" />
        </linearGradient>
        <radialGradient id="df-mote-s" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="var(--df-ui-secondary)" stop-opacity="0.48" />
          <stop offset="50%" stop-color="var(--df-ui-on-surface-variant)" stop-opacity="0.16" />
          <stop offset="100%" stop-color="var(--df-ui-on-surface-variant)" stop-opacity="0" />
        </radialGradient>
      </defs>
      <g fill="none" stroke-linecap="round">
        <path d="M -140 230 C 275 168, 515 625, 920 522 C 1265 434, 1425 745, 1760 642" stroke="url(#df-silk-b1)" stroke-width="44" opacity="0.20" />
        <path d="M -140 230 C 275 168, 515 625, 920 522 C 1265 434, 1425 745, 1760 642" stroke="url(#df-silk-b1)" stroke-width="14" opacity="0.24" />
        <path d="M -140 230 C 275 168, 515 625, 920 522 C 1265 434, 1425 745, 1760 642" stroke="url(#df-silk-b1)" stroke-width="2.2" opacity="0.82" />
        <path d="M -140 258 C 287 194, 529 651, 932 546 C 1273 458, 1437 771, 1760 674" stroke="url(#df-silk-b1)" stroke-width="1.6" opacity="0.68" />
        <path d="M -140 286 C 299 222, 543 677, 944 570 C 1281 482, 1449 797, 1760 706" stroke="url(#df-silk-b1)" stroke-width="1.25" opacity="0.54" />
        <path d="M -140 202 C 263 142, 501 599, 908 498 C 1257 410, 1413 719, 1760 610" stroke="url(#df-silk-b1)" stroke-width="1.35" opacity="0.60" />
        <path d="M -140 174 C 251 116, 487 573, 896 474 C 1249 386, 1401 693, 1760 578" stroke="url(#df-silk-b1)" stroke-width="0.95" opacity="0.42" />
        <!-- Concentric ethereal orbital arcs -->
        <ellipse cx="1040" cy="490" rx="540" ry="260" transform="rotate(-18 1040 490)" stroke="url(#df-arc-h)" stroke-width="1.5" stroke-dasharray="18 12" opacity="0.56" />
        <ellipse cx="1040" cy="490" rx="700" ry="340" transform="rotate(-18 1040 490)" stroke="url(#df-arc-h)" stroke-width="1.1" opacity="0.40" />
        <ellipse cx="460" cy="520" rx="620" ry="295" transform="rotate(14 460 520)" stroke="url(#df-arc-h)" stroke-width="1.1" stroke-dasharray="10 16" opacity="0.34" />
      </g>
      <g>
        <circle cx="520" cy="130" r="24" fill="url(#df-mote-s)" />
        <circle cx="960" cy="760" r="18" fill="url(#df-mote-s)" />
        <circle cx="1240" cy="870" r="16" fill="url(#df-mote-s)" />
        <circle cx="210" cy="830" r="22" fill="url(#df-mote-s)" />
        <circle cx="1070" cy="95" r="16" fill="url(#df-mote-s)" />
        <circle cx="90" cy="540" r="18" fill="url(#df-mote-s)" />
        <circle cx="1510" cy="210" r="20" fill="url(#df-mote-s)" />
      </g>`,
    );

    wrap.innerHTML = layerBase + layerSilkA + layerSilkB;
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
