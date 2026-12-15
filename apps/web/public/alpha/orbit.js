// The phone and desktop surfaces share the same in-memory model and action handlers.
let disposeOrbit = () => {},
  orbitFocus = '0',
  orbitApi,
  returnSheet;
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
function handleOrbitAction(act, id) {
  if (act === 'orbit') {
    location.hash = 'mobile';
    return true;
  }
  if (!document.body.classList.contains('mobile')) return false;
  if (act === 'desktop') {
    location.hash = 'board';
    return true;
  }
  if (act === 'Board' || act === 'Watches' || act === 'Saved') {
    sheet.close();
    if (act !== 'Board') handleOrbitAction('phone', act);
    return true;
  }
  if (act === 'turn') {
    orbitApi.step(Number(id));
    return true;
  }
  if (act === 'focus') {
    orbitApi.select(Number(id));
    return true;
  }
  if (act === 'phone') {
    const entries = updates().filter(active);
    const bookmarks = updates().filter(saved);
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
          bookmarks.map(card).join('') || '<p>Use the bookmark on an update to save it here.</p>',
        );
        break;
      case 'markets':
        modal(
          'Market snapshot',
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
        const stories = forWatch(w).filter(active);
        modal(
          w.name,
          `<div class="between watch-summary"><small>${w.paused ? 'Paused' : esc(w.mode) + ' · ' + stories.length + (stories.length === 1 ? ' update' : ' updates')}</small>${button('edit:' + id, I('settings-2') + 'Edit watch', 'text')}</div>${stories.map(card).join('') || '<p>No matching updates right now.</p>'}`,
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
    persist();
    render();
    return handleOrbitAction('phone', 'Saved');
  }
  if (!['save', 'bookmark'].includes(act)) delete sheet.dataset.parent;
  return false;
}

function renderOrbit(all, count, checked) {
  const shortcuts = [
    ['alerts', 'Alerts', 'bell', `${used()} of ${state.limit} alerts used today`],
    ['digest', 'Daily brief', 'newspaper', `${count} updates in your brief`],
    [
      'phone:markets',
      'Markets',
      'chart-no-axes-combined',
      'ETH, SOL, Treasury yields and event contracts',
    ],
    ['filtered', 'Filtered', 'eye-off', `${checked - all.length} items filtered out`],
    ['phone:Saved', 'Saved', 'bookmark', `${state.saved.length} bookmarked updates`],
    [
      'phone:budget',
      'Budget',
      'sliders-horizontal',
      state.quiet ? 'Quiet hours are on' : 'Quiet hours are off',
    ],
    ['phone:all', 'Updates', 'layers', 'See every matching update'],
    ['phone:Watches', 'Watches', 'radio', 'Edit your watches'],
    ['new', 'New watch', 'plus', 'Add an interest'],
    ['settings', 'Settings', 'settings-2', 'Set your daily limit'],
    ['search', 'Search', 'search', 'Find a watch or update'],
    ['profile', 'Profile', 'eye', 'Ashok · Demo profile'],
  ].map(([action, name, symbol, note]) => ({ id: action, action, name, symbol, note }));
  const nodes = state.w.map((w) => {
    const items = all.filter((x) => (x.parent ?? x.id) === w.id);
    const alert = items.find(delivered);
    return {
      id: w.id,
      action: 'phone:' + w.id,
      name: w.name,
      image: pic(w),
      symbol: kinds[w.kind][0],
      count: items.length,
      alert: !!alert,
      paused: w.paused,
      story: alert || items[0],
      note: w.paused ? 'Watch paused' : 'No matching updates',
    };
  });
  const interests = nodes.length;
  nodes.push(...shortcuts.slice(0, Math.max(0, 12 - nodes.length)));
  $('#top').innerHTML =
    button(
      'desktop',
      '<span class="mark"><i></i><i></i><i></i></span>WidgetHub',
      'brand',
      'WidgetHub · Open board',
    ) +
    `<div class="tools"><span class="demo">Demo data</span>${icon('search', 'search', 'Search') + icon('alerts', 'bell', 'Alert history', state.history.length && !state.seen ? 'dot' : '') + button('profile', '<span></span>', 'avatar', 'Ashok · Demo profile')}</div>`;
  const stat = (action, n, label) => button(action, `<b>${n}</b> ${label}`);
  $('#board').innerHTML =
    `<div class="orbit-title between"><h1>Ashok’s orbit</h1>${button('new', I('plus') + 'New watch', 'primary')}</div>
 <div class="orbit-stats">${stat('phone:Watches', interests, 'watches') + stat('digest', count, 'in brief') + stat('alerts', used(), used() === 1 ? 'alert' : 'alerts') + stat('filtered', checked - all.length, 'filtered')}</div>
 <div class="stage-box"><div id="sphere" role="group" aria-label="Interests and shortcuts. Drag or use arrow keys to rotate."><div class="world"><canvas aria-hidden="true"></canvas>${nodes.map((n, i) => button('focus:' + i, `<span class="orb-face">${n.image ? `<img src="${n.image}" alt="" draggable="false">` : I(n.symbol)}<span>${esc(n.name)}</span></span>${n.image ? `<b>${n.paused ? I('pause') : n.count}</b><span class="assist">${n.paused ? 'Paused' : n.alert ? 'updates, alert delivered' : 'updates'}</span>` : ''}`, 'orb ' + (n.image ? 'topic' : 'shortcut') + (n.alert ? ' ringing' : ''), n.image ? '' : n.name)).join('')}</div></div></div>
 <div class="rotate-tip">${icon('turn:-1', 'arrow-left', 'Previous watch')}<span>Drag to rotate · Tap to explore</span>${icon('turn:1', 'arrow-right', 'Next watch')}</div>
 <div id="glance" aria-live="polite"></div>
 <nav class="dock" aria-label="Mobile navigation">${[
   ['desktop', 'layout-grid', 'Board'],
   ['digest', 'newspaper', 'Brief'],
   ['phone:Watches', 'radio', 'Watches'],
   ['phone:markets', 'chart-no-axes-combined', 'Markets'],
   ['phone:Saved', 'bookmark', 'Saved'],
 ]
   .map(([a, i, t]) => button(a, I(i) + t))
   .join('')}</nav>`;
  const show = (n) => {
    orbitFocus = n.id;
    const s = n.story;
    $('#glance').innerHTML =
      `<div class="between">${button(n.action, I(n.symbol) + esc(n.name) + (n.image ? ' · ' + n.count : ''), 'topic-name')}${n.alert ? '<span class="tag hot">Alerted</span>' : n.image ? icon('edit:' + n.id, 'settings-2', 'Edit watch') : ''}</div>
 ${button(s ? 'read:' + s.id : n.action, `<span>${esc(s ? title(s) : n.note)}</span>${I('chevron-right')}`, 'story-link')}
 <div class="between"><small>${s ? esc(s.source) + ' · ' + (s.age ?? (solana(s) ? '3h ago' : s.original ? kinds[s.kind][1] : 'Sample')) : 'WidgetHub'}</small>${button(n.action, n.image ? 'View watch' : 'Open', 'text')}</div>`;
  };
  orbitApi = spinSphere(nodes, show, interests);
}

// Unit vectors rotate in model space. Perspective and depth sorting are applied
// only at projection, so labels stay upright and sharp at any pixel density.
function spinSphere(nodes, show, interests) {
  const sphere = $('#sphere'),
    elements = [...sphere.querySelectorAll('.orb')],
    canvas = sphere.querySelector('canvas'),
    ctx = canvas.getContext('2d');
  const tau = Math.PI * 2,
    sin = Math.sin,
    cos = Math.cos;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const points = nodes.map((_, i) => {
    if (!i) return [0, 0, 1];
    if (i === nodes.length - 1) return [0, 0, -1];
    // Two staggered pentagons form an icosahedron around the starting watch.
    // Larger collections distribute points using the golden angle.
    const z =
      nodes.length === 12 ? (i < 6 ? 1 : -1) / Math.sqrt(5) : 1 - (2 * i) / (nodes.length - 1);
    const a = nodes.length === 12 ? ((i - 1 + (i > 5 ? 0.5 : 0)) * tau) / 5 : i * 2.39996323;
    const r = Math.sqrt(1 - z * z);
    return [r * sin(a), -r * cos(a), z];
  });
  const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  const links = [];
  for (const [i, p] of points.entries())
    for (let j = 0; j < i; j++) if (dot(p, points[j]) > 1 - 7 / nodes.length) links.push([i, j]);
  let frame = 0,
    drag = null,
    index = -1,
    stopClick = false;
  const rotate = ([u, v, w], angle) => {
    const s = sin(angle),
      c = cos(angle);
    for (const p of points) {
      const [x, y, z] = p,
        t = (1 - c) * (u * x + v * y + w * z);
      p[0] = x * c + (v * z - w * y) * s + u * t;
      p[1] = y * c + (w * x - u * z) * s + v * t;
      p[2] = z * c + (u * y - v * x) * s + w * t;
    }
  };
  const screen = ([x, y, z]) => {
    const r = 142 / (1 - 0.29 * z);
    return [200 + r * x, 200 + r * y, z];
  };
  const closest = () => points.reduce((best, p, i) => (p[2] > points[best][2] ? i : best), 0);
  function paint() {
    const xy = points.map(screen);
    ctx.clearRect(0, 0, 400, 400);
    // Minute marks around the rim keep the frame of reference still during a spin.
    for (let j = 0; j < 120; j++) {
      const a = (tau * j) / 120,
        r = j % 10 === 0 ? 177 : 181;
      ctx.beginPath();
      ctx.moveTo(200 + r * sin(a), 200 + r * cos(a));
      ctx.lineTo(200 + 184 * sin(a), 200 + 184 * cos(a));
      ctx.strokeStyle = j % 10 === 0 ? '#ffda805e' : '#ffe4a331';
      ctx.stroke();
    }
    for (const [i, j] of links) {
      const a = points[i],
        b = points[j],
        depth = (a[2] + b[2]) / 2;
      ctx.beginPath();
      for (let k = 0; k <= 10; k++) {
        const p = a.map((x, d) => x + ((b[d] - x) * k) / 10),
          length = Math.hypot(...p);
        const [x, y] = screen(p.map((n) => n / length));
        ctx.lineTo(x, y);
      }
      ctx.strokeStyle = `rgba(232,209,154,${0.24 + depth * 0.21})`;
      ctx.lineWidth = 0.92;
      ctx.stroke();
    }
    const factor = Math.min(1, Math.sqrt(12 / nodes.length));
    for (const [i, el] of elements.entries()) {
      const [x, y, z] = xy[i],
        size = (nodes[i].image ? 76 + z * 32 : 57 + z * 26) * factor;
      el.style.transform = `translate(${x - 55}px,${y - 55}px) scale(${size / 110})`;
      el.style.zIndex = String(Math.round(100 + z * 95));
      el.style.opacity = String(Math.min(1, 0.82 + z * 0.36));
      el.classList.toggle('front', z > 0.94);
      el.tabIndex = z < -0.85 ? -1 : 0;
    }
  }
  function snap(i, immediate = false) {
    cancelAnimationFrame(frame);
    index = i;
    show(nodes[i]);
    const [x, y, z] = points[i],
      r = Math.hypot(x, y),
      axis = r > 0.00001 ? [y / r, -x / r, 0] : [0, 1, 0];
    const angle = Math.atan2(r, z),
      start = performance.now();
    let previous = 0;
    function move(now) {
      const t = immediate || reduce.matches ? 1 : Math.min(1, (now - start) / 390);
      const eased = 1 - (1 - t) ** 3;
      rotate(axis, angle * (eased - previous));
      previous = eased;
      paint();
      if (t < 1) frame = requestAnimationFrame(move);
    }
    move(start);
  }
  function step(n) {
    const length = interests || nodes.length;
    snap(index >= length ? (n > 0 ? 0 : length - 1) : (index + n + length) % length);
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
    if (!stopClick && e.type !== 'pointercancel') {
      if (!e.target.closest('button')) snap(closest());
      return;
    }
    const speed = Math.hypot(vx, vy);
    if (e.type === 'pointercancel' || reduce.matches || e.timeStamp - time > 85 || speed < 0.15) {
      snap(closest());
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
      else snap(closest());
    }
    frame = requestAnimationFrame(coast);
  };
  sphere.onclick = (e) => {
    if (stopClick && e.detail) {
      e.stopPropagation();
      stopClick = false;
    }
  };
  sphere.onkeydown = (e) => {
    if (['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault();
      step(['ArrowLeft', 'ArrowUp'].includes(e.key) ? -1 : 1);
      elements[index].focus({ preventScroll: true });
    }
  };
  const size = () => {
    sphere.style.setProperty('--unit', sphere.clientWidth / 400);
  };
  const observer = new ResizeObserver(size);
  observer.observe(sphere);
  size();
  canvas.width = canvas.height = 1000;
  ctx.scale(2.5, 2.5);
  snap(
    Math.max(
      0,
      nodes.findIndex((n) => n.id === orbitFocus),
    ),
    true,
  );
  disposeOrbit = () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
  };
  return {
    step,
    select(i) {
      if (i === index || !nodes[i].image) {
        snap(i, true);
        runAction(nodes[i].action);
      } else snap(i);
    },
  };
}

window.phoneUI = {
  render: renderOrbit,
  dispose: () => disposeOrbit(),
  focus: focusOrbitWatch,
  back: orbitSheetBack,
  handle: handleOrbitAction,
};
