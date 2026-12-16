const {
  cities,
  briefing,
  addDeskKinds,
  deskWatches,
  deskStories,
  httpsUrl,
  storyLabel,
  storyTime,
  refreshBriefing,
  changeCity,
  setBriefingCity,
  liveBadge,
  forecast,
  marketQuotes,
  rankedDeskItems,
  deskIcon,
  deskItem,
  refreshControl,
} = window.alphaBriefing;
const $ = (s) => document.querySelector(s),
  sheet = $('#sheet'),
  I = (k) => window.icons[k] || window.icons.radio;
const esc = (v) =>
  String(v)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const kinds = {
  Music: [
    'music-2',
    '12m ago',
    'concert.jpg',
    'Instagram',
    'Venue changes',
    'Nova Nights moved to 8:30 PM',
    'Doors open one hour later at The Echo.',
    'The venue changed doors from 7:30 to 8:30 PM. Your ticket still applies. A promoter repost adds no new information.',
    42,
  ],
  Fintech: [
    'wallet',
    '38m ago',
    'ethereum.svg',
    'GitHub',
    'Software releases',
    'New Ethereum client release',
    'Geth publishes a new stable build with sync fixes.',
    'The release notes describe a change to node synchronization. This sample describes software, with no price forecast.',
    26,
  ],
  Markets: [
    'chart-no-axes-combined',
    '1h ago',
    'city.jpg',
    'Market desk',
    'Rule changes',
    'Fed decision market changes its cutoff',
    'The contract now closes 30 minutes earlier.',
    'Only the cutoff changed. The settlement source remains the published rate decision. Market prices reflect trading and cannot confirm the outcome.',
    35,
  ],
  Creators: [
    'headphones',
    '2h ago',
    'sound.jpg',
    'YouTube',
    'Full tutorials',
    'Inside Maya’s home studio',
    'A full breakdown of her latest beat, from sample to mix.',
    'The 24-minute lesson includes a recording walkthrough. Two teaser clips and a sponsored equipment list were skipped.',
    17,
  ],
  Space: [
    'orbit',
    '3h ago',
    'space.jpg',
    'NASA',
    'Launch updates',
    'A new launch window opens Friday',
    'The next Earth observation mission has a revised schedule.',
    'The mission bulletin replaces the previous launch window. The final time is still subject to weather.',
    8,
  ],
};
kinds.Funds = [
  'landmark',
  'Sample',
  'city.jpg',
  'Issuer',
  'Fee changes',
  '',
  '',
  'Sample issuer documents show 0.25% effective January 1 and 0.35% effective July 1 for the same USD share class. This compares annual fees only.',
  11,
];
addDeskKinds();
const names = [
  'Live music',
  'Ethereum',
  'Prediction markets',
  'Music production',
  'Space & science',
];
const channels = ['Board only', 'Daily brief', 'Alert me'];
const key = 'wh-alpha-v1',
  day = () => new Date().toDateString();
// Each story has its own bookmark, but inherits delivery and exclusions from its watch.
const extraStories = [
  {
    parent: '3',
    id: 'vocals',
    age: '4h ago',
    headline: 'Maya breaks down a three-part vocal stack',
    dek: 'The complete lesson includes dry stems for practice.',
    detail:
      'The 18-minute session covers lead, double and harmony tracks. The final chapter compares the raw take with the finished mix.',
  },
  {
    parent: '2',
    id: 'cpi',
    age: '5h ago',
    headline: 'Inflation contract clarifies its rounding rule',
    dek: 'The first published reading now settles the contract.',
    detail:
      'The venue specifies the one-decimal figure in the first release. Later revisions do not change settlement. This is a rule clarification, not a forecast.',
  },
  {
    parent: '0',
    id: 'rooftop',
    age: '6h ago',
    headline: 'Sunday’s rooftop set moves indoors',
    dek: 'Use the Hall B entrance. The 6 PM start stays the same.',
    detail:
      'The organizer moved the show to the main hall because of wind. Original tickets remain valid and the lineup is unchanged.',
  },
  {
    parent: '1',
    id: 'wallet',
    age: '7h ago',
    headline: 'Ethereum wallet adds a transaction preview',
    dek: 'A new release shows token transfers before signing.',
    detail:
      'The sample wallet release displays the recipient and estimated balance changes. Its preview is a simulation and does not confirm a transfer.',
  },
  {
    parent: '4',
    id: 'lunar',
    age: '8h ago',
    headline: 'Lunar relay launch gets a backup date',
    dek: 'Sunday is the fallback if Saturday’s window closes.',
    detail:
      'The mission team added a second window for the communications satellite. The first attempt is still scheduled for Saturday.',
  },
  {
    parent: '3',
    id: 'synth',
    age: '9h ago',
    headline: 'From field recording to synth patch',
    dek: 'A 22-minute walkthrough turns street sounds into a playable instrument.',
    detail:
      'Maya starts with a phone recording and demonstrates trimming, looping and mapping the result across a keyboard. The project file accompanies the lesson.',
  },
];
const solanaWatch = {
  id: 'solana',
  name: 'Solana',
  kind: 'Fintech',
  source: 'GitHub',
  mode: 'Daily brief',
  skip: '',
  original: true,
};
function updates() {
  return [
    ...state.w.flatMap((watch) => (watch.desk ? deskStories(watch) : [watch])),
    ...extraStories.flatMap((story) => {
      const parent = watch(story.parent);
      return parent?.original ? [{ ...parent, ...story }] : [];
    }),
  ];
}
const forWatch = (w) => updates().filter((x) => (x.parent ?? x.id) === w.id);
const checkedCount = (w) => (w.desk ? forWatch(w).length : Math.max(1, kinds[w.kind][8]));
const filteredCount = (w) => checkedCount(w) - forWatch(w).filter(active).length;
function bookmarks() {
  const current = new Map(updates().map((story) => [story.id, story]));
  return state.saved.flatMap((id) => {
    const story = current.get(id) ?? state.savedStories[id];
    return story ? [story] : [];
  });
}

function initial() {
  return {
    hasSolanaSeed: true,
    hasDeskSeed: true,
    city: 'nyc',
    w: Object.keys(kinds)
      .slice(0, names.length)
      .map((kind, i) => ({
        id: String(i),
        name: names[i],
        kind,
        source: kinds[kind][3],
        mode: i ? channels[1] : channels[2],
        skip: '',
        original: true,
      }))
      .concat({ ...solanaWatch }, deskWatches()),
    saved: [],
    savedStories: {},
    limit: 3,
    start: '22:00',
    end: '07:00',
    quiet: true,
    history: [{ id: '0', title: kinds.Music[5], day: day() }],
  };
}
let state = initial(),
  page = 'Board',
  chip = 'All',
  filter = 'Everything',
  timer;
try {
  state = JSON.parse(localStorage.getItem(key)) || state;
} catch {}
const persist = () => {
  try {
    localStorage.setItem(key, JSON.stringify(state));
  } catch {
    toast('Changes last for this session only');
  }
};
// Seed existing demo profiles once, preserving edits and subsequent deletions.
if (!state.hasSolanaSeed) {
  state.w.push({ ...solanaWatch });
  state.hasSolanaSeed = true;
  persist();
}
state.savedStories ??= {};
if (!state.hasDeskSeed) {
  state.w.push(...deskWatches());
  state.hasDeskSeed = true;
  persist();
}
briefing.city = Object.hasOwn(cities, state.city) ? state.city : 'nyc';
const watch = (id) => state.w.find((w) => w.id === id),
  used = () => state.history.filter((h) => h.day === day()).length;
const misses = {
  Music: 'Ticket giveaway · promotion, no change to doors',
  Creators: 'TikTok teaser · not the full lesson',
  Fintech: 'Token rally prediction · commentary, no release',
  Markets: 'Contract price moved · no change to settlement rules',
  Space: 'Launch replay · old footage, same launch window',
  Funds: 'Yield update · no new fee disclosure',
};
const examples = {
  Music: ['Doors moved to 8:30 PM', 'The organizer confirmed a one-hour delay.'],
  Fintech: ['Stable build released', 'New sync fixes are listed in the release notes.'],
  Creators: ['Full lesson published', 'A 24-minute tutorial is ready to watch.'],
  Markets: ['Contract cutoff revised', 'The event window now ends 30 minutes earlier.'],
  Space: ['Launch window revised', 'The next launch is now scheduled for Friday.'],
  Funds: ['Annual fee up 10 basis points', 'The USD class fee rose from 0.25% to 0.35%.'],
};
const solana = (w) => w.original && w.id === 'solana';
const title = (w) =>
  w.headline ??
  (solana(w)
    ? 'Solana client adds faster node recovery'
    : w.original
      ? kinds[w.kind][5]
      : w.name + ' · ' + (examples[w.kind]?.[0] ?? kinds[w.kind][5]));
const summary = (w) =>
  w.dek ??
  (solana(w)
    ? 'A new validator build resumes interrupted snapshot downloads.'
    : w.original
      ? kinds[w.kind][6]
      : (examples[w.kind]?.[1] ?? kinds[w.kind][6]));
const excluded = (w) =>
  w.skip
    .toLowerCase()
    .split(',')
    .some((t) => t.trim() && (title(w) + ' ' + summary(w)).toLowerCase().includes(t.trim()));
const active = (w) => !w.paused && !excluded(w);
const delivered = (w) => state.history.some((h) => h.id === w.id && h.day === day());
function route(w) {
  if (w.paused) return 'Paused';
  if (excluded(w)) return 'Excluded by keyword';
  if (w.mode !== channels[2]) return w.mode;
  if (w.kind !== 'Music') return 'Daily brief · no urgent schedule change';
  if (!w.original && w.source !== 'Organizer') return 'Daily brief · needs organizer confirmation';
  const { quiet, start, end, limit } = state,
    t = new Date().toTimeString().slice(0, 5);
  if (quiet && (start < end ? t >= start && t < end : t >= start || t < end))
    return 'Daily brief · quiet hours';
  if (used() >= limit) return 'Daily brief · budget reached';
  return 'In-app alert';
}
function toast(t) {
  clearTimeout(timer);
  $('#toast').textContent = t;
  timer = setTimeout(() => ($('#toast').textContent = ''), 3200);
}
const button = (action, body, cls = '', label = '') =>
  `<button type="button" data-action="${action}" class="${cls}" ${label ? 'aria-label="' + esc(label) + '"' : ''}>${body}</button>`;
const icon = (action, i, label, cls = '') => button(action, I(i), 'icon ' + cls, label);
function modal(heading, body) {
  sheet.innerHTML = `<div class="between"><h2 id="dialog-title">${esc(heading)}</h2>${icon('close', 'x', 'Close')}</div>${body}`;
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
  if (document.body.matches('.mobile, .orbit-desktop')) window.phoneUI.back();
}
const saved = (w) => state.saved.includes(w.id);
function card(w) {
  if (w.desk) return deskItem(w);
  return `<article class="item">${button('read:' + w.id, `<div class="content"><div class="source"><span>${I(w.source === 'GitHub' ? 'layers' : kinds[w.kind][0])}</span>${esc(w.source)} <span class="category">${w.kind}</span>${liveBadge('Sample')}<time>${esc(w.age ?? (solana(w) ? '3h ago' : kinds[w.kind][1]))}</time>${delivered(w) ? '<span class="tag hot">Alerted</span>' : ''}</div><h3>${esc(title(w))}</h3><p>${esc(summary(w))}</p></div>`, 'more')}${icon('save:' + w.id, 'bookmark', saved(w) ? 'Unsave' : 'Save', saved(w) ? 'saved' : '')}</article>`;
}
function watches() {
  return (
    state.w
      .map((w) => {
        const [i, , , , ev] = kinds[w.kind];
        return button(
          'edit:' + w.id,
          `<span class="icon row">${deskIcon(i)}</span><span><strong>${esc(w.name)}</strong><small>${w.paused ? 'Paused' : ev}</small></span>${I(w.paused ? 'pause' : w.mode === 'Alert me' ? 'bell' : w.mode === 'Board only' ? 'layout-grid' : 'newspaper')}`,
          'watch',
        );
      })
      .join('') || '<p>Add a watch to start your board.</p>'
  );
}
const time = (s) =>
  new Date('2000-01-01T' + s).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const quotes = [
  [
    'ETH / USD',
    'Ethereum',
    '$3,248.60',
    '+2.14%',
    [0, 2, 1, 4, 3, 2, 4, 7, 5, 6, 3, 2, 5, 4, 6, 8, 11, 9, 10, 9, 12, 11, 14],
    'Sample spot price in US dollars.',
  ],
  [
    'SOL / USD',
    'Solana',
    '$146.82',
    '+3.26%',
    [2, 4, 3, 6, 5, 7, 5, 3, 4, 2, 5, 6, 7, 6, 9, 11, 8, 10, 9, 12, 14, 12, 13],
    'Sample Solana spot price in US dollars. Price changes stay outside the daily brief.',
  ],
  [
    'US 2Y',
    'Treasury yield',
    '4.12%',
    '−4 bp',
    [11, 10, 12, 9, 10, 10, 7, 6, 8, 5, 6, 4, 5, 4, 6, 7, 5, 3, 1, 3, 2, 3, 1],
    'Sample two-year Treasury yield. One basis point is 0.01 percentage points.',
  ],
  [
    'Fed rate cut',
    'Yes contract',
    '38¢',
    '+5¢',
    [2, 2, 3, 3, 2, 2, 4, 4, 3, 4, 3, 5, 5, 7, 7, 6, 6, 8, 7, 7, 8, 8, 9],
    'A sample Yes quote for a cut at the next meeting. The price is distinct from the decision and from contract settlement.',
  ],
];
function plot(series) {
  const low = Math.min(...series),
    range = Math.max(...series) - low;
  const line = series
    .map((n, i) => `${(i * 96) / (series.length - 1)},${27 - (24 * (n - low)) / range}`)
    .join(' ');
  return `<svg class="plot" aria-hidden="true" viewBox="0 0 96 30"><polygon fill="currentColor" opacity=".1" points="0,30 ${line} 96,30"/><polyline fill="none" stroke="currentColor" stroke-width="1.6" points="${line}"/></svg>`;
}
function markets() {
  return `<section class="panel"><div class="between cap"><h2>Markets</h2><small>24H · SAMPLE</small></div>${quotes.map(([ticker, name, value, change, series], i) => button('quote:' + i, `<span><strong>${ticker}</strong><small>${name}</small></span>${plot(series)}<span><b>${value}</b><small>${change}</small></span>`, 'quote ' + (change.startsWith('+') ? 'up' : 'down'))).join('')}</section>`;
}
function render() {
  window.phoneUI.dispose();
  const orbit = location.hash !== '#board';
  const mobile =
    orbit &&
    (location.hash === '#mobile' ||
      document.documentElement.hasAttribute('data-mobile') ||
      orbitCompact.matches);
  document.body.classList.toggle('mobile', mobile);
  document.body.classList.toggle('orbit-desktop', orbit && !mobile);
  document.title = orbit ? 'WidgetHub · Ashok’s orbit' : 'WidgetHub · Your board';
  const now = new Date(),
    all = updates().filter(active),
    running = state.w.filter((w) => !w.paused),
    count = all.filter((w) => w.mode !== 'Board only').length,
    checked = running.reduce((a, w) => a + checkedCount(w), 0);
  if (orbit) return window.phoneUI.render(all, !mobile);
  $('#top').innerHTML =
    button('Board', '<span class="mark"><i></i><i></i><i></i></span>WidgetHub', 'brand') +
    `<nav>${['Board', 'Watches', 'Saved'].map((p, i) => button(p, I(['layout-grid', 'radio', 'bookmark'][i]) + p, page === p ? 'active' : '')).join('')}${button('orbit', I('orbit') + 'Orbit')}</nav><div class="tools">${refreshControl()}${icon('search', 'search', 'Search') + icon('alerts', 'bell', 'Alert history', state.history.length && !state.seen ? 'dot' : '') + button('profile', 'Ashok', 'avatar', 'Ashok · Demo profile')}</div>`;
  const budget = `<section class="panel budget"><div class="between cap"><h2>Alert budget</h2>${icon('settings', 'settings-2', 'Alert settings')}</div><div class="usage"><b>${used()}</b> of ${state.limit} used today</div><div class="segments">${Array.from({ length: state.limit }, (_, i) => '<i class="' + (i < used() ? 'used' : '') + '"></i>').join('')}</div>${button('quiet', I('moon') + `<span>Quiet hours<small>${time(state.start)} – ${time(state.end)}</small></span><i class="toggle ${state.quiet ? 'on' : ''}"></i>`, 'quiet')}</section>`;
  const list = `<section class="panel"><div class="between cap"><h2>My watches</h2>${page === 'Watches' ? '' : button('Watches', 'Manage', 'text')}</div>${watches()}</section>`;
  const live = `<section class="panel live"><div class="between cap"><h2>Go Ethereum</h2><small>GITHUB</small></div>${button('fetch', I('refresh-cw') + ' Check live release', 'text')}</section>`;
  const audit = `<section class="panel"><div class="between cap"><h2>Filtered out</h2>${button('filtered', 'Review', 'text')}</div>${
    running
      .sort((a, b) => filteredCount(b) - filteredCount(a))
      .map((w) => {
        const n = filteredCount(w);
        return button(
          'edit:' + w.id,
          `<span>${esc(w.name)}</span><i><em style="width:${(100 * n) / 42}%"></em></i><b>${n}</b>`,
          'barrow',
        );
      })
      .join('') || '<p>No active watches</p>'
  }</section>`;
  const items = (page === 'Saved' ? bookmarks() : all).filter(
    (w) =>
      (chip === 'All' || chip === w.kind) &&
      (filter === 'Everything' || (filter === 'Alerts only' ? delivered(w) : w.mode === filter)),
  );
  const feed = `<section class="panel feed"><div class="between cap"><h2>${page === 'Saved' ? 'Bookmarks' : 'Your updates'} <small>${items.length}</small></h2>${button('filter', I('sliders-horizontal') + (filter === 'Everything' ? 'Filter' : filter), 'filter')}</div><div class="chipset">${['All', ...new Set(state.w.map((w) => w.kind))].map((k) => button('chip:' + k, k, k === chip ? 'active' : '')).join('')}</div>${items.map(card).join('') || `<div class="empty"><h3>${page === 'Saved' ? 'No bookmarks here' : 'Nothing matches yet'}</h3><p>${page === 'Saved' ? 'Use the bookmark icon to keep an update.' : 'Try another category or edit your watches.'}</p>${button(page === 'Saved' ? 'Board' : 'resetFilters', page === 'Saved' ? 'Go to board' : 'Clear filters', 'soft')}</div>`}</section>`;
  $('#board').innerHTML =
    `<div class="intro between"><div><div class="date">${now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</div><h1>${page === 'Board' ? 'Ashok’s board' : page}</h1></div><div class="stats"><span><b>${checked}</b> checked</span>${button('filtered', '<b>' + (checked - all.length) + '</b> filtered out', 'audit') + button('digest', '<b>' + count + '</b> in brief', 'audit')}</div><div class="row">${button('digest', I('newspaper') + 'Daily brief', 'soft') + button('new', I('plus') + 'New watch', 'primary', 'New watch')}</div></div><div class="grid"><div class="stack middle">${page === 'Watches' ? list : feed}</div><aside aria-label="Watch and alert controls" class="stack left">${page === 'Watches' ? '' : list}${budget}</aside><aside aria-label="Markets and source activity" class="stack right">${marketQuotes()}${markets()}${audit}${live}</aside></div>`;
  $('.quiet').setAttribute('aria-pressed', String(state.quiet));
}
const select = (key, label, values, current) =>
  `<label for="${key}">${label}</label><select name="${key}" id="${key}">${values.map((v) => `<option ${v === current ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>`;
function editor(w) {
  modal(
    w ? 'Edit watch' : 'New watch',
    `<form id="editor"><label for="name">Interest or creator</label><input id="name" name="name" placeholder="e.g. Brooklyn shows" required maxlength="55" value="${esc(w?.name || '')}"><label for="link">Original post · optional, stored locally</label><input id="link" name="link" type="url" pattern="https://.+" placeholder="https://…" value="${esc(w?.link || '')}"><div class="row"><div>${select('kind', 'Topic', Object.keys(kinds), w?.kind)}</div><div>${select('source', 'Sample source', ['Organizer', ...new Set(Object.values(kinds).map((k) => k[3])), 'TikTok'], w?.source)}</div></div>${select('mode', 'Delivery', channels, w?.mode)}<label for="skip">Exclude words or phrases</label><input name="skip" id="skip" maxlength="150" placeholder="giveaway, sponsored, recap" value="${esc(w?.skip || '')}"><div id="preview" class="preview" aria-live="polite"></div><div class="actions">${w ? button('pause:' + w.id, w.paused ? 'Resume' : 'Pause', 'soft') + button('delete:' + w.id, 'Delete', 'soft danger') : ''}<button class="primary">${w ? 'Save changes' : 'Create watch'}</button></div></form>`,
  );
  const form = $('#editor');
  if (w?.desk) {
    for (const field of ['name', 'kind', 'link', 'source']) form.elements[field].disabled = true;
  }
  const read = () => {
    const data = Object.fromEntries(new FormData(form));
    if (w?.desk) return { ...w, ...data };
    data.name = data.name.trim();
    return {
      ...w,
      ...data,
      original:
        !!w?.original && data.name === w.name && data.kind === w.kind && data.source === w.source,
    };
  };
  function preview() {
    const v = read();
    if (v.desk) {
      $('#preview').textContent =
        'Publisher headlines and public updates follow this delivery setting.';
      return;
    }
    $('#preview').innerHTML =
      `<b>Sample match · ${kinds[v.kind][4]}</b><p>${esc(title({ ...v, name: v.name || 'Your interest' }))}</p>${route(v)} <small><br>Filtered · ${misses[v.kind] ?? 'Updates that match an excluded word.'}</small>`;
  }
  form.oninput = () => {
    $('#name').setCustomValidity('');
    preview();
  };
  $('#kind').onchange = () => {
    $('#source').value = $('#kind').value === 'Music' ? 'Organizer' : kinds[$('#kind').value][3];
    preview();
  };
  preview();
  form.onsubmit = (e) => {
    e.preventDefault();
    const v = read();
    if (!v.name) {
      $('#name').setCustomValidity('Enter a name');
      $('#name').reportValidity();
      return;
    }
    let message = 'Watch updated';
    if (w) Object.assign(w, v);
    else {
      v.id = crypto.getRandomValues(new Uint32Array(2)).join('-');
      state.w.unshift(v);
      window.phoneUI.focus(v.id);
      message = 'Watch created · ' + route(v);
      if (route(v) === 'In-app alert') {
        state.history.unshift({ id: v.id, title: title(v), day: day() });
        state.seen = false;
      }
      page = 'Board';
      chip = 'All';
      filter = 'Everything';
    }
    finish(message);
  };
}
function finish(msg) {
  sheet.close();
  persist();
  render();
  if (msg) toast(msg);
}
function settings() {
  modal(
    'Alert settings',
    `<form id="prefs">${select(
      'limit',
      'Daily limit',
      Array.from({ length: 10 }, (_, i) => String(i + 1)),
      String(state.limit),
    )}<div class="row"><div><label for="start">Quiet from</label><input type="time" required id="start" value="${state.start}"></div><div><label for="end">Until</label><input type="time" required id="end" value="${state.end}"></div></div><div class="preview">Local time · Quiet hours are ${state.quiet ? 'on' : 'off'}. Toggle them on your board. Overflow goes to your brief. This demo simulates alerts when you create a watch.</div><div class="actions"><button class="primary">Save settings</button></div></form>`,
  );
  $('#prefs').onsubmit = (e) => {
    e.preventDefault();
    const start = $('#start').value,
      end = $('#end').value;
    if (start === end) {
      $('#end').setCustomValidity('Choose a different end time');
      $('#end').reportValidity();
      return;
    }
    Object.assign(state, { start, end, limit: +$('#limit').value });
    finish('Settings saved');
  };
  $('#end').oninput = $('#start').oninput = () => $('#end').setCustomValidity('');
}
async function live() {
  const repo = 'https://github.com/ethereum/go-ethereum/releases/latest';
  modal('Go Ethereum', '<p id="pending">Checking GitHub…</p>');
  const pending = $('#pending');
  try {
    const res = await fetch('https://api.github.com/repos/ethereum/go-ethereum/releases/latest', {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) throw Error();
    const data = await res.json();
    if (pending.isConnected && sheet.open)
      modal(
        'Go Ethereum',
        `<span class="tag">Live · GitHub</span><h3>${esc(data.tag_name)}</h3><p>Published ${esc(new Date(data.published_at).toLocaleString())}</p><a href="${repo}" target="_blank" rel="noreferrer">Read release notes ${I('arrow-up-right')}</a>`,
      );
  } catch {
    if (pending.isConnected && sheet.open)
      modal(
        'Source unavailable',
        `<p>Couldn’t reach GitHub. The demo data remains unchanged.</p><a href="${repo}" target="_blank" rel="noreferrer">Open GitHub</a>`,
      );
  }
}
function detail(w) {
  if (!w) return;
  if (w.desk) {
    const link = httpsUrl(w.link);
    modal(
      w.name,
      `<div class="desk-detail"><div class="desk-byline">${liveBadge(storyLabel(w))}<span>${esc(w.source)}</span><time>${esc(storyTime(w))}</time></div><h3>${esc(title(w))}</h3><p>${esc(w.detail || summary(w))}</p>${w.desk === 'weather' && w.origin === 'Live' ? forecast() : ''}${link ? `<a href="${esc(link)}" target="_blank" rel="noreferrer">Open at ${esc(w.source)} ↗</a>` : ''}<div class="actions">${button('bookmark:' + w.id, I('bookmark') + (saved(w) ? 'Remove bookmark' : 'Save update'), 'soft') + button('close', 'Done', 'primary')}</div></div>`,
    );
    return;
  }
  modal(
    w.name,
    `<span class="tag dim">Sample · ${esc(w.source)}</span><h3>${esc(title(w))}</h3><p>${esc(w.detail ?? (solana(w) ? 'The sample client keeps completed snapshot chunks when a connection drops. This is a software release. It does not indicate a network upgrade or a change in SOL price.' : w.original || w.kind === 'Funds' ? kinds[w.kind][7] : summary(w)))}</p>${w.link?.startsWith('https://') ? '<a target="_blank" rel="noreferrer" href="' + esc(w.link) + '">Open original post ↗</a>' : ''}<div class="preview"><b>Why this appeared</b><p>${kinds[w.kind][4]} match your ${esc(w.name)} watch. ${delivered(w) ? 'Alert recorded today. ' : ''}Current rule · ${route(w)}.</p>${button('edit:' + (w.parent ?? w.id), 'Edit watch ' + I('chevron-right'), 'text')}</div><div class="actions">${button('bookmark:' + w.id, I('bookmark') + (saved(w) ? 'Remove bookmark' : 'Save update'), 'soft') + button('close', 'Done', 'primary')}</div>`,
  );
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (el) runAction(el.dataset.action, el);
});
function runAction(action, el) {
  const [act, id] = action.split(':'),
    w = ['read', 'save', 'bookmark'].includes(act)
      ? (window.phoneUI.findStory(id) ??
        updates().find((x) => x.id === id) ??
        state.savedStories[id])
      : watch(id);
  if (window.phoneUI.handle(act, id, el)) return;
  switch (act) {
    case 'refreshDesk':
      return refreshBriefing();
    case 'cityPicker':
      return changeCity();
    case 'city':
      return setBriefingCity(id);
    case 'center-desk':
      window.phoneUI.focus(id);
      location.hash = 'orbit';
      return;
    case 'quote': {
      const [ticker, name, value, change, series, note] = quotes[id];
      return modal(
        ticker,
        `<small>${name} · SAMPLE · 24H</small><div class="large ${change.startsWith('+') ? 'up' : 'down'}">${value} &nbsp; ${change}${plot(series)}</div><p>${note} These illustrative price changes never trigger alerts.</p>`,
      );
    }
    case 'close':
      sheet.close();
      return;
    case 'Board':
    case 'Watches':
    case 'Saved':
      page = act;
      window.scrollTo(0, 0);
      chip = 'All';
      filter = 'Everything';
      break;
    case 'resetFilters':
      chip = 'All';
      filter = 'Everything';
      break;
    case 'chip':
      chip = id;
      break;
    case 'settings':
      return settings();
    case 'quiet':
      state.quiet = !state.quiet;
      return finish('Quiet hours ' + (state.quiet ? 'on' : 'off'));
    case 'fetch':
      return live();
    case 'read':
      return detail(w);
    case 'new':
    case 'edit':
      return editor(w);
    case 'pause':
      w.paused = !w.paused;
      return finish(w.paused ? 'Watch paused' : 'Watch resumed');
    case 'delete':
      return modal(
        'Delete watch?',
        `<p>This removes ${esc(w.name)} and its bookmarks. Past alerts stay in your history.</p>${button('remove:' + id, 'Delete watch', 'soft danger')}`,
      );
    case 'remove': {
      const removed = new Set([id, ...forWatch(w).map((story) => story.id)]);
      for (const [savedId, story] of Object.entries(state.savedStories)) {
        if (story.parent === id) removed.add(savedId);
      }
      state.w = state.w.filter((x) => x !== w);
      state.saved = state.saved.filter((savedId) => !removed.has(savedId));
      for (const savedId of removed) delete state.savedStories[savedId];
      chip = 'All';
      return finish('Watch deleted');
    }
    case 'bookmark':
    case 'save':
      if (!w) return;
      state.saved = saved(w) ? state.saved.filter((x) => x !== id) : [...state.saved, id];
      if (!saved(w)) delete state.savedStories[id];
      else if (w.desk) state.savedStories[id] = w;
      persist();
      if (!sheet.open && el) {
        el.classList.toggle('saved', saved(w));
        el.setAttribute('aria-label', saved(w) ? 'Unsave' : 'Save');
      }
      window.phoneUI.refresh();
      if (act === 'bookmark') return detail(w);
      if (sheet.open) {
        el.classList.toggle('saved', saved(w));
        el.setAttribute('aria-label', saved(w) ? 'Unsave' : 'Save');
        return;
      }
      if (!document.body.matches('.mobile, .orbit-desktop')) render();
      return toast(saved(w) ? 'Saved to bookmarks' : 'Bookmark removed');
    case 'profile':
      return modal(
        'Ashok · Web alpha',
        `<p>Live weather, public posts, publisher headlines, and market reference rates appear alongside labeled sample updates. Watches, city choice, bookmarks, and settings stay in this browser.</p><div class="actions">${button('settings', 'Alert settings', 'soft') + button('reset', 'Reset demo', 'soft danger')}</div>`,
      );
    case 'reset':
      return modal(
        'Restore demo data?',
        '<p>This clears your watches, saved items and settings.</p>' +
          button('restore', 'Restore defaults', 'soft danger'),
      );
    case 'restore':
      state = initial();
      window.phoneUI.focus('weather');
      page = 'Board';
      chip = 'All';
      filter = 'Everything';
      if (briefing.city !== state.city) {
        finish();
        return setBriefingCity(state.city);
      }
      break;
    case 'alerts':
      state.seen = true;
      persist();
      render();
      return modal(
        'Alert history',
        '<p>Simulated deliveries · in this browser only</p>' +
          state.history
            .map((h) => `<div class="preview"><b>${esc(h.title)}</b><p>${esc(h.day)}</p></div>`)
            .join('') +
          '<div class="actions">' +
          button('settings', 'Alert settings', 'soft') +
          '</div>',
      );
    case 'filter':
      return modal(
        'Filter updates',
        `<div class="actions">${['Everything', 'Alerts only', ...channels].map((v) => button('apply:' + v, v, 'mode ' + (filter === v ? 'active' : ''))).join('')}</div><div class="preview">Alerts only shows today’s deliveries. Other filters use the watch’s selected delivery setting.</div>`,
      );
    case 'apply':
      filter = id;
      break;
    case 'filtered':
      return modal(
        'What got filtered',
        '<p>Simulated totals by watch, with an example of what stayed out.</p>' +
          state.w
            .filter((x) => !x.paused)
            .map(
              (x) =>
                `<div class="preview"><b>${esc(x.name)} · ${filteredCount(x)} filtered</b><p>${misses[x.kind] ?? 'Publisher updates are filtered by your excluded words.'}</p>${forWatch(
                  x,
                )
                  .filter(excluded)
                  .map((story) => '<p>Excluded by keyword · ' + esc(title(story)) + '</p>')
                  .join('')}${button('edit:' + x.id, 'Adjust watch', 'text')}</div>`,
            )
            .join(''),
      );
    case 'digest': {
      const a = updates().filter((w) => active(w) && w.mode !== 'Board only');
      const orderedWatches = [
        ...state.w.filter((watch) => watch.desk),
        ...state.w.filter((watch) => !watch.desk),
      ];
      const groups = orderedWatches.map((watch) =>
        a.filter((story) => (story.parent ?? story.id) === watch.id),
      );
      return modal(
        'Daily brief',
        '<p>Updates from active watches. Board-only items stay outside your brief.</p>' +
          (groups
            .filter((items) => items.length)
            .map(
              (items) =>
                `<section class="brief-group"><h3>${esc(items[0].name)}</h3>${(items[0].desk ? rankedDeskItems(items, 3) : items).map(card).join('')}</section>`,
            )
            .join('') || '<p>No updates for this brief.</p>'),
      );
    }
    case 'search': {
      modal(
        'Search watches & updates',
        '<input aria-label="Search watches and updates" placeholder="Try housing, payments, or a creator…" id="query"><div id="results"></div>',
      );
      const input = $('#query');
      input.focus();
      input.oninput = () => {
        $('#results').innerHTML =
          updates()
            .filter((x) =>
              [x.name, x.source, x.kind, title(x), summary(x)]
                .join(' ')
                .toLowerCase()
                .includes(input.value.trim().toLowerCase()),
            )
            .map(card)
            .join('') || '<div class="empty">No results</div>';
      };
      return input.oninput();
    }
  }
  finish();
}
const orbitCompact = matchMedia('(max-width: 900px)');
orbitCompact.addEventListener('change', () => {
  if (location.hash !== '#board' && location.hash !== '#mobile') render();
});
window.addEventListener('hashchange', () => {
  sheet.close();
  page = 'Board';
  chip = 'All';
  filter = 'Everything';
  window.scrollTo(0, 0);
  render();
});
window.addEventListener('storage', (event) => {
  if (event.key === key && event.newValue) {
    try {
      state = JSON.parse(event.newValue);
      state.savedStories ??= {};
      if (Object.hasOwn(cities, state.city) && state.city !== briefing.city) {
        setBriefingCity(state.city);
      }
      render();
    } catch {}
  }
});
render();

if (location.protocol !== 'file:') {
  refreshBriefing();
  setInterval(() => {
    if (document.visibilityState === 'visible') refreshBriefing();
  }, 10 * 60_000);
}
