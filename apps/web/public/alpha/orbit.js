(() => {
  const {
    changeLabel,
    desks,
    deskContents,
    deskExtras,
    effectiveUnits,
    resetDeskSource,
    sourceStatus,
  } = window.alphaBriefing;
  let orbitFocus, returnSheet, draft, reading, returnPosition;
  let visible = [];
  let selected;
  let quietEssentialCount = 0;
  let sphereDragging = false;
  let tickerPaused = false;

  function focusOrbitWatch(id) {
    reading = null;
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
  function handleOrbitAction(act, id, control) {
    if (act === 'orbit') {
      location.hash = document.documentElement.hasAttribute('data-mobile') ? 'mobile' : 'orbit';
      return true;
    }
    if (!document.body.matches('.mobile, .orbit-desktop')) return false;
    if (
      ['city', 'pick-locale', 'recent-locale', 'units'].includes(act) &&
      reading &&
      ['local', 'weather'].includes(reading.w.desk)
    )
      reading = null;
    if (act === 'restore') draft = reading = null;
    if (act === 'satellites' && draft) {
      sheet.close();
      $('#interests [data-tab="1"]').click();
      return true;
    }
    if (act === 'new' && draft) closeEditor();
    if (act === 'desktop') {
      globe?.dispose();
      reading = draft = null;
      location.hash = 'board';
      return true;
    }
    if (act === 'Board' || act === 'Watches' || act === 'Saved') {
      sheet.close();
      if (act !== 'Board') handleOrbitAction('phone', act);
      return true;
    }
    switch (act) {
      case 'home':
        reading = draft = null;
        draw();
        return true;
      case 'scenario':
        if (window.alphaScenarios?.toggleScenario?.(id)) {
          if (draft) closeEditor();
          reading = null;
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
      case 'explore':
        if (selected) {
          returnPosition = {
            y: window.scrollY,
            list: $('.interest-list').scrollTop,
            horizontal: $('.interest-list').scrollLeft,
            panel: $('.lead').scrollTop,
          };
          reading = selected;
          draw();
          window.scrollTo(0, 0);
          $('#return').focus({ preventScroll: true });
        }
        return true;
      case 'return':
        reading = null;
        draw();
        $('.interest-list').scrollTop = returnPosition.list;
        $('.interest-list').scrollLeft = returnPosition.horizontal;
        $('.lead').scrollTop = returnPosition.panel;
        window.scrollTo(0, returnPosition.y);
        $('.explore')?.focus({ preventScroll: true });
        return true;
      case 'complete-watch':
        if (state.w.some((w) => w.id === id && w.expires)) {
          state.w = state.w.filter((w) => w.id !== id);
          persist();
          reading = null;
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
    reading = null;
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
  // Reuse the unit vectors across refreshes, reading mode and changes of orientation.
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
        el.style.transform = `translate(${x - 36}px,${y - 36}px) scale(${size / 100})`;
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
  function lead(entry, expanded = false) {
    const { w, story } = entry;
    if (!story)
      return `<h1>${esc(w.name)}</h1><p>No matching updates.</p>${button('edit:' + w.id, 'Edit watch', 'text')}`;
    const href = httpsUrl(story.link);
    let headline = esc(title(story));
    if (!expanded && (delivered(story) || w.desk === 'weather')) {
      headline = headline.replace(/\d+:\d+\s*[AP]M|−?\d+°[FC]/, '<strong>$&</strong>');
    }
    const depth = window.alphaTuning?.get?.().depth || 'brief';
    const bodyText = expanded || depth === 'deep' ? story.detail || summary(story) : summary(story);
    return `<h1>${headline}</h1>${byline(story)}
      <p>${esc(bodyText)}</p>
      <div class="lead-actions">
      ${
        expanded
          ? href
            ? `<a href="${esc(href)}" target="_blank" rel="noreferrer">Open at ${esc(story.source)} ↗</a>`
            : button('read:' + story.id, 'Details', 'text')
          : button('explore', 'Explore orbit' + I('arrow-right'), 'primary explore')
      }
      ${icon('save:' + story.id, 'bookmark', saved(story) ? 'Unsave' : 'Save', saved(story) ? 'saved' : '')}
      </div>`;
  }

  function spread(entry) {
    const { w, story, items } = entry;
    const sources = new Set([story?.source]);
    const others = items
      .slice(1)
      .filter((item) => {
        if (sources.has(item.source)) return false;
        sources.add(item.source);
        return true;
      })
      .slice(0, 3);
    const related = others.length ? others : items.slice(1, 4);
    return `<section class="spread">
      <button type="button" id="return" data-action="return">${I('arrow-left')} Back to orbit</button>
      <div class="reading-grid"><article>${story?.image ? artwork(entry) : ''}${lead(entry, true)}
      ${window.alphaCatalog.related(w)}${deskExtras(w)}</article>
      <aside><h2>${esc(w.name)}</h2>${related.map(deskItem).join('')}
      ${button('phone:' + w.id, 'All updates (' + items.length + ') ' + I('arrow-right'), 'text')}
      ${button('edit:' + w.id, 'Edit watch', 'text')}</aside></div></section>`;
  }

  function overview() {
    if (!state.w.length) return '<h1>Start your orbit</h1>' + button('new', 'New watch', 'primary');
    if (!selected && window.alphaScenarios && !window.alphaScenarios.isAll()) {
      const label = window.alphaScenarios.activeLabel();
      const firstId = window.alphaScenarios.activeList()[0] || 'personal';
      const meta = window.alphaScenarios.SCENARIOS.find((s) => s.id === firstId);
      return `<section class="scenario-empty">
        <h1>No orbits in ${esc(label)} yet</h1>
        <p>${esc(meta?.description || 'Choose which orbits and services appear in this scenario.')}</p>
        <div class="actions">
          ${button('scenarios:' + firstId, 'Configure ' + esc(label), 'primary')}
          ${button('scenario:all', 'Switch to ALL', 'soft')}
        </div>
      </section>`;
    }
    if (!selected)
      return (
        '<h1>Choose your first interest</h1>' + button('choose', 'Choose interests', 'primary')
      );
    return `<section class="composition">
      <aside class="interest-list" aria-label="Interest headlines">${headlines()}</aside>
      <div class="instrument">
        <div class="sat-stage">${diagram(visible, selected)}<satellite-links></satellite-links></div>
        <div class="transport">${button('turn:-1', I('arrow-left') + 'Previous')}${button('index', 'All interests · ' + visible.length, 'text')}${button('turn:1', 'Next' + I('arrow-right'))}</div>
      </div>
      <article class="lead" aria-live="polite">${inspector()}</article>
    </section>`;
  }

  function headlines() {
    return (
      `<div class="between"><h2>In orbit</h2>${button('digest', 'Daily brief ' + I('newspaper'))}</div>` +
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
        .join('')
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
    const ids = visible.map((entry) => entry.w.id).join(',');
    if (!$('#sphere') || ids !== globe?.ids || !selected) {
      globe?.dispose();
      main.innerHTML = overview();
      globe = selected ? spinSphere(visible, selected) : null;
      return;
    }
    const list = $('.interest-list');
    const scroll = list.scrollTop;
    const horizontal = list.scrollLeft;
    list.innerHTML = headlines();
    list.scrollTop = scroll;
    list.scrollLeft = horizontal;
    const inspectorPanel = $('.lead');
    const panelScroll = inspectorPanel.scrollTop;
    inspectorPanel.innerHTML = inspector();
    inspectorPanel.scrollTop = panelScroll;
    if (animate) inspectCurrent(list, inspectorPanel);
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
    if (reading && !visible.some((entry) => entry.w.id === reading.w.id)) reading = null;
    const date = new Date().toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    });
    const weather = visible.find((entry) => entry.w.id === 'weather');
    const bar = $('#context');
    const barAction =
      bar?.contains(document.activeElement) && document.activeElement.dataset.action;
    const tuning = window.alphaTuning?.get?.();
    const mutedCount = window.alphaTuning?.mutedIds?.().length || 0;
    const statusPills = [
      tuning?.essentialOnly
        ? button(
            'essential-restore',
            `Essential only (${quietEssentialCount}) · Restore`,
            'context-pill',
          )
        : '',
      mutedCount
        ? button('tune', `${mutedCount} muted`, 'context-pill', 'Manage muted topics')
        : '',
    ]
      .filter(Boolean)
      .join('');
    if (bar)
      bar.innerHTML = `<time class="context-date">${date}</time>${button('cityPicker', esc(briefing.locale.name) + I('chevron-right'), 'context-city')}
      ${weather?.story && briefing.weather ? button('jump:weather', esc(fact(weather)) + (storyLabel(weather.story).startsWith('Stale') ? ' · Stale' : ''), 'context-weather tabular') : ''}
      ${statusPills}${refreshControl()}`;
    if (barAction)
      bar.querySelector(`[data-action="${CSS.escape(barAction)}"]`)?.focus({ preventScroll: true });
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
    if (
      reading?.w.desk === 'weather' &&
      reading.story?.origin === 'Sample' &&
      selected?.story?.origin === 'Live'
    ) {
      reading = selected;
      main.innerHTML = spread(reading);
    }
    if (reading && main.querySelector('.spread')) {
      const line = main.querySelector('.reading-grid article .byline');
      if (line && reading.story) line.outerHTML = byline(reading.story);
      const save = main.querySelector('.lead-actions .icon');
      if (save && reading.story) {
        save.classList.toggle('saved', saved(reading.story));
        save.ariaLabel = saved(reading.story) ? 'Unsave' : 'Save';
      }
      return;
    }
    if (reading) {
      globe?.dispose();
      main.innerHTML = spread(reading);
    } else updateOverview(main, animate);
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
        reading = null;
        closeEditor();
      },
    });
  }

  function closeEditor() {
    draft = null;
    draw();
    $('#top [data-action="choose"]').focus();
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

  function renderOrbit() {
    if (draft && $('#interests')) return;
    if (!$('#interests')) draft = null;
    const acct = window.alphaOnboarding?.getAccount?.();
    const acctLabel = acct?.signedIn ? acct.displayName || 'Local' : 'Sign in';
    $('#top').innerHTML = `<div class="mast">
      <div class="mast-left">
        ${button('home', '<span class="brand-logo" aria-hidden="true"></span>DayFlow', 'brand')}
        <div id="context" class="mast-context"></div>
      </div>
      <div id="scenario-slot" class="mast-center">${window.alphaScenarios?.renderSwitcher?.() || ''}</div>
      <div class="utility">${icon('search', 'search', 'Search')}${button('phone:Saved', I('bookmark') + '<span>Saved</span>', '', 'Saved')}
      ${button('tune', I('sliders-horizontal') + '<span>Tune</span>', 'tune-trigger', 'Tune board')}
      ${button('welcome', I('badge-check') + '<span>' + esc(acct?.signedIn ? acctLabel : 'Setup') + '</span>', 'welcome-trigger', 'Account and setup')}
      ${window.alphaOnboarding.hasLiveSession() ? button('logout', 'Sign out', 'session-trigger') : button('login', 'Sign in', 'session-trigger')}
      ${button('choose', '<span>Choose</span> interests', 'text', 'Choose interests')}${icon('menu', 'layers', 'Menu')}</div></div>
      <div id="ticker-slot" class="ticker-slot" hidden></div>`;
    draw();
  }

  document.addEventListener('keydown', (event) => {
    if (sheet.open || !document.body.matches('.mobile, .orbit-desktop')) return;
    if (event.key === 'Escape') {
      if (draft) closeEditor();
      else if (reading) runAction('return');
      return;
    }
    if (draft || reading || event.altKey || event.ctrlKey || event.metaKey) return;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target?.tagName)) return;
    const keyLower = event.key.toLowerCase();
    if (keyLower === 't') {
      event.preventDefault();
      runAction('tune', $('#top [data-action="tune"]') || $('#top [data-action="menu"]'));
      return;
    }
    if (keyLower === 'p') {
      event.preventDefault();
      runAction('privacy');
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

  document.addEventListener(
    'error',
    (event) => {
      if (event.target.matches?.('.art img,.orb-media img')) event.target.remove();
    },
    true,
  );
  window.phoneUI = {
    findStory: (id) => reading?.items.find((item) => item.id === id),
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
      orbitFocus = returnSheet = draft = reading = returnPosition = selected = null;
      tickerPaused = false;
      visible = [];
    },
    dispose: () => {
      if (
        window.alphaOnboarding.accountPage() ||
        location.hash === '#board' ||
        location.hash === '#welcome' ||
        location.hash.startsWith('#welcome?')
      ) {
        globe?.dispose();
        document.body.classList.remove('has-ticker');
        reading = null;
        draft = null;
      }
    },
  };
})();
