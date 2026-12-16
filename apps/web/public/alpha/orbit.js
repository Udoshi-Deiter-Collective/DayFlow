(() => {
  const { changeLabel, desks, deskContents, deskExtras, resetDeskSource, sourceStatus } =
    window.alphaBriefing;
  let orbitFocus, returnSheet, draft, reading, returnPosition;
  let visible = [];
  let selected;
  let quietEssentialCount = 0;
  let sphereDragging = false;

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
    if (act === 'city' && reading && ['local', 'weather'].includes(reading.w.desk)) reading = null;
    if (act === 'restore') draft = reading = null;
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
      case 'menu': {
        const privacyOn = Boolean(window.alphaTuning?.get?.().privacy);
        modal(
          'WidgetHub',
          '<fieldset class="appearance"><legend>Appearance</legend>' +
            Object.entries(window.orbitAppearance.modes)
              .map(
                ([mode, label]) =>
                  `<button type="button" data-action="appearance:${mode}" aria-pressed="${document.documentElement.dataset.appearance === mode}">${label}</button>`,
              )
              .join('') +
            '</fieldset>' +
            [
              ['tune', 'Tune board'],
              ['privacy', privacyOn ? 'Privacy curtain: On (P)' : 'Privacy curtain: Off (P)'],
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
              ? `<div class="between watch-summary"><small>${esc(desks[w.desk][3])}</small>${button('edit:' + id, I('settings-2') + 'Edit watch', 'text')}</div>${deskContents(w, stories, true)}`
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
    if (window.alphaTuning?.get?.().essentialOnly && entries.length > 2) {
      const essential = entries.filter(
        (e) => e.w.id === 'weather' || e.w.id === 'local' || e.urgent || e.w.id === orbitFocus,
      );
      const kept = essential.length >= 2 ? essential : entries.slice(0, 2);
      quietEssentialCount = Math.max(0, entries.length - kept.length);
      return kept;
    }
    quietEssentialCount = 0;
    return entries;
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
          : '54°F · Sample'
        : w.desk === 'fintech' && btc
          ? masked
            ? 'Fintech · ••••'
            : sourceStatus('market', 'BTC / USD') + ' ' + btc[1].toLocaleString('en-US')
          : story?.origin === 'Sample'
            ? w.desk === 'local'
              ? cities[briefing.city][0]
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
  const identity = (w) => colors.get(w.desk || w.kind) || palette.local;

  let globe;
  // Reuse the unit vectors across refreshes, reading mode and changes of orientation.
  let geometry;
  function coordinates(nodes, preview = false) {
    const ids = nodes.map((node) => node.w.id).join(',');
    if (geometry?.ids === ids) return geometry;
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
    const axes = [
      [1, 0, 0],
      [0, 0.84, 0.5426],
      [0, -0.5426, 0.84],
    ];
    if (preview) return { ids, points, axes };
    geometry = { ids, points, axes };
    return geometry;
  }

  function spinSphere(nodes, focus, preview = false) {
    const sphere = preview ? $('#orbit-preview .globe') : $('#sphere');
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
    const { points, axes } = preview
      ? structuredClone(coordinates(nodes, true))
      : coordinates(nodes);
    const vectors = [...points, ...axes];
    canvas.width = canvas.height = 1200;
    ctx.scale(3, 3);
    let frame = 0,
      drag = null,
      index = -1,
      stopClick = false;
    const rotate = ([u, v, w], angle) => {
      const s = sin(angle),
        c = cos(angle);
      for (const p of vectors) {
        const [x, y, z] = p,
          t = (1 - c) * (u * x + v * y + w * z);
        p[0] = x * c + (v * z - w * y) * s + u * t;
        p[1] = y * c + (w * x - u * z) * s + v * t;
        p[2] = z * c + (u * y - v * x) * s + w * t;
      }
    };

    const screen = ([x, y, z]) => {
      const r = 148 / (1 - 0.26 * z);
      return [200 + r * x, 200 + r * y, z];
    };
    const closest = () => points.reduce((best, p, i) => (p[2] > points[best][2] ? i : best), 0);
    // A stippled surface turns with the mesh. Points bunch at the limb in perspective.
    const dots = [];
    for (let row = 1; row < 60; row++) {
      const t = (row * tau) / 120;
      const count = Math.round(120 * sin(t));
      for (let i = 0; i < count; i++) {
        const a = (i * tau) / count;
        dots.push([sin(t) * cos(a), cos(t), sin(t) * sin(a)]);
      }
    }
    function surface() {
      const [u, v, w] = axes;
      ctx.fillStyle = palette.globe;
      ctx.beginPath();
      ctx.arc(200, 200, 153.3, 0, tau);
      ctx.fill();
      ctx.fillStyle = palette.dots;
      ctx.beginPath();
      for (const [x, y, z] of dots) {
        const d = x * u[2] + y * v[2] + z * w[2];
        if (d < 0.26) continue;
        const r = 148 / (1 - 0.26 * d);
        const px = 200 + r * (x * u[0] + y * v[0] + z * w[0]);
        const py = 200 + r * (x * u[1] + y * v[1] + z * w[1]);
        ctx.rect(px, py, 0.95, 0.95);
      }
      ctx.fill();
    }
    function trace(path, front) {
      ctx.beginPath();
      let drawing = false;
      for (let i = 0; i <= 96; i++) {
        const [x, y, z] = screen(path((i * tau) / 96));
        if (z >= 0 !== front) {
          drawing = false;
          continue;
        }
        if (drawing) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
        drawing = true;
      }
      ctx.stroke();
    }
    function paint() {
      ctx.clearRect(0, 0, 400, 400);
      surface();
      ctx.strokeStyle = palette.near;
      ctx.lineWidth = 0.65;
      ctx.beginPath();
      ctx.arc(200, 200, 153.3, 0, tau);
      ctx.stroke();
      for (let j = 0; j < 120; j++) {
        const a = (tau * j) / 120;
        ctx.beginPath();
        ctx.moveTo(200 + 165 * sin(a), 200 + 165 * cos(a));
        const r = j % 10 ? 167 : 172;
        ctx.lineTo(200 + r * sin(a), 200 + r * cos(a));
        ctx.stroke();
      }
      const [east, north, depth] = axes;
      for (const front of [false, true]) {
        ctx.strokeStyle = front ? palette.near : palette.far;
        ctx.lineWidth = front ? 0.48 : 0.4;
        for (let j = 0; j < 6; j++) {
          const a = (j * tau) / 12;
          const meridian = east.map((v, k) => v * cos(a) + depth[k] * sin(a));
          trace((t) => meridian.map((v, k) => v * cos(t) + north[k] * sin(t)), front);
        }
        for (const lat of [-0.8, -0.4, 0, 0.4, 0.8]) {
          const r = Math.sqrt(1 - lat * lat);
          ctx.strokeStyle = front ? (lat ? palette.near : palette.equator) : palette.far;
          ctx.lineWidth = front && !lat ? 1.3 : 0.5;
          trace(
            (t) => east.map((v, k) => r * (v * cos(t) + depth[k] * sin(t)) + lat * north[k]),
            front,
          );
        }
      }
      // Each segment corresponds to one stop in the previous / next sequence.
      const step = tau / nodes.length;
      for (let j = 0; j < nodes.length; j++) {
        const a = step * j - tau / 4;
        ctx.lineWidth = j === index ? 5 : 1.7;
        ctx.strokeStyle = identity(nodes[j].w);
        ctx.beginPath();
        ctx.arc(200, 200, 184, a - step * 0.46, a + step * 0.46);
        ctx.stroke();
      }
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
          (z > 0.85 ? 68 + 300 * (z - 0.85) : 50 + 22 * z) *
          Math.min(1, Math.sqrt(15 / points.length));
        const occluded = occupied.some(
          (other) => Math.hypot(x - other.x, y - other.y) < (size + other.size) * 0.47,
        );
        if (!occluded) occupied.push({ x, y, size });
        el.style.transform = `translate(${x - 50}px,${y - 50}px) scale(${size / 100})`;
        el.style.zIndex = String(Math.round(100 + z * 95));
        el.classList.toggle('rear', z < -0.1);
        el.classList.toggle('front', i === index);
        el.classList.toggle('occluded', occluded);
        el.tabIndex = occluded || preview ? -1 : 0;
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
    if (preview) return;
    function settle() {
      const target = closest();
      if (target === index) snap(target);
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
      if (stopClick && e.detail) {
        e.stopPropagation();
        stopClick = false;
      }
    };

    return {
      snap,
      focused: () => nodes[index].w.id,
      ids: nodes.map((node) => node.w.id).join(','),
      dispose() {
        sphereDragging = false;
        cancelAnimationFrame(frame);
      },
    };
  }

  function nodeFace(entry) {
    const { w, story } = entry;
    const photo = story?.image && httpsUrl(story.image);
    const symbol = deskIcon(kinds[w.kind][0]);
    const metric = w.desk === 'weather' && briefing.weather ? esc(fact(entry)) : symbol;
    const caption =
      w.desk === 'weather' &&
      briefing.weather &&
      Number.isFinite(briefing.weather.current.apparent_temperature)
        ? 'Feels ' + Math.round(briefing.weather.current.apparent_temperature) + '°'
        : fact(entry);
    return `<span class="orb-media">${metric}${photo ? `<img draggable="false" alt="" referrerpolicy="no-referrer" src="${esc(photo)}">` : ''}</span>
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
      headline = headline.replace(/\d+:\d+\s*[AP]M|−?\d+°F/, '<strong>$&</strong>');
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
      ${deskExtras(w)}</article>
      <aside><h2>${esc(w.name)}</h2>${related.map(deskItem).join('')}
      ${button('phone:' + w.id, 'All updates (' + items.length + ') ' + I('arrow-right'), 'text')}
      ${button('edit:' + w.id, 'Edit watch', 'text')}</aside></div></section>`;
  }

  function overview() {
    if (!state.w.length) return '<h1>Start your orbit</h1>' + button('new', 'New watch', 'primary');
    if (!selected)
      return (
        '<h1>Choose your first interest</h1>' + button('choose', 'Choose interests', 'primary')
      );
    return `<section class="composition">
      <aside class="interest-list" aria-label="Interest headlines">${headlines()}</aside>
      <div class="instrument">${diagram(visible, selected)}
        <div class="transport">${button('turn:-1', I('arrow-left') + 'Previous')}${button('index', 'All interests · ' + visible.length, 'text')}${button('turn:1', 'Next' + I('arrow-right'))}</div>
        <div id="horizon">${horizon()}</div>
      </div>
      <article class="lead" aria-live="polite">${inspector()}</article>
    </section>`;
  }

  function horizon() {
    const weather = briefing.weather;
    if (!weather?.hourly || !visible.some((entry) => entry.w.desk === 'weather' && entry.story))
      return '';
    const { current, hourly, timezone } = weather;
    const first = hourly.time.findIndex((t) => t >= current.time);
    if (first < 0) return '';
    const times = hourly.time.slice(first, first + 6);
    const formatter = new Intl.DateTimeFormat('en-US', { timeZone: timezone, hour: 'numeric' });
    const columns = times
      .map((time, index) => {
        const temp = hourly.temperature_2m[first + index];
        const rain = hourly.precipitation_probability[first + index];
        return `<span><small>${formatter.format(time * 1000)}</small><strong>${Number.isFinite(temp) ? Math.round(temp) + '°' : '—'}</strong><i class="rain-bar" aria-hidden="true" style="--chance:${Number.isFinite(rain) ? Math.max(0, Math.min(100, rain)) : 0}%"></i><small>${Number.isFinite(rain) ? rain + '%' : '—'}</small></span>`;
      })
      .join('');
    return button(
      'jump:weather',
      `<span><small>${esc(sourceStatus('weather', 'Forecast'))}</small><strong>${Number.isFinite(current.temperature_2m) ? Math.round(current.temperature_2m) : ''}°F</strong><small>Rain</small></span>${columns}`,
      'horizon',
    );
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
      ${w.desk === 'weather' || w.desk === 'fintech' ? deskExtras(w) : ''}
      ${related.length ? `<div class="related">${related.map(deskItem).join('')}</div>` : ''}
      ${items.length ? button('phone:' + w.id, 'All ' + items.length + ' updates ' + I('arrow-right'), 'text') : ''}`;
  }

  function marketStrip() {
    const tuning = window.alphaTuning?.get?.();
    if (tuning?.essentialOnly) return '';
    if (tuning?.privacy)
      return button(
        'privacy',
        I('eye-off') + 'Markets · ••••',
        'rates',
        'Market prices masked while Privacy Curtain is active — click to show',
      );
    const snapshot = briefing.market;
    if (!snapshot)
      return button('phone:markets', I('chart-no-axes-combined') + 'Markets · Sample', 'rates');
    const status = sourceStatus('market', 'Coinbase');
    const prices = snapshot.quotes
      .map(
        ([asset, price, delta]) =>
          `<span>${asset} <b>${price.toLocaleString('en-US', { style: 'currency', currency: 'USD' })}</b> ${changeLabel(delta)}</span>`,
      )
      .join('');
    return button(
      'phone:markets',
      prices + '<small>24h · ' + esc(status) + '</small>',
      status.startsWith('Stale') ? 'rates outdated' : 'rates',
    );
  }

  function updateOverview(main, animate) {
    const ids = visible.map((entry) => entry.w.id).join(',');
    if (!$('#sphere') || ids !== globe?.ids || !selected) {
      globe?.dispose();
      main.innerHTML = overview();
      globe = selected ? spinSphere(visible, selected) : null;
      return;
    }
    $('#horizon').innerHTML = horizon();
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
      weekday: 'long',
      month: 'long',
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
            `Essential only (${quietEssentialCount} quiet) · Restore`,
            'context-pill',
          )
        : '',
      mutedCount
        ? button('tune', `${mutedCount} muted (24h)`, 'context-pill', 'Manage muted topics')
        : '',
    ]
      .filter(Boolean)
      .join('');
    if (bar)
      bar.innerHTML = `<time>${date}</time>${button('cityPicker', esc(cities[briefing.city][0]) + I('chevron-right'))}
      ${weather?.story && briefing.weather ? button('jump:weather', esc(title(weather.story)) + (storyLabel(weather.story).startsWith('Stale') ? ' · Stale' : '')) : ''}
      ${marketStrip()}${statusPills}${refreshControl()}`;
    if (barAction)
      bar.querySelector(`[data-action="${CSS.escape(barAction)}"]`)?.focus({ preventScroll: true });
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
    if (!state.w.length) return editor();
    if (draft) return;
    globe?.dispose();
    sheet.close();
    draft = new Set(state.w.filter((w) => !w.paused).map((w) => w.id));
    $('#board').innerHTML = `<section class="preferences">
      <form id="interests"><h1>Choose interests</h1>
      <label for="find-interest">Search interests</label><input id="find-interest" type="search">
      <div id="choices">${state.w.map((w) => `<label><input type="checkbox" value="${esc(w.id)}" ${draft.has(w.id) ? 'checked' : ''}>${esc(w.name)}</label>`).join('')}</div>
      <output aria-live="polite"></output>
      <div class="actions"><button class="primary">Apply interests</button>${button('cancel-choices', 'Cancel', 'text')}</div></form>
      <div id="orbit-preview"></div></section>`;
    const form = $('#interests');
    let previewId = orbitFocus;
    const preview = () => {
      form.querySelector('output').textContent = draft.size + ' selected';
      form.querySelector('.primary').disabled = !draft.size;
      const entries = [
        ...visible.filter((entry) => draft.has(entry.w.id)),
        ...state.w.filter((w) => w.paused && draft.has(w.id)).map((w) => ({ w, items: [] })),
      ];
      const focus = entries.find((entry) => entry.w.id === previewId) || entries[0];
      $('#orbit-preview').innerHTML = diagram(entries, focus, true);
      if (focus) spinSphere(entries, focus, true);
    };
    form.oninput = ({ target }) => {
      if (target.type === 'search') {
        for (const row of form.querySelectorAll('#choices label'))
          row.hidden = !row.textContent.toLowerCase().includes(target.value.trim().toLowerCase());
        return;
      }
      if (target.checked) {
        draft.add(target.value);
        previewId = target.value;
      } else draft.delete(target.value);
      preview();
    };
    form.onsubmit = (event) => {
      event.preventDefault();
      if (!draft.size) return;
      for (const w of state.w) w.paused = !draft.has(w.id);
      if (draft.has(previewId)) orbitFocus = previewId;
      persist();
      reading = null;
      closeEditor();
    };
    preview();
    $('#find-interest').focus();
  }

  function closeEditor() {
    draft = null;
    draw();
    $('#top [data-action="choose"]').focus();
  }

  function renderOrbit() {
    if (draft && $('#interests')) return;
    if (!$('#interests')) draft = null;
    $('#top').innerHTML = `<div class="mast">
      ${button('home', '<span class="sigil"></span>WidgetHub', 'brand')}
      <div class="utility">${icon('search', 'search', 'Search')}${button('phone:Saved', I('bookmark') + '<span>Saved</span>', '', 'Saved')}
      ${button('tune', I('sliders-horizontal') + '<span>Tune</span>', 'tune-trigger', 'Tune board')}
      ${button('choose', 'Choose interests', 'text')}${icon('menu', 'layers', 'Menu')}</div></div>
      <div id="context"></div>`;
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
    refresh: () => draw(),
    focus: focusOrbitWatch,
    back: orbitSheetBack,
    handle: handleOrbitAction,
    isBusy: () => sphereDragging,
    dispose: () => {
      if (location.hash === '#board') {
        globe?.dispose();
        reading = null;
        draft = null;
      }
    },
  };
})();
