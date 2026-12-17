const {
  briefing,
  normalizeLocale,
  addDeskKinds,
  deskWatches,
  deskStories,
  httpsUrl,
  storyLabel,
  storyTime,
  refreshBriefing,
  changeCity,
  setBriefingCity,
  setBriefingLocale,
  setWeatherUnits,
  pickSearchCandidate,
  pickRecentLocale,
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
const key = 'df-alpha-v1',
  tuningKey = 'df_alpha_tuning_v1',
  day = () => new Date().toDateString();

const TUNING_PRESETS = {
  orient: {
    label: 'Orient',
    depth: 'brief',
    halfLife: 72,
    diversity: 50,
    dropCap: 4,
    mindfulGate: false,
    essentialOnly: false,
    stillMotion: false,
  },
  focus: {
    label: 'Focus',
    depth: 'orient',
    halfLife: 108,
    diversity: 40,
    dropCap: 3,
    mindfulGate: true,
    essentialOnly: false,
    stillMotion: true,
  },
  essential: {
    label: 'Essential only',
    depth: 'orient',
    halfLife: 96,
    diversity: 50,
    dropCap: 3,
    mindfulGate: true,
    essentialOnly: true,
    stillMotion: true,
  },
};

const TICKER_STREAMS = [
  ['markets', 'Markets'],
  ['weather', 'Weather'],
  ['headlines', 'Headlines'],
];
const TICKER_SPEEDS = [
  ['gentle', 'Gentle'],
  ['slow', 'Slow'],
  ['steady', 'Steady'],
];
const TICKER_STREAM_IDS = TICKER_STREAMS.map(([id]) => id);

function defaultTuning() {
  return {
    uiMode: 'simple',
    preset: 'orient',
    depth: 'brief',
    halfLife: 72,
    diversity: 50,
    dropCap: 4,
    mindfulGate: false,
    essentialOnly: false,
    stillMotion: false,
    privacy: false,
    tickerEnabled: false,
    tickerSpeed: 'slow',
    tickerStreams: [...TICKER_STREAM_IDS],
    mutedTopics: {},
    ledger: [],
  };
}

function normalizeTuning(raw) {
  const base = defaultTuning();
  if (!raw || typeof raw !== 'object') return base;
  const uiMode = raw.uiMode === 'advanced' ? 'advanced' : 'simple';
  const depth = ['orient', 'brief', 'deep'].includes(raw.depth) ? raw.depth : base.depth;
  const preset = ['orient', 'focus', 'essential', 'custom'].includes(raw.preset)
    ? raw.preset
    : base.preset;
  const halfLife = Math.max(24, Math.min(168, Math.round(Number(raw.halfLife) || base.halfLife)));
  const diversity = Math.max(
    0,
    Math.min(
      50,
      Math.round(Number.isFinite(Number(raw.diversity)) ? Number(raw.diversity) : base.diversity),
    ),
  );
  const dropCap = [3, 4, 5, 99].includes(Number(raw.dropCap)) ? Number(raw.dropCap) : base.dropCap;
  const tickerSpeed = ['gentle', 'slow', 'steady'].includes(raw.tickerSpeed)
    ? raw.tickerSpeed
    : base.tickerSpeed;
  const tickerStreams = Array.isArray(raw.tickerStreams)
    ? TICKER_STREAM_IDS.filter((id) => raw.tickerStreams.includes(id))
    : [...base.tickerStreams];
  const mutedTopics = {};
  const now = Date.now();
  if (raw.mutedTopics && typeof raw.mutedTopics === 'object') {
    for (const [k, exp] of Object.entries(raw.mutedTopics)) {
      if (typeof k === 'string' && Number.isFinite(Number(exp)) && Number(exp) > now) {
        mutedTopics[k] = Number(exp);
      }
    }
  }
  const ledger = Array.isArray(raw.ledger) ? raw.ledger.slice(0, 20) : [];
  return {
    uiMode,
    preset,
    depth,
    halfLife,
    diversity,
    dropCap,
    mindfulGate: Boolean(raw.mindfulGate),
    essentialOnly: Boolean(raw.essentialOnly),
    stillMotion: Boolean(raw.stillMotion),
    privacy: Boolean(raw.privacy),
    tickerEnabled: Boolean(raw.tickerEnabled),
    tickerSpeed,
    tickerStreams,
    mutedTopics,
    ledger,
  };
}

function isDefaultTuning(t) {
  const base = defaultTuning();
  return (
    t.preset === base.preset &&
    t.depth === base.depth &&
    t.halfLife === base.halfLife &&
    t.diversity === base.diversity &&
    t.dropCap === base.dropCap &&
    Boolean(t.mindfulGate) === base.mindfulGate &&
    Boolean(t.essentialOnly) === base.essentialOnly &&
    Boolean(t.stillMotion) === base.stillMotion &&
    Boolean(t.privacy) === base.privacy &&
    Boolean(t.tickerEnabled) === base.tickerEnabled &&
    t.tickerSpeed === base.tickerSpeed &&
    (t.tickerStreams || []).join(',') === base.tickerStreams.join(',') &&
    Object.keys(t.mutedTopics || {}).length === 0
  );
}

function formatHalfLifeDays(hours) {
  const days = hours / 24;
  if (days === 1) return '1 day';
  return Number.isInteger(days) ? `${days} days` : `${days.toFixed(1)} days`;
}

function describeTuning(t) {
  const summaryByPreset = {
    orient: {
      title: 'Orient (default)',
      lead: 'Balanced daily scan with short summaries, mixed publishers, and quiet stories fading after 3 days.',
    },
    focus: {
      title: 'Focus',
      lead: 'Quieter and still — headlines only, shorter lists, paused paging, and no globe coasting.',
    },
    essential: {
      title: 'Essential only',
      lead: 'Weather, local updates, and urgent alerts stay in view while secondary topics rest on the shelf.',
    },
    custom: {
      title: 'Custom settings active',
      lead: 'Adjusted in Advanced. Pick a preset above to return to defaults, or switch to Advanced to edit individual controls.',
    },
  };
  const header = summaryByPreset[t.preset] || summaryByPreset.custom;

  const depthBadge =
    t.depth === 'orient' ? '30s Orient' : t.depth === 'deep' ? '10m Deep' : '2m Brief';
  const capBadge = t.dropCap >= 99 ? 'All items' : `${t.dropCap} max`;
  const readingText =
    t.depth === 'orient'
      ? 'Headlines only (30-second scan) so you can check state without body copy.'
      : t.depth === 'deep'
        ? 'Expanded summaries on related updates (10-minute deep read) so you can read in place.'
        : 'Headline plus a one-sentence summary (2-minute brief) for quick orientation.';

  const capText =
    t.dropCap >= 99
      ? 'Shows all related updates per topic'
      : `Caps each topic at ${t.dropCap} related updates`;
  const pacingText = t.mindfulGate
    ? `${capText}, and pauses full lists every 4 items so you choose when to load more.`
    : `${capText}, with full lists available on demand.`;

  const fadeWindow = formatHalfLifeDays(t.halfLife);
  const freshnessText =
    t.halfLife <= 48
      ? `Favors the latest updates; quiet stories fade after ${fadeWindow}.`
      : t.halfLife >= 108
        ? `Keeps durable stories visible longer; quiet stories fade after ${fadeWindow}.`
        : `Balances new and ongoing stories; quiet stories fade after ${fadeWindow}.`;
  const mixText =
    t.diversity > 0
      ? `Reserves at least ${t.diversity}% of related slots for distinct publishers.`
      : 'Ranks purely by relevance without a publisher diversity floor.';

  const scopeText = t.essentialOnly
    ? 'Shows essential topics only (weather, local, urgent alerts).'
    : 'Shows all active watches.';
  const motionText = t.stillMotion
    ? 'Still motion is on so the sphere settles immediately without coasting.'
    : 'Standard motion is on and respects your system reduced-motion setting.';
  const tickerText = t.tickerEnabled
    ? `Top ticker is on (${t.tickerSpeed} drift).`
    : 'Top ticker is off for a single-row header.';

  const categories = [
    {
      id: 'reading',
      icon: 'newspaper',
      title: 'Reading & pacing',
      badge: `${depthBadge} · ${capBadge}`,
      text: `${readingText} ${pacingText}`,
    },
    {
      id: 'ranking',
      icon: 'sliders-horizontal',
      title: 'Ranking & freshness',
      badge: `${fadeWindow} · ${t.diversity}% distinct`,
      text: `${freshnessText} ${mixText}`,
    },
    {
      id: 'scope',
      icon: 'orbit',
      title: 'Scope & motion',
      badge: `${t.essentialOnly ? 'Essential only' : 'All watches'} · ${t.tickerEnabled ? 'Ticker on' : t.stillMotion ? 'Still' : 'Standard'}`,
      text: `${scopeText} ${motionText} ${tickerText}`,
    },
  ];

  return {
    title: header.title,
    lead: header.lead,
    categories,
    choices: categories.map((c) => [c.title, c.text]),
  };
}

function encodeTuningCode(t) {
  const cap = t.dropCap >= 99 ? 'ALL' : String(t.dropCap);
  const tokens = [
    'DF-TUNE-v1',
    'PRE-' + t.preset.toUpperCase(),
    'DEP-' + t.depth.toUpperCase(),
    'HL-' + t.halfLife + 'H',
    'DIV-' + t.diversity,
    'CAP-' + cap,
    'MG-' + (t.mindfulGate ? '1' : '0'),
    'ESS-' + (t.essentialOnly ? '1' : '0'),
    'STL-' + (t.stillMotion ? '1' : '0'),
  ];
  if (t.tickerEnabled) {
    tokens.push('TKR-1', 'TSPD-' + (t.tickerSpeed || 'slow').toUpperCase());
    const streamCode = (t.tickerStreams || []).map((s) => s[0].toUpperCase()).join('') || 'NONE';
    tokens.push('TSTR-' + streamCode);
  }
  return tokens.join('::');
}

function decodeTuningCode(raw) {
  const str = String(raw || '')
    .trim()
    .toUpperCase();
  if (!str.startsWith('DF-TUNE-V1::') || str.length > 280) return null;
  const tokens = str.split('::').slice(1);
  const patch = { preset: 'custom' };
  let recognized = 0;
  for (const tok of tokens) {
    const pre = /^PRE-(ORIENT|FOCUS|ESSENTIAL|CUSTOM)$/.exec(tok);
    if (pre) {
      patch.preset = pre[1].toLowerCase();
      recognized++;
      continue;
    }
    const dep = /^DEP-(ORIENT|BRIEF|DEEP)$/.exec(tok);
    if (dep) {
      patch.depth = dep[1].toLowerCase();
      recognized++;
      continue;
    }
    const hl = /^HL-(\d{2,3})H$/.exec(tok);
    if (hl) {
      patch.halfLife = Math.max(24, Math.min(168, Number(hl[1])));
      recognized++;
      continue;
    }
    const div = /^DIV-(\d{1,2})$/.exec(tok);
    if (div) {
      patch.diversity = Math.max(0, Math.min(50, Number(div[1])));
      recognized++;
      continue;
    }
    const cap = /^CAP-(3|4|5|ALL)$/.exec(tok);
    if (cap) {
      patch.dropCap = cap[1] === 'ALL' ? 99 : Number(cap[1]);
      recognized++;
      continue;
    }
    const mg = /^MG-([01])$/.exec(tok);
    if (mg) {
      patch.mindfulGate = mg[1] === '1';
      recognized++;
      continue;
    }
    const ess = /^ESS-([01])$/.exec(tok);
    if (ess) {
      patch.essentialOnly = ess[1] === '1';
      recognized++;
      continue;
    }
    const stl = /^STL-([01])$/.exec(tok);
    if (stl) {
      patch.stillMotion = stl[1] === '1';
      recognized++;
      continue;
    }
    const tkr = /^TKR-([01])$/.exec(tok);
    if (tkr) {
      patch.tickerEnabled = tkr[1] === '1';
      recognized++;
      continue;
    }
    const tspd = /^TSPD-(GENTLE|SLOW|STEADY)$/.exec(tok);
    if (tspd) {
      patch.tickerSpeed = tspd[1].toLowerCase();
      recognized++;
      continue;
    }
    const tstr = /^TSTR-(NONE|[MWH]{1,3})$/.exec(tok);
    if (tstr) {
      const code = tstr[1];
      const map = { M: 'markets', W: 'weather', H: 'headlines' };
      patch.tickerStreams =
        code === 'NONE'
          ? []
          : TICKER_STREAM_IDS.filter((id) => [...code].some((ch) => map[ch] === id));
      recognized++;
    }
  }
  return recognized > 0 ? patch : null;
}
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
  const defaultLocale = normalizeLocale('nyc');
  return {
    hasSolanaSeed: true,
    hasDeskSeed: true,
    city: defaultLocale.id,
    locale: defaultLocale,
    units: 'auto',
    recentLocales: [],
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
    tuning: defaultTuning(),
  };
}
let state = loadBoard(),
  page = 'Board',
  chip = 'All',
  filter = 'Everything',
  tuneOpener = null,
  timer;
function loadBoard() {
  let loaded = initial();
  let standalone;
  try {
    loaded = JSON.parse(localStorage.getItem(window.alphaWorkspace.key(key))) || loaded;
    standalone = JSON.parse(localStorage.getItem(window.alphaWorkspace.key(tuningKey)));
  } catch {}
  loaded.tuning = normalizeTuning(loaded.tuning || standalone);
  loaded.savedStories ??= {};
  loaded.recentLocales = Array.isArray(loaded.recentLocales) ? loaded.recentLocales : [];
  window.alphaScenarios?.ensureSeededWatches?.(loaded.w);
  return loaded;
}
const persist = () => {
  try {
    localStorage.setItem(window.alphaWorkspace.key(key), JSON.stringify(state));
    localStorage.setItem(window.alphaWorkspace.key(tuningKey), JSON.stringify(state.tuning));
  } catch {
    toast('Changes last for this session only');
  }
};

function selectWorkspace(accountId) {
  if (!window.alphaWorkspace.select(accountId)) return false;
  if (sheet.open) sheet.close();
  window.alphaScenarios?.reload?.();
  state = loadBoard();
  page = 'Board';
  chip = 'All';
  filter = 'Everything';
  window.alphaSatellites.reload();
  window.orbitAppearance.load();
  window.phoneUI.resetWorkspace();
  window.alphaBriefing.resetDeskSource();
  briefing.units = ['auto', 'imperial', 'metric'].includes(state.units) ? state.units : 'auto';
  state.units = briefing.units;
  setBriefingLocale(state.locale || state.city, false);
  return true;
}

function cleanExpiredMutes() {
  const now = Date.now();
  let changed = false;
  for (const [id, exp] of Object.entries(state.tuning.mutedTopics || {})) {
    if (!Number.isFinite(exp) || exp <= now) {
      delete state.tuning.mutedTopics[id];
      changed = true;
    }
  }
  if (changed) persist();
}

function isTopicMuted(watchId) {
  const exp = state.tuning?.mutedTopics?.[watchId];
  if (!exp) return false;
  if (exp <= Date.now()) {
    delete state.tuning.mutedTopics[watchId];
    return false;
  }
  return true;
}

function activeMutedIds() {
  cleanExpiredMutes();
  return Object.keys(state.tuning.mutedTopics || {});
}

function syncTuningBody() {
  const t = state.tuning;
  const inOrbit =
    location.hash !== '#board' &&
    location.hash !== '#welcome' &&
    !location.hash.startsWith('#welcome?') &&
    !window.alphaOnboarding.accountPage();
  document.body.classList.toggle('tune-orient', t.depth === 'orient');
  document.body.classList.toggle('tune-deep', t.depth === 'deep');
  document.body.classList.toggle('tune-still', Boolean(t.stillMotion));
  document.body.classList.toggle('tune-privacy', Boolean(t.privacy));
  document.body.classList.toggle('tune-essential', Boolean(t.essentialOnly));
  document.body.classList.toggle('has-ticker', Boolean(t.tickerEnabled) && inOrbit);
}

function snapshotTuning(t) {
  return {
    preset: t.preset,
    depth: t.depth,
    halfLife: t.halfLife,
    diversity: t.diversity,
    dropCap: t.dropCap,
    mindfulGate: t.mindfulGate,
    essentialOnly: t.essentialOnly,
    stillMotion: t.stillMotion,
    privacy: t.privacy,
    tickerEnabled: t.tickerEnabled,
    tickerSpeed: t.tickerSpeed,
    tickerStreams: [...(t.tickerStreams || [])],
    mutedTopics: { ...t.mutedTopics },
  };
}

function applyTuningPatch(patch, actor, reason, silent = false) {
  const prev = snapshotTuning(state.tuning);
  const nextMuted = patch.mutedTopics ? { ...patch.mutedTopics } : state.tuning.mutedTopics;
  const next = normalizeTuning({ ...state.tuning, ...patch, mutedTopics: nextMuted });
  next.ledger = [
    {
      id: String(Date.now()),
      at: new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }),
      actor,
      reason,
      prev,
    },
    ...state.tuning.ledger,
  ].slice(0, 20);
  state.tuning = next;
  syncTuningBody();
  persist();
  render();
  if (!silent && reason) toast(reason);
}

function undoLastTuning() {
  const [latest, ...rest] = state.tuning.ledger || [];
  if (!latest?.prev) {
    toast('No tuning changes to undo');
    return;
  }
  state.tuning = normalizeTuning({
    ...latest.prev,
    uiMode: state.tuning.uiMode,
    ledger: rest,
  });
  syncTuningBody();
  persist();
  render();
  toast('Undid · ' + latest.reason);
}

window.alphaTuning = {
  get: () => state.tuning,
  presets: TUNING_PRESETS,
  normalize: normalizeTuning,
  describe: (t = state.tuning) => describeTuning(t),
  isMuted: isTopicMuted,
  mutedIds: activeMutedIds,
  encode: (t = state.tuning) => encodeTuningCode(t),
  decode: decodeTuningCode,
  apply: applyTuningPatch,
  undo: undoLastTuning,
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
briefing.locale = normalizeLocale(state.locale || state.city);
briefing.city = briefing.locale.presetKey || briefing.locale.id;
briefing.units = ['auto', 'imperial', 'metric'].includes(state.units) ? state.units : 'auto';
state.locale = briefing.locale;
state.city = briefing.city;
state.units = briefing.units;
state.recentLocales = Array.isArray(state.recentLocales) ? state.recentLocales : [];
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
const active = (w) => !w.paused && !excluded(w) && !isTopicMuted(w.parent ?? w.id);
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
function modal(heading, body, cls = '') {
  sheet.className = cls;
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
  const masked = Boolean(state.tuning?.privacy);
  return `<section class="panel"><div class="between cap"><h2>Markets</h2><small>24H · SAMPLE</small></div>${quotes.map(([ticker, name, value, change, series], i) => button('quote:' + i, `<span><strong>${ticker}</strong><small>${name}</small></span>${plot(series)}<span>${masked ? '<b aria-label="Masked while Privacy Curtain is active">••••</b><small>Masked</small>' : `<b>${value}</b><small>${change}</small>`}</span>`, 'quote ' + (change.startsWith('+') ? 'up' : 'down'))).join('')}</section>`;
}
function render() {
  syncTuningBody();
  cleanExpiredMutes();
  window.phoneUI.dispose();
  const accountPage = window.alphaOnboarding.accountPage();
  const welcome =
    accountPage || location.hash === '#welcome' || location.hash.startsWith('#welcome?');
  const orbit = !welcome && location.hash !== '#board';
  const mobile =
    orbit &&
    (location.hash === '#mobile' ||
      document.documentElement.hasAttribute('data-mobile') ||
      orbitCompact.matches);
  document.body.classList.toggle('welcome-mode', welcome);
  document.body.classList.toggle('mobile', mobile);
  document.body.classList.toggle('orbit-desktop', orbit && !mobile);
  const owner = window.alphaOnboarding?.ownerName?.();
  if (accountPage) {
    document.title = accountPage === 'login' ? 'Sign in · DayFlow' : 'Request an account · DayFlow';
  } else {
    document.title = welcome
      ? 'DayFlow · Welcome & setup'
      : orbit
        ? `DayFlow · ${owner ? `${owner}’s orbit` : 'Your orbit'}`
        : 'DayFlow · Your board';
  }
  if (welcome && window.alphaOnboarding) return window.alphaOnboarding.render();
  const now = new Date(),
    all = updates().filter(active),
    running = state.w.filter((w) => !w.paused),
    count = all.filter((w) => w.mode !== 'Board only').length,
    checked = running.reduce((a, w) => a + checkedCount(w), 0);
  if (orbit) return window.phoneUI.render(all, !mobile);
  const signedIn = window.alphaOnboarding.hasLiveSession();
  $('#top').innerHTML =
    button('Board', '<span class="brand-logo" aria-hidden="true"></span>DayFlow', 'brand') +
    `<nav>${['Board', 'Watches', 'Saved'].map((p, i) => button(p, I(['layout-grid', 'radio', 'bookmark'][i]) + p, page === p ? 'active' : '')).join('')}${button('orbit', I('orbit') + 'Orbit')}</nav><div class="tools">${refreshControl()}${button('tune', I('sliders-horizontal') + 'Tune', 'soft', 'Tune board')}${button('welcome', I('badge-check') + 'Setup', 'soft')}${button(signedIn ? 'logout' : 'login', signedIn ? 'Sign out' : 'Sign in', 'soft session-trigger')}${icon('privacy', state.tuning.privacy ? 'eye-off' : 'eye', state.tuning.privacy ? 'Privacy curtain on — show figures' : 'Turn privacy curtain on', state.tuning.privacy ? 'active' : '')}${icon('search', 'search', 'Search') + icon('alerts', 'bell', 'Alert history', state.history.length && !state.seen ? 'dot' : '') + button('profile', esc(owner || 'Guest'), 'avatar', 'Profile')}</div>`;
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
    `<div class="intro between"><div><div class="date">${now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</div><h1>${page === 'Board' ? (owner ? `${esc(owner)}’s board` : 'Your board') : page}</h1></div><div class="stats"><span><b>${checked}</b> checked</span>${button('filtered', '<b>' + (checked - all.length) + '</b> filtered out', 'audit') + button('digest', '<b>' + count + '</b> in brief', 'audit')}</div><div class="row">${button('digest', I('newspaper') + 'Daily brief', 'soft') + button('new', I('plus') + 'New watch', 'primary', 'New watch')}</div></div><div class="grid"><div class="stack middle">${page === 'Watches' ? list : feed}</div><aside aria-label="Watch and alert controls" class="stack left">${page === 'Watches' ? '' : list}${budget}</aside><aside aria-label="Markets and source activity" class="stack right">${marketQuotes()}${markets()}${audit}${live}</aside></div>`;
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
        v.desk === 'catalog'
          ? 'Catalog watches can include labeled sample updates.'
          : 'Publisher headlines and public updates follow this delivery setting.';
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
function buildSavedDigestMarkdown() {
  const items = bookmarks();
  const stamp = new Date().toISOString().slice(0, 10);
  if (!items.length) return `# DayFlow — Saved Digest (${stamp})\n\nNo saved items yet.\n`;
  const sections = items.map((item) => {
    const link = httpsUrl(item.link);
    const meta = [item.name, item.source, storyTime(item) || storyLabel(item)]
      .filter(Boolean)
      .join(' · ');
    const body = item.detail || summary(item);
    return `## ${title(item)}\n\n_${meta}_\n\n${body}${link ? `\n\nSource: ${link}` : ''}`;
  });
  return `# DayFlow — Saved Digest (${stamp})\n\n${sections.join('\n\n---\n\n')}\n`;
}

function copyPlainText(text, successMsg) {
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(
      () => toast(successMsg),
      () => fallbackCopyText(text, successMsg),
    );
  } else {
    fallbackCopyText(text, successMsg);
  }
}

function fallbackCopyText(text, successMsg) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
    toast(successMsg);
  } catch {
    toast('Copy unavailable in this browser');
  }
  ta.remove();
}

function downloadDigestMarkdown() {
  const md = buildSavedDigestMarkdown();
  const stamp = new Date().toISOString().slice(0, 10);
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `dayflow-saved-digest-${stamp}.md`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  toast('Downloaded Saved Digest (.md)');
}

function closeSheetAndRestoreFocus() {
  const opener = tuneOpener;
  tuneOpener = null;
  sheet.close();
  if (opener?.isConnected) opener.focus({ preventScroll: true });
}

function tuneDialog(opener, focusAction = '') {
  if (opener) tuneOpener = opener;
  cleanExpiredMutes();
  const t = state.tuning;
  const isAdvanced = t.uiMode === 'advanced';
  const mutedIds = activeMutedIds();
  const savedCount = bookmarks().length;
  const code = encodeTuningCode(t);
  const hlLabel =
    t.halfLife <= 48
      ? `${t.halfLife}h · Latest`
      : t.halfLife >= 108
        ? `${t.halfLife}h · Durable`
        : `${t.halfLife}h · Balanced`;
  const capLabels = [
    [3, '3'],
    [4, '4'],
    [5, '5'],
    [99, 'All'],
  ];
  const depthLabels = [
    ['orient', '30s Orient'],
    ['brief', '2m Brief'],
    ['deep', '10m Deep'],
  ];
  const presetButtons = Object.entries(TUNING_PRESETS)
    .map(
      ([id, p]) =>
        `<button type="button" data-action="tune-preset:${id}" class="mode${t.preset === id ? ' active' : ''}" aria-pressed="${t.preset === id}">${esc(p.label)}</button>`,
    )
    .join('');
  const privacyButton = `<button type="button" data-action="privacy" class="mode${t.privacy ? ' active' : ''}" aria-pressed="${Boolean(t.privacy)}">${I(t.privacy ? 'eye-off' : 'eye')}${t.privacy ? 'Privacy curtain: On (P)' : 'Privacy curtain: Off (P)'}</button>`;
  const tickerToggleButton = `<button type="button" data-action="tune-ticker" class="mode${t.tickerEnabled ? ' active' : ''}" aria-pressed="${Boolean(t.tickerEnabled)}">${I('radio')}${t.tickerEnabled ? 'Top ticker: On' : 'Top ticker: Off'}</button>`;
  const tickerSpeedPills = TICKER_SPEEDS.map(
    ([id, label]) =>
      `<button type="button" data-action="tune-ticker-speed:${id}" class="mode${t.tickerSpeed === id ? ' active' : ''}" aria-pressed="${t.tickerSpeed === id}">${esc(label)}</button>`,
  ).join('');
  const tickerStreamPills = TICKER_STREAMS.map(([id, label]) => {
    const on = (t.tickerStreams || []).includes(id);
    return `<button type="button" data-action="tune-ticker-stream:${id}" class="mode${on ? ' active' : ''}" aria-pressed="${on}">${esc(label)}</button>`;
  }).join('');
  const tickerSubblock = (alwaysShowDials) => `<div class="tune-subblock">
            <div class="tune-row">${tickerToggleButton}</div>
            ${
              t.tickerEnabled || alwaysShowDials
                ? `<div class="between tune-subrow">
                    <span>Ticker streams</span>
                    <div class="tune-pills" role="group" aria-label="Ticker streams">${tickerStreamPills}</div>
                  </div>
                  <div class="between tune-subrow">
                    <span>Drift speed</span>
                    <div class="tune-pills" role="group" aria-label="Ticker drift speed">${tickerSpeedPills}</div>
                  </div>
                  <small>Pauses automatically on hover, focus, Still motion, or reduced motion.</small>`
                : '<small>Optional slow-moving strip below the top bar for markets, weather, or headlines.</small>'
            }
          </div>`;
  const mutedChips = mutedIds
    .map((id) => {
      const target = watch(id);
      const exp = t.mutedTopics[id];
      const hrs = Math.max(1, Math.ceil((exp - Date.now()) / 3600000));
      return button(
        'unmute-topic:' + id,
        `${esc(target?.name || id)} (${hrs}h) ${I('x')}`,
        'soft',
        'Unmute ' + (target?.name || id),
      );
    })
    .join('');

  const summaryInfo = describeTuning(t);
  const modified = !isDefaultTuning(t);
  const modeSwitcher = `<section class="tune-toolbar">
        <div class="tune-toolbar-actions">
          ${button('satellites', I('orbit') + 'My satellites', 'soft sat-edit')}
          ${button('scenarios', I('layers') + 'Scenarios', 'soft')}
        </div>
        <div class="between">
          <div class="tune-view-switch" role="group" aria-label="Tune board mode">
            <button type="button" data-action="tune-view:simple" class="mode${!isAdvanced ? ' active' : ''}" aria-pressed="${!isAdvanced}">Simple</button>
            <button type="button" data-action="tune-view:advanced" class="mode${isAdvanced ? ' active' : ''}" aria-pressed="${isAdvanced}">Advanced</button>
          </div>
          <small>Local only · Focus-lock safe</small>
        </div>
        <small>${
          isAdvanced
            ? 'All reading, ranking, protection, portability, and history controls organized by category.'
            : 'Default choices organized by category and explained in plain language. Switch to Advanced anytime to adjust individual dials.'
        }</small>
      </section>`;

  const presetBar = `<section class="tune-preset-bar" aria-label="Mode preset">
        <div class="tune-preset-top">
          <div class="tune-cat-title">
            ${I('compass')}
            <h3>Mode preset</h3>
            ${t.preset === 'custom' ? '<span class="tag">Custom</span>' : ''}
          </div>
          <div class="tune-pills" role="group" aria-label="Mode presets">
            ${presetButtons}
          </div>
        </div>
        <p class="tune-preset-lead"><strong>${esc(summaryInfo.title)}</strong> — ${esc(summaryInfo.lead)}</p>
      </section>`;

  let bodyHtml = '';
  if (!isAdvanced) {
    const protectionBadge =
      (t.privacy ? 'Privacy on' : 'Privacy off') +
      (mutedIds.length ? ` · ${mutedIds.length} muted` : '');
    bodyHtml = `${modeSwitcher}
      ${presetBar}

      <div class="tune-cat-grid tune-summary-card" aria-label="Active tuning by category">
        ${summaryInfo.categories
          .map(
            (cat) => `<section class="tune-cat" data-category="${cat.id}">
              <div class="tune-cat-head">
                <div class="tune-cat-title">${I(cat.icon)}<h3>${esc(cat.title)}</h3></div>
                <span class="tune-cat-badge">${esc(cat.badge)}</span>
              </div>
              <p class="tune-cat-copy">${esc(cat.text)}</p>
              ${cat.id === 'scope' ? tickerSubblock(false) : ''}
            </section>`,
          )
          .join('')}

        <section class="tune-cat" data-category="protection">
          <div class="tune-cat-head">
            <div class="tune-cat-title">${I('shield-check')}<h3>Protection &amp; mutes</h3></div>
            <span class="tune-cat-badge">${esc(protectionBadge)}</span>
          </div>
          <div class="tune-row">
            ${privacyButton}
          </div>
          <small>Privacy curtain masks market figures with structural text redaction (••••), never blur alone.</small>
          ${
            mutedIds.length
              ? `<div class="tune-subblock"><small>Muted for 24h (click to unmute)</small><div class="tune-chips">${mutedChips}</div></div>`
              : '<small>No topics are muted right now. Use Mute on any topic to quiet it for 24 hours.</small>'
          }
        </section>
      </div>

      <footer class="tune-footer">
        ${button(
          'tune-view:advanced',
          (t.preset === 'custom'
            ? 'Edit custom settings in Advanced'
            : 'Adjust individual dials in Advanced') + I('arrow-right'),
          'text',
        )}
        <div class="actions">
          ${t.ledger.length ? button('undo-tuning', I('undo-2') + 'Undo last change', 'soft') : ''}
          ${modified ? button('tune-reset', 'Reset to defaults', 'soft danger') : ''}
          ${button('close', 'Done', 'primary')}
        </div>
      </footer>`;
  } else {
    bodyHtml = `${modeSwitcher}
      ${presetBar}

      <div class="tune-cat-grid tune-cat-grid--advanced" aria-label="Advanced tuning categories">
        <section class="tune-cat" data-category="reading">
          <div class="tune-cat-head">
            <div class="tune-cat-title">${I('newspaper')}<h3>Reading &amp; pacing</h3></div>
            <small>Depth &amp; list cap</small>
          </div>
          <p class="tune-cat-desc">Choose how much text and how many related updates appear per topic.</p>
          <div class="tune-pills" role="group" aria-label="Reading depth">
            ${depthLabels
              .map(
                ([id, label]) =>
                  `<button type="button" data-action="tune-depth:${id}" class="mode${t.depth === id ? ' active' : ''}" aria-pressed="${t.depth === id}">${esc(label)}</button>`,
              )
              .join('')}
          </div>
          <div class="between tune-subrow">
            <span>Related items cap</span>
            <div class="tune-pills" role="group" aria-label="Related items cap">
              ${capLabels
                .map(
                  ([val, label]) =>
                    `<button type="button" data-action="tune-cap:${val}" class="mode${t.dropCap === val ? ' active' : ''}" aria-pressed="${t.dropCap === val}">${esc(label)}</button>`,
                )
                .join('')}
            </div>
          </div>
          <label class="tune-check"><input id="tune-mindful" type="checkbox" ${t.mindfulGate ? 'checked' : ''}><span>Mindful paging — load 4 updates at a time in full lists</span></label>
        </section>

        <section class="tune-cat" data-category="ranking">
          <div class="tune-cat-head">
            <div class="tune-cat-title">${I('sliders-horizontal')}<h3>Ranking &amp; freshness</h3></div>
            <small>Decay &amp; diversity</small>
          </div>
          <p class="tune-cat-desc">Control how quickly quiet stories fade and how widely publishers are mixed.</p>
          <div class="tune-slider-block">
            <div class="between"><label for="tune-halflife">Half-life (Latest ↔ Durable)</label><output id="tune-hl-out" class="tabular">${esc(hlLabel)}</output></div>
            <input id="tune-halflife" class="tune-range" type="range" min="24" max="168" step="12" value="${t.halfLife}">
          </div>
          <div class="tune-slider-block">
            <div class="between"><label for="tune-diversity">Distinct source floor</label><output id="tune-div-out" class="tabular">${t.diversity}% distinct</output></div>
            <input id="tune-diversity" class="tune-range" type="range" min="0" max="50" step="10" value="${t.diversity}">
          </div>
        </section>

        <section class="tune-cat" data-category="protection">
          <div class="tune-cat-head">
            <div class="tune-cat-title">${I('shield-check')}<h3>Protection &amp; motion</h3></div>
            <small>Privacy &amp; stillness</small>
          </div>
          <p class="tune-cat-desc">Mask sensitive figures on screen and calm board and sphere movement.</p>
          <div class="tune-row">
            ${privacyButton}
          </div>
          <small>Privacy curtain masks market figures with structural text redaction (••••), never blur alone.</small>
          <label class="tune-check"><input id="tune-still" type="checkbox" ${t.stillMotion ? 'checked' : ''}><span>Still motion — settle sphere immediately with no coasting</span></label>
          ${tickerSubblock(true)}
        </section>

        <section class="tune-cat" data-category="mutes">
          <div class="tune-cat-head">
            <div class="tune-cat-title">${I('bell-off')}<h3>Muted topics (24h)</h3></div>
            <small>${mutedIds.length} active</small>
          </div>
          <p class="tune-cat-desc">Quiet topics stay shelved for 24 hours or until you restore them here.</p>
          ${
            mutedIds.length
              ? `<div class="tune-chips">${mutedChips}</div>`
              : '<small>No topics muted right now. Use the mute icon on any focused topic.</small>'
          }
        </section>

        <section class="tune-cat" data-category="portability">
          <div class="tune-cat-head">
            <div class="tune-cat-title">${I('bookmark')}<h3>Digest &amp; profile code</h3></div>
            <small>${savedCount} saved</small>
          </div>
          <p class="tune-cat-desc">Export bookmarked items or transfer tuning settings without personal data.</p>
          <div class="tune-row">
            ${button('export-digest-copy', I('bookmark') + 'Copy digest (.md)', 'soft')}
            ${button('export-digest-dl', 'Download .md', 'soft')}
          </div>
          <div class="tune-code-block">
            <label for="tune-code-out">Shareable profile code (zero personal data)</label>
            <div class="tune-code-row">
              <input id="tune-code-out" type="text" readonly value="${esc(code)}">
              ${button('tune-copy-code', 'Copy', 'soft')}
            </div>
            <label for="tune-code-in">Import a profile code</label>
            <div class="tune-code-row">
              <input id="tune-code-in" type="text" placeholder="DF-TUNE-v1::PRE-FOCUS::...">
              ${button('tune-import-code', 'Apply', 'primary')}
            </div>
          </div>
        </section>

        <section class="tune-cat" data-category="history">
          <div class="tune-cat-head">
            <div class="tune-cat-title">${I('clock-3')}<h3>Tuning history</h3></div>
            <small>${t.ledger.length} recorded</small>
          </div>
          <p class="tune-cat-desc">Every change is logged locally so you can step back in one click.</p>
          ${
            t.ledger.length
              ? `<ul class="tune-ledger">${t.ledger
                  .slice(0, 5)
                  .map(
                    (entry) =>
                      `<li><span>${esc(entry.reason)}</span><small class="tabular">${esc(entry.at)}</small></li>`,
                  )
                  .join('')}</ul>`
              : '<small>No changes recorded yet.</small>'
          }
        </section>
      </div>

      <footer class="tune-footer">
        <small>Switching back to Simple keeps your active settings.</small>
        <div class="actions">
          ${t.ledger.length ? button('undo-tuning', I('undo-2') + 'Undo last change', 'soft') : ''}
          ${button('tune-reset', 'Reset tuning', 'soft danger')}
          ${button('close', 'Done', 'primary')}
        </div>
      </footer>`;
  }

  modal('Tune board', `<div class="tune-form">${bodyHtml}</div>`, 'sheet-tune');

  if (focusAction) {
    const focusTarget = sheet.querySelector(`[data-action="${focusAction}"]`);
    focusTarget?.focus({ preventScroll: true });
  }

  const hlInput = $('#tune-halflife');
  const hlOut = $('#tune-hl-out');
  const divInput = $('#tune-diversity');
  const divOut = $('#tune-div-out');
  const mindfulCb = $('#tune-mindful');
  const stillCb = $('#tune-still');
  const codeOut = $('#tune-code-out');

  const syncLiveControls = () => {
    if (codeOut) codeOut.value = encodeTuningCode(state.tuning);
    const info = describeTuning(state.tuning);
    const leadEl = sheet.querySelector('.tune-preset-lead');
    if (leadEl) leadEl.innerHTML = `<strong>${esc(info.title)}</strong> — ${esc(info.lead)}`;
    for (const btn of sheet.querySelectorAll('[data-action^="tune-preset:"]')) {
      const pid = btn.dataset.action.split(':')[1];
      const activePreset = state.tuning.preset === pid;
      btn.classList.toggle('active', activePreset);
      btn.setAttribute('aria-pressed', String(activePreset));
    }
    const titleWrap = sheet.querySelector('.tune-preset-top .tune-cat-title');
    if (titleWrap) {
      let tag = titleWrap.querySelector('.tag');
      if (state.tuning.preset === 'custom' && !tag) {
        tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = 'Custom';
        titleWrap.append(tag);
      } else if (state.tuning.preset !== 'custom' && tag) {
        tag.remove();
      }
    }
  };

  if (hlInput && hlOut && codeOut) {
    hlInput.oninput = () => {
      const v = Number(hlInput.value);
      hlOut.textContent =
        v <= 48 ? `${v}h · Latest` : v >= 108 ? `${v}h · Durable` : `${v}h · Balanced`;
    };
    hlInput.onchange = () => {
      const v = Number(hlInput.value);
      applyTuningPatch({ preset: 'custom', halfLife: v }, 'user', `Half-life set to ${v}h`, true);
      syncLiveControls();
      toast(`Half-life set to ${v}h`);
    };
  }
  if (divInput && divOut && codeOut) {
    divInput.oninput = () => {
      divOut.textContent = `${divInput.value}% distinct`;
    };
    divInput.onchange = () => {
      const v = Number(divInput.value);
      applyTuningPatch(
        { preset: 'custom', diversity: v },
        'user',
        `Source diversity floor set to ${v}%`,
        true,
      );
      syncLiveControls();
      toast(`Source diversity floor set to ${v}%`);
    };
  }
  if (mindfulCb && codeOut) {
    mindfulCb.onchange = () => {
      applyTuningPatch(
        { preset: 'custom', mindfulGate: mindfulCb.checked },
        'user',
        'Mindful paging ' + (mindfulCb.checked ? 'on' : 'off'),
      );
      syncLiveControls();
    };
  }
  if (stillCb && codeOut) {
    stillCb.onchange = () => {
      applyTuningPatch(
        { preset: 'custom', stillMotion: stillCb.checked },
        'user',
        'Still motion ' + (stillCb.checked ? 'on' : 'off'),
      );
      syncLiveControls();
    };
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
  if (['welcome', 'account', 'login'].includes(act) && sheet.open) sheet.close();
  if (window.alphaOnboarding?.handle?.(act, id, el)) return;
  switch (act) {
    case 'satellites':
      return window.alphaSatellites.edit();
    case 'scenarios':
      return window.alphaScenarios?.edit?.(id || null);
    case 'tune':
      return tuneDialog(el);
    case 'tune-view': {
      const nextMode = id === 'advanced' ? 'advanced' : 'simple';
      if (state.tuning.uiMode !== nextMode) {
        state.tuning = normalizeTuning({ ...state.tuning, uiMode: nextMode });
        persist();
      }
      if (sheet.open) tuneDialog(null, 'tune-view:' + nextMode);
      return;
    }
    case 'tune-preset': {
      const p = TUNING_PRESETS[id];
      if (!p) return;
      applyTuningPatch(
        {
          preset: id,
          depth: p.depth,
          halfLife: p.halfLife,
          diversity: p.diversity,
          dropCap: p.dropCap,
          mindfulGate: p.mindfulGate,
          essentialOnly: p.essentialOnly,
          stillMotion: p.stillMotion,
        },
        'preset',
        `Switched mode to ${p.label}`,
      );
      if (sheet.open) tuneDialog(null, 'tune-preset:' + id);
      return;
    }
    case 'tune-depth':
      applyTuningPatch(
        { preset: 'custom', depth: id },
        'user',
        `Reading depth: ${id === 'orient' ? '30s Orient' : id === 'deep' ? '10m Deep' : '2m Brief'}`,
      );
      if (sheet.open) tuneDialog(null, 'tune-depth:' + id);
      return;
    case 'tune-cap':
      applyTuningPatch(
        { preset: 'custom', dropCap: Number(id) },
        'user',
        `Related cap: ${Number(id) >= 99 ? 'All' : id}`,
      );
      if (sheet.open) tuneDialog(null, 'tune-cap:' + id);
      return;
    case 'privacy':
      applyTuningPatch(
        { privacy: !state.tuning.privacy },
        'user',
        'Privacy curtain ' + (!state.tuning.privacy ? 'on' : 'off'),
      );
      if (sheet.open && $('#dialog-title')?.textContent === 'Tune board')
        tuneDialog(null, 'privacy');
      return;
    case 'tune-ticker': {
      const nextOn = !state.tuning.tickerEnabled;
      applyTuningPatch({ tickerEnabled: nextOn }, 'user', 'Top ticker ' + (nextOn ? 'on' : 'off'));
      if (sheet.open && $('#dialog-title')?.textContent === 'Tune board')
        tuneDialog(null, 'tune-ticker');
      else if (sheet.open) closeSheetAndRestoreFocus();
      return;
    }
    case 'tune-ticker-speed': {
      if (!['gentle', 'slow', 'steady'].includes(id)) return;
      applyTuningPatch(
        { tickerEnabled: true, tickerSpeed: id },
        'user',
        `Ticker speed: ${id[0].toUpperCase() + id.slice(1)}`,
      );
      if (sheet.open && $('#dialog-title')?.textContent === 'Tune board')
        tuneDialog(null, 'tune-ticker-speed:' + id);
      return;
    }
    case 'tune-ticker-stream': {
      if (!TICKER_STREAM_IDS.includes(id)) return;
      const current = new Set(state.tuning.tickerStreams || []);
      const enabling = !current.has(id);
      if (enabling) current.add(id);
      else current.delete(id);
      const nextStreams = TICKER_STREAM_IDS.filter((s) => current.has(s));
      const streamLabel = TICKER_STREAMS.find(([k]) => k === id)?.[1] || id;
      applyTuningPatch(
        { tickerEnabled: true, tickerStreams: nextStreams },
        'user',
        `${enabling ? 'Added' : 'Removed'} ${streamLabel.toLowerCase()} in ticker`,
      );
      if (sheet.open && $('#dialog-title')?.textContent === 'Tune board')
        tuneDialog(null, 'tune-ticker-stream:' + id);
      return;
    }
    case 'essential-restore':
      applyTuningPatch(
        {
          preset: 'orient',
          depth: TUNING_PRESETS.orient.depth,
          halfLife: TUNING_PRESETS.orient.halfLife,
          diversity: TUNING_PRESETS.orient.diversity,
          dropCap: TUNING_PRESETS.orient.dropCap,
          mindfulGate: TUNING_PRESETS.orient.mindfulGate,
          essentialOnly: false,
          stillMotion: false,
        },
        'user',
        'Restored full orbit',
      );
      return;
    case 'mute-topic': {
      const target = watch(id);
      if (!target) return;
      const nextMuted = {
        ...state.tuning.mutedTopics,
        [id]: Date.now() + 24 * 3600_000,
      };
      applyTuningPatch({ mutedTopics: nextMuted }, 'user', `Muted ${target.name} for 24 hours`);
      return;
    }
    case 'unmute-topic': {
      const target = watch(id);
      const nextMuted = { ...state.tuning.mutedTopics };
      delete nextMuted[id];
      applyTuningPatch({ mutedTopics: nextMuted }, 'user', `Unmuted ${target?.name || id}`);
      if (sheet.open && $('#dialog-title')?.textContent === 'Tune board') tuneDialog();
      return;
    }
    case 'undo-tuning':
      undoLastTuning();
      if (sheet.open && $('#dialog-title')?.textContent === 'Tune board') tuneDialog();
      return;
    case 'tune-reset':
      applyTuningPatch(
        {
          preset: 'orient',
          depth: 'brief',
          halfLife: 72,
          diversity: 50,
          dropCap: 4,
          mindfulGate: false,
          essentialOnly: false,
          stillMotion: false,
          privacy: false,
          tickerEnabled: false,
          tickerSpeed: 'slow',
          tickerStreams: [...TICKER_STREAM_IDS],
          mutedTopics: {},
        },
        'user',
        'Reset tuning to defaults',
      );
      if (sheet.open) tuneDialog();
      return;
    case 'tune-copy-code':
      return copyPlainText(encodeTuningCode(state.tuning), 'Copied DF-TUNE-v1 profile code');
    case 'tune-import-code': {
      const input = $('#tune-code-in');
      const parsed = decodeTuningCode(input?.value);
      if (!parsed) {
        toast('Invalid code — expected DF-TUNE-v1::...');
        return;
      }
      applyTuningPatch(parsed, 'user', 'Applied DF-TUNE-v1 profile code');
      if (sheet.open) tuneDialog();
      return;
    }
    case 'export-digest-copy':
      return copyPlainText(buildSavedDigestMarkdown(), 'Copied Saved Digest Markdown');
    case 'export-digest-dl':
      return downloadDigestMarkdown();
    case 'mindful-more':
      window.alphaBriefing.advanceMindful();
      if (sheet.open && id) return runAction('phone:' + id);
      return;
    case 'refreshDesk':
      return refreshBriefing();
    case 'cityPicker':
      return changeCity();
    case 'city':
      return setBriefingCity(id);
    case 'pick-locale':
      return pickSearchCandidate(id);
    case 'recent-locale':
      return pickRecentLocale(id);
    case 'units':
      return setWeatherUnits(id);
    case 'center-desk':
      window.phoneUI.focus(id);
      location.hash = 'orbit';
      return;
    case 'quote': {
      const [ticker, name, value, change, series, note] = quotes[id];
      const masked = Boolean(state.tuning?.privacy);
      return modal(
        ticker,
        `<small>${name} · SAMPLE · 24H</small><div class="large ${change.startsWith('+') ? 'up' : 'down'}">${
          masked
            ? '<span aria-label="Masked while Privacy Curtain is active">••••</span>'
            : `${value} &nbsp; ${change}`
        }${plot(series)}</div><p>${note} These illustrative price changes never trigger alerts.</p>`,
      );
    }
    case 'close':
      closeSheetAndRestoreFocus();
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
      window.alphaScenarios?.onWatchDeleted?.(id);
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
    case 'profile': {
      const owner = window.alphaOnboarding?.ownerName?.() || 'Guest';
      const hasLive = window.alphaOnboarding?.hasLiveSession?.();
      return modal(
        `${owner} · ${hasLive ? 'Connected account' : 'Web alpha'}`,
        `<p>Live weather, public posts, publisher headlines, and market reference rates appear alongside labeled sample updates. Watches, city choice, bookmarks, and settings stay in this browser unless you sign in to a DayFlow relay.</p><div class="actions">${hasLive ? button('account', I('shield-check') + 'Account & devices', 'primary') : ''}${button('welcome', I('badge-check') + 'Sign in & setup', 'soft') + button('settings', 'Alert settings', 'soft') + button('reset', 'Reset demo', 'soft danger')}</div>`,
      );
    }
    case 'reset':
      return modal(
        'Restore demo data?',
        '<p>This clears your watches, saved items, satellites and settings.</p>' +
          button('restore', 'Restore defaults', 'soft danger'),
      );
    case 'restore':
      window.alphaScenarios?.reset?.();
      state = initial();
      window.alphaScenarios?.ensureSeededWatches?.(state.w);
      if (!window.alphaOnboarding?.hasLiveSession()) window.alphaOnboarding?.reset?.();
      window.alphaSatellites.reset();
      window.phoneUI.focus('weather');
      page = 'Board';
      chip = 'All';
      filter = 'Everything';
      briefing.units = 'auto';
      if (briefing.locale.id !== state.locale.id) {
        finish();
        return setBriefingLocale(state.locale, false);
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
  const boardKey = window.alphaWorkspace.key(key);
  const scenariosKey =
    window.alphaScenarios && window.alphaWorkspace.key(window.alphaScenarios.STORAGE_KEY);
  if (scenariosKey && event.key === scenariosKey) {
    window.alphaScenarios.reload();
    document.querySelector('.instrument satellite-links')?.render();
    render();
    return;
  }
  if (
    (event.key === boardKey || event.key === window.alphaWorkspace.key(tuningKey)) &&
    event.newValue
  ) {
    try {
      if (event.key === boardKey) state = JSON.parse(event.newValue);
      else state.tuning = normalizeTuning(JSON.parse(event.newValue));
      state.savedStories ??= {};
      state.tuning = normalizeTuning(state.tuning);
      const nextLoc = normalizeLocale(state.locale || state.city);
      const nextUnits = ['auto', 'imperial', 'metric'].includes(state.units) ? state.units : 'auto';
      if (nextLoc.id !== briefing.locale.id || nextUnits !== briefing.units) {
        briefing.units = nextUnits;
        setBriefingLocale(nextLoc, false);
      }
      render();
    } catch {}
  }
});
sheet.addEventListener('cancel', (event) => {
  event.preventDefault();
  closeSheetAndRestoreFocus();
});
document.addEventListener('keydown', (event) => {
  if (
    event.key === 'Escape' &&
    !sheet.open &&
    (window.alphaOnboarding.accountPage() ||
      location.hash === '#welcome' ||
      location.hash.startsWith('#welcome?')) &&
    !['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target?.tagName)
  ) {
    location.hash = document.documentElement.hasAttribute('data-mobile') ? 'mobile' : 'orbit';
  }
});
window.alphaCatalog.expire();
setInterval(window.alphaCatalog.expire, 30000);
window.alphaScenarios?.init?.({
  getState: () => state,
  persist,
  render,
  modal,
  sheet,
  button,
  icon,
  esc,
  I,
  toast,
  closeSheetAndRestoreFocus,
});
window.alphaOnboarding?.init?.({
  getState: () => state,
  selectWorkspace,
  persist,
  toast,
  setBriefingCity,
  setBriefingLocale,
  setWeatherUnits,
  copyPlainText,
  render,
  modal,
  sheet,
  button,
  icon,
  esc,
  I,
  kinds,
  channels,
});
render();

if (location.protocol !== 'file:') {
  refreshBriefing();
  setInterval(() => {
    if (document.visibilityState === 'visible') refreshBriefing();
  }, 10 * 60_000);
}
