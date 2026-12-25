window.alphaCatalog = (() => {
  const areas = window.orbitAreas;
  const existing = { 1: 'world', 2: 'local', 3: 'weather', 4: 'tech', 8: 'social', 14: 'fintech' };
  const samples = {
    9: 'Your project channel has three unread messages.',
    10: 'A new studio tour is ready to watch.',
    13: 'A payment request is waiting for review.',
    15: 'Follow Bitcoin, Ethereum and Solana in one place.',
    16: 'Two new homes match your saved search.',
    17: 'A new role matches your saved job search.',
    18: 'Your order is ready for pickup.',
    19: 'A saved jacket is back in stock.',
    20: 'A product on your list is on sale.',
    21: 'The headphones on your list dropped in price.',
    22: 'A weekend discount is available on audio gear.',
    23: 'Your package is out for delivery.',
    24: 'Your dinner reservation is confirmed.',
    26: 'A personal reminder is due today.',
    27: 'One more walk will complete your weekly goal.',
    28: 'Your project materials are ready for pickup.',
    29: 'A school calendar event has changed.',
    30: 'Your pet supply order is due for renewal.',
    31: 'Your vehicle service appointment is tomorrow.',
    32: 'Your weekend trip starts tomorrow.',
    33: 'Your departure gate changed to B12.',
    34: 'Your commute is running twelve minutes longer.',
    35: 'A free concert starts at the park this evening.',
    36: 'The north trail is closed for maintenance.',
    37: 'A film on your list is now streaming.',
    38: 'Your favorite show released a new episode.',
    39: 'Your library hold is ready.',
    40: 'A game on your wish list is on sale.',
    41: 'A new chapter is available.',
    42: 'Your team leads 2–1 at halftime.',
    43: 'Your fantasy lineup has an open spot.',
    45: 'An assignment is due tomorrow.',
    46: 'A pull request needs your review.',
    47: 'A renewal deadline is coming up.',
  };
  const events = [
    ['amazon.com', 23],
    ['delta.com', 33],
    ['venmo.com', 13],
    ['zillow.com', 16],
    ['ticketmaster.com', 35],
    ['github.com', 46],
    ['espn.com', 42],
    ['spotify.com', 38],
  ];
  const idFor = (a) => existing[a.id] || `area-${a.id}`;
  const get = (id) => areas.find((a) => idFor(a) === id);
  const timed = (a) => a.type === 'Watch';
  function make(a) {
    const desk = existing[a.id];
    if (desk) return window.alphaBriefing.deskWatches().find((w) => w.id === desk);
    const kind =
      a.group === 'Money'
        ? 'Fintech'
        : a.group === 'Entertainment'
          ? 'Music'
          : a.id === 10
            ? 'Creators'
            : 'Tech & work';
    return {
      id: idFor(a),
      name: a.name,
      kind,
      desk: 'catalog',
      area: a.id,
      mode: 'Daily brief',
      skip: '',
      source: 'DayFlow',
      original: true,
    };
  }
  function available(watches, primaryOnly = false) {
    return areas
      .filter(
        (a) =>
          a.type !== 'Sites' &&
          (!primaryOnly || !timed(a)) &&
          !watches.some((w) => w.id === idFor(a)),
      )
      .map(make);
  }
  function commit(selected, pool, eventsById = {}) {
    const now = Date.now();
    for (const candidate of pool) {
      const enabled = selected.has(candidate.id);
      let current = state.w.find((w) => w.id === candidate.id);
      if (!current) {
        if (!enabled) continue;
        current = { ...candidate };
        state.w.push(current);
      }
      current.paused = !enabled;
      if (enabled && current.area) {
        const a = get(current.id);
        if (eventsById[current.id]) current.trigger = eventsById[current.id];
        if ((timed(a) || current.trigger) && !current.expires) current.expires = now + 86400000;
      }
    }
    state.w = state.w.filter((w) => !w.expires || !w.paused);
  }
  function expire() {
    const now = Date.now();
    if (document.querySelector('#interests') || sheet.open) return;
    const remaining = state.w.filter((w) => !w.expires || w.expires > now);
    if (remaining.length === state.w.length) return;
    state.w = remaining;
    persist();
    if (document.querySelector('#board').children.length) render();
  }
  const allowed = (id, source) => !state.hiddenPublishers?.[id]?.includes(source);
  function stories(w) {
    const a = get(w.id);
    const base = { ...w, parent: w.id };
    const records = [];
    if (!w.trigger && (a.id === 10 || a.id === 38)) {
      const match = a.id === 10 ? ' · YouTube' : 'Pitchfork';
      for (const story of briefing.news) {
        if (story.source.endsWith(match) && allowed(w.id, story.source))
          records.push({ ...base, ...story, id: `${w.id}-${story.id}` });
      }
    }
    if (a.id === 15 && briefing.market && allowed(w.id, 'Coinbase') && !state.tuning.privacy) {
      for (const [asset, price, change] of briefing.market.quotes)
        records.push({
          ...base,
          id: `${w.id}-${asset}`,
          source: 'Coinbase',
          origin: 'Live',
          date: briefing.market.date,
          headline: `${asset} · ${price.toLocaleString('en-US', { style: 'currency', currency: 'USD' })}`,
          dek: `${window.alphaBriefing.changeLabel(change)} over 24 hours`,
          link: 'https://www.coinbase.com/',
        });
    }
    if (records.length) return records;
    const url = w.trigger && window.alphaSatellites.directory.get(w.trigger)?.site.url;
    return [
      {
        ...base,
        id: `sample-${w.id}`,
        origin: 'Sample',
        headline: samples[a.id],
        source: w.trigger || 'DayFlow',
        link: url || '',
        dek: w.expires
          ? 'Simulated event. Mark it complete to remove this watch. It expires after 24 hours.'
          : `Sample update for ${a.name}. Explore the websites for this interest below.`,
      },
    ];
  }
  function related(w) {
    const area = get(w.id);
    if (!area) return '';
    const hidden = state.hiddenPublishers?.[w.id] || [];
    const links = area.sites.filter(([domain, role]) => role !== 'P' && !hidden.includes(domain));
    return (
      (w.expires
        ? `<div class="cat-expiry">Sample · expires ${esc(new Date(w.expires).toLocaleString())} ${button(`complete-watch:${w.id}`, 'Mark complete', 'soft')}</div>`
        : '') +
      (links.length
        ? `<details class="cat-related"><summary>Related websites</summary>${links.map(([domain]) => `<a href="https://${esc(domain)}" target="_blank" rel="noopener noreferrer">${esc(domain)} ↗</a>`).join('')}</details>`
        : '')
    );
  }
  async function publishers() {
    if (window.alphaPublishers) return window.alphaPublishers;
    try {
      const data = await (await fetch('publishers.json')).json();
      if (Array.isArray(data)) return data;
    } catch {}
    return [];
  }
  function mount({ selected, focus, preview, apply }) {
    const sats = window.alphaSatellites;
    const pins = sats.current();
    const pool = [...state.w, ...available(state.w)];
    const hidden = structuredClone(state.hiddenPublishers || {});
    const triggers = {};
    let previewId = focus;
    const order = ['local', 'weather', 'world', 'culture', 'fintech', 'social', 'tech'];
    const priority = (w) => (order.includes(w.id) ? order.indexOf(w.id) : order.length);
    pool.sort((a, b) => priority(a) - priority(b));
    const byId = (id) => pool.find((w) => w.id === id);
    const board = $('#board');
    board.innerHTML = `<section class="catalog-layout">
      <form id="interests">
      <h1>Choose interests</h1>
      <div class="cat-tabs">${['Interests', 'Satellites', 'Sources', 'Preview'].map((t, i) => `<button type="button" data-tab="${i}" aria-pressed="${!i}">${t}</button>`).join('')}</div>
      <div class="cat-page">
        <div class="catalog-filters"><input id="find-interest" type="search" aria-label="Search interests" placeholder="Search 47 interests and your watches">
        <select id="cat-group" aria-label="Interest group"><option value="">All groups</option><option>Selected</option>${[...new Set(areas.map((a) => a.group))].map((g) => `<option>${esc(g)}</option>`).join('')}</select></div>
        <div id="choices"></div>
      </div>
      <div class="cat-page" hidden><div class="cat-pins"></div><div class="directory"></div></div>
      <div class="cat-page" hidden><p>Choose which updates and related links appear for each interest. Samples fill gaps when live stories are unavailable.</p><select aria-label="Interest for sources" id="cat-source"></select><div id="source-list"></div></div>
      <div class="cat-page" hidden><h2>Your orbit</h2><p>Check your selections before applying. Sample watches expire after 24 hours.</p><div id="cat-review"></div></div>
      <div class="cat-footer"><output aria-live="polite"></output>
      <div class="actions"><button class="primary" type="submit">Apply interests</button>${button('cancel-choices', 'Cancel', 'text')}</div></div></form>
      <section id="cat-preview"><div class="between"><h2>Orbit preview</h2><small>Drag or use the arrow keys to explore</small></div><div id="orbit-preview"></div>
      <div class="cat-events"><h3>Try a satellite event</h3><p>Start a 24-hour sample watch from a pinned site. No account connection required.</p><div></div></div></section></section>`;
    const form = $('#interests');
    const choices = $('#choices');
    const filter = $('#cat-group');
    const search = $('#find-interest');
    const source = $('#cat-source');
    const panels = [...form.querySelectorAll('.cat-page')];
    const tabs = [...form.querySelectorAll('[data-tab]')];
    let refreshPins;
    // A reload asks first while choices are not applied yet.
    const choicesMade = () =>
      JSON.stringify([[...selected].sort(), pins.map((p) => p.name), hidden, triggers]);
    const atStart = choicesMade();
    const markUnsaved = () => form.toggleAttribute('data-unsaved', choicesMade() !== atStart);
    form.addEventListener('change', markUnsaved);
    function draw() {
      markUnsaved();
      const chosen = pool.filter((w) => selected.has(w.id));
      form.querySelector('output').textContent =
        `${chosen.length} interests · ${pins.length} satellites`;
      form.querySelector('.primary').disabled = !chosen.length;
      preview(chosen, previewId, pins, (id) => {
        previewId = id;
      });
      const box = $('.cat-events div');
      box.innerHTML =
        events
          .filter(([key]) => pins.includes(sats.directory.get(key)?.site))
          .map(([key, id]) => {
            const a = areas[id - 1],
              active = selected.has(idFor(a));
            return `<button type="button" class="soft" data-event="${key}" ${active ? 'disabled' : ''}>${esc(sats.directory.get(key).site.name)} · ${active ? 'Watching' : esc(a.name)}</button>`;
          })
          .join('') ||
        '<small>Pin Venmo, Amazon, Delta, Zillow, Ticketmaster, GitHub, ESPN or Spotify to try an event.</small>';
      $('#cat-review').innerHTML =
        `<h3>Sphere</h3><p>${chosen.map((w) => esc(w.name)).join(' · ') || 'Choose an interest'}</p><h3>Satellites</h3><p>${pins.map((site) => esc(site.name)).join(' · ') || 'None'}</p>`;
      $('.cat-pins').innerHTML = pins
        .map(
          (p, i) =>
            `<button type="button" data-unpin="${i}" aria-label="Unpin ${esc(p.name)}">${esc(p.name)} ×</button>`,
        )
        .join('');
    }
    function list() {
      const q = search.value.trim().toLowerCase();
      const rows = [
        ...areas,
        ...pool
          .filter((w) => !get(w.id))
          .map((w) => ({
            watch: w,
            group: 'Other watches',
            type: 'Personal',
            sites: [],
            name: w.name,
          })),
      ];
      const sections = new Map();
      for (const a of rows) {
        const id = a.watch?.id || idFor(a),
          w = a.watch || byId(id);
        if (
          filter.value &&
          (filter.value === 'Selected' ? !selected.has(id) : filter.value !== a.group)
        )
          continue;
        if (
          ![w?.name, a.name, a.group, ...a.sites.map((s) => s[0])]
            .join(' ')
            .toLowerCase()
            .includes(q)
        )
          continue;
        const group =
          filter.value === 'Selected'
            ? 'Selected'
            : a.type === 'Interest'
              ? 'Featured interests'
              : a.type === 'Watch'
                ? '24-hour sample watches'
                : a.type === 'Sites'
                  ? 'Website collections'
                  : 'Other watches';
        const name = w?.name || a.name;
        const more = a.id
          ? `<button type="button" data-browse="${a.id}" aria-label="${a.sites.length} sites ↗ for ${esc(a.name)}">${a.sites.length} sites ↗</button>`
          : '';
        const row = `<div class="cat-row">${w ? `<label><input type="checkbox" aria-label="${esc(name)}" value="${esc(id)}" ${selected.has(id) ? 'checked' : ''}><span>${esc(name)}<small>${esc(a.name === name ? a.group : a.name)}</small></span></label>` : `<span>${esc(name)}</span>`}${more}</div>`;
        sections.set(group, (sections.get(group) || '') + row);
      }
      choices.innerHTML =
        [...sections].map(([title, html]) => `<h3>${title}</h3>${html}`).join('') ||
        '<p>No matching interests.</p>';
    }
    let feeds = [];
    publishers().then((rows) => {
      feeds = rows;
      if (form.isConnected && !panels[2].hidden) sourceList();
    });
    function sourceList() {
      const id = source.value;
      if (!id) {
        $('#source-list').textContent = 'Select an interest first.';
        return;
      }
      const a = get(id);
      const names = new Set([
        ...feeds
          .filter(([topic, name]) =>
            id === 'area-10'
              ? name.endsWith(' · YouTube')
              : id === 'area-38'
                ? name === 'Pitchfork'
                : topic === id,
          )
          .map((row) => row[1]),
        ...briefing.news.filter((r) => r.topic === id).map((r) => r.source),
      ]);
      if (id === 'social' || id === 'tech') names.add('Hacker News');
      if (id === 'social') names.add('Bluesky');
      if (id === 'area-15') names.add('Coinbase');
      const labels = (options) =>
        options
          .map(
            (name) =>
              `<label class="tune-check"><input type="checkbox" value="${esc(name)}" ${hidden[id]?.includes(name) ? '' : 'checked'}>${esc(name)}</label>`,
          )
          .join('');
      const refs = a?.sites.filter(([, role]) => role !== 'P').map((s) => s[0]) || [];
      $('#source-list').innerHTML =
        `<h3>Update sources</h3>${labels([...names]) || (id === 'weather' ? 'Open-Meteo · forecast provider' : 'Sample updates only')}${refs.length ? `<h3>Related website links</h3>${labels(refs)}` : ''}`;
    }
    function show(index, area = '') {
      panels.forEach((p, i) => {
        p.hidden = i !== index;
      });
      tabs.forEach((t, i) => {
        t.setAttribute('aria-pressed', String(i === index));
      });
      if (index === 0) list();
      if (index === 1)
        refreshPins = sats.picker(form.querySelector('.directory'), pins, draw, area);
      if (index === 2) {
        source.innerHTML = pool
          .filter((w) => selected.has(w.id))
          .map((w) => `<option value="${esc(w.id)}">${esc(w.name)}</option>`)
          .join('');
        if (selected.has(previewId)) source.value = previewId;
        sourceList();
      }
      if (index === 3) $('#cat-preview').scrollIntoView({ block: 'nearest' });
    }
    source.onchange = sourceList;
    $('#source-list').onchange = ({ target }) => {
      const off = new Set(hidden[source.value] || []);
      if (target.checked) off.delete(target.value);
      else off.add(target.value);
      hidden[source.value] = [...off];
    };
    tabs.forEach((t, i) => {
      t.onclick = () => show(i);
    });
    search.oninput = filter.onchange = list;
    choices.onclick = (e) => {
      const btn = e.target.closest('[data-browse]');
      if (btn) show(1, btn.dataset.browse);
    };
    choices.onchange = ({ target }) => {
      if (target.checked) {
        selected.add(target.value);
        previewId = target.value;
      } else {
        selected.delete(target.value);
        delete triggers[target.value];
      }
      draw();
    };
    $('.cat-pins').onclick = (e) => {
      const b = e.target.closest('[data-unpin]');
      if (b) {
        pins.splice(Number(b.dataset.unpin), 1);
        refreshPins();
        draw();
      }
    };
    $('.cat-events').onclick = (e) => {
      const key = e.target.closest('[data-event]')?.dataset.event;
      if (!key) return;
      const a = areas[events.find((pair) => pair[0] === key)[1] - 1];
      previewId = idFor(a);
      selected.add(previewId);
      triggers[previewId] = key;
      list();
      draw();
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      if (!selected.size) return;
      try {
        sats.store(pins);
      } catch {
        toast('Unable to save satellites. Check browser storage.');
        return;
      }
      commit(selected, pool, triggers);
      state.hiddenPublishers = hidden;
      apply(previewId);
    };
    list();
    draw();
    search.focus();
  }
  return { available, commit, stories, mount, related, allowed, expire };
})();
