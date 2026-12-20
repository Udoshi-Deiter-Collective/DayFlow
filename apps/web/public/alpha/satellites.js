window.alphaSatellites = (() => {
  const palette = window.orbitTokens;
  const key = 'df_alpha_satellites_v2';
  const presets = [
    [
      'X',
      'x.com/home',
      'currentColor',
      '<path d="M3 3h5.6L21 21h-5.6zM20 3L13 11M11 13L4 21" fill="none" stroke="currentColor" stroke-width="2"/>',
    ],
    [
      'Instagram',
      'www.instagram.com/',
      palette.culture,
      '<g fill="none" stroke="currentColor" stroke-width="2"><rect x="2.5" y="2.5" width="19" height="19" rx="5"/><circle cx="12" cy="12" r="4.5"/></g><circle cx="17.5" cy="6.5" r="1.3"/>',
    ],
    [
      'PayPal',
      'www.paypal.com/',
      palette.local,
      '<path d="M6 2h9q7 0 4 7-2 5-10 4l-1.5 6H3z"/><path opacity=".55" d="M11 7h6q7 0 4 6-1 5-8 5l-1 4H8z"/>',
    ],
    [
      'YouTube',
      'www.youtube.com/feed/subscriptions',
      palette.tech,
      '<path fill-rule="evenodd" d="M1 12Q1 5 5 5H19Q23 5 23 12T19 19H5Q1 19 1 12M10 8v8l6-4z"/>',
    ],
    [
      'Feedly',
      'feedly.com/',
      palette.world,
      '<path fill-rule="evenodd" d="M1 13L12 2l11 11-8 8H9zM6 13l2 2 4-4 4 4 2-2-6-6zM10 17l2 2 2-2-2-2z"/>',
    ],
    [
      'Facebook',
      'www.facebook.com/',
      palette.local,
      '<path d="M14 23v-9h3.5l.6-4H14V7q0-2 2-2h2V1h-3q-6 0-6 6v3H6v4h3v9z"/>',
    ],
    [
      'Venmo',
      'venmo.com/',
      palette.local,
      '<path d="M16 2h5c3 5-2 13-8 20H6L3 4l6-1 2 13c4-6 7-10 5-14"/>',
    ],
    [
      'Chase',
      'www.chase.com/',
      palette.local,
      '<path d="M9 2h8l5 5H9zM22 9v8l-5 5V9zM15 22H7l-5-5h13zM2 15V7l5-5v13z"/>',
    ],
    [
      'Coinbase',
      'www.coinbase.com/',
      palette.local,
      '<path fill-rule="evenodd" d="M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M8 8v8h8V8z"/>',
    ],
    [
      'LinkedIn',
      'www.linkedin.com/feed/',
      palette.local,
      '<circle cx="5" cy="5" r="2.3"/><path d="M3 9h4v12H3zM10 9h4v2c2-4 8-3 8 2v8h-4v-7q-2-4-4 0v7h-4z"/>',
    ],
    [
      'Reddit',
      'www.reddit.com/',
      palette.social,
      '<path fill-rule="evenodd" d="M2 14a10 7 0 1 1 20 0 10 7 0 1 1-20 0M7 13a1.4 1.4 0 1 0 2.8 0 1.4 1.4 0 1 0-2.8 0M14 13a1.4 1.4 0 1 0 2.8 0 1.4 1.4 0 1 0-2.8 0"/><path d="M12 9l2-6 5 1" fill="none" stroke="currentColor" stroke-width="2"/>',
    ],
    [
      'Substack',
      'substack.com/home',
      palette.social,
      '<path d="M3 2h18v3H3zm0 5h18v3H3zm0 5h18v10l-9-5-9 5z"/>',
    ],
  ].map(([name, path, color, svg]) => ({ name, url: `https://${path}`, color, svg }));
  const groups = {
    'Social & video': ['X', 'Instagram', 'Facebook', 'YouTube', 'LinkedIn'],
    'Banking & fintech': ['Venmo', 'Chase', 'PayPal', 'Coinbase'],
    Feeds: ['Feedly', 'Reddit', 'Substack'],
  };
  const defaults = Object.values(groups).flat();
  const limit = defaults.length + 8;
  const preset = (name) => presets.find((p) => p.name === name);
  // One destination may occur in several interests. Preserve distinct paths such as /jobs.
  const categories = [
    'AI & discovery',
    'Shopping',
    'Travel & local',
    'Entertainment',
    'Work & productivity',
    'Personal',
    'Health & fitness',
    'Education',
  ];
  function category(area) {
    if ([5, 6, 7].includes(area.id)) return categories[0];
    if ([8, 9, 10].includes(area.id)) return 'Social & video';
    if (area.id <= 4) return 'Feeds';
    if (area.group === 'Money' && area.id <= 15) return 'Banking & fintech';
    if (area.group === 'Shopping') return categories[1];
    if (area.group === 'Travel & local') return categories[2];
    if (area.group === 'Entertainment') return categories[3];
    if ([17, 46].includes(area.id)) return categories[4];
    if ([26, 27].includes(area.id)) return categories[6];
    if (area.id === 45) return categories[7];
    return categories[5];
  }
  const labels = {
    'amazon.com': 'Amazon',
    'amazon.com/gp/your-account/order-history': 'Amazon orders',
    'delta.com': 'Delta',
    'github.com': 'GitHub',
    'espn.com': 'ESPN',
    'spotify.com': 'Spotify',
    'zillow.com': 'Zillow',
    'ticketmaster.com': 'Ticketmaster',
    'linkedin.com/jobs': 'LinkedIn Jobs',
    'google.com/maps': 'Google Maps',
    'google.com/travel': 'Google Travel',
    'axios.com/local': 'Axios Local',
    'chatgpt.com': 'ChatGPT',
    'claude.ai': 'Claude',
    'gemini.google.com': 'Gemini',
    'perplexity.ai': 'Perplexity',
    'bsky.app': 'Bluesky',
    'tiktok.com': 'TikTok',
    'netflix.com': 'Netflix',
    'bbc.com': 'BBC',
    'cnn.com': 'CNN',
    'nytimes.com': 'NY Times',
    'nytimes.com/athletic': 'The Athletic',
    'weather.gov': 'NWS',
    'web.whatsapp.com': 'WhatsApp',
    'docs.google.com': 'Google Docs',
    'music.apple.com': 'Apple Music',
  };
  const directory = new Map();
  for (const area of window.orbitAreas)
    for (const [domain, role, ranked] of area.sites) {
      const match = presets.find(
        (site) => new URL(site.url).hostname.replace(/^www\./, '') === domain,
      );
      const site = match || {
        name: labels[domain] || domain,
        url: `https://${domain}`,
        category: category(area),
        domain,
      };
      const entry = directory.get(domain) || { site, areas: [] };
      entry.areas.push({ area, role, ranked });
      directory.set(domain, entry);
    }
  for (const site of presets) {
    const domain = new URL(site.url).hostname.replace(/^www\./, '');
    if (!directory.has(domain)) directory.set(domain, { site, areas: [] });
  }
  function store(selection) {
    const prev = links.slice();
    const encoded = selection.map((p) => (p.domain ? { domain: p.domain } : p.svg ? p.name : p));
    localStorage.setItem(window.alphaWorkspace.key(key), JSON.stringify(encoded));
    links = selection.slice();
    window.alphaScenarios?.onGlobalSatellitesChanged?.(prev, links);
    document.querySelector('.instrument satellite-links')?.render();
  }
  function picker(root, selection, update, initial = '') {
    root.innerHTML = `<div class="catalog-filters">
      <input type="search" aria-label="Search websites" placeholder="Search websites or interests">
      <select aria-label="Website interest"><option value="">All interests</option>${window.orbitAreas.map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join('')}</select>
      </div><div class="catalog-count" role="status"></div><div class="site-grid"></div>`;
    const filter = root.querySelector('select'),
      search = root.querySelector('input'),
      grid = root.querySelector('.site-grid');
    filter.value = initial;
    const results = () => {
      const query = search.value.trim().toLowerCase();
      const rows = [];
      const entries = filter.value
        ? window.orbitAreas[Number(filter.value) - 1].sites.map(([domain]) => [
            domain,
            directory.get(domain),
          ])
        : directory;
      for (const [domain, { site, areas }] of entries) {
        const area = filter.value
          ? areas.find((a) => String(a.area.id) === filter.value)
          : areas[0];
        if (filter.value && !area) continue;
        if (
          ![domain, site.name, site.category, ...areas.map((a) => a.area.name)]
            .join(' ')
            .toLowerCase()
            .includes(query)
        )
          continue;
        const label =
          { P: 'Private', F: 'Publisher', S: 'Shortcut', W: 'Watch candidate' }[area?.role] ||
          'Demo';
        rows.push(
          `<button type="button" data-domain="${esc(domain)}" title="${esc(domain)}"><i>${mark(site)}</i><span>${esc(site.name)}<small>${label} · ${esc(planeFor(site).name)}</small></span></button>`,
        );
      }
      grid.innerHTML = rows.join('');
      root.querySelector('.catalog-count').textContent =
        `${rows.length} destinations · ${selection.length} of ${limit} pinned`;
      sync();
    };
    function sync() {
      for (const btn of grid.querySelectorAll('button')) {
        const site = directory.get(btn.dataset.domain).site;
        const pinned = selection.some((link) => link.url === site.url);
        btn.setAttribute('aria-pressed', String(pinned));
        btn.disabled = !pinned && selection.length >= limit;
      }
    }
    grid.onclick = (e) => {
      const target = e.target.closest('button');
      if (!target) return;
      const site = directory.get(target.dataset.domain).site;
      const index = selection.findIndex((link) => link.url === site.url);
      if (index >= 0) selection.splice(index, 1);
      else if (selection.length < limit) selection.push(site);
      update();
      sync();
      root.querySelector('.catalog-count').textContent =
        `${grid.children.length} destinations · ${selection.length} of ${limit} pinned`;
    };
    search.oninput = filter.onchange = results;
    results();
    return results;
  }
  function custom(name, address) {
    try {
      const url = new URL(address);
      if (
        url.protocol === 'https:' &&
        !url.username &&
        !url.password &&
        name &&
        name.length <= 20 &&
        !presets.some((p) => p.name.toLowerCase() === name.toLowerCase())
      )
        return { name, url: url.href };
    } catch {}
    return null;
  }
  function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(window.alphaWorkspace.key(key)));
      if (saved === null) {
        // The first version could only pin eight sites. Carry over personal URLs.
        const prior = JSON.parse(
          localStorage.getItem(window.alphaWorkspace.key('df_alpha_satellites_v1')),
        );
        if (Array.isArray(prior)) {
          const result = defaults.map(preset);
          for (const item of prior.slice(0, 8)) {
            if (typeof item?.name !== 'string') continue;
            const link = custom(item.name, item.url);
            if (link && !result.some((site) => site.url === link.url)) result.push(link);
          }
          return result;
        }
      }
      if (Array.isArray(saved) && saved.length <= limit) {
        const links = saved.map((item) =>
          typeof item === 'string'
            ? preset(item)
            : item.domain
              ? directory.get(item.domain)?.site
              : custom(String(item.name || ''), item.url),
        );
        if (links.every(Boolean)) return links;
      }
    } catch {}
    return defaults.map(preset);
  }
  let links = load();
  const mark = (site) =>
    site.svg
      ? `<svg viewBox="0 0 24 24" aria-hidden="true">${site.svg}</svg>`
      : `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3.8 12h16.4M12 3.5a12 12 0 0 1 0 17M12 3.5a12 12 0 0 0 0 17" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>`;
  // Circular orbits in camera space. Positive z points toward the viewer.
  const tau = 2 * Math.PI;
  const planes = [
    {
      name: 'Social & video',
      angle: -16,
      tilt: 57,
      radius: 0.48,
      period: 86,
      phase: 10,
      color: palette.fintech,
    },
    {
      name: 'Banking & fintech',
      angle: 38,
      tilt: 53,
      radius: 0.51,
      period: 113,
      phase: 54,
      color: palette.world,
    },
    {
      name: 'Feeds',
      angle: -72,
      tilt: 55,
      radius: 0.47,
      period: 102,
      phase: 76,
      color: palette.weather,
    },
    ...categories.map((name, i) => ({
      name,
      angle: [-43, 62, 84, -31, 25, -58, 0, 50][i],
      tilt: 50 + i,
      radius: [0.46, 0.46, 0.46, 0.46, 0.49, 0.46, 0.46, 0.5][i],
      period: 91 + 7 * i,
      phase: 34 * i,
      color: [
        palette.local,
        palette.social,
        palette.world,
        palette.culture,
        palette.fintech,
        palette.weather,
        palette.local,
        palette.culture,
      ][i],
    })),
    {
      name: 'Custom',
      angle: 12,
      tilt: 48,
      radius: 0.46,
      period: 126,
      phase: 12,
      color: palette.culture,
    },
  ];
  function project(plane, phase) {
    const angle = (plane.angle * tau) / 360;
    const tilt = (plane.tilt * tau) / 360;
    const u = plane.radius * Math.cos(phase);
    const v = plane.radius * Math.sin(phase);
    const z = v * Math.sin(tilt);
    const perspective = 1 / (1 - z * 0.29);
    return {
      x: perspective * (u * Math.cos(angle) - v * Math.cos(tilt) * Math.sin(angle)),
      y: perspective * (u * Math.sin(angle) + v * Math.cos(tilt) * Math.cos(angle)),
      z,
      perspective,
    };
  }
  // Draw the far half behind the opaque planet. Its clickable labels stay on the rim.
  function track(plane, back) {
    const points = Array.from({ length: 97 }, (_, i) => {
      const { x, y } = project(plane, Math.PI * ((back ? 1 : 0) + i / 96));
      return `${(x * 1000).toFixed(2)},${(y * 1000).toFixed(2)}`;
    });
    return `<polyline data-plane="${plane.name}" stroke="${plane.color}" points="${points.join(' ')}"/>`;
  }
  const planeFor = (site) =>
    planes.find((p) => p.name === site.category || groups[p.name]?.includes(site.name)) ||
    planes.at(-1);

  // Resolve crossings in screen space using the full click targets as bounds.
  function separate(items, w, h, button) {
    const clamp = (v, r) => Math.max(-r, Math.min(r, v));
    for (let pass = 0; pass < 48; pass++) {
      let overlap = 0;
      for (const [index, p] of items.entries()) {
        const rx = w / 2 - p.halfWidth,
          ry = h / 2 - p.halfHeight;
        p.x = clamp(p.x, rx);
        p.y = clamp(p.y, ry);
        const right = button.width + 4 - rx,
          bottom = button.height + 0.01 * h + 4 - ry;
        if (p.x < right && p.y < bottom) {
          if (right - p.x < bottom - p.y) p.x = right;
          else p.y = bottom;
        }
        for (let j = 0; j < index; j++) {
          const q = items[j];
          const dx = p.halfWidth + q.halfWidth - Math.abs(p.x - q.x);
          const dy = p.halfHeight + q.halfHeight - Math.abs(p.y - q.y);
          if (dx <= 0 || dy <= 0) continue;
          const axis = dx < dy ? 'x' : 'y';
          const push = Math.min(dx, dy);
          const shift = ((p[axis] < q[axis] ? -1 : 1) * push) / 2;
          p[axis] += shift;
          q[axis] -= shift;
          overlap = Math.max(overlap, push);
        }
      }
      if (overlap < 0.25) break;
    }
  }

  customElements.define(
    'satellite-links',
    class extends HTMLElement {
      elapsed = 0;
      motion = matchMedia('(prefers-reduced-motion: reduce)');
      visible = false;
      spread = false;
      connectedCallback() {
        this.setAttribute('role', 'navigation');
        this.setAttribute('aria-label', 'My satellites');
        this.render();
        const stage = this.parentElement;
        this.events = new AbortController();
        const options = { signal: this.events.signal };
        this.observer = new IntersectionObserver(([entry]) => {
          this.visible = entry.isIntersecting;
          this.sync();
        });
        this.observer.observe(this);
        this.resize = new ResizeObserver(() => this.paint());
        this.resize.observe(this);
        this.settings = new MutationObserver(this.sync);
        this.settings.observe(document.body, { attributes: true, attributeFilter: ['class'] });
        this.settings.observe(sheet, { attributes: true, attributeFilter: ['open'] });
        this.motion.addEventListener('change', this.sync, options);
        document.addEventListener('visibilitychange', this.sync, options);
        stage.addEventListener(
          'pointerdown',
          () => {
            this.pressed = true;
            this.sync();
          },
          options,
        );
        for (const event of ['pointerup', 'pointercancel']) {
          window.addEventListener(
            event,
            () => {
              this.pressed = false;
              this.sync();
            },
            options,
          );
        }
        this.onpointerover = (e) => {
          const link = e.target.closest('a');
          if (!link || e.pointerType === 'touch') return;
          this.hovered = link;
          this.sync();
        };
        this.onpointerout = (e) => {
          if (this.hovered && !this.hovered.contains(e.relatedTarget)) {
            this.hovered = null;
            this.sync();
          }
        };
        this.addEventListener('focusin', this.sync, options);
        this.addEventListener('focusout', () => queueMicrotask(this.sync), options);
      }
      disconnectedCallback() {
        this.events.abort();
        this.observer.disconnect();
        this.resize.disconnect();
        this.settings.disconnect();
        cancelAnimationFrame(this.frame);
        this.frame = null;
      }
      sync = () => {
        const stopped =
          !this.isConnected ||
          !this.visible ||
          document.hidden ||
          sheet.open ||
          this.spread ||
          this.pressed ||
          this.hovered ||
          this.querySelector('a:focus-visible') ||
          this.motion.matches ||
          document.body.matches('.tune-still,.tune-privacy') ||
          !this.items.length;
        this.toggleAttribute('data-paused', Boolean(stopped));
        if (stopped) {
          cancelAnimationFrame(this.frame);
          this.frame = null;
        } else if (!this.frame) {
          this.last = performance.now();
          this.frame = requestAnimationFrame(this.tick);
        }
        const active = this.querySelector('a:focus-visible') || this.hovered;
        for (const path of this.querySelectorAll('polyline')) {
          path.classList.toggle('lit', path.dataset.plane === active?.dataset.plane);
        }
        this.paint();
      };
      tick = (now) => {
        this.elapsed += Math.min(80, now - this.last) / 1000;
        this.last = now;
        this.paint();
        this.frame = requestAnimationFrame(this.tick);
      };
      paint() {
        const w = this.clientWidth,
          h = this.clientHeight;
        if (!w || !h) return;
        const focus = this.querySelector('a:focus-visible');
        const arranged = this.spread;
        this.toggleAttribute('data-arranged', arranged);
        const size = Math.min(w, h);
        // Ease back toward the trajectory after two targets pass one another.
        const dt = this.elapsed - this.paintedAt;
        const keepLayout =
          this.lastWidth === w && this.lastHeight === h && this.wasSpread === arranged;
        const follow = keepLayout && dt >= 0 && dt < 0.1 ? 1 - Math.exp(-dt * 9) : 1;
        this.lastWidth = w;
        this.lastHeight = h;
        this.wasSpread = arranged;
        this.paintedAt = this.elapsed;
        const bounds = this.all?.getBoundingClientRect();
        const positions = this.items.map((item, i) => {
          const { plane, offset, el, leader } = item;
          const phase = offset + (tau * this.elapsed) / plane.period;
          const point = project(plane, phase);
          const z = arranged ? 0 : point.z;
          const angle = tau * (i / this.items.length - 0.25);
          let x = w * (arranged ? 0.445 * Math.cos(angle) : point.x);
          let y = h * (arranged ? 0.445 * Math.sin(angle) : point.y);
          // The path passes behind the planet. Keep labels cleanly outside the planet's interactive orb ring.
          if (!arranged) {
            const clearance = 0.375 + 0.073 * Math.min(1, Math.max(0, -z * 7));
            const lift = Math.max(1, (size * clearance) / Math.hypot(x, y));
            x *= lift;
            y *= lift;
          }
          const scale = arranged ? 1 : Math.min(1.06, Math.max(0.89, point.perspective * 0.975));
          if (item.previous && follow < 1) {
            const dx = x - item.previous.x,
              dy = y - item.previous.y;
            const step = Math.min(follow, (dt * size * 0.18) / Math.max(1, Math.hypot(dx, dy)));
            x = item.previous.x + dx * step;
            y = item.previous.y + dy * step;
          }
          const result = {
            el,
            leader,
            point,
            x,
            y,
            z,
            scale,
            halfWidth: (el.offsetWidth * Math.max(1, scale)) / 2 + 2,
            halfHeight: el.offsetHeight / 2 + 2,
          };
          item.previous = result;
          return result;
        });
        separate(positions, w, h, bounds);
        for (const { el, x, y, z, leader, point } of positions) {
          // The short leader joins a displaced label to its actual point on the far arc.
          if (z < 0) {
            leader.setAttribute('x1', point.x * 1000);
            leader.setAttribute('y1', point.y * 1000);
            leader.setAttribute('x2', (x * 1000) / w);
            leader.setAttribute('y2', (y * 1000) / h);
          }
          leader.style.display = z < 0 ? '' : 'none';
          el.classList.toggle('distant', z < 0);
          el.style.setProperty('--light', `${Math.round(40 + z * 45)}%`);
          el.style.zIndex = String(
            el === this.hovered || el === focus ? 48 : 32 + Math.round(z * 20),
          );
          const rx = Math.round(w / 2 + x - el.offsetWidth / 2);
          const ry = Math.round(h / 2 + y - el.offsetHeight / 2);
          el.style.transform = `translate3d(${rx}px,${ry}px,0)`;
          if (el === focus || el === this.hovered) {
            const margin = Math.min(100, w * 0.32);
            const center = w / 2 + x;
            el.style.setProperty(
              '--label-shift',
              `${Math.round(Math.max(margin - center, Math.min(0, w - margin - center)))}px`,
            );
            el.classList.toggle('above', y > h * 0.3);
          }
        }
      }
      render(
        links = window.alphaScenarios
          ? window.alphaScenarios.activeSatellites(window.alphaSatellites.current())
          : window.alphaSatellites.current(),
      ) {
        this.hovered = null;
        this.spread = false;
        this.elapsed = 0;
        this.toggleAttribute('data-dense', links.length > 16);
        const tracks = planes.filter((p) => links.some((site) => planeFor(site) === p));
        const arcs = [true, false]
          .map(
            (back) =>
              `<svg class="sat-path ${back ? 'far' : 'near'}" viewBox="-500 -500 1000 1000" preserveAspectRatio="none" aria-hidden="true">${tracks.map((p) => track(p, back)).join('')}</svg>`,
          )
          .join('');
        this.innerHTML = links.length
          ? arcs +
            `<button type="button" class="sat-all" aria-pressed="false">${I('orbit')}<span>Satellites · ${links.length}</span></button>` +
            links
              .map((site) => {
                const plane = planeFor(site);
                return `<a href="${esc(site.url)}" target="_blank" rel="noopener noreferrer" data-plane="${plane.name}" aria-label="${esc(site.name)} · ${esc(plane.name)} (opens in new tab)" style="--tint:${plane.color};--brand:${site.color || plane.color}">
          <span class="sat-pill"><i aria-hidden="true">${mark(site)}</i><b>${esc(site.name)}</b></span>
          <span class="sat-caption" aria-hidden="true"><strong>${esc(site.name)}</strong> ${esc(plane.name)}</span></a>`;
              })
              .join('')
          : '';
        this.items = Array.from(this.querySelectorAll('a'), (el, i) => {
          const plane = planeFor(links[i]);
          const members = links.filter((site) => planeFor(site) === plane);
          const index = members.indexOf(links[i]);
          const offset = tau * (plane.phase / 360 + index / members.length);
          const leader = document.createElementNS('http://www.w3.org/2000/svg', 'line');
          leader.setAttribute('stroke', plane.color);
          this.querySelector('.far').append(leader);
          return { plane, offset, el, leader };
        });
        const all = this.querySelector('button');
        this.all = all;
        if (all) {
          all.setAttribute('aria-label', `Satellites · ${links.length} — arrange in ring`);
          all.onclick = () => {
            this.spread = !this.spread;
            all.setAttribute('aria-pressed', String(this.spread));
            all.setAttribute(
              'aria-label',
              this.spread
                ? `Orbit · ${links.length} — resume orbit`
                : `Satellites · ${links.length} — arrange in ring`,
            );
            all.querySelector('span').textContent = this.spread
              ? `Orbit · ${links.length}`
              : `Satellites · ${links.length}`;

            this.sync();
          };
        }
        this.sync();
      }
    },
  );
  function edit() {
    const draft = links.slice();
    let refreshDirectory;
    modal(
      'My satellites',
      `<p>All 12 sites start in orbit. Choose which to keep or add your own links. Changes stay in this browser.</p>
 <div class="sat-count between"><h3>In orbit</h3><output aria-live="polite"></output></div>
 <div class="sat-picks"></div>
 ${Object.entries(groups)
   .map(
     ([group, names]) =>
       `<h3 class="sat-group" style="--tint:${planes.find((p) => p.name === group).color}">${group}</h3><div class="sat-options">${names.map((name) => `<button type="button" data-site="${name}">${mark(preset(name))}${name}</button>`).join('')}</div>`,
   )
   .join('')}
 <details id="site-browser"><summary>Browse the website catalog</summary><div class="directory"></div></details>
 <form class="sat-custom"><h3 class="sat-group" style="--tint:${planes.at(-1).color}">Custom shortcut</h3>
 <label>Name<input name="label" required maxlength="20" placeholder="Reading list"></label>
 <label>Website<input name="address" type="url" required placeholder="https://…"></label>
 <button class="soft" type="submit">Add</button></form>
 <div class="sat-message" role="status"></div>
 <footer><button type="button" class="text sat-reset">Restore defaults</button>
 <button type="button" class="primary sat-save">Save satellites</button></footer>`,
      'sat-dialog',
    );
    const browser = sheet.querySelector('#site-browser');
    browser.ontoggle = () => {
      if (browser.open && !refreshDirectory)
        refreshDirectory = picker(browser.querySelector('.directory'), draft, () => update(false));
    };
    const picks = sheet.querySelector('.sat-picks');
    const message = sheet.querySelector('.sat-message');
    const form = sheet.querySelector('form');
    function update(refresh = true) {
      if (refresh) refreshDirectory?.();
      message.textContent = '';
      sheet.querySelector('output').textContent = `${draft.length} / ${limit}`;
      picks.innerHTML =
        draft
          .map(
            ({ name }, i) =>
              `<button type="button" data-remove="${i}" aria-label="Remove ${esc(name)}">${esc(name)} ${I('x')}</button>`,
          )
          .join('') || '<small>Save an empty list to hide satellites.</small>';
      for (const option of sheet.querySelectorAll('[data-site]')) {
        const active = draft.includes(preset(option.dataset.site));
        option.setAttribute('aria-pressed', String(active));
        option.disabled = !active && draft.length >= limit;
      }
      form.querySelector('button').disabled = draft.length >= limit;
    }
    picks.onclick = (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const index = Number(btn.dataset.remove);
      draft.splice(index, 1);
      update();
      (
        picks.children[Math.min(index, draft.length - 1)]?.closest('button') ||
        sheet.querySelector('[data-site]')
      ).focus();
    };
    for (const option of sheet.querySelectorAll('[data-site]')) {
      option.onclick = () => {
        const site = preset(option.dataset.site);
        if (draft.includes(site)) draft.splice(draft.indexOf(site), 1);
        else if (draft.some((p) => p.url === site.url)) {
          message.textContent = 'That address is already in orbit.';
          return;
        } else draft.push(site);
        update();
      };
    }
    form.onsubmit = (e) => {
      e.preventDefault();
      if (draft.length >= limit) return;
      const site = custom(form.elements.label.value.trim(), form.elements.address.value.trim());
      if (!site) {
        message.textContent =
          'Use a distinct name and an HTTPS address without embedded credentials.';
        return;
      }
      if (
        draft.some((p) => p.url === site.url || p.name.toLowerCase() === site.name.toLowerCase())
      ) {
        message.textContent = 'That name or address is already in orbit.';
        return;
      }
      draft.push(site);
      form.reset();
      update();
      message.textContent = `${site.name} added. Save to apply.`;
    };
    sheet.querySelector('.sat-reset').onclick = () => {
      draft.splice(0, draft.length, ...defaults.map(preset));
      form.reset();
      update();
    };
    sheet.querySelector('.sat-save').onclick = () => {
      if (form.elements.label.value || form.elements.address.value) {
        message.textContent = 'Add the custom shortcut or clear the fields before saving.';
        return;
      }
      try {
        store(draft);
      } catch {
        message.textContent = 'Browser storage is unavailable. Changes could not be saved.';
        return;
      }

      sheet.close();
      toast('Satellites saved');
    };
    update();
    sheet.querySelector('[data-action="close"]').focus();
  }
  function reset() {
    links = defaults.map(preset);
    document.querySelector('satellite-links')?.render();
    try {
      localStorage.removeItem(window.alphaWorkspace.key('df_alpha_satellites_v1'));
      localStorage.removeItem(window.alphaWorkspace.key(key));
    } catch {
      toast('Could not clear saved satellites in this browser.');
    }
  }
  return {
    edit,
    reset,
    reload: () => {
      links = load();
    },
    picker,
    store,
    current: () => links.slice(),
    limit,
    directory,
    preset,
    presets,
  };
})();
