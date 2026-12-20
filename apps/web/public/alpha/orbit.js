(() => {
  const {
    changeLabel,
    desks,
    deskContents,
    deskExtras,
    effectiveUnits,
    resetDeskSource,
    sourceLink,
    sourceStatus,
    storyHref,
  } = window.alphaBriefing;
  let orbitFocus, returnSheet, draft;
  let visible = [];
  let selected;
  let quietEssentialCount = 0;
  let sphereDragging = false;
  let tickerPaused = false;
  let weatherHorizon = '6h';
  let weatherScrubIdx = 0;
  let marketRange = '24h';
  const prefersReducedMotion = () =>
    matchMedia('(prefers-reduced-motion: reduce)').matches ||
    Boolean(window.alphaTuning?.get?.().reducedMotion);

  function currentWorkspaceView() {
    const h = location.hash.split('?')[0];
    if (h === '#orbit') return 'Orbit';
    if (h === '#watches') return 'Watches';
    if (h === '#saved') return 'Saved';
    return 'Overview';
  }

  function navigateWorkspace(target) {
    if (sheet.open) sheet.close();
    draft = null;
    const prevMode = currentWorkspaceView();
    const isMobileAttr = document.documentElement.hasAttribute('data-mobile');
    const nextHash =
      target === 'Orbit'
        ? 'orbit'
        : target === 'Watches'
          ? 'watches'
          : target === 'Saved'
            ? 'saved'
            : isMobileAttr
              ? 'mobile'
              : 'overview';
    const commit = () => {
      if (location.hash.replace(/^#/, '') === nextHash) {
        draw();
      } else {
        location.hash = nextHash;
      }
    };
    const isSpatialSwap =
      (prevMode === 'Overview' && target === 'Orbit') ||
      (prevMode === 'Orbit' && target === 'Overview');
    if (
      isSpatialSwap &&
      typeof document.startViewTransition === 'function' &&
      !prefersReducedMotion()
    ) {
      document.startViewTransition(commit);
    } else {
      commit();
    }
  }

  function focusOrbitWatch(id) {
    orbitFocus = id;
  }
  function orbitSheetBack() {
    if (!returnSheet) return;
    const action = returnSheet;
    returnSheet = null;
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'icon';
    back.ariaLabel = 'Back';
    back.innerHTML = I('arrow-left');
    back.onclick = () => runAction(action);
    sheet.firstElementChild.prepend(back);
  }
  let kioskMode = false;

  function syncKioskUI() {
    document.body.classList.toggle('kiosk-mode', kioskMode);
    let exitBtn = $('#kiosk-exit-btn');
    if (kioskMode) {
      if (!exitBtn) {
        exitBtn = document.createElement('button');
        exitBtn.id = 'kiosk-exit-btn';
        exitBtn.type = 'button';
        exitBtn.className = 'kiosk-exit-btn';
        exitBtn.dataset.action = 'kiosk';
        exitBtn.setAttribute('aria-label', 'Exit kiosk mode');
        exitBtn.innerHTML = `${I('minimize-2')}<span>Exit kiosk</span>`;
        document.body.append(exitBtn);
      }
    } else {
      exitBtn?.remove();
    }
    const menuKiosk = document.querySelector('#nav-menu-panel [data-action="kiosk"]');
    if (menuKiosk) {
      menuKiosk.innerHTML = `${I(kioskMode ? 'minimize-2' : 'maximize-2')}${esc(kioskMode ? 'Exit kiosk' : 'Kiosk mode')}`;
    }
  }

  function setKioskMode(next) {
    kioskMode = Boolean(next);
    syncKioskUI();
    if (kioskMode) {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      }
    } else if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && kioskMode) {
      kioskMode = false;
      syncKioskUI();
    }
  });

  function handleOrbitAction(act, id, control) {
    if (act === 'kiosk') {
      setKioskMode(!kioskMode);
      return true;
    }
    if (act === 'view') {
      navigateWorkspace(id || 'Overview');
      return true;
    }
    if (act === 'orbit') {
      navigateWorkspace('Orbit');
      return true;
    }
    if (!document.body.matches('.mobile, .orbit-desktop')) return false;
    if (act === 'glance-toggle') {
      window.alphaGlance?.toggle?.();
      return true;
    }
    if (act === 'restore') draft = null;
    if (act === 'satellites' && draft) {
      sheet.close();
      $('#interests [data-tab="1"]').click();
      return true;
    }
    if (act === 'new' && draft) closeEditor();
    if (act === 'desktop' || act === 'Board') {
      navigateWorkspace('Overview');
      return true;
    }
    if (act === 'Watches' || act === 'Saved') {
      navigateWorkspace(act);
      return true;
    }
    switch (act) {
      case 'home':
        navigateWorkspace('Overview');
        return true;
      case 'scenario':
        if (window.alphaScenarios?.toggleScenario?.(id)) {
          if (draft) closeEditor();
          draw(true);
          document.querySelector('.instrument satellite-links')?.render();
          $('#scenario-slot [data-action="scenario:' + CSS.escape(id) + '"]')?.focus({
            preventScroll: true,
          });
        }
        return true;
      case 'scenarios':
        if (draft) closeEditor();
        window.alphaScenarios?.edit?.(id || null);
        return true;
      case 'turn':
        step(Number(id));
        return true;
      case 'node':
        if (id === orbitFocus) runAction('explore');
        else choose(id);
        return true;
      case 'jump':
        sheet.close();
        choose(id);
        if (control?.matches('.index-row')) window.scrollTo(0, 0);
        return true;
      case 'explore': {
        // Open the focused story at its original source in a new tab. Source-less
        // samples fall back to the compact details sheet.
        const story = selected?.story;
        if (!story) return true;
        const href = storyHref(story);
        if (href) window.open(href, '_blank', 'noopener,noreferrer');
        else runAction('read:' + story.id);
        return true;
      }
      case 'complete-watch':
        if (state.w.some((w) => w.id === id && w.expires)) {
          state.w = state.w.filter((w) => w.id !== id);
          persist();
          draw();
          toast('Watch completed. Your satellites are unchanged.');
        }
        return true;
      case 'choose':
        editInterests();
        return true;
      case 'cancel-choices':
        closeEditor();
        return true;
      case 'index':
        modal(
          'All interests',
          visible
            .map(({ w, items }) =>
              button(
                'jump:' + w.id,
                esc(w.name) + '<small>' + items.length + ' updates</small>',
                'index-row',
              ),
            )
            .join('') + button('choose', 'Choose interests', 'text'),
        );
        return true;
      case 'appearance': {
        window.orbitAppearance.select(id);
        sheet.close();
        return true;
      }
      case 'ticker-pause':
        tickerPaused = !tickerPaused;
        renderTicker();
        return true;
      case 'weather-horizon': {
        const next = id === '24h' ? '24h' : '6h';
        if (weatherHorizon !== next) {
          weatherHorizon = next;
          weatherScrubIdx = 0;
          const el = $('#bento-weather');
          if (el) el.innerHTML = renderWeatherBentoInner();
        }
        return true;
      }
      case 'market-range': {
        const next = id === '7d' ? '7d' : '24h';
        if (marketRange !== next) {
          marketRange = next;
          const el = $('#bento-markets');
          if (el) el.innerHTML = renderMarketsBentoInner();
        }
        return true;
      }
      case 'menu': {
        const privacyOn = Boolean(window.alphaTuning?.get?.().privacy);
        const tickerOn = Boolean(window.alphaTuning?.get?.().tickerEnabled);
        const acct = window.alphaOnboarding?.getAccount?.();
        modal(
          'DayFlow',
          '<fieldset class="appearance"><legend>Appearance</legend>' +
            Object.entries(window.orbitAppearance.modes)
              .map(
                ([mode, label]) =>
                  `<button type="button" data-action="appearance:${mode}" aria-pressed="${document.documentElement.dataset.appearance === mode}">${label}</button>`,
              )
              .join('') +
            '</fieldset>' +
            [
              ...(window.alphaOnboarding?.hasLiveSession?.()
                ? [
                    ['account', 'Account & devices'],
                    ['logout', 'Sign out'],
                  ]
                : [['login', 'Sign in']]),
              ['welcome', acct?.signedIn ? 'Account & setup' : 'Set up your board'],
              ['scenarios', 'Manage scenarios'],
              ['tune', 'Tune board'],
              ['tune-ticker', tickerOn ? 'Top ticker: On' : 'Top ticker: Off'],
              ['privacy', privacyOn ? 'Privacy curtain: On (P)' : 'Privacy curtain: Off (P)'],
              ['cityPicker', `Location · ${briefing.locale.name}`],
              ['refreshDesk', 'Refresh live sources'],
              ['digest', 'Daily brief'],
              ['phone:markets', 'Markets'],
              ['phone:Watches', 'Manage watches'],
              ['new', 'New watch'],
              ['desktop', 'Board'],
              ['alerts', 'Alert history'],
              ['phone:budget', 'Alert settings'],
              ['profile', 'Demo profile'],
            ]
              .map(([action, label]) => button(action, label + I('arrow-right'), 'index-row'))
              .join(''),
        );
        return true;
      }
    }
    if (act === 'phone') {
      const entries = updates().filter(active);
      const savedItems = bookmarks();
      switch (id) {
        case 'Watches':
          modal(
            'My watches',
            watches() +
              `<div class="actions">${button('new', I('plus') + 'New watch', 'primary') + button('settings', I('bell') + 'Alert settings', 'soft')}</div>`,
          );
          break;
        case 'Saved':
          modal(
            'Saved',
            (savedItems.map(card).join('') ||
              '<p>Use the bookmark on an update to save it here.</p>') +
              (savedItems.length
                ? `<div class="actions">${button('export-digest-copy', I('bookmark') + 'Copy Markdown', 'soft') + button('export-digest-dl', 'Download .md', 'soft')}</div>`
                : ''),
          );
          break;
        case 'markets':
          modal(
            'Market snapshot',
            marketQuotes() +
              markets() +
              `<div class="actions">${button('fetch', I('refresh-cw') + ' Check live Ethereum release', 'soft')}</div>`,
          );
          break;
        case 'all':
          modal('All updates', entries.map(card).join('') || '<p>No matching updates.</p>');
          break;
        case 'budget':
          modal(
            'Alert budget',
            `<p>${used()} of ${state.limit} alerts used today.</p><p>Quiet hours · ${time(state.start)} – ${time(state.end)}</p><div class="actions">${button('quiet', 'Turn quiet hours ' + (state.quiet ? 'off' : 'on'), 'soft') + button('settings', 'Edit settings', 'primary') + button('alerts', 'History', 'soft')}</div>`,
          );
          break;
        default: {
          const w = watch(id);
          if (!w) return true;
          if (!sheet.open || sheet.dataset.parent !== id) window.alphaBriefing.resetMindful();
          const stories = forWatch(w).filter(active);
          modal(
            w.name,
            w.desk
              ? `<div class="between watch-summary"><small>${esc(desks[w.desk]?.[3] || w.name)}</small>${button('edit:' + id, I('settings-2') + 'Edit watch', 'text')}</div>${deskContents(w, stories, true)}`
              : `<div class="between watch-summary"><small>${w.paused ? 'Paused' : esc(w.mode) + ' · ' + stories.length + (stories.length === 1 ? ' update' : ' updates')}</small>${button('edit:' + id, I('settings-2') + 'Edit watch', 'text')}</div>${stories.map(card).join('') || '<p>No matching updates right now.</p>'}`,
          );
        }
      }
      sheet.dataset.parent = id;
      return true;
    }
    if (sheet.open && act === 'read' && $('#dialog-title').textContent === 'Daily brief')
      returnSheet = 'digest';
    if (sheet.open && sheet.dataset.parent && ['read', 'edit', 'quote'].includes(act)) {
      returnSheet = 'phone:' + sheet.dataset.parent;
    }
    if (sheet.open && act === 'save' && sheet.dataset.parent === 'Saved') {
      state.saved = state.saved.filter((x) => x !== id);
      delete state.savedStories[id];
      persist();
      draw();
      return handleOrbitAction('phone', 'Saved');
    }
    if (!['save', 'bookmark'].includes(act)) delete sheet.dataset.parent;
    return false;
  }

  function collect() {
    const all = updates().filter(active);
    const order = ['local', 'weather', 'world', 'culture', 'fintech', 'social', 'tech'];
    const entries = state.w
      .filter((w) => !w.paused && !window.alphaTuning?.isMuted?.(w.id))
      .map((w) => {
        const items = all.filter((item) => (item.parent ?? item.id) === w.id);
        const story = items[0];
        const urgent = items.some(delivered);
        return {
          w,
          items,
          story,
          urgent,
          priority: order.includes(w.id) ? order.indexOf(w.id) : order.length,
        };
      })
      .sort((a, b) => a.priority - b.priority);
    const scoped = window.alphaScenarios?.filterWatches?.(entries) ?? entries;
    if (window.alphaTuning?.get?.().essentialOnly && scoped.length > 2) {
      const essential = scoped.filter(
        (e) => e.w.id === 'weather' || e.w.id === 'local' || e.urgent || e.w.id === orbitFocus,
      );
      const kept = essential.length >= 2 ? essential : scoped.slice(0, 2);
      quietEssentialCount = Math.max(0, scoped.length - kept.length);
      return kept;
    }
    quietEssentialCount = 0;
    return scoped;
  }

  function choose(id) {
    if (draft) closeEditor();
    if (!visible.some(({ w }) => w.id === id)) return;
    orbitFocus = id;
    resetDeskSource();
    draw(true);
    $('#sphere')?.focus({ preventScroll: true });
  }

  function step(direction) {
    const index = visible.indexOf(selected);
    if (index < 0) return;
    choose(visible[(index + direction + visible.length) % visible.length].w.id);
  }

  function byline(story) {
    const age = storyTime(story);
    return `<div class="byline">${esc([story.source, storyLabel(story), age].filter(Boolean).join(' · '))}</div>`;
  }

  function fact(entry) {
    const { w, story, items } = entry;
    if (!story) return '';
    if (storyLabel(story).startsWith('Stale')) return 'Stale';
    if (w.desk === 'weather' && briefing.weather) return title(story).split(' · ')[0];
    if (delivered(story))
      return 'Sample · ' + (title(story).match(/\d+:\d+\s*[AP]M/)?.[0] || 'Alert');
    return storyLabel(story) === 'Sample'
      ? 'Sample'
      : items.filter((item) => item.origin !== 'Sample').length + ' updates';
  }

  function artwork(entry) {
    const { story, w } = entry;
    const masked = Boolean(window.alphaTuning?.get?.().privacy);
    const btc = briefing.market?.quotes.find(([asset]) => asset === 'BTC');
    const fallback =
      w.desk === 'weather'
        ? briefing.weather
          ? fact(entry)
          : effectiveUnits() === 'metric'
            ? '12°C · Sample'
            : '54°F · Sample'
        : w.desk === 'fintech' && btc
          ? masked
            ? 'Fintech · ••••'
            : sourceStatus('market', 'BTC / USD') + ' ' + btc[1].toLocaleString('en-US')
          : story?.origin === 'Sample'
            ? w.desk === 'local'
              ? briefing.locale.name
              : w.name
            : story?.source || w.name;
    const url = story?.image && httpsUrl(story.image);
    return `<div class="art"><span>${esc(fallback)}</span>${url ? `<img src="${esc(url)}" alt="" referrerpolicy="no-referrer">` : ''}</div>`;
  }

  // Lumen dark identity marks stay attached to topics across sorting and filtering.
  const palette = window.orbitTokens;
  const colors = new Map(
    Object.entries({
      local: palette.local,
      weather: palette.weather,
      world: palette.world,
      culture: palette.culture,
      fintech: palette.fintech,
      social: palette.social,
      tech: palette.tech,
      Music: palette.culture,
      Creators: palette.social,
      Space: palette.local,
      Markets: palette.world,
      Fintech: palette.fintech,
    }),
  );
  const identity = (w) => colors.get(w.desk || w.kind) || colors.get(w.kind) || palette.local;

  let globe;
  // Reuse the unit vectors across refreshes and changes of orientation.
  let geometry;
  function coordinates(nodes, preview = false) {
    const ids = nodes.map((node) => node.w.id).join(',');
    const loc = briefing.locale;
    const localeSig = `${loc?.latitude ?? 40.71},${loc?.longitude ?? -74.01}`;
    if (!preview && geometry?.ids === ids) return geometry;
    const points = nodes.map((_, i) => {
      if (i === 0) return [0, 0, 1];
      const front = Math.ceil((nodes.length - 1) / 2);
      const rear = i > front;
      const count = rear ? nodes.length - 1 - front : front;
      const z = nodes.length > 15 ? 1 - (2 * i) / nodes.length : rear ? -0.59 : 0.52;
      const angle =
        nodes.length > 15
          ? i * 2.39996323
          : (2 * Math.PI * (rear ? i - front - 0.5 : i - 1)) / count;
      const r = Math.sqrt(1 - z * z);
      return [r * Math.sin(angle), -r * Math.cos(angle), z];
    });
    const axes = window.orbitEarth
      ? window.orbitEarth.basisForLocale(loc?.latitude, loc?.longitude)
      : [
          [1, 0, 0],
          [0, 0.84, 0.5426],
          [0, -0.5426, 0.84],
        ];
    if (preview) return { ids, localeSig, points, axes };
    geometry = { ids, localeSig, points, axes };
    return geometry;
  }

  function spinSphere(nodes, focus, preview = false, previewChange = null) {
    const isPreview = Boolean(preview);
    const sphere =
      preview instanceof Element ? preview : isPreview ? $('#orbit-preview .globe') : $('#sphere');
    if (!sphere) return;
    const elements = [...sphere.querySelectorAll('.orb')];
    for (const [i, el] of elements.entries()) el.style.setProperty('--topic', identity(nodes[i].w));
    const canvas = sphere.querySelector('canvas');
    const ctx = canvas.getContext('2d');
    const tau = Math.PI * 2,
      sin = Math.sin,
      cos = Math.cos;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)');
    const still = () => reduce.matches || Boolean(window.alphaTuning?.get?.().stillMotion);
    const { points, axes } = isPreview
      ? structuredClone(coordinates(nodes, true))
      : coordinates(nodes);
    canvas.width = canvas.height = 1600;
    ctx.scale(4, 4);
    const earthCache = document.createElement('canvas');
    earthCache.width = earthCache.height = 1600;
    const earthCtx = earthCache.getContext('2d');
    earthCtx.scale(4, 4);
    let earthCacheKey = '';
    let frame = 0,
      drag = null,
      index = -1,
      stopClick = false,
      earthTimer = 0;
    const rotateSet = (list, [u, v, w], angle) => {
      const s = sin(angle),
        c = cos(angle);
      for (const p of list) {
        const [x, y, z] = p,
          t = (1 - c) * (u * x + v * y + w * z);
        p[0] = x * c + (v * z - w * y) * s + u * t;
        p[1] = y * c + (w * x - u * z) * s + v * t;
        p[2] = z * c + (u * y - v * x) * s + w * t;
      }
    };
    // Rotate only the 3D interest-area shell; Earth stays locked on the user's location.
    const rotate = (axis, angle) => rotateSet(points, axis, angle);

    const screen = ([x, y, z]) => {
      const r = 148 / (1 - 0.26 * z);
      return [200 + r * x, 200 + r * y, z];
    };
    const closest = () => points.reduce((best, p, i) => (p[2] > points[best][2] ? i : best), 0);

    function paint() {
      ctx.clearRect(0, 0, 400, 400);
      if (window.orbitEarth) {
        const now = new Date();
        const minuteBucket = Math.floor(now.getTime() / 60_000);
        const loc = briefing.locale;
        const axesSig = axes.map((a) => a.map((n) => n.toFixed(4)).join(',')).join('|');
        const nextKey = `${axesSig}|${loc?.latitude ?? ''},${loc?.longitude ?? ''}|${minuteBucket}|${isPreview ? 1 : 0}`;
        if (nextKey !== earthCacheKey) {
          earthCtx.clearRect(0, 0, 400, 400);
          window.orbitEarth.paintEarth(earthCtx, axes, {
            palette,
            locale: loc,
            isPreview,
            now,
          });
          earthCacheKey = nextKey;
        }
        ctx.drawImage(earthCache, 0, 0, 400, 400);
        if (!isPreview) {
          const center = window.orbitEarth.centerLatLon(axes);
          sphere.dataset.globeLat = String(center.latitude);
          sphere.dataset.globeLon = String(center.longitude);
        }
      } else {
        ctx.fillStyle = palette.globe;
        ctx.beginPath();
        ctx.arc(200, 200, 153.3, 0, tau);
        ctx.fill();
      }
      ctx.strokeStyle = palette.near;
      ctx.lineWidth = 0.65;
      for (let j = 0; j < 120; j++) {
        const a = (tau * j) / 120;
        ctx.beginPath();
        ctx.moveTo(200 + 165 * sin(a), 200 + 165 * cos(a));
        const r = j % 10 ? 167 : 172;
        ctx.lineTo(200 + r * sin(a), 200 + r * cos(a));
        ctx.stroke();
      }
      // Each segment corresponds to one stop in the previous / next sequence.
      const step = tau / nodes.length;
      ctx.lineCap = 'round';
      for (let j = 0; j < nodes.length; j++) {
        const a = step * j - tau / 4;
        ctx.lineWidth = j === index ? 4.5 : 1.6;
        ctx.strokeStyle = identity(nodes[j].w);
        ctx.beginPath();
        ctx.arc(200, 200, 184, a - step * 0.43, a + step * 0.43);
        ctx.stroke();
      }
      ctx.lineCap = 'butt';
      const stageSize = sphere.clientWidth || 400;
      const stageScale = stageSize / 400;
      const projected = points
        .map((point, i) => ({ i, xyz: screen(point) }))
        .sort((a, b) => b.xyz[2] - a.xyz[2]);
      const occupied = [];
      for (const {
        i,
        xyz: [x, y, z],
      } of projected) {
        const el = elements[i];
        const size =
          (z > 0.85 ? 74 + 120 * (z - 0.85) : 62 + 20 * z) *
          Math.min(1, Math.sqrt(15 / points.length));
        const occluded = occupied.some(
          (other) => Math.hypot(x - other.x, y - other.y) < (size + other.size) * 0.36,
        );
        if (!occluded) occupied.push({ x, y, size });
        const px = Math.round(x * stageScale - 38);
        const py = Math.round(y * stageScale - 38);
        el.style.transform = `translate3d(${px}px, ${py}px, 0)`;
        el.style.zIndex = String(Math.round(100 + z * 95));
        el.classList.toggle('rear', z < -0.1);
        el.classList.toggle('front', i === index);
        el.classList.toggle('occluded', occluded);
        el.tabIndex = occluded || isPreview ? -1 : 0;
        el.setAttribute('aria-pressed', String(i === index));
      }
    }
    function snap(i, immediate = false) {
      cancelAnimationFrame(frame);
      index = i;

      const [x, y, z] = points[i],
        r = Math.hypot(x, y),
        axis = r > 0.00001 ? [y / r, -x / r, 0] : [0, 1, 0];
      const angle = Math.atan2(r, z),
        start = performance.now();
      let previous = 0;
      function move(now) {
        const t =
          immediate || still() ? 1 : Math.max(0, Math.min(1, (now - start) / palette.settle));
        const eased = 1 - (1 - t) ** 3;
        rotate(axis, angle * (eased - previous));
        previous = eased;
        paint();
        if (t < 1) frame = requestAnimationFrame(move);
      }
      move(start);
    }

    snap(nodes.indexOf(focus), true);
    if (window.orbitEarth && briefing.locale) {
      centerOnLocale(briefing.locale.latitude, briefing.locale.longitude, true);
    }
    if (isPreview && !previewChange) return;
    if (previewChange) {
      sphere.removeAttribute('aria-hidden');
      sphere.setAttribute('role', 'group');
      sphere.setAttribute('aria-label', 'Orbit preview. Drag or use arrow keys to rotate.');
      sphere.tabIndex = 0;
      sphere.onkeydown = (event) => {
        const direction = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }[event.key];
        if (!direction) return;
        event.preventDefault();
        snap((index + direction + nodes.length) % nodes.length);
        previewChange(nodes[index].w.id);
      };
    }
    function settle() {
      const target = closest();
      if (previewChange) {
        snap(target);
        previewChange(nodes[target].w.id);
      } else if (target === index) snap(target);
      else choose(nodes[target].w.id);
    }
    const roll = (dx, dy) => {
      const distance = Math.hypot(dx, dy);
      if (distance)
        rotate([-dy / distance, dx / distance, 0], (distance * 3.95) / sphere.clientWidth);
    };
    sphere.onpointerdown = (e) => {
      if (!e.isPrimary || e.button !== 0) return;
      cancelAnimationFrame(frame);
      stopClick = false;
      sphereDragging = true;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, time: e.timeStamp, vx: 0, vy: 0 };
      (e.target.closest('button') || sphere).setPointerCapture(e.pointerId);
    };
    sphere.onpointermove = (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      const dx = e.clientX - drag.x,
        dy = e.clientY - drag.y,
        dt = Math.max(8, e.timeStamp - drag.time);
      if (!stopClick && Math.hypot(dx, dy) < 5) return;
      stopClick = true;
      roll(dx, dy);
      paint();
      Object.assign(drag, {
        x: e.clientX,
        y: e.clientY,
        time: e.timeStamp,
        vx: dx / dt,
        vy: dy / dt,
      });
    };
    sphere.onpointerup = sphere.onpointercancel = (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      const { vx, vy, time } = drag;
      drag = null;
      sphereDragging = false;
      if (!stopClick && e.type !== 'pointercancel') {
        if (!e.target.closest('button')) settle();
        return;
      }
      const speed = Math.hypot(vx, vy);
      if (e.type === 'pointercancel' || still() || e.timeStamp - time > 85 || speed < 0.15) {
        settle();
        return;
      }
      let last = performance.now(),
        velocity = Math.min(1.25, speed);
      function coast(now) {
        const dt = Math.min(32, now - last);
        last = now;
        roll((vx / speed) * velocity * dt, (vy / speed) * velocity * dt);
        paint();
        velocity *= Math.exp(-dt / 90);
        if (velocity > 0.12) frame = requestAnimationFrame(coast);
        else settle();
      }
      frame = requestAnimationFrame(coast);
    };
    sphere.onclick = (e) => {
      if (previewChange) {
        e.stopPropagation();
        const i = elements.indexOf(e.target.closest('.orb'));
        if (i >= 0 && !stopClick) {
          snap(i);
          previewChange(nodes[i].w.id);
        }
        return;
      }
      if (stopClick && e.detail) {
        e.stopPropagation();
        stopClick = false;
      }
    };

    function centerOnLocale(lat, lon, immediate = false) {
      if (!window.orbitEarth) return;
      cancelAnimationFrame(frame);
      const target = window.orbitEarth.basisForLocale(lat, lon);
      if (geometry && !isPreview) geometry.localeSig = `${lat},${lon}`;
      if (immediate || still()) {
        for (let k = 0; k < 3; k++) {
          axes[k][0] = target[k][0];
          axes[k][1] = target[k][1];
          axes[k][2] = target[k][2];
        }
        paint();
        return;
      }
      // Compute exact SO(3) rotation R = Target * Current^T to glide Earth smoothly north-up.
      const R = [
        [0, 0, 0],
        [0, 0, 0],
        [0, 0, 0],
      ];
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) {
          R[r][c] =
            target[0][r] * axes[0][c] + target[1][r] * axes[1][c] + target[2][r] * axes[2][c];
        }
      }
      const tr = R[0][0] + R[1][1] + R[2][2];
      const angle = Math.acos(Math.max(-1, Math.min(1, (tr - 1) / 2)));
      if (angle < 0.002) {
        for (let k = 0; k < 3; k++) {
          axes[k][0] = target[k][0];
          axes[k][1] = target[k][1];
          axes[k][2] = target[k][2];
        }
        paint();
        return;
      }
      let ax = R[2][1] - R[1][2];
      let ay = R[0][2] - R[2][0];
      let az = R[1][0] - R[0][1];
      let norm = Math.hypot(ax, ay, az);
      if (norm < 1e-4) {
        ax = Math.sqrt(Math.max(0, (R[0][0] + 1) / 2));
        ay = Math.sqrt(Math.max(0, (R[1][1] + 1) / 2));
        az = Math.sqrt(Math.max(0, (R[2][2] + 1) / 2));
        if (R[0][1] < 0) ay = -ay;
        if (R[0][2] < 0) az = -az;
        norm = Math.hypot(ax, ay, az) || 1;
      }
      const axis = [ax / norm, ay / norm, az / norm];
      const start = performance.now();
      let previous = 0;
      const duration = Math.max(palette.settle, 460);
      function glide(now) {
        const t = Math.max(0, Math.min(1, (now - start) / duration));
        const eased = 1 - (1 - t) ** 3;
        rotateSet(axes, axis, angle * (eased - previous));
        previous = eased;
        if (t >= 1) {
          for (let k = 0; k < 3; k++) {
            axes[k][0] = target[k][0];
            axes[k][1] = target[k][1];
            axes[k][2] = target[k][2];
          }
        }
        paint();
        if (t < 1) frame = requestAnimationFrame(glide);
      }
      glide(start);
    }

    let resizeObserver = null;
    if (typeof ResizeObserver === 'function') {
      resizeObserver = new ResizeObserver(() => paint());
      resizeObserver.observe(sphere);
    }

    if (!isPreview) {
      earthTimer = setInterval(() => {
        if (document.visibilityState === 'visible' && !sphereDragging) paint();
      }, 60_000);
    }

    return {
      snap,
      centerOnLocale,
      repaint: paint,
      focused: () => nodes[index].w.id,
      ids: nodes.map((node) => node.w.id).join(','),
      dispose() {
        sphereDragging = false;
        resizeObserver?.disconnect();
        clearInterval(earthTimer);
        cancelAnimationFrame(frame);
      },
    };
  }

  function nodeFace(entry) {
    const { w } = entry;
    const symbol = deskIcon(kinds[w.kind][0]);
    const metric = w.desk === 'weather' && briefing.weather ? esc(fact(entry)) : symbol;
    const caption =
      w.desk === 'weather' &&
      briefing.weather &&
      Number.isFinite(briefing.weather.current.apparent_temperature)
        ? 'Feels ' + Math.round(briefing.weather.current.apparent_temperature) + '°'
        : fact(entry);
    return `<span class="orb-media">${metric}</span>
      <span class="orb-name">${esc(w.name)}</span><small>${esc(caption)}</small>`;
  }
  function diagram(entries, focus, preview = false) {
    if (!focus) return '<p>Choose an interest to start.</p>';
    return `<div class="globe" ${preview ? 'aria-hidden="true"' : 'id="sphere" role="group" tabindex="0" aria-label="3D interest orbit. Drag to rotate or use arrow keys. Enter opens the focused topic."'}>
      <div class="world"><canvas aria-hidden="true"></canvas>${entries.map((entry) => button('node:' + entry.w.id, nodeFace(entry), 'orb')).join('')}</div></div>`;
  }
  function lead(entry) {
    const { w, story } = entry;
    if (!story)
      return `<h1>${esc(w.name)}</h1><p>No matching updates.</p>${button('edit:' + w.id, 'Edit watch', 'text')}`;
    let headline = esc(title(story));
    if (delivered(story) || w.desk === 'weather') {
      headline = headline.replace(/\d+:\d+\s*[AP]M|−?\d+°[FC]/, '<strong>$&</strong>');
    }
    const depth = window.alphaTuning?.get?.().depth || 'brief';
    const bodyText = depth === 'deep' ? story.detail || summary(story) : summary(story);
    // Primary action goes straight to the original source in a new tab; source-less samples
    // keep a compact in-app details sheet because there is nowhere else to send the reader.
    const primary =
      sourceLink(story, `Read at ${esc(story.source)}${I('arrow-up-right')}`, 'primary explore') ||
      button('read:' + story.id, 'Details' + I('arrow-right'), 'primary explore');
    return `<h1>${headline}</h1>${byline(story)}
      <p>${esc(bodyText)}</p>
      <div class="lead-actions">
      ${primary}
      ${icon('save:' + story.id, 'bookmark', saved(story) ? 'Unsave' : 'Save', saved(story) ? 'saved' : '')}
      </div>`;
  }

  function renderWeatherSplineSvg(points, activeIdx = 0) {
    const nums = points.map((p) => p.rawTemp ?? p.temp);
    const low = Math.min(...nums);
    const span = Math.max(...nums) - low;
    const W = 236;
    const H = 64;
    const coords = nums.map((n, i) => [
      12 + (i * (W - 24)) / Math.max(1, nums.length - 1),
      span < 0.05 ? 30 : 48 - (32 * (n - low)) / span,
    ]);
    let path = `M ${coords[0][0].toFixed(1)} ${coords[0][1].toFixed(1)}`;
    for (let i = 0; i < coords.length - 1; i++) {
      const [x0, y0] = coords[i];
      const [x1, y1] = coords[i + 1];
      const cx = ((x0 + x1) / 2).toFixed(1);
      path += ` C ${cx} ${y0.toFixed(1)}, ${cx} ${y1.toFixed(1)}, ${x1.toFixed(1)} ${y1.toFixed(1)}`;
    }
    const last = coords[coords.length - 1];
    const first = coords[0];
    const active = coords[Math.max(0, Math.min(coords.length - 1, activeIdx))] || first;
    const area = `${path} L ${last[0].toFixed(1)} ${H - 6} L ${first[0].toFixed(1)} ${H - 6} Z`;
    const stems = coords
      .map(
        ([x, y], i) =>
          `<line class="weather-stem${i === activeIdx ? ' is-active' : ''}" data-idx="${i}" x1="${x.toFixed(1)}" y1="${y.toFixed(1)}" x2="${x.toFixed(1)}" y2="${H - 6}" stroke="currentColor" stroke-opacity="${i === activeIdx ? '.75' : '.2'}" stroke-width="${i === activeIdx ? '1.6' : '1'}"/>`,
      )
      .join('');
    const coordsAttr = coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(';');
    return `<svg class="bento-weather-svg" viewBox="0 0 ${W} ${H}" data-coords="${coordsAttr}" aria-hidden="true">
      <line x1="8" y1="${H - 6}" x2="${W - 8}" y2="${H - 6}" stroke="currentColor" stroke-opacity=".14" stroke-dasharray="2 3"/>
      <path d="${area}" fill="currentColor" opacity=".14"/>
      ${stems}
      <path d="${path}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
      <circle class="weather-focus-halo" cx="${active[0].toFixed(1)}" cy="${active[1].toFixed(1)}" r="7" fill="currentColor" opacity=".22"/>
      <circle class="weather-focus-dot" cx="${active[0].toFixed(1)}" cy="${active[1].toFixed(1)}" r="3.5" fill="currentColor"/>
    </svg>`;
  }

  function renderSignalKpisInner() {
    const all = updates().filter(active);
    const running = state.w.filter((w) => !w.paused);
    const inBrief = all.filter((w) => w.mode !== 'Board only').length;
    const checked = running.reduce((a, w) => a + checkedCount(w), 0);
    const filteredOut = Math.max(0, checked - all.length);
    return `<div class="bento-card__head">
        <h2 class="bento-title">Signal overview</h2>
        ${button('choose', I('arrow-up-right'), 'icon glass-corner-btn', 'Choose interests')}
      </div>
      <div class="kpi-trio">
        <div class="kpi-cell">
          <span class="kpi-label"><i class="status-dot status-dot--live" aria-hidden="true"></i>Active</span>
          <strong class="kpi-value tabular">${visible.length}</strong>
        </div>
        <button type="button" data-action="digest" class="kpi-cell kpi-cell--btn">
          <span class="kpi-label"><i class="status-dot status-dot--warn" aria-hidden="true"></i>In brief</span>
          <strong class="kpi-value tabular">${inBrief}</strong>
        </button>
        <button type="button" data-action="filtered" class="kpi-cell kpi-cell--btn">
          <span class="kpi-label"><i class="status-dot status-dot--rose" aria-hidden="true"></i>Filtered</span>
          <strong class="kpi-value tabular">${filteredOut}</strong>
        </button>
      </div>`;
  }

  function renderWeatherBentoInner() {
    const isMetric = effectiveUnits() === 'metric';
    const unitSym = isMetric ? '°C' : '°F';
    const wData = briefing.weather;
    const is24h = weatherHorizon === '24h';
    let heroTemp = isMetric ? '12°C' : '54°F';
    let subLabel = 'Cool evening outlook';
    let originBadge = liveBadge('Sample');
    const sampleTemps = is24h
      ? isMetric
        ? [12, 9, 7, 10, 15, 13]
        : [54, 48, 44, 50, 59, 55]
      : isMetric
        ? [12, 12, 11, 9, 8, 6]
        : [54, 53, 51, 48, 45, 42];
    let points = sampleTemps.map((temp, idx) => ({
      label: idx === 0 ? 'Now' : is24h ? `+${idx * 4}h` : `+${idx}h`,
      temp,
      rawTemp: temp,
      rain: is24h ? [10, 15, 30, 20, 10, 15][idx] : idx >= 3 ? 35 : 10,
    }));

    if (wData?.current) {
      heroTemp = `${Math.round(wData.current.temperature_2m)}${unitSym}`;
      const feels = Number.isFinite(wData.current.apparent_temperature)
        ? `Feels ${Math.round(wData.current.apparent_temperature)}°`
        : 'Observed';
      const weatherEntry = visible.find((e) => e.w.id === 'weather');
      const staleTag =
        weatherEntry?.story && storyLabel(weatherEntry.story).startsWith('Stale')
          ? 'Stale'
          : 'Live';
      originBadge = liveBadge(staleTag);
      subLabel = feels;
      const upcoming = [];
      if (wData.hourly?.time?.length) {
        const futureIndices = [];
        for (let i = 0; i < wData.hourly.time.length; i++) {
          if (wData.hourly.time[i] >= wData.current.time - 1800) futureIndices.push(i);
        }
        const step = is24h ? 4 : 1;
        for (let k = 0; k < 6; k++) {
          const i = futureIndices[k * step];
          if (i === undefined) break;
          const ts = wData.hourly.time[i];
          const hrLabel =
            k === 0
              ? 'Now'
              : new Date(ts * 1000).toLocaleTimeString('en-US', {
                  timeZone: wData.timezone,
                  hour: 'numeric',
                });
          upcoming.push({
            label: hrLabel,
            rawTemp: wData.hourly.temperature_2m[i],
            temp: Math.round(wData.hourly.temperature_2m[i]),
            rain: wData.hourly.precipitation_probability?.[i] ?? 0,
          });
        }
      }
      if (upcoming.length >= 3) points = upcoming;
    }

    const activeIdx = Math.max(0, Math.min(points.length - 1, weatherScrubIdx));
    const activePt = points[activeIdx] || points[0];
    const calloutText = `${activePt.label} · ${activePt.temp}${unitSym} · ${activePt.rain}% precip`;

    return `<div class="bento-card__head">
        <h2 class="bento-title">Local weather</h2>
        ${button('cityPicker', I('map-pin') + esc(briefing.locale.name), 'glass-chip-btn')}
      </div>
      <div class="weather-hero-row">
        <div>
          <div class="weather-hero-temp">${esc(heroTemp)}</div>
          <p class="weather-hero-sub">${esc(subLabel)}</p>
        </div>
        <div class="weather-hero-right">
          ${originBadge}
          <div class="mini-seg" role="group" aria-label="Forecast range">
            <button type="button" data-action="weather-horizon:6h" class="mini-seg-btn${!is24h ? ' active' : ''}" aria-pressed="${!is24h}">6H</button>
            <button type="button" data-action="weather-horizon:24h" class="mini-seg-btn${is24h ? ' active' : ''}" aria-pressed="${is24h}">24H</button>
          </div>
        </div>
      </div>
      <div class="weather-chart-wrap" data-unit="${esc(unitSym)}">
        <div id="weather-scrub-pill" class="chart-scrub-pill tabular">${esc(calloutText)}</div>
        ${renderWeatherSplineSvg(points, activeIdx)}
        <div class="weather-axis">
          ${points
            .map(
              (pt, idx) =>
                `<button type="button" class="weather-tick${idx === activeIdx ? ' active' : ''}" data-weather-idx="${idx}" data-label="${esc(pt.label)}" data-temp="${pt.temp}" data-rain="${pt.rain}" aria-pressed="${idx === activeIdx}"><small>${esc(pt.label)}</small><strong class="tabular">${pt.temp}°</strong></button>`,
            )
            .join('')}
        </div>
      </div>`;
  }

  function renderMarketsBentoInner() {
    const masked = Boolean(state.tuning?.privacy);
    const is7d = marketRange === '7d';
    const deltas7d = ['+5.82%', '+8.40%', '−9 bp', '+9¢'];
    const liveSnap = briefing.market?.quotes || [];
    const liveStrip = liveSnap.length
      ? `<div class="bento-live-tickers">${liveSnap
          .slice(0, 3)
          .map(([asset, price, delta]) => {
            const dir = delta >= 0 ? 'up' : 'down';
            return `<div class="mini-ticker-pill">
              <small>${esc(asset)}</small>
              ${
                masked
                  ? '<strong aria-label="Masked while Privacy Curtain is active">••••</strong>'
                  : `<strong class="tabular">${price.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: price >= 100 ? 0 : 2 })}</strong><span class="delta-chip ${dir} tabular">${esc(changeLabel(delta))}</span>`
              }
            </div>`;
          })
          .join('')}</div>`
      : '';
    return `<div class="bento-card__head">
        <div class="bento-title-group">
          <h2 class="bento-title">Market pulse</h2>
          <div class="mini-seg" role="group" aria-label="Market range">
            <button type="button" data-action="market-range:24h" class="mini-seg-btn${!is7d ? ' active' : ''}" aria-pressed="${!is7d}">24H</button>
            <button type="button" data-action="market-range:7d" class="mini-seg-btn${is7d ? ' active' : ''}" aria-pressed="${is7d}">7D</button>
          </div>
        </div>
        ${button('phone:markets', I('arrow-up-right'), 'icon glass-corner-btn', 'Open market snapshot')}
      </div>
      ${liveStrip}
      <div class="bento-quote-list">
        ${quotes
          .map(([ticker, name, value, change, series], i) => {
            const shownChange = is7d ? deltas7d[i] || change : change;
            return button(
              'quote:' + i,
              `<span class="quote-meta"><strong>${esc(ticker)}</strong><small>${esc(name)}</small></span>${plot(series, marketRange)}<span class="quote-reading" data-default-val="${esc(value)}" data-default-chg="${esc(shownChange)}">${
                masked
                  ? '<b aria-label="Masked while Privacy Curtain is active">••••</b><small>Masked</small>'
                  : `<b class="tabular">${esc(value)}</b><small class="tabular">${esc(shownChange)}</small>`
              }</span>`,
              'quote ' + (shownChange.startsWith('+') ? 'up' : 'down'),
            );
          })
          .join('')}
      </div>`;
  }

  function renderBudgetBentoInner() {
    const usedToday = used();
    return `<div class="bento-card__head">
        <h2 class="bento-title">Alert budget</h2>
        ${icon('settings', 'settings-2', 'Alert settings', 'glass-corner-btn')}
      </div>
      <div class="usage"><b class="tabular">${usedToday}</b> of <span class="tabular">${state.limit}</span> used today</div>
      <div class="segments">${Array.from(
        { length: state.limit },
        (_, i) => `<i class="${i < usedToday ? 'used' : ''}"></i>`,
      ).join('')}</div>
      <button type="button" data-action="quiet" class="quiet" aria-pressed="${Boolean(state.quiet)}">
        ${I('moon')}
        <span>Quiet hours<small class="tabular">${time(state.start)} – ${time(state.end)}</small></span>
        <i class="toggle ${state.quiet ? 'on' : ''}" aria-hidden="true"></i>
      </button>`;
  }

  function renderPriorityFeedInner(isSavedView = false) {
    const all = updates().filter(active);
    const pool = isSavedView ? bookmarks() : all;
    const items = pool.filter(
      (w) =>
        (chip === 'All' || chip === w.kind) &&
        (filter === 'Everything' || (filter === 'Alerts only' ? delivered(w) : w.mode === filter)),
    );
    const categories = ['All', ...new Set(state.w.map((w) => w.kind))];
    return `<div class="bento-card__head">
        <div class="bento-title-group">
          <h2 class="bento-title">${isSavedView ? 'Bookmarks' : 'Priority updates'}</h2>
          <span class="glass-tag tabular">${items.length}</span>
        </div>
        <div class="bento-head-actions">
          ${!isSavedView ? button('digest', I('newspaper') + 'Daily brief', 'glass-chip-btn') : ''}
          ${button('filter', I('sliders-horizontal') + (filter === 'Everything' ? 'Filter' : filter), 'glass-chip-btn')}
        </div>
      </div>
      <div class="chipset" role="group" aria-label="Category filters">
        ${categories
          .map((k) => button('chip:' + k, esc(k), 'chip-pill' + (k === chip ? ' active' : '')))
          .join('')}
      </div>
      <div class="bento-feed-items">
        ${
          items
            .slice(0, isSavedView ? items.length : 12)
            .map(card)
            .join('') ||
          `<div class="empty">
            <h3>${isSavedView ? 'No bookmarks saved yet' : 'Nothing matches this filter'}</h3>
            <p>${isSavedView ? 'Tap the bookmark icon on any story or update to keep it here for offline digest export.' : 'Try another category pill or adjust your watched interests.'}</p>
            ${button(isSavedView ? 'view:Overview' : 'resetFilters', isSavedView ? 'Back to Overview' : 'Clear filters', 'soft')}
          </div>`
        }
      </div>`;
  }

  function renderWatchesDeck() {
    const running = state.w.filter((w) => !w.paused);
    return `<section class="bento-subview" aria-label="Watches and alert rules">
      <div class="bento-subview__head">
        <div>
          <h1>Watches &amp; alert rules</h1>
          <p class="bento-subview__lede">Control what reaches your board, daily brief, or immediate alerts.</p>
        </div>
        <div class="bento-head-actions">
          ${button('choose', I('compass') + 'Interests catalog', 'soft')}
          ${button('scenarios', I('layers') + 'Scenarios', 'soft')}
          ${button('new', I('plus') + 'New watch', 'primary')}
        </div>
      </div>
      <div class="bento-two-col">
        <section class="bento-card">
          <div class="bento-card__head">
            <h2 class="bento-title">My watches</h2>
            <span class="glass-tag tabular">${state.w.length} total</span>
          </div>
          <div class="watches-list">${watches()}</div>
        </section>
        <aside class="bento-col">
          <section class="bento-card budget">${renderBudgetBentoInner()}</section>
          <section class="bento-card">
            <div class="bento-card__head">
              <h2 class="bento-title">Filtered out</h2>
              ${button('filtered', 'Review', 'glass-chip-btn')}
            </div>
            <div class="audit-bars">
              ${
                running
                  .sort((a, b) => filteredCount(b) - filteredCount(a))
                  .slice(0, 8)
                  .map((w) => {
                    const n = filteredCount(w);
                    return button(
                      'edit:' + w.id,
                      `<span>${esc(w.name)}</span><i><em style="width:${Math.min(100, (100 * n) / 42)}%"></em></i><b class="tabular">${n}</b>`,
                      'barrow',
                    );
                  })
                  .join('') || '<p>No active watches</p>'
              }
            </div>
          </section>
        </aside>
      </div>
    </section>`;
  }

  function renderSavedDeck() {
    const count = bookmarks().length;
    return `<section class="bento-subview" aria-label="Saved bookmarks">
      <div class="bento-subview__head">
        <div>
          <h1>Saved bookmarks</h1>
          <p class="bento-subview__lede">Export your saved updates anytime as clean portable Markdown.</p>
        </div>
        <div class="bento-head-actions">
          ${count ? button('export-digest-copy', I('bookmark') + 'Copy Markdown', 'soft') + button('export-digest-dl', 'Download .md', 'primary') : button('view:Overview', I('arrow-left') + 'Back to Overview', 'soft')}
        </div>
      </div>
      <section class="bento-card bento-feed feed">${renderPriorityFeedInner(true)}</section>
    </section>`;
  }

  function emptyStateMarkup() {
    if (!state.w.length)
      return `<section class="scenario-empty bento-card"><h1>Start your orbit</h1><p>Add your first watch to populate your control deck.</p>${button('new', 'New watch', 'primary')}</section>`;
    if (!selected && window.alphaScenarios && !window.alphaScenarios.isAll()) {
      const label = window.alphaScenarios.activeLabel();
      const firstId = window.alphaScenarios.activeList()[0] || 'personal';
      const meta = window.alphaScenarios.SCENARIOS.find((s) => s.id === firstId);
      return `<section class="scenario-empty bento-card">
        <h1>No orbits in ${esc(label)} yet</h1>
        <p>${esc(meta?.description || 'Choose which orbits and services appear in this scenario.')}</p>
        <div class="actions">
          ${button('scenarios:' + firstId, 'Configure ' + esc(label), 'primary')}
          ${button('scenario:all', 'Switch to ALL', 'soft')}
        </div>
      </section>`;
    }
    return `<section class="scenario-empty bento-card"><h1>Choose your first interest</h1><p>Pick a starter bundle or browse the catalog to populate your 3D Orbit.</p>${button('choose', 'Choose interests', 'primary')}</section>`;
  }

  function renderTransportFocusInner() {
    if (!selected) return '';
    return `<i class="topic-dot" style="--topic:${identity(selected.w)}" aria-hidden="true"></i>
      <strong>${esc(selected.w.name)}</strong>
      <small class="tabular">${esc(fact(selected) || selected.items.length + ' updates')}</small>`;
  }

  function overview() {
    if (!state.w.length || !selected) return emptyStateMarkup();
    return `<section class="bento-deck">
      <aside class="bento-col bento-col--left" aria-label="Telemetry and ambient signals">
        <section id="bento-kpis" class="bento-card bento-kpi-card">${renderSignalKpisInner()}</section>
        <section id="bento-weather" class="bento-card bento-weather-card">${renderWeatherBentoInner()}</section>
        <section id="bento-markets" class="bento-card bento-markets-card">${renderMarketsBentoInner()}</section>
        <section id="bento-budget" class="bento-card budget">${renderBudgetBentoInner()}</section>
      </aside>

      <div class="bento-col bento-col--center">
        <div class="instrument bento-card bento-orbit-hero">
          <div class="bento-card__head bento-orbit-head">
            <div class="bento-title-group">
              <span class="bento-eyebrow"><i class="status-dot status-dot--ice" aria-hidden="true"></i>Spatial Orbit</span>
              ${button('index', 'All interests · ' + visible.length, 'glass-chip-btn')}
            </div>
            <div class="bento-head-actions">
              ${button('view:Orbit', I('maximize-2'), 'icon glass-corner-btn', 'Expand Orbit fullscreen')}
            </div>
          </div>
          <div class="sat-stage">${diagram(visible, selected)}<satellite-links></satellite-links></div>
          <div class="transport glass-transport">
            ${button('turn:-1', I('arrow-left') + '<span>Previous</span>', 'glass-pill-btn')}
            <button type="button" data-action="index" id="transport-focus-pill" class="transport-focus-pill">${renderTransportFocusInner()}</button>
            ${button('turn:1', '<span>Next</span>' + I('arrow-right'), 'glass-pill-btn')}
          </div>
        </div>
        <section id="bento-feed" class="bento-card bento-feed feed">${renderPriorityFeedInner(false)}</section>
      </div>

      <div class="bento-col bento-col--right">
        <article class="lead bento-card bento-focus-card" aria-live="polite">${inspector()}</article>
        <aside class="interest-list bento-card bento-orbit-index" aria-label="Interest headlines">${headlines()}</aside>
      </div>
    </section>`;
  }

  function renderOrbitHudInner() {
    if (!selected) return '';
    const { w, items, story } = selected;
    const topicColor = identity(w);
    const maxItems = Math.max(1, ...visible.map((entry) => entry.items.length || 1));
    const fillPct = Math.max(18, Math.min(100, Math.round(((items.length || 1) / maxItems) * 100)));
    const primaryStat =
      fact(selected) || `${items.length} ${items.length === 1 ? 'update' : 'updates'}`;
    const headline = story ? title(story) : 'Quiet watch — no new updates yet.';
    const sourceMeta = story
      ? `${story.source || 'Watch'} · ${storyTime(story)}`
      : `${w.mode || 'Board only'}`;
    return `<div class="orbit-hud__head">
        <span class="orbit-hud__topic"><i class="topic-dot" style="--topic:${topicColor}" aria-hidden="true"></i>${esc(w.name)}</span>
        ${button('explore', I('arrow-up-right'), 'icon orbit-hud__open', 'Open focused story')}
      </div>
      <div class="orbit-hud__stat tabular">${esc(primaryStat)}</div>
      <div class="orbit-hud__meter" aria-hidden="true"><span style="width:${fillPct}%;--topic:${topicColor}"></span></div>
      <p class="orbit-hud__headline">${esc(headline)}</p>
      <div class="orbit-hud__foot">
        <small>${esc(sourceMeta)}</small>
        ${icon('mute-topic:' + w.id, 'bell-off', 'Mute ' + w.name + ' for 24 hours', 'orbit-hud__mute')}
      </div>`;
  }

  function renderFullscreenOrbit() {
    if (!state.w.length || !selected) return emptyStateMarkup();
    return `<section class="composition composition--fullscreen">
      <aside class="interest-list bento-card" aria-label="Interest headlines">${headlines()}</aside>
      <div class="instrument bento-card bento-orbit-fullscreen">
        <div class="bento-card__head bento-orbit-head">
          <div class="bento-title-group">
            <span class="bento-eyebrow"><i class="status-dot status-dot--ice" aria-hidden="true"></i>Fullscreen Orbit</span>
          </div>
          <div class="bento-head-actions">
            ${button('view:Overview', I('minimize-2') + 'Overview', 'glass-chip-btn')}
          </div>
        </div>
        <div class="sat-stage">${diagram(visible, selected)}<satellite-links></satellite-links></div>
        <div class="transport glass-transport">${button('turn:-1', I('arrow-left') + 'Previous', 'glass-pill-btn')}${button('index', 'All interests · ' + visible.length, 'glass-chip-btn')}${button('turn:1', 'Next' + I('arrow-right'), 'glass-pill-btn')}</div>
      </div>
      <article class="lead bento-card" aria-live="polite">${inspector()}</article>
    </section>`;
  }

  function headlines() {
    return (
      `<div class="between bento-card__head"><h2 class="bento-title">In orbit</h2>${button('digest', 'Daily brief ' + I('newspaper'), 'glass-chip-btn')}</div>` +
      `<div class="headline-scroll">` +
      visible
        .map((entry) => {
          const { w, story } = entry;
          return button(
            'jump:' + w.id,
            `<span class="topic-name" style="--topic:${identity(w)}">${deskIcon(kinds[w.kind][0])}${esc(w.name)}<small>${entry.urgent ? I('bell') : ''}${esc(fact(entry))}</small></span>
          ${story ? `<span class="short-title">${esc(title(story))}</span>` : ''}`,
            'headline-row' + (entry === selected ? ' current' : ''),
          );
        })
        .join('') +
      `</div>`
    );
  }

  function inspector() {
    const { w, items } = selected;
    const cap = window.alphaTuning?.get?.().dropCap ?? 4;
    const related = rankedDeskItems(items.slice(1), cap >= 99 ? items.length - 1 : cap);
    return `<div class="between selected-heading"><h2 class="selected-topic" style="--topic:${identity(w)}">${deskIcon(kinds[w.kind][0])}${esc(w.name)}</h2><div class="topic-actions">${icon('mute-topic:' + w.id, 'bell-off', 'Mute ' + w.name + ' for 24 hours')}${icon('edit:' + w.id, 'settings-2', 'Edit watch')}</div></div>
      ${selected.story?.image && httpsUrl(selected.story.image) ? artwork(selected) : ''}
      ${lead(selected)}
      ${window.alphaCatalog.related(w)}
      ${w.desk === 'weather' || w.desk === 'fintech' ? deskExtras(w) : ''}
      ${related.length ? `<div class="related">${related.map(deskItem).join('')}</div>` : ''}
      ${items.length ? button('phone:' + w.id, 'All ' + items.length + ' updates ' + I('arrow-right'), 'text') : ''}`;
  }

  function buildTickerItems(tuning) {
    const streams = new Set(tuning?.tickerStreams || ['markets', 'weather', 'headlines']);
    const items = [];
    const masked = Boolean(tuning?.privacy);

    if (streams.has('markets') && !tuning?.essentialOnly) {
      if (masked) {
        items.push({
          action: 'privacy',
          tag: 'Markets',
          body: '<span class="ticker-value" aria-label="masked while Privacy Curtain is active">••••</span>',
          label: '',
          chars: 18,
          dot: palette.fintech,
        });
      } else if (briefing.market?.quotes?.length) {
        const status = sourceStatus('market', '24h');
        for (const [asset, price, delta] of briefing.market.quotes) {
          const formatted = price.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
          const change = changeLabel(delta);
          const dir = delta > 0 ? 'up' : delta < 0 ? 'down' : '';
          items.push({
            action: 'phone:markets',
            tag: asset,
            body: `<b class="ticker-value tabular">${esc(formatted)}</b><span class="ticker-delta tabular ${dir}">${esc(change)}</span><small class="ticker-meta">${esc(status)}</small>`,
            label: '',
            chars: asset.length + formatted.length + change.length + status.length + 4,
            dot: palette.fintech,
          });
        }
      } else {
        for (const [ticker, , value, change] of quotes.slice(0, 3)) {
          const dir = change.startsWith('+') ? 'up' : 'down';
          items.push({
            action: 'phone:markets',
            tag: ticker,
            body: `<b class="ticker-value tabular">${esc(value)}</b><span class="ticker-delta tabular ${dir}">${esc(change)}</span><small class="ticker-meta">Sample</small>`,
            label: '',
            chars: ticker.length + value.length + change.length + 10,
            dot: palette.fintech,
          });
        }
      }
    }

    if (streams.has('weather')) {
      const weatherEntry = visible.find((entry) => entry.w.desk === 'weather' && entry.story);
      const cityName = briefing.locale.name;
      if (weatherEntry?.story && briefing.weather) {
        const text = title(weatherEntry.story);
        const detail = summary(weatherEntry.story);
        items.push({
          action: 'jump:weather',
          tag: cityName,
          body: `<b class="ticker-value tabular">${esc(text)}</b><span class="ticker-text">${esc(detail)}</span>`,
          label: '',
          chars: cityName.length + text.length + detail.length + 4,
          dot: palette.weather,
        });
      } else if (weatherEntry?.story) {
        const text = title(weatherEntry.story);
        items.push({
          action: 'jump:weather',
          tag: `${cityName} · Weather`,
          body: `<span class="ticker-text">${esc(text)}</span><small class="ticker-meta">Sample</small>`,
          label: '',
          chars: cityName.length + text.length + 16,
          dot: palette.weather,
        });
      }
    }

    if (streams.has('headlines')) {
      const headlineEntries = visible
        .filter((entry) => entry.w.desk !== 'weather' && entry.story)
        .slice(0, 7);
      for (const entry of headlineEntries) {
        const text = title(entry.story);
        items.push({
          action: 'jump:' + entry.w.id,
          tag: entry.w.name,
          body: `<span class="ticker-text">${esc(text)}</span>`,
          label: '',
          chars: entry.w.name.length + text.length + 4,
          dot: identity(entry.w),
        });
      }
    }

    return items;
  }

  function renderTicker() {
    const slot = $('#ticker-slot');
    if (!slot) return;
    const tuning = window.alphaTuning?.get?.();
    const enabled = Boolean(tuning?.tickerEnabled);
    document.body.classList.toggle('has-ticker', enabled);
    if (!enabled) {
      slot.hidden = true;
      if (slot.innerHTML) {
        slot.innerHTML = '';
        delete slot.dataset.sig;
      }
      return;
    }

    slot.hidden = false;
    const items = buildTickerItems(tuning);
    const speed = tuning?.tickerSpeed || 'slow';
    const pxPerSec = speed === 'gentle' ? 24 : speed === 'steady' ? 54 : 36;
    const totalChars = items.reduce((sum, item) => sum + item.chars, 0);
    const estWidth = Math.max(600, items.length * 64 + totalChars * 7.2);
    const duration = Math.max(28, Math.min(180, Math.round(estWidth / pxPerSec)));

    const sig = JSON.stringify({
      speed,
      duration,
      items: items.map((item) => [item.action, item.tag, item.body]),
    });

    const existingBar = slot.querySelector('.ticker-bar');
    if (existingBar && slot.dataset.sig === sig) {
      existingBar.classList.toggle('is-paused', tickerPaused);
      const pauseBtn = existingBar.querySelector('[data-action="ticker-pause"]');
      if (pauseBtn) {
        pauseBtn.setAttribute('aria-pressed', String(tickerPaused));
        pauseBtn.setAttribute('aria-label', tickerPaused ? 'Resume ticker' : 'Pause ticker');
        pauseBtn.title = tickerPaused ? 'Resume ticker' : 'Pause ticker';
        pauseBtn.innerHTML = I(tickerPaused ? 'play' : 'pause');
      }
      return;
    }

    const renderGroup = (interactive) =>
      items
        .map((item) => {
          const inner = `<i class="ticker-dot" aria-hidden="true" style="--ticker-dot:${item.dot}"></i><span class="ticker-tag">${esc(item.tag)}</span>${item.body}`;
          if (interactive) {
            return `<button type="button" data-action="${item.action}" class="ticker-item"${item.label ? ` aria-label="${esc(item.label)}"` : ''}>${inner}</button>`;
          }
          return `<span data-action="${item.action}" class="ticker-item">${inner}</span>`;
        })
        .join('');

    const content = items.length
      ? `<div class="ticker-viewport"><div class="ticker-track" style="--ticker-duration:${duration}s"><div class="ticker-group">${renderGroup(true)}</div><div class="ticker-group ticker-clone" aria-hidden="true">${renderGroup(false)}</div></div></div>`
      : `<div class="ticker-empty"><span>No ticker streams selected.</span>${button('tune', 'Customize in Tune', 'text')}</div>`;

    const pauseLabel = tickerPaused ? 'Resume ticker' : 'Pause ticker';
    slot.innerHTML = `<div class="ticker-bar${tickerPaused ? ' is-paused' : ''}" role="region" aria-label="Live ticker">
      ${content}
      <div class="ticker-controls">
        ${
          items.length
            ? `<button type="button" data-action="ticker-pause" class="ticker-ctrl" aria-pressed="${tickerPaused}" aria-label="${pauseLabel}" title="${pauseLabel}">${I(tickerPaused ? 'play' : 'pause')}</button>`
            : ''
        }
        <button type="button" data-action="tune" class="ticker-ctrl" aria-label="Customize ticker" title="Customize ticker">${I('sliders-horizontal')}</button>
        <button type="button" data-action="tune-ticker" class="ticker-ctrl" aria-label="Hide ticker" title="Hide ticker">${I('x')}</button>
      </div>
    </div>`;
    slot.dataset.sig = sig;
  }

  function updateOverview(main, animate) {
    const mode = currentWorkspaceView();
    if (mode === 'Watches') {
      globe?.dispose();
      globe = null;
      main.dataset.layoutMode = 'Watches';
      main.innerHTML = renderWatchesDeck();
      return;
    }
    if (mode === 'Saved') {
      globe?.dispose();
      globe = null;
      main.dataset.layoutMode = 'Saved';
      main.innerHTML = renderSavedDeck();
      return;
    }

    const ids = visible.map((entry) => entry.w.id).join(',');
    if (!$('#sphere') || ids !== globe?.ids || !selected || main.dataset.layoutMode !== mode) {
      globe?.dispose();
      main.dataset.layoutMode = mode;
      main.innerHTML = mode === 'Orbit' ? renderFullscreenOrbit() : overview();
      globe = selected ? spinSphere(visible, selected) : null;
      window.alphaGlance?.mount?.(main.querySelector('.instrument'));
      return;
    }
    const list = $('.interest-list');
    if (list) {
      const scrollWrap = list.querySelector('.headline-scroll') || list;
      const scroll = scrollWrap.scrollTop;
      const horizontal = scrollWrap.scrollLeft;
      list.innerHTML = headlines();
      const nextScrollWrap = list.querySelector('.headline-scroll') || list;
      nextScrollWrap.scrollTop = scroll;
      nextScrollWrap.scrollLeft = horizontal;
    }
    const inspectorPanel = $('.lead');
    if (inspectorPanel) {
      const panelScroll = inspectorPanel.scrollTop;
      inspectorPanel.innerHTML = inspector();
      inspectorPanel.scrollTop = panelScroll;
      if (animate && list)
        inspectCurrent(list.querySelector('.headline-scroll') || list, inspectorPanel);
    }
    const focusPill = $('#transport-focus-pill');
    if (focusPill) focusPill.innerHTML = renderTransportFocusInner();
    if (mode === 'Overview') {
      const kpiEl = $('#bento-kpis');
      if (kpiEl) kpiEl.innerHTML = renderSignalKpisInner();
      const weatherEl = $('#bento-weather');
      if (weatherEl) weatherEl.innerHTML = renderWeatherBentoInner();
      const marketsEl = $('#bento-markets');
      if (marketsEl) marketsEl.innerHTML = renderMarketsBentoInner();
      const budgetEl = $('#bento-budget');
      if (budgetEl) budgetEl.innerHTML = renderBudgetBentoInner();
      const feedEl = $('#bento-feed');
      if (feedEl) feedEl.innerHTML = renderPriorityFeedInner(false);
    }
    for (const [i, el] of [...document.querySelectorAll('#sphere .orb')].entries()) {
      const face = nodeFace(visible[i]);
      if (el.dataset.lastFace !== face) {
        el.innerHTML = face;
        el.dataset.lastFace = face;
      }
    }
    if (animate || globe.focused() !== selected.w.id) globe.snap(visible.indexOf(selected));
    const localeSig = `${briefing.locale?.latitude ?? 40.71},${briefing.locale?.longitude ?? -74.01}`;
    if (geometry && geometry.localeSig !== localeSig) {
      globe.centerOnLocale?.(briefing.locale.latitude, briefing.locale.longitude);
    }
    window.alphaGlance?.mount?.(main.querySelector('.instrument'));
  }

  function inspectCurrent(list, panel) {
    panel.scrollTop = 0;
    const current = list.querySelector('.current');
    if (!current) return;
    if (list.scrollWidth > list.clientWidth) list.scrollLeft = current.offsetLeft;
    else if (
      current.offsetTop < list.scrollTop ||
      current.offsetTop + current.offsetHeight > list.scrollTop + list.clientHeight
    )
      list.scrollTop = current.offsetTop - 50;
  }

  function draw(animate = false) {
    if (!document.body.matches('.mobile, .orbit-desktop')) return;
    visible = collect();
    selected = visible.find(({ w }) => w.id === orbitFocus) || visible[0];
    orbitFocus = selected?.w.id;
    const mode = currentWorkspaceView();
    const hasLive = Boolean(
      briefing.weather || briefing.news.length || briefing.social.length || briefing.market,
    );
    const bar = $('#context');
    const barAction =
      bar?.contains(document.activeElement) && document.activeElement.dataset.action;
    const tuning = window.alphaTuning?.get?.();
    const mutedCount = window.alphaTuning?.mutedIds?.().length || 0;
    const statusPills = [
      tuning?.essentialOnly
        ? button(
            'essential-restore',
            `Essential (${quietEssentialCount}) · Restore`,
            'context-pill',
          )
        : '',
      mutedCount
        ? button('tune', `${mutedCount} muted`, 'context-pill', 'Manage muted topics')
        : '',
    ]
      .filter(Boolean)
      .join('');
    const weather = visible.find((entry) => entry.w.id === 'weather');
    const weatherChip =
      weather?.story && briefing.weather
        ? button(
            'jump:weather',
            esc(fact(weather)) + (storyLabel(weather.story).startsWith('Stale') ? ' · Stale' : ''),
            'context-weather tabular',
          )
        : '';
    const dotCls = briefing.loading
      ? 'status-dot--warn'
      : hasLive
        ? 'status-dot--live'
        : 'status-dot--ice';
    const liveWord = briefing.loading ? 'Syncing' : hasLive ? 'Live' : 'Sample';
    if (bar)
      bar.innerHTML = `<span class="live-status-pill"><i class="status-dot ${dotCls}" aria-hidden="true"></i><span>${liveWord}</span></span>${button('cityPicker', esc(briefing.locale.name) + I('chevron-right'), 'context-city')}${weatherChip}${statusPills}${refreshControl()}`;
    if (barAction)
      bar.querySelector(`[data-action="${CSS.escape(barAction)}"]`)?.focus({ preventScroll: true });

    // Sync active view capsule in Top Glass Bar
    for (const pill of document.querySelectorAll('.view-capsules .view-pill')) {
      const target = pill.dataset.action?.slice('view:'.length);
      if (target === mode) pill.setAttribute('aria-current', 'page');
      else pill.removeAttribute('aria-current');
    }
    const savedBadge = $('#nav-saved-count');
    const savedLen = bookmarks().length;
    if (savedBadge) {
      savedBadge.textContent = savedLen ? String(savedLen) : '';
      savedBadge.hidden = !savedLen;
    }
    const privItem = document.querySelector('#nav-menu-panel [data-action="privacy"]');
    if (privItem) {
      const pOn = Boolean(tuning?.privacy);
      privItem.classList.toggle('active', pOn);
      privItem.setAttribute('aria-pressed', String(pOn));
      privItem.innerHTML = `${I(pOn ? 'eye-off' : 'eye')}${esc(pOn ? 'Privacy curtain: On' : 'Privacy curtain: Off')}`;
    }
    const kioskItem = document.querySelector('#nav-menu-panel [data-action="kiosk"]');
    if (kioskItem) {
      kioskItem.innerHTML = `${I(kioskMode ? 'minimize-2' : 'maximize-2')}${esc(kioskMode ? 'Exit kiosk' : 'Kiosk mode')}`;
    }

    const scenarioSlot = $('#scenario-slot');
    if (scenarioSlot && window.alphaScenarios) {
      for (const btn of scenarioSlot.querySelectorAll('.scenario-btn')) {
        const scenarioId = btn.dataset.action?.slice('scenario:'.length);
        const isCurrent = window.alphaScenarios.isActive(scenarioId);
        btn.classList.toggle('active', isCurrent);
        btn.setAttribute('aria-pressed', String(isCurrent));
      }
    }
    renderTicker();
    if (draft) return;
    const current = document.activeElement;
    const action = current?.dataset.action;
    const inOrbit = current?.id === 'sphere';
    const main = $('#board');
    updateOverview(main, animate);
    if (inOrbit) $('#sphere')?.focus({ preventScroll: true });
    else if (action && !current.isConnected && !sheet.open)
      main.querySelector(`[data-action="${CSS.escape(action)}"]`)?.focus({ preventScroll: true });
  }

  function editInterests() {
    if (draft) return;
    globe?.dispose();
    sheet.close();
    draft = new Set(state.w.filter((w) => !w.paused).map((w) => w.id));
    let previewGlobe;
    window.alphaCatalog.mount({
      selected: draft,
      focus: orbitFocus,
      preview(watches, focusId, pins, onFocus) {
        previewGlobe?.dispose();
        const entries = watches.map((w) => ({ w, items: [] }));
        const focus = entries.find((e) => e.w.id === focusId) || entries[0];
        const target = $('#orbit-preview');
        target.innerHTML = `<div class="sat-stage">${diagram(entries, focus, true)}<satellite-links inert></satellite-links></div>`;
        const sphere = target.querySelector('.globe');
        if (sphere) previewGlobe = spinSphere(entries, focus, sphere, onFocus);
        target.querySelector('satellite-links').render(pins);
      },
      apply(id) {
        if (draft.has(id)) orbitFocus = id;
        persist();
        closeEditor();
      },
    });
  }

  function closeEditor() {
    draft = null;
    draw();
    navTrigger()?.focus();
  }

  function renderPreview(targetEl, watchIds, focusId, extraWatches = []) {
    if (!targetEl) return;
    const set = new Set(watchIds);
    const all = updates().filter(active);
    const pool = [...extraWatches, ...state.w];
    const seen = new Set();
    const entries = [];
    for (const w of pool) {
      if (!set.has(w.id) || seen.has(w.id)) continue;
      seen.add(w.id);
      const items = all.filter((item) => (item.parent ?? item.id) === w.id);
      entries.push({ w, items, story: items[0] });
    }
    const focus = entries.find((entry) => entry.w.id === focusId) || entries[0];
    if (!entries.length) {
      targetEl.innerHTML =
        '<div class="onb-preview-empty"><p>Pick at least one interest to populate your Orbit.</p></div>';
      return;
    }
    targetEl.innerHTML = diagram(entries, focus, true);
    const previewGlobe = targetEl.querySelector('.globe');
    if (focus && previewGlobe) spinSphere(entries, focus, previewGlobe);
  }

  function navMenuItem(action, iconName, label) {
    return `<button type="button" class="nav-menu-item" data-action="${action}">${I(iconName)}${esc(label)}</button>`;
  }

  function navMenuMarkup() {
    const acct = window.alphaOnboarding?.getAccount?.();
    const live = Boolean(window.alphaOnboarding?.hasLiveSession?.());
    const name = acct?.signedIn ? acct.displayName || 'Local' : '';
    const initial = name ? esc(name.trim().charAt(0).toUpperCase()) : '';
    // aria-label keeps a name even when narrow layouts hide the visible label; it always
    // contains the visible text (WCAG 2.5.3 label-in-name): "Maya menu" / "Menu".
    const trigger = name
      ? `<span class="nav-avatar" aria-hidden="true">${initial}</span><span class="nav-menu-label">${esc(name)}</span>`
      : `${I('layers')}<span class="nav-menu-label">Menu</span>`;
    const triggerLabel = name ? `${name} menu` : 'Menu';
    const status = live
      ? `Signed in as <strong>${esc(name || 'you')}</strong>`
      : name
        ? `<strong>${esc(name)}</strong> · stored in this browser`
        : 'Guest · stored in this browser';
    const pOn = Boolean(window.alphaTuning?.get?.().privacy);
    return `<div class="nav-menu">
      <button type="button" class="nav-menu-trigger" id="nav-menu-trigger" aria-label="${esc(triggerLabel)}" aria-expanded="false" aria-controls="nav-menu-panel">${trigger}<span class="nav-chevron" aria-hidden="true">${I('chevron-right')}</span></button>
      <div class="nav-menu-panel" id="nav-menu-panel" hidden>
        <p class="nav-menu-status">${status}</p>
        ${navMenuItem('choose', 'compass', 'Interests')}
        ${navMenuItem('phone:Saved', 'bookmark', 'Saved')}
        ${navMenuItem('search', 'search', 'Search')}
        ${navMenuItem('glance-toggle', 'sparkles', 'Glance assistant')}
        ${navMenuItem('privacy', pOn ? 'eye-off' : 'eye', pOn ? 'Privacy curtain: On' : 'Privacy curtain: Off')}
        ${navMenuItem('kiosk', kioskMode ? 'minimize-2' : 'maximize-2', kioskMode ? 'Exit kiosk' : 'Kiosk mode')}
        ${navMenuItem('tune', 'sliders-horizontal', 'Tune board')}
        <hr class="nav-menu-sep" />
        ${navMenuItem('welcome', 'badge-check', name ? 'Account & setup' : 'Set up your board')}
        ${navMenuItem('menu', 'ellipsis', 'More settings')}
        <hr class="nav-menu-sep" />
        ${live ? navMenuItem('logout', 'arrow-left', 'Sign out') : navMenuItem('login', 'user', 'Sign in')}
      </div>
    </div>`;
  }

  const navTrigger = () => $('#nav-menu-trigger');
  const navPanel = () => $('#nav-menu-panel');
  const navItems = () => [...(navPanel()?.querySelectorAll('.nav-menu-item') || [])];
  const navMenuOpen = () => Boolean(navPanel() && !navPanel().hidden);

  function openNavMenu(focusFirst = false) {
    const panel = navPanel();
    if (!panel) return;
    panel.hidden = false;
    navTrigger().setAttribute('aria-expanded', 'true');
    if (focusFirst) navItems()[0]?.focus({ preventScroll: true });
  }

  function closeNavMenu(restoreFocus = false) {
    const panel = navPanel();
    if (!panel || panel.hidden) return;
    panel.hidden = true;
    navTrigger().setAttribute('aria-expanded', 'false');
    if (restoreFocus) navTrigger().focus({ preventScroll: true });
  }

  function wireNavMenu() {
    const trigger = navTrigger();
    const panel = navPanel();
    if (!trigger || !panel) return;
    trigger.addEventListener('click', () => (navMenuOpen() ? closeNavMenu() : openNavMenu()));
    trigger.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        event.stopPropagation();
        openNavMenu();
        const items = navItems();
        items[event.key === 'ArrowDown' ? 0 : items.length - 1]?.focus({ preventScroll: true });
      }
    });
    panel.addEventListener('keydown', (event) => {
      const items = navItems();
      const i = items.indexOf(document.activeElement);
      const moves = {
        ArrowDown: (i + 1) % items.length,
        ArrowUp: (i - 1 + items.length) % items.length,
        Home: 0,
        End: items.length - 1,
      };
      if (event.key in moves) {
        // Keep arrows from also rotating the globe via the Orbit-wide shortcut handler.
        event.preventDefault();
        event.stopPropagation();
        items[moves[event.key]]?.focus({ preventScroll: true });
      } else if (event.key === 'Tab') {
        closeNavMenu();
      }
    });
    // Run items ourselves: close first and hand focus to the trigger, so any sheet/dialog the
    // action opens restores focus to a visible control (not a hidden menu item) when it closes.
    panel.addEventListener(
      'click',
      (event) => {
        const item = event.target.closest('.nav-menu-item[data-action]');
        if (!item) return;
        event.stopPropagation();
        closeNavMenu(true);
        runAction(item.dataset.action, trigger);
      },
      true,
    );
  }

  document.addEventListener('pointerdown', (event) => {
    if (navMenuOpen() && !event.target.closest?.('.nav-menu')) closeNavMenu();
  });

  function renderOrbit() {
    if (draft && $('#interests')) return;
    if (!$('#interests')) draft = null;
    const mode = currentWorkspaceView();
    const savedLen = bookmarks().length;
    $('#top').innerHTML = `<div class="mast">
      <div class="mast-left">
        ${button('view:Overview', '<span class="brand-logo" aria-hidden="true"></span><span class="brand-wordmark"><span class="showcase-wordmark__day">Day</span><span class="showcase-wordmark__flow">Flow</span></span>', 'brand', 'DayFlow')}
        <nav class="view-capsules" aria-label="Workspace views">
          <button type="button" data-action="view:Overview" class="view-pill"${mode === 'Overview' ? ' aria-current="page"' : ''}>Overview</button>
          <button type="button" data-action="view:Orbit" class="view-pill"${mode === 'Orbit' ? ' aria-current="page"' : ''}>Orbit</button>
          <button type="button" data-action="view:Watches" class="view-pill"${mode === 'Watches' ? ' aria-current="page"' : ''}>Watches</button>
          <button type="button" data-action="view:Saved" class="view-pill"${mode === 'Saved' ? ' aria-current="page"' : ''}>Saved<span id="nav-saved-count" class="pill-count tabular"${savedLen ? '' : ' hidden'}>${savedLen || ''}</span></button>
        </nav>
      </div>
      <div id="scenario-slot" class="mast-center">${window.alphaScenarios?.renderSwitcher?.() || ''}</div>
      <div class="utility">
        <div id="context" class="mast-context"></div>
        ${navMenuMarkup()}
      </div></div>
      <div id="ticker-slot" class="ticker-slot" hidden></div>`;
    wireNavMenu();
    draw();
  }

  document.addEventListener('keydown', (event) => {
    if (sheet.open || !document.body.matches('.mobile, .orbit-desktop')) return;
    if (event.key === 'Escape') {
      if (navMenuOpen()) closeNavMenu(true);
      else if (window.alphaGlance?.isOpen?.()) window.alphaGlance.close(true);
      else if (draft) closeEditor();
      else if (kioskMode) setKioskMode(false);
      else if (currentWorkspaceView() === 'Orbit') navigateWorkspace('Overview');
      return;
    }
    if (draft || event.altKey || event.ctrlKey || event.metaKey) return;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target?.tagName)) return;
    const keyLower = event.key.toLowerCase();
    if (keyLower === 't') {
      event.preventDefault();
      runAction('tune', navTrigger());
      return;
    }
    if (keyLower === 'p') {
      event.preventDefault();
      runAction('privacy');
      return;
    }
    if (keyLower === 'g') {
      event.preventDefault();
      window.alphaGlance?.toggle?.();
      return;
    }
    const scenarioKeys = { 1: 'personal', 2: 'work', 3: 'school', 4: 'all' };
    if (scenarioKeys[event.key]) {
      event.preventDefault();
      runAction('scenario:' + scenarioKeys[event.key]);
      return;
    }
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault();
      step(['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 1);
    } else if (event.key === 'Enter' && event.target.id === 'sphere') {
      event.preventDefault();
      runAction('explore');
    }
  });

  function applyWeatherScrub(wrap, idx) {
    const ticks = [...wrap.querySelectorAll('.weather-tick')];
    if (!ticks.length) return;
    const clamped = Math.max(0, Math.min(ticks.length - 1, idx));
    weatherScrubIdx = clamped;
    const unit = wrap.dataset.unit || '°F';
    const activeTick = ticks[clamped];
    for (let i = 0; i < ticks.length; i++) {
      const isAct = i === clamped;
      ticks[i].classList.toggle('active', isAct);
      ticks[i].setAttribute('aria-pressed', String(isAct));
    }
    const pill = wrap.querySelector('#weather-scrub-pill');
    if (pill && activeTick) {
      pill.textContent = `${activeTick.dataset.label} · ${activeTick.dataset.temp}${unit} · ${activeTick.dataset.rain}% precip`;
    }
    const svg = wrap.querySelector('.bento-weather-svg');
    if (!svg) return;
    const pairs = (svg.dataset.coords || '').split(';').map((s) => s.split(',').map(Number));
    const pt = pairs[clamped];
    if (pt && Number.isFinite(pt[0]) && Number.isFinite(pt[1])) {
      const halo = svg.querySelector('.weather-focus-halo');
      const dot = svg.querySelector('.weather-focus-dot');
      if (halo) {
        halo.setAttribute('cx', pt[0].toFixed(1));
        halo.setAttribute('cy', pt[1].toFixed(1));
      }
      if (dot) {
        dot.setAttribute('cx', pt[0].toFixed(1));
        dot.setAttribute('cy', pt[1].toFixed(1));
      }
    }
    for (const stem of svg.querySelectorAll('.weather-stem')) {
      const isAct = Number(stem.dataset.idx) === clamped;
      stem.classList.toggle('is-active', isAct);
      stem.setAttribute('stroke-opacity', isAct ? '.75' : '.2');
      stem.setAttribute('stroke-width', isAct ? '1.6' : '1');
    }
  }

  function scrubMarketQuote(quoteEl, clientX) {
    const svg = quoteEl.querySelector('.plot');
    if (!svg) return;
    const pairs = (svg.dataset.coords || '').split(';').map((s) => s.split(',').map(Number));
    const vals = (svg.dataset.vals || '').split(',').map(Number);
    if (!pairs.length) return;
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return;
    const t = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const idx = Math.round(t * (pairs.length - 1));
    const pt = pairs[idx];
    if (!pt) return;
    quoteEl.classList.add('is-scrubbing');
    const line = svg.querySelector('.plot-scrub-line');
    const dot = svg.querySelector('.plot-scrub-dot');
    if (line) {
      line.setAttribute('x1', pt[0].toFixed(1));
      line.setAttribute('x2', pt[0].toFixed(1));
      line.setAttribute('y1', pt[1].toFixed(1));
    }
    if (dot) {
      dot.setAttribute('cx', pt[0].toFixed(1));
      dot.setAttribute('cy', pt[1].toFixed(1));
    }
    if (state.tuning?.privacy) return;
    const reading = quoteEl.querySelector('.quote-reading');
    const smallEl = reading?.querySelector('small');
    if (smallEl && Number.isFinite(vals[idx]) && Number.isFinite(vals[0])) {
      const rel = vals[idx] - vals[0];
      const stepLabel =
        idx === pairs.length - 1
          ? reading.dataset.defaultChg || ''
          : `${rel >= 0 ? '+' : ''}${rel.toFixed(1)} pts · T-${pairs.length - 1 - idx}`;
      smallEl.textContent = stepLabel;
    }
  }

  function resetMarketQuote(quoteEl) {
    if (!quoteEl?.classList.contains('is-scrubbing')) return;
    quoteEl.classList.remove('is-scrubbing');
    if (state.tuning?.privacy) return;
    const reading = quoteEl.querySelector('.quote-reading');
    const smallEl = reading?.querySelector('small');
    if (smallEl && reading?.dataset.defaultChg) {
      smallEl.textContent = reading.dataset.defaultChg;
    }
  }

  let lastScrubbedQuote = null;
  document.addEventListener('pointermove', (event) => {
    if (!document.body.matches('.mobile, .orbit-desktop')) return;
    // Weather chart live horizontal scrubbing
    const weatherSvg = event.target.closest?.('.bento-weather-svg');
    if (weatherSvg) {
      const wrap = weatherSvg.closest('.weather-chart-wrap');
      if (wrap) {
        const rect = weatherSvg.getBoundingClientRect();
        const ticks = wrap.querySelectorAll('.weather-tick').length;
        if (rect.width && ticks > 1) {
          const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
          applyWeatherScrub(wrap, Math.round(ratio * (ticks - 1)));
        }
      }
    }
    // Market sparkline live horizontal scrubbing
    const quoteEl = event.target.closest?.('.bento-quote-list .quote');
    if (quoteEl !== lastScrubbedQuote) {
      if (lastScrubbedQuote) resetMarketQuote(lastScrubbedQuote);
      lastScrubbedQuote = quoteEl || null;
    }
    if (quoteEl) scrubMarketQuote(quoteEl, event.clientX);

    // Subtle pointer-reactive specular glass rim sheen (desktop fine pointer + motion allowed)
    if (event.pointerType === 'mouse' && !prefersReducedMotion()) {
      const cardEl = event.target.closest?.('.bento-card');
      if (cardEl) {
        const rect = cardEl.getBoundingClientRect();
        cardEl.style.setProperty('--mx', `${(event.clientX - rect.left).toFixed(0)}px`);
        cardEl.style.setProperty('--my', `${(event.clientY - rect.top).toFixed(0)}px`);
      }
    }
  });

  document.addEventListener('pointerleave', () => {
    if (lastScrubbedQuote) {
      resetMarketQuote(lastScrubbedQuote);
      lastScrubbedQuote = null;
    }
  });

  document.addEventListener('click', (event) => {
    const tick = event.target.closest?.('.weather-tick[data-weather-idx]');
    if (!tick) return;
    const wrap = tick.closest('.weather-chart-wrap');
    if (wrap) applyWeatherScrub(wrap, Number(tick.dataset.weatherIdx));
  });

  document.addEventListener('focusin', (event) => {
    const tick = event.target.closest?.('.weather-tick[data-weather-idx]');
    if (!tick) return;
    const wrap = tick.closest('.weather-chart-wrap');
    if (wrap) applyWeatherScrub(wrap, Number(tick.dataset.weatherIdx));
  });

  document.addEventListener(
    'error',
    (event) => {
      if (event.target.matches?.('.art img,.orb-media img')) event.target.remove();
    },
    true,
  );
  window.phoneUI = {
    findStory: (id) => selected?.items.find((item) => item.id === id),
    getSelected: () => selected,
    getVisible: () => visible,
    render: renderOrbit,
    renderPreview,
    refresh: () => draw(),
    focus: focusOrbitWatch,
    back: orbitSheetBack,
    handle: handleOrbitAction,
    isBusy: () => sphereDragging,
    resetWorkspace: () => {
      globe?.dispose();
      geometry = null;
      orbitFocus = returnSheet = draft = selected = null;
      tickerPaused = false;
      visible = [];
    },
    dispose: () => {
      if (
        window.alphaOnboarding.accountPage() ||
        location.hash === '#welcome' ||
        location.hash.startsWith('#welcome?')
      ) {
        globe?.dispose();
        document.body.classList.remove('has-ticker');
        draft = null;
      }
    },
  };
})();
