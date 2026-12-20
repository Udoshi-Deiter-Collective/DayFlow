window.alphaGlance = (() => {
  const STORAGE_KEY = 'df_alpha_glance_v1';
  const MAX_HISTORY = 48;
  const MAX_EVENTS = 140;
  const MAX_NOTES = 60;
  const MAX_ROUTINES = 20;
  const DWELL_TICK_MS = 15_000;

  const WMO = {
    0: 'clear skies',
    1: 'mainly clear',
    2: 'partly cloudy',
    3: 'overcast',
    45: 'foggy',
    48: 'depositing rime fog',
    51: 'light drizzle',
    53: 'moderate drizzle',
    55: 'dense drizzle',
    61: 'light rain',
    63: 'moderate rain',
    65: 'heavy rain',
    71: 'light snow',
    73: 'moderate snow',
    75: 'heavy snow',
    80: 'rain showers',
    81: 'moderate rain showers',
    82: 'heavy rain showers',
    95: 'thunderstorms',
    96: 'thunderstorms with hail',
    99: 'severe thunderstorms',
  };

  const SLASH_COMMANDS = [
    { cmd: '/brief', desc: 'Hear your daily briefing' },
    { cmd: '/weather', desc: 'Current weather & forecast' },
    { cmd: '/markets', desc: 'Latest market snapshot' },
    { cmd: '/anomalies', desc: 'Check anything unusual' },
    { cmd: '/summarize', desc: 'Summarize focused story' },
    { cmd: '/work', desc: 'Switch to Work scenario' },
    { cmd: '/personal', desc: 'Switch to Personal scenario' },
    { cmd: '/school', desc: 'Switch to School scenario' },
    { cmd: '/all', desc: 'Show all scenarios' },
    { cmd: '/timer ', desc: 'Set timer (e.g. /timer 10m tea)' },
    { cmd: '/note ', desc: 'Save a quick note' },
    { cmd: '/notes', desc: 'Open notes & routines' },
    { cmd: '/routine ', desc: 'Run a routine (e.g. workday)' },
    { cmd: '/watch ', desc: 'Create a watch from text' },
    { cmd: '/open ', desc: 'Open an orbit or website' },
    { cmd: '/focus', desc: 'Enable Focus preset' },
    { cmd: '/privacy', desc: 'Toggle Privacy Curtain' },
    { cmd: '/ticker', desc: 'Toggle top ticker' },
    { cmd: '/dark', desc: 'Switch to dark mode' },
    { cmd: '/light', desc: 'Switch to light mode' },
    { cmd: '/patterns', desc: 'View your usage patterns' },
    { cmd: '/help', desc: 'List capabilities' },
  ];

  const DEFAULT_ROUTINES = [
    {
      id: 'workday',
      name: 'Start my workday',
      steps: [
        { type: 'switch_scenario', target: 'work' },
        { type: 'set_preset', target: 'focus' },
        { type: 'toggle_ticker', target: 'on' },
      ],
      summary: 'Work · Focus · Ticker on',
    },
    {
      id: 'winddown',
      name: 'Wind down',
      steps: [
        { type: 'switch_scenario', target: 'personal' },
        { type: 'set_appearance', target: 'dark' },
        { type: 'toggle_ticker', target: 'off' },
        { type: 'set_preset', target: 'orient' },
      ],
      summary: 'Personal · Dark · Ticker off',
    },
    {
      id: 'study',
      name: 'Study session',
      steps: [
        { type: 'switch_scenario', target: 'school' },
        { type: 'set_preset', target: 'focus' },
        { type: 'toggle_privacy', target: 'on' },
        { type: 'set_timer', target: '25m Study sprint' },
      ],
      summary: 'School · Focus · Privacy · 25m timer',
    },
  ];

  const LANGUAGES = [
    ['auto', 'Auto (browser)'],
    ['en-US', 'English (US)'],
    ['en-GB', 'English (UK)'],
    ['es-ES', 'Español'],
    ['fr-FR', 'Français'],
    ['de-DE', 'Deutsch'],
    ['pt-BR', 'Português'],
    ['hi-IN', 'हिन्दी'],
    ['ja-JP', '日本語'],
    ['zh-CN', '中文'],
  ];

  let deps = null;
  let store = null;
  let anchorEl = null;
  let open = false;
  let view = 'chat'; // 'chat' | 'tools' | 'memory'
  let state = 'idle'; // 'idle' | 'listening' | 'thinking' | 'speaking'
  let interimText = '';
  let recognition = null;
  let wakeRecognition = null;
  let streamAbort = null;
  let currentAudio = null;
  let speechQueue = [];
  let speechActive = false;
  let speechFollowUp = false;
  const timerHandles = new Map();
  let timerTickInterval = null;
  let dwellTimer = null;
  let blinkTimer = null;
  let moodResetTimer = null;
  let lastFocusId = null;
  let lastFocusAt = 0;
  let lastScenarioId = null;
  let lastScenarioAt = 0;
  let autoSwitchedHour = -1;
  let toastDismissed = false;
  let toastPrompt = '';
  let cmdIndex = 0;
  let cmdMatches = [];
  let dragOffset = { x: 0, y: 0 };
  let lastSyncAt = null;
  let sessionStartedAt = Date.now();
  let proactiveBadge = false;
  let relayInfo = {
    checked: false,
    enabled: false,
    provider: 'none',
    model: null,
    streaming: false,
    tts: { enabled: false, provider: 'none' },
  };

  const SpeechRecognitionCtor =
    typeof window !== 'undefined'
      ? window.SpeechRecognition || window.webkitSpeechRecognition || null
      : null;

  const esc = (v) =>
    deps?.esc
      ? deps.esc(v)
      : String(v ?? '')
          .replaceAll('&', '&amp;')
          .replaceAll('<', '&lt;')
          .replaceAll('>', '&gt;')
          .replaceAll('"', '&quot;');

  const prefersReducedMotion = () =>
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

  const SVG = {
    mic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/></svg>',
    micOff:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="2" x2="22" y1="2" y2="22"/><path d="M18.89 13.23A7.12 7.12 0 0 0 19 12v-2"/><path d="M5 10v2a7 7 0 0 0 12 5"/><path d="M15 9.34V5a3 3 0 0 0-5.68-1.33"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12"/><line x1="12" x2="12" y1="19" y2="22"/></svg>',
    volOn:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>',
    volOff:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="22" x2="9" y1="9" y2="22"/><line x1="16" x2="22" y1="15" y2="9"/></svg>',
    send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></svg>',
    list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg>',
    brain:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z"/><path d="M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z"/><path d="M15 13a4.5 4.5 0 0 1-3-4 4.5 4.5 0 0 1-3 4"/></svg>',
    chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
    expand:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>',
    collapse:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/></svg>',
    close:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
    ext: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7"/><path d="M7 7h10v10"/></svg>',
    check:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
    play: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="6 3 20 12 6 21 6 3"/></svg>',
    trash:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg>',
    pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>',
  };

  function defaultStore() {
    const boardState = deps?.getState?.();
    return {
      v: 2,
      prefs: {
        tracking: true,
        autoSpeak: true,
        handsFree: false,
        wakeWord: false,
        autoSwitchRoutine: false,
        voiceEngine: 'browser', // 'browser' | 'neural'
        voiceName: '',
        persona: 'warm', // 'crisp' | 'warm' | 'detailed'
        lang: 'auto',
        largeText: false,
        docked: false,
        syncMemory: false,
        quietEnabled: boardState?.quiet ?? true,
        quietStart: boardState?.start || '22:00',
        quietEnd: boardState?.end || '07:00',
      },
      messages: [],
      notes: [],
      timers: [],
      routines: DEFAULT_ROUTINES.map((r) => ({ ...r, steps: r.steps.map((s) => ({ ...s })) })),
      patterns: {
        sessions: 0,
        lastVisitAt: 0,
        firstVisitAt: Date.now(),
        activeDays: [],
        hours: new Array(24).fill(0),
        weekdays: new Array(7).fill(0),
        orbits: {},
        scenarios: {},
        satellites: {},
        actions: {},
        searches: {},
        misses: {},
        baselines: { marketDeltaEma: {}, tempEma: null },
        totalDwellSec: 0,
        lastBriefDay: '',
        recent: [],
      },
    };
  }

  function storageKey() {
    return window.alphaWorkspace ? window.alphaWorkspace.key(STORAGE_KEY) : STORAGE_KEY;
  }

  function loadStore() {
    const base = defaultStore();
    try {
      const raw = JSON.parse(localStorage.getItem(storageKey()) || 'null');
      if (!raw || typeof raw !== 'object') return base;
      base.prefs = { ...base.prefs, ...(raw.prefs || {}) };
      if (Array.isArray(raw.messages)) {
        base.messages = raw.messages
          .slice(-MAX_HISTORY)
          .filter((m) => m && typeof m.text === 'string' && m.text.trim());
      }
      if (Array.isArray(raw.notes)) {
        base.notes = raw.notes.slice(0, MAX_NOTES).filter((n) => n && typeof n.text === 'string');
      }
      if (Array.isArray(raw.timers)) {
        base.timers = raw.timers.filter((t) => t && Number.isFinite(t.endsAt));
      }
      if (Array.isArray(raw.routines) && raw.routines.length) {
        base.routines = raw.routines.slice(0, MAX_ROUTINES);
      }
      if (raw.patterns && typeof raw.patterns === 'object') {
        const p = raw.patterns;
        base.patterns = {
          ...base.patterns,
          ...p,
          hours:
            Array.isArray(p.hours) && p.hours.length === 24
              ? p.hours.map((n) => Number(n) || 0)
              : new Array(24).fill(0),
          weekdays:
            Array.isArray(p.weekdays) && p.weekdays.length === 7
              ? p.weekdays.map((n) => Number(n) || 0)
              : new Array(7).fill(0),
          activeDays: Array.isArray(p.activeDays) ? p.activeDays.slice(-60) : [],
          orbits: p.orbits && typeof p.orbits === 'object' ? p.orbits : {},
          scenarios: p.scenarios && typeof p.scenarios === 'object' ? p.scenarios : {},
          satellites: p.satellites && typeof p.satellites === 'object' ? p.satellites : {},
          actions: p.actions && typeof p.actions === 'object' ? p.actions : {},
          searches: p.searches && typeof p.searches === 'object' ? p.searches : {},
          misses: p.misses && typeof p.misses === 'object' ? p.misses : {},
          baselines: {
            marketDeltaEma: p.baselines?.marketDeltaEma || {},
            tempEma: Number.isFinite(p.baselines?.tempEma) ? p.baselines.tempEma : null,
          },
          recent: Array.isArray(p.recent) ? p.recent.slice(-MAX_EVENTS) : [],
        };
      }
    } catch {}
    return base;
  }

  function saveStore() {
    try {
      localStorage.setItem(storageKey(), JSON.stringify(store));
    } catch {}
    scheduleMemoryPush();
  }

  let memoryPushTimer = null;
  function scheduleMemoryPush() {
    if (!store?.prefs.syncMemory || !window.alphaOnboarding?.hasLiveSession?.()) return;
    clearTimeout(memoryPushTimer);
    memoryPushTimer = setTimeout(() => {
      pushMemory();
    }, 30_000);
  }

  function todayKey() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function isPrivacyOn() {
    return Boolean(window.alphaTuning?.get?.().privacy);
  }

  function effectiveLang() {
    return store.prefs.lang && store.prefs.lang !== 'auto'
      ? store.prefs.lang
      : navigator.language || 'en-US';
  }

  function isQuietNow() {
    if (!store?.prefs.quietEnabled) return false;
    const parseMin = (hhmm) => {
      const [h, m] = String(hhmm || '00:00')
        .split(':')
        .map(Number);
      return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
    };
    const now = new Date();
    const cur = now.getHours() * 60 + now.getMinutes();
    const start = parseMin(store.prefs.quietStart);
    const end = parseMin(store.prefs.quietEnd);
    if (start === end) return false;
    return start < end ? cur >= start && cur < end : cur >= start || cur < end;
  }

  // ── Expressive moods & micro-reactions ────────────────────────────────────

  function setMood(mood, durationMs = 0) {
    if (!anchorEl) return;
    clearTimeout(moodResetTimer);
    anchorEl.dataset.mood = mood || 'neutral';
    if (durationMs > 0) {
      moodResetTimer = setTimeout(() => {
        refreshQuietMood();
      }, durationMs);
    }
  }

  function refreshQuietMood() {
    if (!anchorEl) return;
    if (isPrivacyOn()) {
      anchorEl.dataset.mood = 'shield';
    } else if (isQuietNow()) {
      anchorEl.dataset.mood = 'sleepy';
    } else {
      anchorEl.dataset.mood = 'neutral';
    }
  }

  function scheduleBlink() {
    clearTimeout(blinkTimer);
    const delay = 4800 + Math.round(Math.random() * 3200);
    blinkTimer = setTimeout(() => {
      if (
        anchorEl &&
        state === 'idle' &&
        !open &&
        !prefersReducedMotion() &&
        document.visibilityState === 'visible' &&
        anchorEl.dataset.mood === 'neutral'
      ) {
        setMood('blink', 260);
      }
      scheduleBlink();
    }, delay);
  }

  // ── Usage pattern tracking & anomaly detection ────────────────────────────

  function recordSessionStart() {
    if (!store.prefs.tracking) return;
    const now = Date.now();
    const p = store.patterns;
    if (!p.lastVisitAt || now - p.lastVisitAt > 20 * 60_000) {
      p.sessions += 1;
      const d = new Date(now);
      p.hours[d.getHours()] += 1;
      p.weekdays[d.getDay()] += 1;
      const tk = todayKey();
      if (!p.activeDays.includes(tk)) {
        p.activeDays.push(tk);
        if (p.activeDays.length > 60) p.activeDays.shift();
      }
      pushRecent('session', 'Started session');
    }
    p.lastVisitAt = now;
    sessionStartedAt = now;
    saveStore();
  }

  function pushRecent(type, label) {
    const p = store.patterns;
    p.recent.push({ t: Date.now(), type, label: String(label).slice(0, 80) });
    if (p.recent.length > MAX_EVENTS) p.recent.shift();
  }

  function trackAction(act, id) {
    if (act === 'privacy') {
      setTimeout(() => {
        if (isPrivacyOn()) setMood('shield');
        else refreshQuietMood();
      }, 20);
    }
    if (!store?.prefs.tracking) return;
    if (!act || act === 'close' || act === 'turn') return;
    const p = store.patterns;
    p.actions[act] = (p.actions[act] || 0) + 1;
    p.hours[new Date().getHours()] += 1;
    if (act === 'digest') {
      p.lastBriefDay = todayKey();
      proactiveBadge = false;
      updateBadge();
    }
    if (['node', 'jump', 'explore'].includes(act)) {
      // 'explore' (Enter on the globe / clicking the focused orb) carries no id: credit the focused orbit.
      const orbitId = id || (act === 'explore' ? window.phoneUI?.getSelected?.()?.w?.id : null);
      if (orbitId) trackOrbitView(orbitId, act === 'explore');
      else pushRecent('action', act);
    } else if (act === 'scenario' && id) {
      trackScenario(id);
    } else {
      pushRecent('action', id ? `${act}:${id}` : act);
    }
    saveStore();
  }

  function trackOrbitView(id, explored = false) {
    if (!store?.prefs.tracking || !id) return;
    const now = Date.now();
    flushDwell(now);
    const p = store.patterns;
    const cur = p.orbits[id] || { views: 0, dwellSec: 0, explored: 0, lastAt: 0, hours: {} };
    cur.views += 1;
    if (explored) cur.explored += 1;
    cur.lastAt = now;
    const hr = String(new Date(now).getHours());
    cur.hours = cur.hours || {};
    cur.hours[hr] = (cur.hours[hr] || 0) + 1;
    p.orbits[id] = cur;
    lastFocusId = id;
    lastFocusAt = now;
    pushRecent(explored ? 'explore' : 'orbit', id);
    saveStore();
  }

  function trackScenario(id) {
    if (!store?.prefs.tracking || !id) return;
    const now = Date.now();
    if (lastScenarioId && lastScenarioAt) {
      const sec = Math.min(300, Math.round((now - lastScenarioAt) / 1000));
      const prev = store.patterns.scenarios[lastScenarioId] || {
        switches: 0,
        dwellSec: 0,
        hours: {},
      };
      prev.dwellSec += sec;
      store.patterns.scenarios[lastScenarioId] = prev;
    }
    const cur = store.patterns.scenarios[id] || { switches: 0, dwellSec: 0, hours: {} };
    cur.switches += 1;
    const hr = String(new Date(now).getHours());
    cur.hours = cur.hours || {};
    cur.hours[hr] = (cur.hours[hr] || 0) + 1;
    store.patterns.scenarios[id] = cur;
    lastScenarioId = id;
    lastScenarioAt = now;
    pushRecent('scenario', id);
    saveStore();
  }

  function trackSatellite(name, href) {
    if (!store?.prefs.tracking || isPrivacyOn()) return;
    const label = String(name || href || '').trim();
    if (!label) return;
    let domain = '';
    try {
      domain = new URL(href).hostname.replace(/^www\./, '');
    } catch {}
    const k = domain || label.toLowerCase();
    const p = store.patterns;
    const cur = p.satellites[k] || { name: label, url: href, clicks: 0, lastAt: 0 };
    cur.name = label || cur.name;
    if (href) cur.url = href;
    cur.clicks += 1;
    cur.lastAt = Date.now();
    p.satellites[k] = cur;
    p.hours[new Date().getHours()] += 1;
    pushRecent('satellite', cur.name);
    saveStore();
  }

  function trackQueryInterest(term, bucket = 'searches') {
    if (!store?.prefs.tracking) return;
    const clean = String(term || '')
      .trim()
      .toLowerCase()
      .slice(0, 48);
    if (!clean) return;
    const map = store.patterns[bucket] || {};
    map[clean] = (map[clean] || 0) + 1;
    store.patterns[bucket] = map;
    saveStore();
  }

  function flushDwell(now = Date.now()) {
    if (!store?.prefs.tracking || document.visibilityState !== 'visible') {
      lastFocusAt = now;
      return;
    }
    const activeOrbit = window.phoneUI?.getSelected?.()?.w?.id || lastFocusId;
    if (activeOrbit && lastFocusAt) {
      const sec = Math.min(120, Math.max(0, Math.round((now - lastFocusAt) / 1000)));
      if (sec >= 3) {
        const cur = store.patterns.orbits[activeOrbit] || {
          views: 1,
          dwellSec: 0,
          explored: 0,
          lastAt: now,
          hours: {},
        };
        cur.dwellSec += sec;
        store.patterns.orbits[activeOrbit] = cur;
        store.patterns.totalDwellSec += sec;
        saveStore();
      }
    }
    lastFocusId = activeOrbit;
    lastFocusAt = now;
  }

  function updateBaselines() {
    if (!store?.prefs.tracking) return;
    const b = window.alphaBriefing?.briefing;
    const bl = store.patterns.baselines;
    if (Number.isFinite(b?.weather?.current?.temperature_2m)) {
      const t = b.weather.current.temperature_2m;
      bl.tempEma = bl.tempEma === null ? t : bl.tempEma * 0.85 + t * 0.15;
    }
    if (!isPrivacyOn() && Array.isArray(b?.market?.quotes)) {
      for (const [asset, , delta] of b.market.quotes) {
        const abs = Math.abs(Number(delta) || 0);
        const prev = bl.marketDeltaEma[asset];
        bl.marketDeltaEma[asset] = prev === undefined ? abs : prev * 0.85 + abs * 0.15;
      }
    }
    saveStore();
  }

  function detectAnomalies() {
    const out = [];
    const wx = weatherSummary();
    const b = window.alphaBriefing?.briefing;
    const bl = store.patterns.baselines;
    if (wx && b?.weather?.current) {
      const code = b.weather.current.weather_code;
      if (code >= 95) out.push(`Thunderstorm conditions reported (${wx.cond}).`);
      else if (wx.precip !== null && wx.precip >= 65) {
        out.push(`High precipitation chance today (${wx.precip}%).`);
      }
      if (bl.tempEma !== null) {
        const diff = Math.round(b.weather.current.temperature_2m - bl.tempEma);
        const threshold = wx.unitChar === '°C' ? 8 : 15;
        if (Math.abs(diff) >= threshold) {
          out.push(
            `Temperature is ${Math.abs(diff)}${wx.unitChar} ${diff > 0 ? 'warmer' : 'cooler'} than your recent baseline.`,
          );
        }
      }
    }
    if (!isPrivacyOn() && Array.isArray(b?.market?.quotes)) {
      for (const [asset, , delta] of b.market.quotes) {
        const d = Number(delta) || 0;
        const abs = Math.abs(d);
        const ema = bl.marketDeltaEma[asset] ?? 1.8;
        if (abs >= 5 || (abs >= 3 && abs >= ema * 2.2)) {
          out.push(
            `${asset} moved ${d > 0 ? '+' : ''}${d.toFixed(1)}% (well above its usual ~${ema.toFixed(1)}% swing).`,
          );
        }
      }
    }
    return out;
  }

  function formatHour(h) {
    const mod = ((h % 24) + 24) % 24;
    const suffix = mod >= 12 ? 'PM' : 'AM';
    const hr12 = mod % 12 === 0 ? 12 : mod % 12;
    return `${hr12} ${suffix}`;
  }

  function recommendSatellite() {
    if (isPrivacyOn()) return null;
    const pinned = new Set(
      (window.alphaSatellites?.current?.() || []).map((s) => String(s.url || '').toLowerCase()),
    );
    const candidates = [
      ...Object.entries(store.patterns.searches || {}),
      ...Object.entries(store.patterns.misses || {}),
    ].sort((a, b) => b[1] - a[1]);
    for (const [term, count] of candidates) {
      if (count < 2) continue;
      const site = findSite(term);
      if (site?.ref && !pinned.has(String(site.ref.url).toLowerCase())) {
        return { site, count };
      }
    }
    return null;
  }

  function summarizePatterns() {
    const p = store.patterns;
    const watches = deps?.getState?.()?.w || [];
    const nameOf = (id) => watches.find((w) => w.id === id)?.name || id;

    const topOrbits = Object.entries(p.orbits)
      .map(([id, v]) => ({
        id,
        name: nameOf(id),
        score: (v.views || 0) * 10 + (v.dwellSec || 0) + (v.explored || 0) * 25,
        views: v.views || 0,
        dwellSec: v.dwellSec || 0,
        explored: v.explored || 0,
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 5);

    const topSatellites = isPrivacyOn()
      ? []
      : Object.values(p.satellites)
          .sort((a, b) => (b.clicks || 0) - (a.clicks || 0))
          .slice(0, 5);

    let peakHour = new Date().getHours();
    let peakVal = 0;
    for (let i = 0; i < 24; i++) {
      if (p.hours[i] > peakVal) {
        peakVal = p.hours[i];
        peakHour = i;
      }
    }

    const nowHr = String(new Date().getHours());
    const topScenarioNow = Object.entries(p.scenarios)
      .map(([id, v]) => ({
        id,
        count: (v.hours?.[nowHr] || 0) * 3 + (v.switches || 0),
      }))
      .sort((a, b) => b.count - a.count)[0];

    const currentScenario = window.alphaScenarios?.active?.() || 'all';
    const suggestedScenario =
      topScenarioNow &&
      topScenarioNow.count >= 3 &&
      topScenarioNow.id !== currentScenario &&
      ['personal', 'work', 'school'].includes(topScenarioNow.id)
        ? topScenarioNow.id
        : null;

    let nudge = '';
    if (suggestedScenario) {
      const label = suggestedScenario[0].toUpperCase() + suggestedScenario.slice(1);
      nudge = `You usually switch to ${label} around ${formatHour(Number(nowHr))}. Want me to switch?`;
    } else if (p.sessions >= 2 && p.lastBriefDay !== todayKey()) {
      nudge = "You haven't checked today's briefing yet — ask me to brief you anytime.";
    }

    return {
      sessions: p.sessions,
      activeDays: p.activeDays.length,
      peakHour,
      peakLabel: peakVal > 0 ? `${formatHour(peakHour)}–${formatHour(peakHour + 1)}` : 'Learning…',
      topOrbits,
      topSatellites,
      suggestedScenario,
      hours: p.hours,
      nudge,
    };
  }

  function maybeAutoSwitchRoutine() {
    if (!store.prefs.autoSwitchRoutine) return;
    const hr = new Date().getHours();
    if (autoSwitchedHour === hr) return;
    const pat = summarizePatterns();
    if (!pat.suggestedScenario) return;
    autoSwitchedHour = hr;
    executeActions([{ type: 'switch_scenario', target: pat.suggestedScenario }]);
    const label = pat.suggestedScenario[0].toUpperCase() + pat.suggestedScenario.slice(1);
    deps?.toast?.(`Glance auto-switched to ${label} based on your routine.`);
  }

  function maybeShowProactiveToast() {
    if (!anchorEl || open || toastDismissed || isQuietNow()) return;
    const anomalies = detectAnomalies();
    const pat = summarizePatterns();
    const rec = recommendSatellite();
    let text = '';
    let prompt = '';
    if (anomalies.length) {
      text = `${anomalies[0]} Want details?`;
      prompt = 'What is unusual right now?';
      setMood('alert', 4000);
    } else if (pat.suggestedScenario) {
      const label = pat.suggestedScenario[0].toUpperCase() + pat.suggestedScenario.slice(1);
      text = `You usually check ${label} now — switch?`;
      prompt = `Switch to ${label}`;
    } else if (rec) {
      text = `You've asked for ${rec.site.name} often — pin it?`;
      prompt = `Pin ${rec.site.name}`;
    } else if (pat.sessions >= 2 && pat.lastBriefDay !== todayKey()) {
      const wx = weatherSummary();
      text = wx
        ? `${wx.temp}${wx.unitChar}, ${wx.cond} — hear your brief?`
        : 'Ready for your daily brief?';
      prompt = 'Brief me';
    }
    const toastEl = anchorEl.querySelector('.glance-toast');
    if (!toastEl) return;
    if (!text) {
      toastEl.hidden = true;
      return;
    }
    toastPrompt = prompt;
    toastEl.querySelector('.glance-toast-btn').textContent = text;
    toastEl.hidden = false;
  }

  // ── Persistent timers & notifications ─────────────────────────────────────

  function formatCountdown(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function updateTimerPill() {
    const pill = anchorEl?.querySelector('.glance-timer-pill');
    if (!pill) return;
    const now = Date.now();
    const upcoming = store.timers
      .filter((t) => t.endsAt > now)
      .sort((a, b) => a.endsAt - b.endsAt)[0];
    if (!upcoming) {
      pill.hidden = true;
      if (timerTickInterval) {
        clearInterval(timerTickInterval);
        timerTickInterval = null;
      }
      return;
    }
    pill.textContent = formatCountdown(upcoming.endsAt - now);
    pill.hidden = false;
    if (view === 'tools' && open) renderTools();
  }

  function fireTimer(timer) {
    timerHandles.delete(timer.id);
    store.timers = store.timers.filter((t) => t.id !== timer.id);
    saveStore();
    updateTimerPill();
    const note = `Time's up: ${timer.label} (${timer.pretty}).`;
    deps?.toast?.(note);
    appendMessage('assistant', note, []);
    setMood('happy', 3000);
    if (!isQuietNow()) speak(note, false);
    if (
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted' &&
      document.visibilityState === 'hidden'
    ) {
      try {
        new Notification('Glance Reminder', { body: note, icon: 'media/glance-avatar-128.webp' });
      } catch {}
    }
  }

  function scheduleTimer(timer) {
    const remaining = timer.endsAt - Date.now();
    if (remaining <= 0) {
      setTimeout(() => fireTimer(timer), 400);
      return;
    }
    const handle = setTimeout(() => fireTimer(timer), Math.min(remaining, 2_147_000_000));
    timerHandles.set(timer.id, handle);
    if (!timerTickInterval) {
      timerTickInterval = setInterval(updateTimerPill, 1000);
    }
    updateTimerPill();
  }

  function restoreTimers() {
    for (const h of timerHandles.values()) clearTimeout(h);
    timerHandles.clear();
    for (const t of [...store.timers]) {
      scheduleTimer(t);
    }
    updateTimerPill();
  }

  function cancelTimers(filter) {
    const q = String(filter || '')
      .trim()
      .toLowerCase();
    const removed = [];
    store.timers = store.timers.filter((t) => {
      const match = !q || t.label.toLowerCase().includes(q) || t.id === filter;
      if (match) {
        clearTimeout(timerHandles.get(t.id));
        timerHandles.delete(t.id);
        removed.push(t);
        return false;
      }
      return true;
    });
    saveStore();
    updateTimerPill();
    if (view === 'tools') renderTools();
    return removed.length;
  }

  // ── Live user context snapshot ────────────────────────────────────────────

  function weatherSummary() {
    const b = window.alphaBriefing?.briefing;
    if (!b?.weather?.current) return null;
    const c = b.weather.current;
    const units = window.alphaBriefing.effectiveUnits(b.locale, b.units);
    const unitChar = units === 'metric' ? '°C' : '°F';
    const cond = WMO[c.weather_code] || 'mixed conditions';
    const temp = Math.round(c.temperature_2m);
    const feels = Math.round(c.apparent_temperature);
    const high = b.weather.daily?.temperature_2m_max?.[0];
    const low = b.weather.daily?.temperature_2m_min?.[0];
    const precip = b.weather.daily?.precipitation_probability_max?.[0];
    return {
      temp,
      feels,
      unitChar,
      cond,
      high: Number.isFinite(high) ? Math.round(high) : null,
      low: Number.isFinite(low) ? Math.round(low) : null,
      precip: Number.isFinite(precip) ? Math.round(precip) : null,
      text: `${temp}${unitChar} and ${cond} (feels like ${feels}${unitChar})`,
    };
  }

  function allKnownSites() {
    const out = [];
    const seen = new Set();
    const add = (name, url, ref, source) => {
      if (!name || !url) return;
      const safe = window.alphaBriefing?.httpsUrl?.(url);
      if (!safe) return;
      const k = safe.toLowerCase().replace(/\/$/, '');
      if (seen.has(k)) return;
      seen.add(k);
      // `ref` is the canonical satellite object accepted by alphaSatellites.store (pinnable).
      out.push({ name: String(name), url: safe, ref: ref || null, source });
    };
    for (const s of window.alphaSatellites?.current?.() || []) add(s.name, s.url, s, 'satellite');
    const dir = window.alphaSatellites?.directory;
    if (dir && typeof dir.values === 'function') {
      for (const entry of dir.values()) {
        if (entry?.site) add(entry.site.name, entry.site.url, entry.site, 'directory');
      }
    }
    for (const s of window.alphaScenarios?.extraServices || []) {
      add(s.name, s.url, null, 'scenario-service');
    }
    return out;
  }

  function findSite(query) {
    const q = String(query || '')
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .replace(/\/.*$/, '');
    if (!q) return null;
    const sites = allKnownSites();
    return (
      sites.find((s) => s.name.toLowerCase() === q || s.url.toLowerCase().includes(`//${q}`)) ||
      sites.find((s) => s.name.toLowerCase().startsWith(q)) ||
      sites.find((s) => s.name.toLowerCase().includes(q) || s.url.toLowerCase().includes(q)) ||
      null
    );
  }

  function buildContextString() {
    const privacy = isPrivacyOn();
    const acct = window.alphaOnboarding?.getAccount?.();
    const owner = acct?.displayName || 'there';
    const b = window.alphaBriefing?.briefing;
    const tuning = window.alphaTuning?.get?.() || {};
    const visible = window.phoneUI?.getVisible?.() || [];
    const selected = window.phoneUI?.getSelected?.();
    const wx = weatherSummary();
    const pat = summarizePatterns();
    const anomalies = detectAnomalies();
    const lines = [
      `Time: ${new Date().toLocaleString()}`,
      `User: ${owner}${acct?.signedIn ? ' (signed in)' : ' (local guest)'}`,
      `Location: ${b?.locale?.name || 'Unknown'}`,
      `Active scenario: ${window.alphaScenarios?.activeLabel?.() || 'ALL'}`,
      `Appearance: ${document.documentElement.dataset.appearance || 'mixed'} | Preset: ${tuning.preset || 'orient'} | Ticker: ${tuning.tickerEnabled ? 'on' : 'off'} | Privacy Curtain: ${privacy ? 'ON' : 'off'} | Quiet hours: ${isQuietNow() ? 'ON' : 'off'}`,
      `Weather: ${wx ? wx.text : 'unavailable'}`,
      `Focused orbit: ${selected ? `${selected.w.name} (${selected.w.id})` : 'none'}`,
      `Visible orbits: ${visible.map((e) => `${e.w.name} [${e.w.id}]: ${e.story?.title || e.story?.headline || 'no update'}`).join(' | ') || 'none'}`,
      `Saved stories: ${deps?.getState?.()?.saved?.length || 0} | Active timers: ${store.timers.length} | Open notes: ${store.notes.filter((n) => !n.done).length}`,
      `Routines: ${store.routines.map((r) => r.name).join(', ')}`,
      `Patterns: ${pat.sessions} sessions across ${pat.activeDays} days, peak ${pat.peakLabel}, top orbits: ${pat.topOrbits.map((o) => o.name).join(', ') || 'none yet'}`,
    ];
    if (selected?.story) {
      const s = selected.story;
      lines.push(
        `Focused story detail: "${s.title || s.headline || ''}" (${s.source || ''}) — ${String(s.detail || s.summary || s.dek || '').slice(0, 600)}`,
      );
    }
    if (anomalies.length) lines.push(`Anomalies: ${anomalies.join(' ')}`);
    if (store.notes.length) {
      lines.push(
        `Notes: ${store.notes
          .filter((n) => !n.done)
          .slice(0, 5)
          .map((n) => n.text)
          .join('; ')}`,
      );
    }
    if (!privacy && b?.market?.quotes?.length) {
      lines.push(
        `Markets: ${b.market.quotes
          .slice(0, 6)
          .map(([a, pr, d]) => `${a} $${pr} (${d > 0 ? '+' : ''}${d}%)`)
          .join(', ')}`,
      );
    }
    if (!privacy && pat.topSatellites.length) {
      lines.push(`Top sites: ${pat.topSatellites.map((s) => s.name).join(', ')}`);
    }
    return lines.join('\n');
  }

  // ── Voice I/O (STT, Wake word, Push-to-talk, Sentence-queued TTS, Neural) ─

  function setState(next) {
    state = next;
    if (anchorEl) anchorEl.dataset.state = next;
    const statusEl = anchorEl?.querySelector('.glance-status');
    if (statusEl) statusEl.textContent = statusText();
    const micBtn = anchorEl?.querySelector('[data-glance="mic"]');
    if (micBtn) {
      micBtn.setAttribute('aria-pressed', String(next === 'listening'));
      micBtn.setAttribute(
        'aria-label',
        next === 'listening' ? 'Stop listening' : 'Speak to Glance',
      );
      micBtn.innerHTML = next === 'listening' ? SVG.micOff : SVG.mic;
    }
    updateInterim();
  }

  function statusText() {
    if (state === 'listening') return 'Listening…';
    if (state === 'thinking') return 'Thinking…';
    if (state === 'speaking') return 'Speaking…';
    if (isQuietNow()) return 'Quiet hours';
    if (relayInfo.enabled) {
      const label = relayInfo.provider[0].toUpperCase() + relayInfo.provider.slice(1);
      return `Online · ${label}`;
    }
    return store.prefs.wakeWord ? 'Listening for "Hey Glance"' : 'Online · Local assistant';
  }

  function stopAllOutput() {
    if (streamAbort) {
      streamAbort.abort();
      streamAbort = null;
    }
    speechQueue = [];
    speechActive = false;
    speechFollowUp = false;
    if (currentAudio) {
      try {
        currentAudio.pause();
        currentAudio.src = '';
      } catch {}
      currentAudio = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }
    if (state === 'speaking' || state === 'thinking') setState('idle');
  }

  function pickVoice() {
    if (!('speechSynthesis' in window)) return null;
    const voices = window.speechSynthesis.getVoices();
    if (!voices.length) return null;
    if (store.prefs.voiceName) {
      const exact = voices.find((v) => v.name === store.prefs.voiceName);
      if (exact) return exact;
    }
    const langPrefix = effectiveLang().slice(0, 2).toLowerCase();
    const matched = voices.filter((v) => v.lang.toLowerCase().startsWith(langPrefix));
    const pool = matched.length ? matched : voices;
    const preferred = pool.find((v) =>
      /natural|neural|google|samantha|daniel|aria|jenny/i.test(v.name),
    );
    return preferred || pool[0];
  }

  async function playNeuralSentence(sentence) {
    const headers = { 'Content-Type': 'application/json' };
    const token = window.alphaOnboarding?.getAccessToken?.();
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch('/v1/assistant/tts', {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: sentence }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error('TTS unavailable');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    await new Promise((resolve, reject) => {
      const audio = new Audio(url);
      currentAudio = audio;
      audio.onended = () => {
        URL.revokeObjectURL(url);
        if (currentAudio === audio) currentAudio = null;
        resolve();
      };
      audio.onerror = () => {
        URL.revokeObjectURL(url);
        if (currentAudio === audio) currentAudio = null;
        reject(new Error('Audio playback error'));
      };
      audio.play().catch(reject);
    });
  }

  function playBrowserSentence(sentence) {
    return new Promise((resolve) => {
      if (!('speechSynthesis' in window)) return resolve();
      try {
        const utter = new SpeechSynthesisUtterance(sentence);
        const voice = pickVoice();
        if (voice) utter.voice = voice;
        utter.lang = effectiveLang();
        utter.rate = store.prefs.persona === 'crisp' ? 1.08 : 1.02;
        utter.onend = resolve;
        utter.onerror = resolve;
        window.speechSynthesis.speak(utter);
      } catch {
        resolve();
      }
    });
  }

  async function drainSpeechQueue() {
    if (speechActive || !speechQueue.length) return;
    speechActive = true;
    setState('speaking');
    while (speechQueue.length && speechActive) {
      const sentence = speechQueue.shift();
      if (!sentence) continue;
      if (store.prefs.voiceEngine === 'neural' && relayInfo.tts.enabled) {
        try {
          await playNeuralSentence(sentence);
          continue;
        } catch {}
      }
      await playBrowserSentence(sentence);
    }
    const follow = speechFollowUp && speechActive;
    speechActive = false;
    speechFollowUp = false;
    if (state === 'speaking') setState('idle');
    if (follow && store.prefs.handsFree && open && SpeechRecognitionCtor) {
      startListening();
    }
  }

  function speak(text, allowFollowUp = false, force = false) {
    if (!force && (!store.prefs.autoSpeak || isQuietNow())) return;
    const clean = String(text || '')
      .replace(/[*_`#]+/g, '')
      .replace(/https?:\/\/\S+/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean) return;
    stopAllOutput();
    // Split into sentences for snappier interruptible playback.
    const sentences = clean.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [clean];
    speechQueue = sentences.map((s) => s.trim()).filter(Boolean);
    speechFollowUp = allowFollowUp;
    drainSpeechQueue();
  }

  function stopWakeWord() {
    if (wakeRecognition) {
      try {
        wakeRecognition.onend = null;
        wakeRecognition.stop();
      } catch {}
      wakeRecognition = null;
    }
  }

  function syncWakeWord() {
    if (
      !store?.prefs.wakeWord ||
      !SpeechRecognitionCtor ||
      open ||
      state === 'listening' ||
      document.visibilityState !== 'visible'
    ) {
      stopWakeWord();
      return;
    }
    if (wakeRecognition) return;
    try {
      const rec = new SpeechRecognitionCtor();
      rec.lang = effectiveLang();
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = (event) => {
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const phrase = (event.results[i][0]?.transcript || '').trim();
          const match = phrase.match(/\b(?:hey|ok|okay)\s+glance\b[,:\s]*(.*)/i);
          if (match) {
            const trailing = (match[1] || '').trim();
            stopWakeWord();
            openBubble();
            if (trailing && event.results[i].isFinal) {
              handleUserMessage(trailing, true);
            } else {
              startListening();
            }
            return;
          }
        }
      };
      rec.onerror = () => stopWakeWord();
      rec.onend = () => {
        wakeRecognition = null;
        if (store?.prefs.wakeWord && !open && document.visibilityState === 'visible') {
          setTimeout(syncWakeWord, 800);
        }
      };
      wakeRecognition = rec;
      rec.start();
    } catch {
      wakeRecognition = null;
    }
  }

  function stopListening() {
    if (recognition) {
      try {
        recognition.stop();
      } catch {}
      recognition = null;
    }
    interimText = '';
    if (state === 'listening') setState('idle');
    updateInterim();
  }

  function updateInterim() {
    const el = anchorEl?.querySelector('.glance-interim');
    if (!el) return;
    if (state === 'speaking') {
      el.hidden = false;
      el.innerHTML =
        '<span>Speaking reply…</span><button type="button" class="glance-stop-btn" data-glance="stop">Stop</button>';
      return;
    }
    if (!interimText && state !== 'listening') {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    el.innerHTML = `<span>${esc(interimText || 'Listening — say a command…')}</span><button type="button" class="glance-stop-btn" data-glance="mic">Stop</button>`;
  }

  function startListening() {
    if (!SpeechRecognitionCtor) {
      deps?.toast?.('Voice input is not supported in this browser.');
      return;
    }
    stopWakeWord();
    stopAllOutput();
    if (state === 'listening') {
      stopListening();
      return;
    }
    try {
      const rec = new SpeechRecognitionCtor();
      rec.lang = effectiveLang();
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      rec.continuous = false;
      recognition = rec;
      interimText = '';
      setState('listening');

      let finalTranscript = '';
      rec.onresult = (event) => {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const chunk = event.results[i][0]?.transcript || '';
          if (event.results[i].isFinal) finalTranscript += chunk;
          else interim += chunk;
        }
        interimText = `${finalTranscript} ${interim}`.trim();
        updateInterim();
      };
      rec.onerror = (event) => {
        const msg =
          event.error === 'not-allowed'
            ? 'Microphone permission was denied.'
            : event.error === 'no-speech'
              ? 'No speech detected.'
              : 'Voice input stopped.';
        stopListening();
        if (event.error !== 'aborted') deps?.toast?.(msg);
      };
      rec.onend = () => {
        const spoken = (finalTranscript || interimText).trim();
        recognition = null;
        interimText = '';
        if (state === 'listening') setState('idle');
        updateInterim();
        if (spoken) handleUserMessage(spoken, true);
      };
      rec.start();
    } catch {
      stopListening();
      deps?.toast?.('Could not start microphone.');
    }
  }

  // ── Action executor (allowlisted, safe) ───────────────────────────────────

  function parseTimerSpec(spec) {
    const raw = String(spec || '').trim();
    // Clock time: "at 3:30 PM call Alex" or "15:30 standup"
    const clock = raw.match(/^(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?:\s+(?:to\s+)?(.*))?$/i);
    if (clock && (clock[2] !== undefined || clock[3])) {
      let h = Number(clock[1]);
      const m = Number(clock[2] || 0);
      const ap = (clock[3] || '').toLowerCase();
      if (ap === 'pm' && h < 12) h += 12;
      if (ap === 'am' && h === 12) h = 0;
      if (h >= 0 && h < 24 && m >= 0 && m < 60) {
        const target = new Date();
        target.setHours(h, m, 0, 0);
        if (target.getTime() <= Date.now()) target.setDate(target.getDate() + 1);
        const label = (clock[4] || '').trim() || 'Reminder';
        const pretty = target.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
        return { ms: target.getTime() - Date.now(), label, pretty };
      }
    }
    const rel = raw.match(
      /^(\d+(?:\.\d+)?)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours)?(?:\s+(.*))?$/i,
    );
    if (!rel) return null;
    const n = Number(rel[1]);
    if (!Number.isFinite(n) || n <= 0 || n > 1440) return null;
    const unit = (rel[2] || 'm').toLowerCase();
    const mult = unit.startsWith('h') ? 3600_000 : unit.startsWith('s') ? 1000 : 60_000;
    const ms = Math.round(n * mult);
    const label = (rel[3] || '').trim() || 'Timer';
    return {
      ms,
      label,
      pretty: `${n} ${unit.startsWith('h') ? 'hr' : unit.startsWith('s') ? 'sec' : 'min'}`,
    };
  }

  function findOrbit(target) {
    const q = String(target || '')
      .trim()
      .toLowerCase();
    if (!q) return null;
    const visible = window.phoneUI?.getVisible?.() || [];
    const all = deps?.getState?.()?.w || [];
    const matchList = (list) =>
      list.find((w) => w.id.toLowerCase() === q || w.name.toLowerCase() === q) ||
      list.find(
        (w) =>
          w.name.toLowerCase().includes(q) ||
          w.id.toLowerCase().includes(q) ||
          (w.kind || '').toLowerCase().includes(q),
      );
    return matchList(visible.map((e) => e.w)) || matchList(all) || null;
  }

  function createWatchFromSpec(spec) {
    const boardState = deps?.getState?.();
    if (!boardState || !Array.isArray(boardState.w)) return null;
    const parts = String(spec || '')
      .split('|')
      .map((s) => s.trim());
    const name = (parts[0] || '').slice(0, 60);
    if (!name) return null;
    const kindsObj = deps?.kinds || {};
    const validKinds = Object.keys(kindsObj);
    const lower = `${name} ${parts[1] || ''}`.toLowerCase();
    let kind = validKinds.find((k) => k.toLowerCase() === (parts[1] || '').toLowerCase()) || '';
    if (!kind) {
      if (/\b(music|concert|tour|album|song)\b/.test(lower)) kind = 'Music';
      else if (/\b(crypto|eth|btc|sol|bitcoin|software|github|ai|tech)\b/.test(lower))
        kind = 'Fintech';
      else if (/\b(stock|market|flight|deal|price|rate|fed)\b/.test(lower)) kind = 'Markets';
      else if (/\b(video|youtube|podcast|creator|channel)\b/.test(lower)) kind = 'Creators';
      else kind = 'Space';
      if (!validKinds.includes(kind)) kind = validKinds[0] || 'Space';
    }
    const ch = deps?.channels || ['Board only', 'Daily brief', 'Alert me'];
    const modeLower = (parts[2] || '').toLowerCase();
    const mode = /alert|immediately|instant/.test(modeLower)
      ? ch[2]
      : /daily|brief|once a day/.test(modeLower)
        ? ch[1]
        : ch[0];
    const watch = {
      id: `glance-${Date.now().toString(36)}`,
      name,
      kind,
      source: kindsObj[kind]?.[3] || 'Watch',
      mode,
      skip: '',
      original: false,
    };
    boardState.w.unshift(watch);
    // Make the new watch visible in whichever scenario(s) are active right now.
    window.alphaScenarios?.addOrbitToActive?.(watch.id);
    deps?.persist?.();
    window.phoneUI?.focus?.(watch.id);
    deps?.render?.();
    setMood('happy', 2200);
    return watch;
  }

  function pinSite(target) {
    const site = findSite(target);
    if (!site?.ref || !window.alphaSatellites?.store) return null;
    const current = window.alphaSatellites.current();
    if (current.includes(site.ref) || current.some((s) => s.url === site.ref.url)) return site;
    const limit = window.alphaSatellites.limit ?? 24;
    if (current.length >= limit) return { ...site, full: true };
    window.alphaSatellites.store([...current, site.ref]);
    return site;
  }

  function run(actionStr) {
    deps?.runAction?.(actionStr);
  }

  function executeActions(actions) {
    const chips = [];
    for (const act of actions || []) {
      const { type, target } = act || {};
      switch (type) {
        case 'open_orbit': {
          const w = findOrbit(target);
          if (w) {
            run(`jump:${w.id}`);
            chips.push({ label: `Focused ${w.name}` });
          }
          break;
        }
        case 'explore_current': {
          // Open the focused story at its source. Voice turns have no user gesture, so the
          // browser may block the tab — the chip is a real link the user can always click.
          const sel = window.phoneUI?.getSelected?.();
          const story = sel?.story;
          const href = window.alphaBriefing?.storyHref?.(story);
          if (href) {
            window.open(href, '_blank', 'noopener,noreferrer');
            if (sel) trackOrbitView(sel.w.id, true);
            chips.push({ label: `Open at ${story.source || 'source'}`, href });
          } else if (story) {
            run(`read:${story.id}`);
            chips.push({ label: 'Opened details' });
          }
          break;
        }
        case 'go_home':
          run('home');
          chips.push({ label: 'Returned to orbit' });
          break;
        case 'next_orbit':
          run('turn:1');
          break;
        case 'prev_orbit':
          run('turn:-1');
          break;
        case 'open_site': {
          const site = findSite(target);
          if (site) {
            window.open(site.url, '_blank', 'noopener,noreferrer');
            trackSatellite(site.name, site.url);
            chips.push({ label: `Open ${site.name}`, href: site.url });
          } else {
            trackQueryInterest(target, 'misses');
            chips.push({ label: `Couldn't find "${target}"` });
          }
          break;
        }
        case 'pin_site': {
          const site = pinSite(target);
          if (site?.full) {
            chips.push({ label: 'Satellites full — remove one first' });
          } else if (site) {
            setMood('happy', 1800);
            chips.push({ label: `Pinned ${site.name}` });
          } else {
            chips.push({ label: `Couldn't pin "${target}"` });
          }
          break;
        }
        case 'create_watch': {
          const created = createWatchFromSpec(target);
          if (created) chips.push({ label: `Watch: ${created.name}` });
          break;
        }
        case 'add_note': {
          const text = String(target || '')
            .trim()
            .slice(0, 280);
          if (text) {
            store.notes.unshift({
              id: `n-${Date.now().toString(36)}`,
              text,
              done: false,
              createdAt: Date.now(),
            });
            if (store.notes.length > MAX_NOTES) store.notes.pop();
            saveStore();
            if (view === 'tools') renderTools();
            chips.push({ label: 'Note saved' });
          }
          break;
        }
        case 'run_routine': {
          const q = String(target || '')
            .trim()
            .toLowerCase();
          const routine = store.routines.find(
            (r) =>
              r.id.toLowerCase() === q ||
              r.name.toLowerCase() === q ||
              r.name.toLowerCase().includes(q),
          );
          if (routine) {
            const sub = executeActions(routine.steps);
            setMood('happy', 2200);
            chips.push({ label: `Routine: ${routine.name}` }, ...sub);
          }
          break;
        }
        case 'switch_scenario': {
          const id = String(target || '').toLowerCase();
          if (['personal', 'work', 'school', 'all'].includes(id)) {
            window.alphaScenarios?.setActive?.(id);
            window.phoneUI?.refresh?.();
            document.querySelector('.instrument satellite-links')?.render?.();
            trackScenario(id);
            chips.push({
              label: `Scenario: ${id === 'all' ? 'ALL' : id[0].toUpperCase() + id.slice(1)}`,
            });
          }
          break;
        }
        case 'set_appearance': {
          const mode = String(target || '').toLowerCase();
          if (['mixed', 'light', 'dark'].includes(mode)) {
            window.orbitAppearance?.select?.(mode);
            chips.push({ label: `Appearance: ${mode}` });
          }
          break;
        }
        case 'set_preset': {
          const p = String(target || '').toLowerCase();
          if (['orient', 'focus', 'essential'].includes(p)) {
            run(`tune-preset:${p}`);
            chips.push({ label: `Mode: ${p}` });
          }
          break;
        }
        case 'toggle_ticker': {
          const isOn = Boolean(window.alphaTuning?.get?.().tickerEnabled);
          const want = String(target || 'toggle').toLowerCase();
          if (want === 'toggle' || (want === 'on' && !isOn) || (want === 'off' && isOn)) {
            run('tune-ticker');
          }
          chips.push({
            label: `Ticker ${window.alphaTuning?.get?.().tickerEnabled ? 'on' : 'off'}`,
          });
          break;
        }
        case 'toggle_privacy': {
          const isOn = isPrivacyOn();
          const want = String(target || 'toggle').toLowerCase();
          if (want === 'toggle' || (want === 'on' && !isOn) || (want === 'off' && isOn)) {
            run('privacy');
          }
          chips.push({ label: `Privacy ${isPrivacyOn() ? 'on' : 'off'}` });
          break;
        }
        case 'refresh':
          run('refreshDesk');
          chips.push({ label: 'Refreshing sources' });
          break;
        case 'open_brief':
          run('digest');
          chips.push({ label: 'Daily brief' });
          break;
        case 'open_tune':
          run('tune');
          chips.push({ label: 'Tune board' });
          break;
        case 'open_interests':
          run('choose');
          chips.push({ label: 'Choose interests' });
          break;
        case 'open_satellites':
          run('satellites');
          chips.push({ label: 'My satellites' });
          break;
        case 'open_scenarios':
          run('scenarios');
          chips.push({ label: 'Scenarios' });
          break;
        case 'open_saved':
          run('phone:Saved');
          chips.push({ label: 'Saved items' });
          break;
        case 'open_markets':
          run('phone:markets');
          chips.push({ label: 'Markets' });
          break;
        case 'open_search':
          if (target) trackQueryInterest(target, 'searches');
          run('search');
          if (target) {
            setTimeout(() => {
              const inp = document.querySelector(
                '#sheet input[type="search"], #sheet input[type="text"]',
              );
              if (inp) {
                inp.value = target;
                inp.dispatchEvent(new Event('input', { bubbles: true }));
              }
            }, 40);
          }
          chips.push({ label: 'Search' });
          break;
        case 'open_city_picker':
          run('cityPicker');
          chips.push({ label: 'Location picker' });
          break;
        case 'set_city': {
          const q = String(target || '')
            .trim()
            .toLowerCase();
          const cities = window.alphaBriefing?.cities || {};
          const match = Object.entries(cities).find(
            ([cid, c]) => cid.toLowerCase() === q || (c.name || '').toLowerCase().includes(q),
          );
          if (match) {
            window.alphaBriefing.setBriefingCity(match[0]);
            chips.push({ label: `Location: ${match[1].name}` });
          } else {
            run('cityPicker');
            chips.push({ label: 'Location picker' });
          }
          break;
        }
        case 'open_alerts':
          run('alerts');
          chips.push({ label: 'Alert history' });
          break;
        case 'open_new_watch':
          run('new');
          chips.push({ label: 'New watch' });
          break;
        case 'open_board':
          run('desktop');
          chips.push({ label: 'Board view' });
          break;
        case 'open_account':
          run(window.alphaOnboarding?.hasLiveSession?.() ? 'account' : 'welcome');
          chips.push({ label: 'Account' });
          break;
        case 'save_current': {
          const sel = window.phoneUI?.getSelected?.();
          if (sel?.story?.id) {
            run(`save:${sel.story.id}`);
            chips.push({ label: 'Toggled bookmark' });
          }
          break;
        }
        case 'mute_orbit': {
          const w = findOrbit(target);
          if (w) {
            run(`mute-topic:${w.id}`);
            chips.push({ label: `Muted ${w.name}` });
          }
          break;
        }
        case 'set_timer': {
          const parsed = parseTimerSpec(target);
          if (parsed) {
            const timer = {
              id: `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
              label: parsed.label,
              pretty: parsed.pretty,
              endsAt: Date.now() + parsed.ms,
            };
            store.timers.push(timer);
            saveStore();
            scheduleTimer(timer);
            chips.push({ label: `Timer: ${parsed.pretty}` });
          }
          break;
        }
        case 'cancel_timer': {
          const count = cancelTimers(target);
          chips.push({ label: count ? `Cancelled ${count} timer(s)` : 'No matching timer' });
          break;
        }
        case 'set_voice': {
          const on = String(target || '').toLowerCase() === 'on';
          store.prefs.autoSpeak = on;
          if (!on) stopAllOutput();
          saveStore();
          syncHeaderControls();
          chips.push({ label: on ? 'Voice on' : 'Voice muted' });
          break;
        }
      }
    }
    return chips;
  }

  // ── Local offline FRIDAY engine (persona-aware) ───────────────────────────

  function greetingWord() {
    const h = new Date().getHours();
    if (h < 12) return 'Good morning';
    if (h < 17) return 'Good afternoon';
    return 'Good evening';
  }

  function ownerFirstName() {
    const raw = window.alphaOnboarding?.ownerName?.() || '';
    return raw.trim().split(/\s+/)[0] || '';
  }

  function tone(crisp, warm, detailed) {
    if (store.prefs.persona === 'crisp') return crisp;
    if (store.prefs.persona === 'detailed' && detailed) return detailed;
    return warm;
  }

  function composeBriefing() {
    const name = ownerFirstName();
    const wx = weatherSummary();
    const city = window.alphaBriefing?.briefing?.locale?.name || 'your area';
    const visible = window.phoneUI?.getVisible?.() || [];
    const pat = summarizePatterns();
    const anomalies = detectAnomalies();
    const parts = [`${greetingWord()}${name ? `, ${name}` : ''}.`];
    if (wx) parts.push(`${city}: ${wx.text}.`);
    if (anomalies.length) parts.push(`Heads up: ${anomalies[0]}`);
    const limit = store.prefs.persona === 'detailed' ? 4 : store.prefs.persona === 'crisp' ? 1 : 2;
    const stories = visible
      .filter((e) => e.w.desk !== 'weather' && (e.story?.title || e.story?.headline))
      .slice(0, limit);
    if (stories.length) {
      parts.push(
        `Top on orbit: ${stories.map((e) => `${e.w.name} — "${e.story.title || e.story.headline}"`).join('; ')}.`,
      );
    }
    if (store.notes.filter((n) => !n.done).length) {
      parts.push(`You have ${store.notes.filter((n) => !n.done).length} open note(s).`);
    }
    if (pat.nudge && !isPrivacyOn() && store.prefs.persona !== 'crisp') parts.push(pat.nudge);
    store.patterns.lastBriefDay = todayKey();
    proactiveBadge = false;
    updateBadge();
    saveStore();
    return parts.join(' ');
  }

  function normalizeSlash(raw) {
    const t = String(raw || '').trim();
    if (!t.startsWith('/')) return t;
    const [cmd, ...rest] = t.split(/\s+/);
    const arg = rest.join(' ').trim();
    const map = {
      '/brief': 'brief me',
      '/weather': 'weather',
      '/markets': 'markets',
      '/anomalies': 'what is unusual',
      '/summarize': 'summarize this story',
      '/work': 'switch to work',
      '/personal': 'switch to personal',
      '/school': 'switch to school',
      '/all': 'switch to all',
      '/focus': 'focus mode',
      '/privacy': 'toggle privacy',
      '/ticker': 'toggle ticker',
      '/dark': 'dark mode',
      '/light': 'light mode',
      '/patterns': 'my patterns',
      '/help': 'help',
      '/notes': 'my notes',
    };
    if (map[cmd.toLowerCase()]) return map[cmd.toLowerCase()];
    if (cmd === '/timer' && arg) return `set timer for ${arg}`;
    if (cmd === '/note' && arg) return `note ${arg}`;
    if (cmd === '/routine' && arg) return `run routine ${arg}`;
    if (cmd === '/watch' && arg) return `watch for ${arg}`;
    if (cmd === '/open' && arg) return `open ${arg}`;
    return t.slice(1);
  }

  function localBrain(rawInput) {
    const text = normalizeSlash(rawInput);
    const q = text.toLowerCase();
    const name = ownerFirstName();
    const privacy = isPrivacyOn();

    // Voice mute/unmute
    if (/^(be quiet|shut up|mute voice|stop talking|quiet|silence)\b/.test(q)) {
      return {
        reply: tone('Muted.', 'Voice replies muted. I will stay quiet and answer in text.'),
        spoken: '',
        actions: [{ type: 'set_voice', target: 'off' }],
      };
    }
    if (/^(unmute voice|speak up|turn on voice|enable voice)\b/.test(q)) {
      return {
        reply: 'Voice replies are back on.',
        spoken: 'Voice replies are back on.',
        actions: [{ type: 'set_voice', target: 'on' }],
      };
    }

    // Create custom routine: "create routine Name: step1, step2"
    const createRoutine = text.match(/^(?:create|add|new)\s+routine\s+([^:]+):\s*(.+)$/i);
    if (createRoutine) {
      const rName = createRoutine[1].trim().slice(0, 40);
      const rawSteps = createRoutine[2]
        .split(/,| then /i)
        .map((s) => s.trim())
        .filter(Boolean);
      const steps = rawSteps.flatMap((s) => localBrain(s).actions || []).slice(0, 6);
      if (steps.length) {
        store.routines.unshift({
          id: `r-${Date.now().toString(36)}`,
          name: rName,
          steps,
          summary: rawSteps.join(' · ').slice(0, 80),
        });
        saveStore();
        if (view === 'tools') renderTools();
        return {
          reply: `Saved routine "${rName}" with ${steps.length} step(s). Say "run ${rName}" anytime.`,
          spoken: `Saved routine ${rName}.`,
          actions: [],
        };
      }
    }

    // Run routine
    const routineMatch =
      text.match(/^(?:run|start|activate)\s+(?:routine\s+)?(.+)$/i) ||
      (store.routines.some((r) => r.name.toLowerCase() === q) ? [text, text] : null);
    if (routineMatch) {
      const target = routineMatch[1].trim();
      const found = store.routines.find(
        (r) =>
          r.name.toLowerCase() === target.toLowerCase() ||
          r.name.toLowerCase().includes(target.toLowerCase()),
      );
      if (found) {
        return {
          reply: tone(
            `Running ${found.name}.`,
            `Starting your "${found.name}" routine (${found.summary}).`,
          ),
          spoken: `Starting ${found.name}.`,
          actions: [{ type: 'run_routine', target: found.name }],
        };
      }
    }

    // Natural-language watch creation
    const watchMatch = text.match(
      /^(?:create\s+(?:a\s+)?watch|add\s+(?:a\s+)?watch|watch)\s+(?:for\s+|me\s+)?(.+)$/i,
    );
    if (watchMatch && !/\b(completed|list|manage)\b/i.test(watchMatch[1])) {
      const body = watchMatch[1].trim();
      const modeHint = /\b(alert|immediately|instant)\b/i.test(body)
        ? 'Alert me'
        : /\b(daily|once a day|brief)\b/i.test(body)
          ? 'Daily brief'
          : 'Board only';
      const cleanName = body
        .replace(/\s+and\s+(?:alert|notify|brief).*$/i, '')
        .replace(/\s+(?:daily|once a day|immediately)$/i, '')
        .trim();
      return {
        reply: tone(
          `Watching "${cleanName}".`,
          `Created a new watch for "${cleanName}" (${modeHint}). It's now live on your orbit.`,
        ),
        spoken: `Created a watch for ${cleanName}.`,
        actions: [{ type: 'create_watch', target: `${cleanName} | | ${modeHint}` }],
      };
    }

    // Notes & scratchpad
    const noteMatch = text.match(
      /^(?:note(?:\s+that)?|remember\s+to|remember|jot\s+down)[:\s]+(.+)$/i,
    );
    if (noteMatch) {
      const body = noteMatch[1].trim();
      return {
        reply: tone('Saved note.', `Got it — saved to your notes: "${body}".`),
        spoken: 'Note saved.',
        actions: [{ type: 'add_note', target: body }],
      };
    }
    if (/^(my notes|show notes|list notes|notes|routines|my routines)\b/.test(q)) {
      view = 'tools';
      syncView();
      const openNotes = store.notes.filter((n) => !n.done);
      const reply = openNotes.length
        ? `You have ${openNotes.length} open note(s): ${openNotes
            .slice(0, 3)
            .map((n) => n.text)
            .join('; ')}.`
        : `Opening Notes & Routines. You have ${store.routines.length} routines ready.`;
      return { reply, spoken: reply, actions: [] };
    }

    // Cancel / list timers
    if (/^(cancel|stop|clear|delete)\s+(?:all\s+)?(?:my\s+)?timers?\b(.*)$/i.test(q)) {
      const m = text.match(/timers?\s+(.+)$/i);
      return {
        reply: 'Updated your active timers.',
        spoken: 'Timer cancelled.',
        actions: [{ type: 'cancel_timer', target: m?.[1]?.trim() || '' }],
      };
    }
    if (/^(my timers|show timers|active timers|timers|reminders)\b/.test(q)) {
      const now = Date.now();
      if (!store.timers.length) {
        return { reply: 'No active timers right now.', spoken: 'No active timers.', actions: [] };
      }
      const list = store.timers
        .map((t) => `${t.label} (${formatCountdown(t.endsAt - now)} left)`)
        .join(', ');
      return { reply: `Active timers: ${list}.`, spoken: `Active timers: ${list}.`, actions: [] };
    }

    // Timer / reminder (relative or clock time)
    const timerRel = q.match(
      /\b(?:timer|remind me|alarm)\b.*?\b(\d+(?:\.\d+)?)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours)\b(?:\s*(?:for|to|about)?\s*(.+))?/i,
    );
    if (timerRel) {
      const spec = `${timerRel[1]}${timerRel[2]}${timerRel[3] ? ` ${timerRel[3]}` : ''}`;
      const parsed = parseTimerSpec(spec);
      if (parsed) {
        const reply = tone(
          `Timer set: ${parsed.pretty}.`,
          `Timer set for ${parsed.pretty}${parsed.label !== 'Timer' ? ` — ${parsed.label}` : ''}. It persists even if you reload.`,
        );
        return { reply, spoken: reply, actions: [{ type: 'set_timer', target: spec }] };
      }
    }
    const timerClock = text.match(
      /\b(?:remind me|timer|alarm)\b.*?\bat\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)(?:\s+(?:to\s+)?(.+))?$/i,
    );
    if (timerClock) {
      const spec = `at ${timerClock[1]}${timerClock[2] ? ` ${timerClock[2]}` : ''}`;
      const parsed = parseTimerSpec(spec);
      if (parsed) {
        const reply = `Reminder set for ${parsed.pretty}: ${parsed.label}.`;
        return { reply, spoken: reply, actions: [{ type: 'set_timer', target: spec }] };
      }
    }

    // Story follow-up / summarize
    if (
      /\b(summarize|explain that|explain this|why does this matter|read the top|top headlines|tell me about this story)\b/.test(
        q,
      )
    ) {
      const sel = window.phoneUI?.getSelected?.();
      if (/\btop\s+\d?\s*headlines\b/.test(q)) {
        const visible = window.phoneUI?.getVisible?.() || [];
        const items = visible
          .filter((e) => e.story?.title || e.story?.headline)
          .slice(0, 3)
          .map((e, i) => `${i + 1}. ${e.w.name}: ${e.story.title || e.story.headline}`);
        const reply = items.length ? items.join('\n') : 'No headlines are loaded right now.';
        return { reply, spoken: reply, actions: [] };
      }
      if (!sel?.story) {
        return {
          reply: 'No story is focused right now. Pick an orbit first.',
          spoken: 'No story is focused.',
          actions: [],
        };
      }
      const s = sel.story;
      const body = String(s.detail || s.summary || s.dek || '').trim();
      const sentences = body.match(/[^.!?]+[.!?]+/g) || [body];
      const brief = sentences
        .slice(0, store.prefs.persona === 'detailed' ? 4 : 2)
        .join(' ')
        .trim();
      const reply = `"${s.title || s.headline}" (${s.source || sel.w.name}): ${brief || 'Open it at the source for the full story.'}`;
      return { reply, spoken: reply, actions: [] };
    }

    // Anomalies
    if (/\b(anomal|unusual|deviat|spike|breaking|abnormal|what changed)/.test(q)) {
      const list = detectAnomalies();
      if (!list.length) {
        return {
          reply: 'Everything looks within normal baselines right now.',
          spoken: 'Nothing unusual right now.',
          actions: [],
        };
      }
      const reply = `Flagged deviations: ${list.join(' ')}`;
      return { reply, spoken: reply, actions: [] };
    }

    // Pin site
    const pinMatch = text.match(/^pin\s+(.+)$/i);
    if (pinMatch) {
      const target = pinMatch[1].trim().replace(/[.?!]+$/, '');
      const site = findSite(target);
      if (site) {
        return {
          reply: `Pinning ${site.name} to your satellites.`,
          spoken: `Pinned ${site.name}.`,
          actions: [{ type: 'pin_site', target: site.name }],
        };
      }
      return {
        reply: `I couldn't find "${target}" in the site directory to pin.`,
        spoken: `Couldn't find ${target}.`,
        actions: [],
      };
    }

    // Briefing
    if (
      /\b(brief me|briefing|catch me up|what did i miss|what'?s happening|what'?s new|rundown|summary|daily brief)\b/.test(
        q,
      )
    ) {
      const wantModal = /\bopen\b/.test(q) && /\bdaily brief\b/.test(q);
      const reply = composeBriefing();
      return { reply, spoken: reply, actions: wantModal ? [{ type: 'open_brief' }] : [] };
    }

    // Patterns & memory
    if (
      /\b(my pattern|my patterns|my routine|my habit|my habits|what do you know about me|my stats|usage|most visited|check most|favorite site)\b/.test(
        q,
      )
    ) {
      const pat = summarizePatterns();
      const parts = [
        `I've tracked ${pat.sessions} session${pat.sessions === 1 ? '' : 's'} across ${pat.activeDays} day${pat.activeDays === 1 ? '' : 's'}.`,
      ];
      if (pat.peakLabel !== 'Learning…') parts.push(`Peak activity: ${pat.peakLabel}.`);
      if (pat.topOrbits.length) {
        parts.push(
          `Top orbits: ${pat.topOrbits
            .slice(0, 3)
            .map((o) => o.name)
            .join(', ')}.`,
        );
      }
      if (!privacy && pat.topSatellites.length) {
        parts.push(
          `Most-opened links: ${pat.topSatellites
            .slice(0, 3)
            .map((s) => s.name)
            .join(', ')}.`,
        );
      }
      if (pat.nudge) parts.push(pat.nudge);
      const reply = parts.join(' ');
      return { reply, spoken: reply, actions: [] };
    }

    // Weather
    if (/\b(weather|temperature|temp|forecast|rain|snow|outside|umbrella)\b/.test(q)) {
      const cityMatch = text.match(/\b(?:in|for)\s+([a-zA-Z\s,.-]{2,40})$/);
      if (cityMatch && !/\b(today|tomorrow|now|here)\b/i.test(cityMatch[1])) {
        const city = cityMatch[1].trim();
        return {
          reply: `Switching your location to ${city}.`,
          spoken: `Switching location to ${city}.`,
          actions: [
            { type: 'set_city', target: city },
            { type: 'open_orbit', target: 'weather' },
          ],
        };
      }
      const wx = weatherSummary();
      const city = window.alphaBriefing?.briefing?.locale?.name || 'your location';
      if (!wx) {
        return {
          reply: `Live weather for ${city} isn't loaded yet. Opening Weather.`,
          spoken: `Opening weather for ${city}.`,
          actions: [{ type: 'open_orbit', target: 'weather' }],
        };
      }
      const extra = [];
      if (wx.high !== null && wx.low !== null)
        extra.push(`High ${wx.high}${wx.unitChar}, low ${wx.low}${wx.unitChar}.`);
      if (wx.precip !== null && wx.precip >= 25)
        extra.push(`${wx.precip}% chance of precipitation.`);
      const reply = `${city}: ${wx.text}. ${extra.join(' ')}`.trim();
      return { reply, spoken: reply, actions: [{ type: 'open_orbit', target: 'weather' }] };
    }

    // Markets
    if (/\b(market|markets|stock|stocks|crypto|bitcoin|btc|eth|ethereum|s&p)\b/.test(q)) {
      if (privacy) {
        return {
          reply: 'Privacy Curtain is active, so market figures stay hidden.',
          spoken: 'Privacy Curtain is active.',
          actions: [],
        };
      }
      const quotes = window.alphaBriefing?.briefing?.market?.quotes || [];
      if (quotes.length) {
        const line = quotes
          .slice(0, 4)
          .map(
            ([a, p, d]) =>
              `${a} ${Number(p).toLocaleString('en-US', { style: 'currency', currency: 'USD' })} (${d > 0 ? '+' : ''}${d}%)`,
          )
          .join(', ');
        return {
          reply: `Markets: ${line}.`,
          spoken: `Markets: ${line}.`,
          actions: /\bopen\b/.test(q) ? [{ type: 'open_markets' }] : [],
        };
      }
      return {
        reply: 'Opening Markets.',
        spoken: 'Opening markets.',
        actions: [{ type: 'open_markets' }],
      };
    }

    // Scenarios
    if (/\b(work mode|switch to work|go to work|scenario work|open work)\b/.test(q)) {
      return {
        reply: tone('Work mode.', 'Switching your orbit to Work.'),
        spoken: 'Switching to Work.',
        actions: [{ type: 'switch_scenario', target: 'work' }],
      };
    }
    if (/\b(school mode|switch to school|go to school|study mode|open school)\b/.test(q)) {
      return {
        reply: tone('School mode.', 'Switching your orbit to School.'),
        spoken: 'Switching to School.',
        actions: [{ type: 'switch_scenario', target: 'school' }],
      };
    }
    if (/\b(personal mode|switch to personal|go to personal|open personal)\b/.test(q)) {
      return {
        reply: tone('Personal mode.', 'Switching your orbit to Personal.'),
        spoken: 'Switching to Personal.',
        actions: [{ type: 'switch_scenario', target: 'personal' }],
      };
    }
    if (/\b(all mode|switch to all|show all scenarios|show everything)\b/.test(q)) {
      return {
        reply: tone('All scenarios.', 'Showing all scenarios together.'),
        spoken: 'Showing all scenarios.',
        actions: [{ type: 'switch_scenario', target: 'all' }],
      };
    }
    if (/\b(manage scenario|edit scenario|scenarios)\b/.test(q)) {
      return {
        reply: 'Opening scenario settings.',
        spoken: 'Opening scenarios.',
        actions: [{ type: 'open_scenarios' }],
      };
    }

    // Appearance
    if (/\bdark mode\b|\bdark theme\b|\bswitch to dark\b/.test(q)) {
      return {
        reply: 'Switched to dark appearance.',
        spoken: 'Dark mode.',
        actions: [{ type: 'set_appearance', target: 'dark' }],
      };
    }
    if (/\blight mode\b|\blight theme\b|\bswitch to light\b/.test(q)) {
      return {
        reply: 'Switched to light appearance.',
        spoken: 'Light mode.',
        actions: [{ type: 'set_appearance', target: 'light' }],
      };
    }
    if (/\bmixed mode\b|\bmixed theme\b|\bdefault theme\b/.test(q)) {
      return {
        reply: 'Switched to mixed appearance.',
        spoken: 'Mixed mode.',
        actions: [{ type: 'set_appearance', target: 'mixed' }],
      };
    }

    // Presets
    if (/\bfocus mode\b/.test(q)) {
      return {
        reply: 'Focus mode enabled.',
        spoken: 'Focus mode.',
        actions: [{ type: 'set_preset', target: 'focus' }],
      };
    }
    if (/\borient mode\b/.test(q)) {
      return {
        reply: 'Orient mode enabled.',
        spoken: 'Orient mode.',
        actions: [{ type: 'set_preset', target: 'orient' }],
      };
    }
    if (/\bessential only\b|\bessential mode\b/.test(q)) {
      return {
        reply: 'Essential only mode enabled.',
        spoken: 'Essential only.',
        actions: [{ type: 'set_preset', target: 'essential' }],
      };
    }

    // Privacy & ticker
    if (/\bprivacy\b/.test(q)) {
      const want = /\b(off|disable|remove)\b/.test(q)
        ? 'off'
        : /\b(on|enable|activate)\b/.test(q)
          ? 'on'
          : 'toggle';
      return {
        reply: want === 'off' ? 'Privacy Curtain off.' : 'Privacy Curtain updated.',
        spoken: 'Privacy Curtain updated.',
        actions: [{ type: 'toggle_privacy', target: want }],
      };
    }
    if (/\bticker\b/.test(q)) {
      const want = /\b(off|hide|disable|stop)\b/.test(q)
        ? 'off'
        : /\b(on|show|enable|start)\b/.test(q)
          ? 'on'
          : 'toggle';
      return {
        reply: want === 'off' ? 'Ticker hidden.' : 'Ticker updated.',
        spoken: 'Ticker updated.',
        actions: [{ type: 'toggle_ticker', target: want }],
      };
    }

    // Location & board controls
    const locMatch = text.match(
      /\b(?:change|set|switch)\s+(?:my\s+)?(?:city|location)\s+to\s+(.+)/i,
    );
    if (locMatch) {
      const city = locMatch[1].trim();
      return {
        reply: `Updating location to ${city}.`,
        spoken: `Updating location to ${city}.`,
        actions: [{ type: 'set_city', target: city }],
      };
    }
    if (/\b(change city|change location|pick location|location picker)\b/.test(q)) {
      return {
        reply: 'Opening location picker.',
        spoken: 'Opening location picker.',
        actions: [{ type: 'open_city_picker' }],
      };
    }
    if (/\b(refresh|reload|update sources|sync)\b/.test(q)) {
      return {
        reply: 'Refreshing live sources.',
        spoken: 'Refreshing sources.',
        actions: [{ type: 'refresh' }],
      };
    }
    if (/\b(tune|tuning|settings|preferences)\b/.test(q)) {
      return {
        reply: 'Opening Tune board.',
        spoken: 'Opening settings.',
        actions: [{ type: 'open_tune' }],
      };
    }
    if (/\b(choose interest|edit interest|manage interest|add topic)\b/.test(q)) {
      return {
        reply: 'Opening interest catalog.',
        spoken: 'Opening interests.',
        actions: [{ type: 'open_interests' }],
      };
    }
    if (/\b(edit satellite|manage satellite|my satellite|satellites)\b/.test(q)) {
      return {
        reply: 'Opening satellites.',
        spoken: 'Opening satellites.',
        actions: [{ type: 'open_satellites' }],
      };
    }
    if (/\b(saved|bookmarks|show saved)\b/.test(q)) {
      return {
        reply: 'Opening saved items.',
        spoken: 'Opening saved items.',
        actions: [{ type: 'open_saved' }],
      };
    }
    if (/\b(save this|bookmark this|save story)\b/.test(q)) {
      return { reply: 'Updated bookmark.', spoken: 'Saved.', actions: [{ type: 'save_current' }] };
    }
    if (/\b(alert|alerts|notifications)\b/.test(q)) {
      return {
        reply: 'Opening alerts.',
        spoken: 'Opening alerts.',
        actions: [{ type: 'open_alerts' }],
      };
    }
    if (/\b(new watch|open watch)\b/.test(q)) {
      return {
        reply: 'Opening new watch form.',
        spoken: 'Opening new watch.',
        actions: [{ type: 'open_new_watch' }],
      };
    }
    if (/\b(board view|classic board|desktop board)\b/.test(q)) {
      return {
        reply: 'Opening board view.',
        spoken: 'Opening board view.',
        actions: [{ type: 'open_board' }],
      };
    }
    if (/\b(account|sign in|profile|devices)\b/.test(q)) {
      return {
        reply: 'Opening account.',
        spoken: 'Opening account.',
        actions: [{ type: 'open_account' }],
      };
    }
    if (/\b(explore|read this|open this|open story|open the story|read more|expand)\b/.test(q)) {
      const story = window.phoneUI?.getSelected?.()?.story;
      const hasSource = Boolean(window.alphaBriefing?.storyHref?.(story));
      return {
        reply: hasSource
          ? `Opening the story at ${story.source} in a new tab.`
          : 'This item has no original source, so I opened its details.',
        spoken: hasSource ? `Opening it at ${story.source}.` : 'Opening details.',
        actions: [{ type: 'explore_current' }],
      };
    }
    if (/^(next|next orbit|spin right|turn right)\b/.test(q)) {
      return { reply: 'Next orbit.', spoken: 'Next.', actions: [{ type: 'next_orbit' }] };
    }
    if (/^(prev|previous|back|spin left|turn left)\b/.test(q)) {
      return { reply: 'Previous orbit.', spoken: 'Previous.', actions: [{ type: 'prev_orbit' }] };
    }
    if (/^(home|go home|back to orbit)\b/.test(q)) {
      return { reply: 'Back to orbit.', spoken: 'Back to orbit.', actions: [{ type: 'go_home' }] };
    }

    const muteMatch = text.match(/\bmute\s+(.+)/i);
    if (muteMatch) {
      return {
        reply: `Muting ${muteMatch[1].trim()} for 24 hours.`,
        spoken: `Muted ${muteMatch[1].trim()}.`,
        actions: [{ type: 'mute_orbit', target: muteMatch[1].trim() }],
      };
    }

    const searchMatch = text.match(/\b(?:search|find|look up)\s+(?:for\s+)?(.+)/i);
    if (searchMatch) {
      const query = searchMatch[1].trim();
      return {
        reply: `Searching for "${query}".`,
        spoken: `Searching for ${query}.`,
        actions: [{ type: 'open_search', target: query }],
      };
    }

    const openMatch = text.match(
      /\b(?:open|launch|go to|visit|show me|show|focus on|focus|pull up|take me to)\s+(.+)/i,
    );
    if (openMatch) {
      const target = openMatch[1].trim().replace(/[.?!]+$/, '');
      const orbit = findOrbit(target);
      if (orbit) {
        return {
          reply: `Focusing on ${orbit.name}.`,
          spoken: `Opening ${orbit.name}.`,
          actions: [{ type: 'open_orbit', target: orbit.id }],
        };
      }
      const site = findSite(target);
      if (site) {
        return {
          reply: `Opening ${site.name} in a new tab.`,
          spoken: `Opening ${site.name}.`,
          actions: [{ type: 'open_site', target: site.name }],
        };
      }
      trackQueryInterest(target, 'misses');
      return {
        reply: `I couldn't find "${target}" in your orbits or saved sites. Try "/open" or "search for ${target}".`,
        spoken: `Couldn't find ${target}.`,
        actions: [],
      };
    }

    if (/\b(what time|current time|time is it)\b/.test(q)) {
      const t = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      return { reply: `It's ${t}.`, spoken: `It's ${t}.`, actions: [] };
    }
    if (/\b(what date|today'?s date|what day)\b/.test(q)) {
      const d = new Date().toLocaleDateString([], {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      });
      return { reply: `Today is ${d}.`, spoken: `Today is ${d}.`, actions: [] };
    }

    if (/\b(help|what can you do|commands|capabilities)\b/.test(q)) {
      return {
        reply:
          'Type / for quick commands, or ask me to brief you, summarize the focused story, check anomalies, create watches ("watch for Tokyo flights"), save notes ("note call Alex"), set persistent timers/reminders, run routines ("start my workday"), pin or open sites, switch scenarios/themes, or review your patterns. Hold Alt+G for push-to-talk.',
        spoken:
          'I can brief you, summarize stories, create watches, keep notes and persistent timers, run routines, open sites, and track your patterns.',
        actions: [],
      };
    }

    if (/^(hi|hey|hello|yo|good morning|good afternoon|good evening|glance)\b/.test(q)) {
      const pat = summarizePatterns();
      const reply = tone(
        `Ready${name ? `, ${name}` : ''}.`,
        `${greetingWord()}${name ? `, ${name}` : ''}.${pat.nudge ? ` ${pat.nudge}` : ' What can I pull up for you?'}`,
      );
      return { reply, spoken: reply, actions: [] };
    }
    if (/\b(who are you|what are you|your name)\b/.test(q)) {
      return {
        reply:
          "I'm Glance — your personal DayFlow assistant. I track your daily rhythm locally, spot anomalies, run routines, and control your board by voice or text.",
        spoken: "I'm Glance, your personal DayFlow assistant.",
        actions: [],
      };
    }
    if (/\b(thank|thanks|thx|appreciate)\b/.test(q)) {
      return { reply: `Anytime${name ? `, ${name}` : ''}.`, spoken: 'Anytime.', actions: [] };
    }

    const directOrbit = findOrbit(text);
    if (directOrbit) {
      return {
        reply: `Focusing on ${directOrbit.name}.`,
        spoken: `Opening ${directOrbit.name}.`,
        actions: [{ type: 'open_orbit', target: directOrbit.id }],
      };
    }

    return {
      reply: relayInfo.enabled
        ? "I'm not sure how to handle that directly — try asking me to search your board."
        : `I heard "${text}". Type / to see built-in commands, or set DAYFLOW_AI_PROVIDER in your relay .env for full open-ended AI chat.`,
      spoken: 'Running in local mode. Say help to see what I can do.',
      actions: [],
    };
  }

  // ── Relay LLM bridge (SSE streaming + encrypted memory sync) ──────────────

  async function probeRelay() {
    if (relayInfo.checked || location.protocol === 'file:') return;
    relayInfo.checked = true;
    try {
      const res = await fetch('/v1/assistant/status', { signal: AbortSignal.timeout(3000) });
      if (!res.ok) return;
      const data = await res.json();
      if (data && typeof data.provider === 'string') {
        relayInfo = {
          checked: true,
          enabled: Boolean(data.enabled),
          provider: data.provider,
          model: data.model || null,
          streaming: Boolean(data.streaming),
          tts: {
            enabled: Boolean(data.tts?.enabled),
            provider: data.tts?.provider || 'none',
          },
        };
        setState(state);
        if (view === 'memory') renderMemory();
        if (store.prefs.syncMemory && window.alphaOnboarding?.hasLiveSession?.()) {
          pullMemory();
        }
      }
    } catch {}
  }

  async function askRelayStream(message, onDelta) {
    if (!relayInfo.enabled) return null;
    const controller = new AbortController();
    streamAbort = controller;
    try {
      const headers = { 'Content-Type': 'application/json' };
      const token = window.alphaOnboarding?.getAccessToken?.();
      if (token) headers.Authorization = `Bearer ${token}`;
      const history = store.messages.slice(-10).map((m) => ({ role: m.role, text: m.text }));
      const res = await fetch('/v1/assistant/chat/stream', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          message,
          history,
          context: buildContextString(),
          persona: store.prefs.persona,
          lang: store.prefs.lang,
        }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) return null;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let donePayload = null;
      let acc = '';
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buf += decoder.decode(chunk.value, { stream: true });
        const frames = buf.split('\n\n');
        buf = frames.pop() || '';
        for (const frame of frames) {
          const ev = frame.match(/^event:\s*(.+)$/m)?.[1]?.trim();
          const dataLine = frame.match(/^data:\s*(.+)$/m)?.[1]?.trim();
          if (!dataLine) continue;
          try {
            const payload = JSON.parse(dataLine);
            if (ev === 'delta' && typeof payload.text === 'string') {
              acc += payload.text;
              onDelta(acc);
            } else if (ev === 'done') {
              donePayload = payload;
            }
          } catch {}
        }
      }
      return donePayload;
    } catch {
      return null;
    } finally {
      if (streamAbort === controller) streamAbort = null;
    }
  }

  async function pushMemory() {
    if (!window.alphaOnboarding?.hasLiveSession?.()) return false;
    try {
      const token = window.alphaOnboarding.getAccessToken();
      const payload = {
        v: 2,
        prefs: store.prefs,
        notes: store.notes.slice(0, MAX_NOTES),
        routines: store.routines.slice(0, MAX_ROUTINES),
        patterns: {
          sessions: store.patterns.sessions,
          activeDays: store.patterns.activeDays,
          hours: store.patterns.hours,
          orbits: store.patterns.orbits,
          scenarios: store.patterns.scenarios,
        },
      };
      const res = await fetch('/v1/assistant/memory', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ memory: payload }),
      });
      if (!res.ok) return false;
      const data = await res.json();
      lastSyncAt = data.updatedAt || new Date().toISOString();
      if (view === 'memory') renderMemory();
      return true;
    } catch {
      return false;
    }
  }

  async function pullMemory() {
    if (!window.alphaOnboarding?.hasLiveSession?.()) return false;
    try {
      const token = window.alphaOnboarding.getAccessToken();
      const res = await fetch('/v1/assistant/memory', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return false;
      const data = await res.json();
      if (!data.memory) return false;
      const m = data.memory;
      if (m.prefs) store.prefs = { ...store.prefs, ...m.prefs };
      if (Array.isArray(m.notes)) store.notes = m.notes;
      if (Array.isArray(m.routines) && m.routines.length) store.routines = m.routines;
      if (m.patterns) store.patterns = { ...store.patterns, ...m.patterns };
      saveStore();
      lastSyncAt = data.updatedAt;
      applyDisplayPrefs();
      if (view === 'memory') renderMemory();
      return true;
    } catch {
      return false;
    }
  }

  // ── Conversation flow ─────────────────────────────────────────────────────

  function appendMessage(role, text, chips = []) {
    const msg = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      role,
      text,
      chips,
      t: Date.now(),
    };
    store.messages.push(msg);
    if (store.messages.length > MAX_HISTORY) store.messages.shift();
    saveStore();
    renderMessages();
    return msg;
  }

  let turnId = 0;

  async function handleUserMessage(rawText, fromVoice = false) {
    const text = String(rawText || '').trim();
    if (!text) return;
    const myTurn = ++turnId;
    hideCmdMenu();
    stopAllOutput();
    if (view !== 'chat') {
      view = 'chat';
      syncView();
    }
    appendMessage('user', text);
    if (store.prefs.tracking) {
      store.patterns.actions.glance_chat = (store.patterns.actions.glance_chat || 0) + 1;
      store.patterns.hours[new Date().getHours()] += 1;
      saveStore();
    }

    setState('thinking');
    const draftMsg = appendMessage('assistant', '', []);

    const updateDraft = (partial) => {
      draftMsg.text = partial;
      const node = anchorEl?.querySelector(
        `[data-msg-node="${CSS.escape(draftMsg.id)}"] .glance-msg-text`,
      );
      if (node) {
        node.textContent = partial;
        const list = anchorEl.querySelector('.glance-messages');
        if (list) list.scrollTop = list.scrollHeight;
      }
    };

    let result = null;
    if (relayInfo.enabled) {
      result = await askRelayStream(text, updateDraft);
    }
    // A newer message superseded this one while the relay was streaming: drop it silently.
    if (myTurn !== turnId) {
      store.messages = store.messages.filter((m) => m.id !== draftMsg.id || m.text);
      saveStore();
      renderMessages();
      return;
    }
    if (!result) {
      result = localBrain(text);
    }

    setState('idle');
    const chips = executeActions(result.actions || []);
    const replyText = result.reply || 'Done.';
    draftMsg.text = replyText;
    draftMsg.chips = chips;
    saveStore();
    renderMessages();
    renderChips();

    if (result.spoken !== '' && (fromVoice || store.prefs.autoSpeak)) {
      speak(result.spoken || replyText, fromVoice, fromVoice);
    }
  }

  function ensureGreeting() {
    if (store.messages.length > 0) return;
    const name = ownerFirstName();
    const pat = summarizePatterns();
    const line =
      pat.nudge ||
      `${greetingWord()}${name ? `, ${name}` : ''}. I'm Glance — ask me to brief you, run a routine, save a note, create a watch, or control your board. Type / for commands.`;
    appendMessage('assistant', line, []);
  }

  // ── Slash command palette ─────────────────────────────────────────────────

  function hideCmdMenu() {
    const menu = anchorEl?.querySelector('.glance-cmd-menu');
    if (menu) menu.hidden = true;
    cmdMatches = [];
    cmdIndex = 0;
  }

  function updateCmdMenu(val) {
    const menu = anchorEl?.querySelector('.glance-cmd-menu');
    if (!menu) return;
    if (!val.startsWith('/') || /\s/.test(val.slice(1))) {
      hideCmdMenu();
      return;
    }
    const q = val.toLowerCase();
    cmdMatches = SLASH_COMMANDS.filter((c) => c.cmd.toLowerCase().startsWith(q)).slice(0, 8);
    if (!cmdMatches.length) {
      hideCmdMenu();
      return;
    }
    cmdIndex = Math.min(cmdIndex, cmdMatches.length - 1);
    menu.innerHTML = cmdMatches
      .map(
        (c, i) =>
          `<button type="button" class="glance-cmd-item" role="option" aria-selected="${i === cmdIndex}" data-glance="cmd-pick" data-cmd="${esc(c.cmd)}"><strong>${esc(c.cmd.trim())}</strong><span>${esc(c.desc)}</span></button>`,
      )
      .join('');
    menu.hidden = false;
  }

  function pickCmd(cmd) {
    const input = anchorEl?.querySelector('.glance-input');
    if (!input) return;
    hideCmdMenu();
    if (cmd.endsWith(' ')) {
      input.value = cmd;
      input.focus();
    } else {
      input.value = '';
      handleUserMessage(cmd, false);
    }
  }

  // ── UI rendering ──────────────────────────────────────────────────────────

  function applyDisplayPrefs() {
    if (!anchorEl) return;
    anchorEl.dataset.expanded = String(Boolean(store.prefs.docked));
    anchorEl.dataset.textSize = store.prefs.largeText ? 'large' : 'normal';
    const bubble = anchorEl.querySelector('.glance-bubble');
    if (bubble) {
      bubble.style.setProperty('--glance-dx', `${dragOffset.x}px`);
      bubble.style.setProperty('--glance-dy', `${dragOffset.y}px`);
    }
    refreshQuietMood();
  }

  function updateBadge() {
    const el = anchorEl?.querySelector('.glance-badge');
    if (el) el.hidden = !proactiveBadge || open;
  }

  function syncHeaderControls() {
    if (!anchorEl) return;
    const volBtn = anchorEl.querySelector('[data-glance="voice-toggle"]');
    if (volBtn) {
      volBtn.setAttribute('aria-pressed', String(store.prefs.autoSpeak));
      volBtn.setAttribute(
        'aria-label',
        store.prefs.autoSpeak ? 'Mute voice replies' : 'Enable voice replies',
      );
      volBtn.innerHTML = store.prefs.autoSpeak ? SVG.volOn : SVG.volOff;
    }
    const toolsBtn = anchorEl.querySelector('[data-glance="tools-toggle"]');
    if (toolsBtn) {
      toolsBtn.setAttribute('aria-pressed', String(view === 'tools'));
      toolsBtn.setAttribute(
        'aria-label',
        view === 'tools' ? 'Back to chat' : 'Notes, timers and routines',
      );
    }
    const memBtn = anchorEl.querySelector('[data-glance="memory-toggle"]');
    if (memBtn) {
      memBtn.setAttribute('aria-pressed', String(view === 'memory'));
      memBtn.setAttribute('aria-label', view === 'memory' ? 'Back to chat' : 'Memory and settings');
      memBtn.innerHTML = view === 'memory' ? SVG.chat : SVG.brain;
    }
    const dockBtn = anchorEl.querySelector('[data-glance="dock-toggle"]');
    if (dockBtn) {
      dockBtn.setAttribute('aria-pressed', String(Boolean(store.prefs.docked)));
      const label = store.prefs.docked ? 'Collapse to chat bubble' : 'Expand to center panel';
      dockBtn.setAttribute('aria-label', label);
      dockBtn.setAttribute('title', label);
      dockBtn.innerHTML = store.prefs.docked ? SVG.collapse : SVG.expand;
    }
  }

  function syncView() {
    if (!anchorEl) return;
    anchorEl.querySelector('.glance-body').hidden = view !== 'chat';
    anchorEl.querySelector('.glance-tools').hidden = view !== 'tools';
    anchorEl.querySelector('.glance-memory').hidden = view !== 'memory';
    syncHeaderControls();
    if (view === 'memory') renderMemory();
    else if (view === 'tools') renderTools();
    else renderMessages();
  }

  function renderMessages() {
    const list = anchorEl?.querySelector('.glance-messages');
    if (!list) return;
    list.innerHTML = store.messages
      .map((m) => {
        if (m.role === 'assistant' && !m.text) {
          return `<div class="glance-msg glance-msg--assistant" data-msg-node="${esc(m.id)}" aria-label="Glance is thinking"><p class="glance-msg-text"><span class="glance-typing"><span></span><span></span><span></span></span></p></div>`;
        }
        const pills = (m.chips || [])
          .map((c) =>
            c.href
              ? `<a class="glance-action-pill" href="${esc(c.href)}" target="_blank" rel="noopener noreferrer">${esc(c.label)}${SVG.ext}</a>`
              : `<span class="glance-action-pill">${SVG.check}${esc(c.label)}</span>`,
          )
          .join('');
        const replay =
          m.role === 'assistant' && 'speechSynthesis' in window
            ? `<button type="button" class="glance-replay" data-glance="replay" data-msg-id="${esc(m.id)}" aria-label="Read reply aloud" title="Read aloud">${SVG.volOn}</button>`
            : '';
        return `<div class="glance-msg glance-msg--${m.role}" data-msg-node="${esc(m.id)}">
          <p class="glance-msg-text">${esc(m.text)}</p>
          ${pills ? `<div class="glance-actions-row">${pills}</div>` : ''}
          ${replay ? `<div class="glance-msg-meta">${replay}</div>` : ''}
        </div>`;
      })
      .join('');
    list.scrollTop = list.scrollHeight;
  }

  function renderChips() {
    const row = anchorEl?.querySelector('.glance-chips');
    if (!row) return;
    const pat = summarizePatterns();
    const rec = recommendSatellite();
    const suggestions = ['Brief me', 'Summarize story'];
    if (pat.suggestedScenario) {
      const lbl = pat.suggestedScenario[0].toUpperCase() + pat.suggestedScenario.slice(1);
      suggestions.push(`Switch to ${lbl}`);
    } else {
      const activeSc = window.alphaScenarios?.active?.() || 'all';
      suggestions.push(activeSc !== 'work' ? 'Switch to Work' : 'Switch to Personal');
    }
    if (rec) suggestions.push(`Pin ${rec.site.name}`);
    else suggestions.push('Start my workday');
    suggestions.push('My patterns');
    row.innerHTML = suggestions
      .slice(0, 5)
      .map(
        (s) =>
          `<button type="button" class="glance-chip" data-glance="prompt" data-prompt="${esc(s)}">${esc(s)}</button>`,
      )
      .join('');
  }

  function renderTools() {
    const el = anchorEl?.querySelector('.glance-tools');
    if (!el) return;
    const now = Date.now();
    const timersHtml = store.timers.length
      ? store.timers
          .map(
            (t) => `<div class="glance-row-card">
              <div class="glance-row-main"><span class="glance-row-title">${esc(t.label)}</span><span class="glance-row-sub">${esc(formatCountdown(t.endsAt - now))} remaining</span></div>
              <button type="button" class="glance-icon-btn" data-glance="cancel-timer" data-id="${esc(t.id)}" aria-label="Cancel timer">${SVG.close}</button>
            </div>`,
          )
          .join('')
      : '<p class="glance-note">No active timers. Try "/timer 10m stretch".</p>';

    const routinesHtml = store.routines
      .map(
        (r) => `<div class="glance-row-card">
          <div class="glance-row-main"><span class="glance-row-title">${esc(r.name)}</span><span class="glance-row-sub">${esc(r.summary || `${r.steps.length} steps`)}</span></div>
          <div class="glance-head-actions">
            <button type="button" class="glance-icon-btn" data-glance="run-routine" data-id="${esc(r.name)}" aria-label="Run ${esc(r.name)}">${SVG.play}</button>
            <button type="button" class="glance-icon-btn" data-glance="del-routine" data-id="${esc(r.id)}" aria-label="Delete ${esc(r.name)}">${SVG.trash}</button>
          </div>
        </div>`,
      )
      .join('');

    const notesHtml = store.notes.length
      ? store.notes
          .map(
            (n) => `<div class="glance-row-card">
              <button type="button" class="glance-note-check" data-glance="toggle-note" data-id="${esc(n.id)}" aria-pressed="${n.done}">${n.done ? SVG.check : '○'}<span>${esc(n.text)}</span></button>
              <button type="button" class="glance-icon-btn" data-glance="del-note" data-id="${esc(n.id)}" aria-label="Delete note">${SVG.trash}</button>
            </div>`,
          )
          .join('')
      : '<p class="glance-note">No notes yet. Say "remember to…" or add one below.</p>';

    el.innerHTML = `
      <div><h3 class="glance-section-title">Active timers</h3><div class="glance-list">${timersHtml}</div></div>
      <div>
        <h3 class="glance-section-title">Routines</h3>
        <div class="glance-list">${routinesHtml}</div>
        <p class="glance-note" style="margin-top:6px">Add via chat: <code>create routine Morning: personal, brief me</code></p>
      </div>
      <div>
        <h3 class="glance-section-title">Quick notes</h3>
        <div class="glance-list">${notesHtml}</div>
        <form class="glance-inline-form" data-glance-form="note">
          <input type="text" aria-label="New note" placeholder="Add a quick note…" maxlength="280" />
          <button type="submit" class="glance-memory-btn">Add</button>
        </form>
      </div>
    `;
  }

  function renderMemory() {
    const mem = anchorEl?.querySelector('.glance-memory');
    if (!mem) return;
    const pat = summarizePatterns();
    const anomalies = detectAnomalies();
    const rec = recommendSatellite();
    const maxHr = Math.max(1, ...pat.hours);
    const bars = pat.hours
      .map((v, i) => {
        const pct = Math.max(6, Math.round((v / maxHr) * 100));
        return `<span style="height:${pct}%" class="${i === pat.peakHour && v > 0 ? 'is-peak' : ''}" title="${formatHour(i)}: ${v} events"></span>`;
      })
      .join('');

    const langPrefix = effectiveLang().slice(0, 2).toLowerCase();
    const voices = 'speechSynthesis' in window ? window.speechSynthesis.getVoices() : [];
    const voiceOpts = [
      `<option value="">Auto (best match)</option>`,
      ...voices
        .filter((v) => v.lang.toLowerCase().startsWith(langPrefix))
        .slice(0, 24)
        .map(
          (v) =>
            `<option value="${esc(v.name)}"${v.name === store.prefs.voiceName ? ' selected' : ''}>${esc(v.name)}</option>`,
        ),
    ].join('');

    const langOpts = LANGUAGES.map(
      ([code, label]) =>
        `<option value="${esc(code)}"${code === store.prefs.lang ? ' selected' : ''}>${esc(label)}</option>`,
    ).join('');

    const signedIn = Boolean(window.alphaOnboarding?.hasLiveSession?.());
    const engineLabel = relayInfo.enabled
      ? `${relayInfo.provider} (${relayInfo.model || 'default'})`
      : 'Local engine (offline)';
    const notifPerm = typeof Notification !== 'undefined' ? Notification.permission : 'denied';

    mem.innerHTML = `
      <div class="glance-stat-grid">
        <div class="glance-stat"><span class="glance-stat-label">Sessions</span><span class="glance-stat-val">${pat.sessions} (${pat.activeDays}d)</span></div>
        <div class="glance-stat"><span class="glance-stat-label">Peak time</span><span class="glance-stat-val">${esc(pat.peakLabel)}</span></div>
        <div class="glance-stat"><span class="glance-stat-label">Top orbit</span><span class="glance-stat-val">${esc(pat.topOrbits[0]?.name || 'Learning…')}</span></div>
        <div class="glance-stat"><span class="glance-stat-label">Top link</span><span class="glance-stat-val">${esc(isPrivacyOn() ? 'Hidden' : pat.topSatellites[0]?.name || 'None yet')}</span></div>
      </div>
      ${anomalies.length ? `<div class="glance-anomaly-card"><strong>Unusual right now:</strong> ${esc(anomalies.join(' '))}</div>` : ''}
      ${
        rec
          ? `<div class="glance-row-card"><span class="glance-row-sub">Pin frequently asked site: <strong>${esc(rec.site.name)}</strong></span><button type="button" class="glance-memory-btn" data-glance="pin-rec" data-id="${esc(rec.site.name)}">${SVG.pin} Pin</button></div>`
          : ''
      }
      <div>
        <h3 class="glance-section-title">Daily activity rhythm</h3>
        <div class="glance-rhythm" role="img" aria-label="24-hour usage rhythm, peak around ${esc(pat.peakLabel)}">${bars}</div>
        <div class="glance-rhythm-axis"><span>12a</span><span>6a</span><span>12p</span><span>6p</span><span>11p</span></div>
      </div>
      <div>
        <h3 class="glance-section-title">Style & voice</h3>
        <div class="glance-pref-row">
          <span>Persona</span>
          <div class="glance-seg" role="group" aria-label="Persona style">
            ${['crisp', 'warm', 'detailed']
              .map(
                (p) =>
                  `<button type="button" data-glance="persona" data-val="${p}" aria-pressed="${store.prefs.persona === p}">${p[0].toUpperCase() + p.slice(1)}</button>`,
              )
              .join('')}
          </div>
        </div>
        <div class="glance-pref-row">
          <label for="glance-lang-select">Language</label>
          <select id="glance-lang-select">${langOpts}</select>
        </div>
        <div class="glance-pref-row">
          <span>Auto-speak replies</span>
          <button type="button" class="glance-toggle" data-glance="voice-toggle" aria-pressed="${store.prefs.autoSpeak}">${store.prefs.autoSpeak ? 'On' : 'Off'}</button>
        </div>
        ${
          relayInfo.tts.enabled
            ? `<div class="glance-pref-row"><label for="glance-tts-engine">Voice engine</label><select id="glance-tts-engine"><option value="browser"${store.prefs.voiceEngine === 'browser' ? ' selected' : ''}>Browser</option><option value="neural"${store.prefs.voiceEngine === 'neural' ? ' selected' : ''}>Neural (${esc(relayInfo.tts.provider)})</option></select></div>`
            : ''
        }
        ${
          'speechSynthesis' in window
            ? `<div class="glance-pref-row"><label for="glance-voice-select">Voice</label><select id="glance-voice-select">${voiceOpts}</select></div>`
            : ''
        }
        <div class="glance-pref-row">
          <span>Hands-free follow-up</span>
          <button type="button" class="glance-toggle" data-glance="pref-handsfree" aria-pressed="${store.prefs.handsFree}">${store.prefs.handsFree ? 'On' : 'Off'}</button>
        </div>
        <div class="glance-pref-row">
          <span>Wake word ("Hey Glance")</span>
          <button type="button" class="glance-toggle" data-glance="pref-wake" aria-pressed="${store.prefs.wakeWord}"${SpeechRecognitionCtor ? '' : ' disabled'}>${store.prefs.wakeWord ? 'On' : 'Off'}</button>
        </div>
      </div>
      <div>
        <h3 class="glance-section-title">Awareness & accessibility</h3>
        <div class="glance-pref-row">
          <span>Track usage patterns</span>
          <button type="button" class="glance-toggle" data-glance="pref-tracking" aria-pressed="${store.prefs.tracking}">${store.prefs.tracking ? 'On' : 'Off'}</button>
        </div>
        <div class="glance-pref-row">
          <span>Auto-switch by routine</span>
          <button type="button" class="glance-toggle" data-glance="pref-autoswitch" aria-pressed="${store.prefs.autoSwitchRoutine}">${store.prefs.autoSwitchRoutine ? 'On' : 'Off'}</button>
        </div>
        <div class="glance-pref-row">
          <span>Quiet hours</span>
          <div class="glance-time-pair">
            <input type="time" id="glance-q-start" aria-label="Quiet hours start" value="${esc(store.prefs.quietStart)}" />
            <span>–</span>
            <input type="time" id="glance-q-end" aria-label="Quiet hours end" value="${esc(store.prefs.quietEnd)}" />
            <button type="button" class="glance-toggle" data-glance="pref-quiet" aria-pressed="${store.prefs.quietEnabled}">${store.prefs.quietEnabled ? 'On' : 'Off'}</button>
          </div>
        </div>
        <div class="glance-pref-row">
          <span>Larger text</span>
          <button type="button" class="glance-toggle" data-glance="pref-largetext" aria-pressed="${store.prefs.largeText}">${store.prefs.largeText ? 'On' : 'Off'}</button>
        </div>
        ${
          signedIn
            ? `<div class="glance-pref-row"><span>Encrypted relay sync</span><div class="glance-head-actions"><button type="button" class="glance-toggle" data-glance="pref-sync" aria-pressed="${store.prefs.syncMemory}">${store.prefs.syncMemory ? 'On' : 'Off'}</button><button type="button" class="glance-memory-btn" data-glance="sync-now">Sync</button></div></div>`
            : ''
        }
        ${
          notifPerm === 'default'
            ? `<div class="glance-pref-row"><span>Timer notifications</span><button type="button" class="glance-memory-btn" data-glance="req-notif">Enable</button></div>`
            : ''
        }
      </div>
      <p class="glance-note"><strong>AI:</strong> ${esc(engineLabel)} · <strong>TTS:</strong> ${esc(relayInfo.tts.enabled ? relayInfo.tts.provider : 'browser')}${lastSyncAt ? ` · Synced ${new Date(lastSyncAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}.</p>
      <div class="glance-memory-footer">
        <button type="button" class="glance-memory-btn" data-glance="clear-chat">Clear chat</button>
        <button type="button" class="glance-memory-btn glance-memory-btn--danger" data-glance="reset-patterns">Reset patterns</button>
      </div>
    `;
  }

  function wireDrag(el) {
    const head = el.querySelector('.glance-head');
    const bubble = el.querySelector('.glance-bubble');
    let drag = null;
    head.addEventListener('pointerdown', (event) => {
      if (store.prefs.docked || event.button !== 0 || event.target.closest('button')) return;
      drag = {
        id: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        baseX: dragOffset.x,
        baseY: dragOffset.y,
      };
      head.setPointerCapture(event.pointerId);
    });
    head.addEventListener('pointermove', (event) => {
      if (!drag || event.pointerId !== drag.id) return;
      const dx = drag.baseX + (event.clientX - drag.startX);
      const dy = drag.baseY + (event.clientY - drag.startY);
      dragOffset = {
        x: Math.max(-window.innerWidth + 320, Math.min(80, dx)),
        y: Math.max(-120, Math.min(window.innerHeight - 260, dy)),
      };
      bubble.style.setProperty('--glance-dx', `${dragOffset.x}px`);
      bubble.style.setProperty('--glance-dy', `${dragOffset.y}px`);
    });
    head.addEventListener('pointerup', (event) => {
      if (drag && event.pointerId === drag.id) drag = null;
    });
    head.addEventListener('dblclick', () => {
      dragOffset = { x: 0, y: 0 };
      bubble.style.setProperty('--glance-dx', '0px');
      bubble.style.setProperty('--glance-dy', '0px');
    });
  }

  function createAnchor() {
    const el = document.createElement('div');
    el.className = 'glance-anchor';
    el.dataset.state = 'idle';
    el.dataset.mood = 'neutral';
    el.dataset.expanded = String(Boolean(store.prefs.docked));
    el.dataset.open = 'false';
    el.dataset.textSize = store.prefs.largeText ? 'large' : 'normal';
    el.innerHTML = `
      <div class="glance-toast" role="status" hidden>
        <button type="button" class="glance-toast-btn" data-glance="toast-go"></button>
        <button type="button" class="glance-toast-close" data-glance="toast-dismiss" aria-label="Dismiss tip">${SVG.close}</button>
      </div>
      <div class="glance-launch">
        <button type="button" class="glance-trigger" data-glance="toggle" aria-expanded="false" aria-controls="glance-bubble" aria-label="Ask Glance, your personal assistant" title="Ask Glance (G · Hold Alt+G to talk)">
          <img src="media/glance-avatar.webp" alt="" width="60" height="60" decoding="async" />
          <span class="glance-dot" aria-hidden="true"></span>
        </button>
        <span class="glance-timer-pill" aria-hidden="true" hidden></span>
        <span class="glance-badge" aria-hidden="true" hidden>1</span>
      </div>
      <section id="glance-bubble" class="glance-bubble" role="dialog" aria-modal="false" aria-label="Glance personal assistant" hidden>
        <div class="glance-head" title="Drag to move · Double-click to reset">
          <div class="glance-id">
            <img src="media/glance-avatar-128.webp" alt="" width="28" height="28" decoding="async" />
            <div class="glance-titles">
              <span class="glance-name">Glance</span>
              <span class="glance-status">${esc(statusText())}</span>
            </div>
          </div>
          <div class="glance-head-actions">
            <button type="button" class="glance-icon-btn" data-glance="voice-toggle" aria-pressed="${store.prefs.autoSpeak}" aria-label="Mute voice replies" title="Voice replies">${store.prefs.autoSpeak ? SVG.volOn : SVG.volOff}</button>
            <button type="button" class="glance-icon-btn" data-glance="tools-toggle" aria-pressed="false" aria-label="Notes, timers and routines" title="Notes & routines">${SVG.list}</button>
            <button type="button" class="glance-icon-btn" data-glance="memory-toggle" aria-pressed="false" aria-label="Memory and settings" title="Memory & settings">${SVG.brain}</button>
            <button type="button" class="glance-icon-btn" data-glance="dock-toggle" aria-pressed="${Boolean(store.prefs.docked)}" aria-label="${store.prefs.docked ? 'Collapse to chat bubble' : 'Expand to center panel'}" title="${store.prefs.docked ? 'Collapse to chat bubble' : 'Expand to center panel'}">${store.prefs.docked ? SVG.collapse : SVG.expand}</button>
            <button type="button" class="glance-icon-btn" data-glance="close" aria-label="Close Glance" title="Close">${SVG.close}</button>
          </div>
        </div>
        <div class="glance-body">
          <div class="glance-messages" aria-live="polite" aria-relevant="additions"></div>
          <div class="glance-chips" aria-label="Suggested prompts"></div>
          <div class="glance-interim" hidden><span></span></div>
          <div class="glance-composer-wrap">
            <div class="glance-cmd-menu" role="listbox" aria-label="Slash commands" hidden></div>
            <form class="glance-form" autocomplete="off">
              <button type="button" class="glance-mic" data-glance="mic" aria-pressed="false" aria-label="Speak to Glance" title="${SpeechRecognitionCtor ? 'Speak (or hold Alt+G)' : 'Voice input unsupported'}"${SpeechRecognitionCtor ? '' : ' disabled'}>${SVG.mic}</button>
              <input type="text" class="glance-input" aria-label="Message Glance" placeholder="Ask Glance or type / for commands…" maxlength="1000" />
              <button type="submit" class="glance-send" aria-label="Send message" title="Send">${SVG.send}</button>
            </form>
          </div>
        </div>
        <div class="glance-tools" hidden></div>
        <div class="glance-memory" hidden></div>
      </section>
    `;

    wireDrag(el);

    el.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-glance]');
      if (!btn) return;
      const act = btn.dataset.glance;
      if (act === 'toggle') toggle();
      else if (act === 'close') closeBubble(true);
      else if (act === 'mic') startListening();
      else if (act === 'stop') stopAllOutput();
      else if (act === 'toast-dismiss') {
        toastDismissed = true;
        el.querySelector('.glance-toast').hidden = true;
      } else if (act === 'toast-go') {
        toastDismissed = true;
        el.querySelector('.glance-toast').hidden = true;
        openBubble();
        if (toastPrompt) handleUserMessage(toastPrompt, false);
      } else if (act === 'cmd-pick') {
        pickCmd(btn.dataset.cmd || '');
      } else if (act === 'voice-toggle') {
        store.prefs.autoSpeak = !store.prefs.autoSpeak;
        if (!store.prefs.autoSpeak) stopAllOutput();
        saveStore();
        syncHeaderControls();
        if (view === 'memory') renderMemory();
      } else if (act === 'tools-toggle') {
        view = view === 'tools' ? 'chat' : 'tools';
        syncView();
      } else if (act === 'memory-toggle') {
        view = view === 'memory' ? 'chat' : 'memory';
        syncView();
      } else if (act === 'dock-toggle') {
        store.prefs.docked = !store.prefs.docked;
        dragOffset = { x: 0, y: 0 };
        saveStore();
        applyDisplayPrefs();
        syncHeaderControls();
        const list = anchorEl.querySelector('.glance-messages');
        if (list) list.scrollTop = list.scrollHeight;
      } else if (act === 'prompt') {
        handleUserMessage(btn.dataset.prompt || '', false);
      } else if (act === 'replay') {
        const msg = store.messages.find((m) => m.id === btn.dataset.msgId);
        if (msg) speak(msg.text, false, true);
      } else if (act === 'persona') {
        store.prefs.persona = btn.dataset.val || 'warm';
        saveStore();
        renderMemory();
      } else if (act === 'pref-tracking') {
        store.prefs.tracking = !store.prefs.tracking;
        saveStore();
        renderMemory();
      } else if (act === 'pref-handsfree') {
        store.prefs.handsFree = !store.prefs.handsFree;
        saveStore();
        renderMemory();
      } else if (act === 'pref-wake') {
        store.prefs.wakeWord = !store.prefs.wakeWord;
        saveStore();
        syncWakeWord();
        setState(state);
        renderMemory();
      } else if (act === 'pref-autoswitch') {
        store.prefs.autoSwitchRoutine = !store.prefs.autoSwitchRoutine;
        saveStore();
        renderMemory();
      } else if (act === 'pref-quiet') {
        store.prefs.quietEnabled = !store.prefs.quietEnabled;
        saveStore();
        refreshQuietMood();
        setState(state);
        renderMemory();
      } else if (act === 'pref-largetext') {
        store.prefs.largeText = !store.prefs.largeText;
        saveStore();
        applyDisplayPrefs();
        renderMemory();
      } else if (act === 'pref-sync') {
        store.prefs.syncMemory = !store.prefs.syncMemory;
        saveStore();
        if (store.prefs.syncMemory) pushMemory();
        renderMemory();
      } else if (act === 'sync-now') {
        pushMemory().then((ok) =>
          deps?.toast?.(ok ? 'Glance memory synced' : 'Could not sync memory'),
        );
      } else if (act === 'req-notif' && typeof Notification !== 'undefined') {
        Notification.requestPermission().then(() => renderMemory());
      } else if (act === 'pin-rec') {
        const s = pinSite(btn.dataset.id);
        if (s) {
          deps?.toast?.(`Pinned ${s.name}`);
          renderMemory();
        }
      } else if (act === 'cancel-timer') {
        cancelTimers(btn.dataset.id);
      } else if (act === 'run-routine') {
        executeActions([{ type: 'run_routine', target: btn.dataset.id }]);
        deps?.toast?.(`Started ${btn.dataset.id}`);
      } else if (act === 'del-routine') {
        store.routines = store.routines.filter((r) => r.id !== btn.dataset.id);
        saveStore();
        renderTools();
      } else if (act === 'toggle-note') {
        const n = store.notes.find((x) => x.id === btn.dataset.id);
        if (n) {
          n.done = !n.done;
          saveStore();
          renderTools();
        }
      } else if (act === 'del-note') {
        store.notes = store.notes.filter((x) => x.id !== btn.dataset.id);
        saveStore();
        renderTools();
      } else if (act === 'clear-chat') {
        store.messages = [];
        saveStore();
        ensureGreeting();
        deps?.toast?.('Glance chat cleared');
      } else if (act === 'reset-patterns') {
        const keep = {
          prefs: { ...store.prefs },
          messages: [...store.messages],
          notes: [...store.notes],
          timers: [...store.timers],
          routines: [...store.routines],
        };
        store = { ...defaultStore(), ...keep };
        saveStore();
        renderMemory();
        deps?.toast?.('Learned patterns reset');
      }
    });

    el.addEventListener('change', (event) => {
      const id = event.target?.id;
      if (id === 'glance-voice-select') store.prefs.voiceName = event.target.value;
      else if (id === 'glance-lang-select') {
        store.prefs.lang = event.target.value;
        store.prefs.voiceName = '';
        renderMemory();
      } else if (id === 'glance-tts-engine') store.prefs.voiceEngine = event.target.value;
      else if (id === 'glance-q-start') {
        store.prefs.quietStart = event.target.value;
        refreshQuietMood();
      } else if (id === 'glance-q-end') {
        store.prefs.quietEnd = event.target.value;
        refreshQuietMood();
      }
      saveStore();
    });

    el.addEventListener('submit', (event) => {
      if (event.target?.matches?.('[data-glance-form="note"]')) {
        event.preventDefault();
        const inp = event.target.querySelector('input');
        const val = inp.value.trim();
        if (!val) return;
        inp.value = '';
        executeActions([{ type: 'add_note', target: val }]);
      }
    });

    const input = el.querySelector('.glance-input');
    input.addEventListener('input', () => updateCmdMenu(input.value));
    input.addEventListener('keydown', (event) => {
      if (!cmdMatches.length) return;
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        cmdIndex = (cmdIndex + 1) % cmdMatches.length;
        updateCmdMenu(input.value);
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        cmdIndex = (cmdIndex - 1 + cmdMatches.length) % cmdMatches.length;
        updateCmdMenu(input.value);
      } else if (event.key === 'Tab' || event.key === 'Enter') {
        event.preventDefault();
        pickCmd(cmdMatches[cmdIndex].cmd);
      } else if (event.key === 'Escape') {
        event.stopPropagation();
        hideCmdMenu();
      }
    });

    el.querySelector('.glance-form').addEventListener('submit', (event) => {
      event.preventDefault();
      const val = input.value;
      if (!val.trim()) return;
      input.value = '';
      handleUserMessage(val, false);
    });

    return el;
  }

  function openBubble() {
    if (!anchorEl) return;
    open = true;
    proactiveBadge = false;
    stopWakeWord();
    anchorEl.querySelector('.glance-toast').hidden = true;
    updateBadge();
    ensureGreeting();
    renderChips();
    syncView();
    applyDisplayPrefs();
    anchorEl.querySelector('.glance-trigger').setAttribute('aria-expanded', 'true');
    anchorEl.querySelector('.glance-bubble').hidden = false;
    anchorEl.dataset.open = 'true';
    probeRelay();
    setTimeout(() => {
      if (view === 'chat') anchorEl.querySelector('.glance-input')?.focus({ preventScroll: true });
    }, 20);
  }

  function closeBubble(restoreFocus = false) {
    if (!anchorEl || !open) return;
    open = false;
    hideCmdMenu();
    stopListening();
    stopAllOutput();
    const trigger = anchorEl.querySelector('.glance-trigger');
    trigger.setAttribute('aria-expanded', 'false');
    anchorEl.querySelector('.glance-bubble').hidden = true;
    // Reveal the launcher again (hidden while expanded) before focus returns to it.
    anchorEl.dataset.open = 'false';
    updateBadge();
    syncWakeWord();
    if (restoreFocus) trigger.focus({ preventScroll: true });
  }

  function toggle() {
    if (open) closeBubble(true);
    else openBubble();
  }

  function mount(container) {
    if (!container || !store) return;
    if (!anchorEl) anchorEl = createAnchor();
    if (anchorEl.parentElement !== container) {
      container.appendChild(anchorEl);
    }
    applyDisplayPrefs();
    updateBadge();
    updateTimerPill();
    if (open && view === 'chat') renderChips();
  }

  function reload() {
    closeBubble(false);
    stopWakeWord();
    store = loadStore();
    recordSessionStart();
    restoreTimers();
    if (anchorEl) {
      applyDisplayPrefs();
      syncHeaderControls();
      renderMessages();
    }
    syncWakeWord();
  }

  function reset() {
    closeBubble(false);
    stopWakeWord();
    for (const h of timerHandles.values()) clearTimeout(h);
    timerHandles.clear();
    store = defaultStore();
    try {
      localStorage.removeItem(storageKey());
    } catch {}
    recordSessionStart();
    updateTimerPill();
    if (anchorEl) {
      applyDisplayPrefs();
      syncHeaderControls();
      renderMessages();
    }
  }

  function init(nextDeps) {
    deps = nextDeps;
    store = loadStore();
    recordSessionStart();
    restoreTimers();
    const pat = summarizePatterns();
    if (pat.nudge && pat.sessions >= 2) proactiveBadge = true;

    if (!dwellTimer) dwellTimer = setInterval(() => flushDwell(), DWELL_TICK_MS);
    scheduleBlink();

    setTimeout(() => {
      updateBaselines();
      maybeAutoSwitchRoutine();
      maybeShowProactiveToast();
      syncWakeWord();
    }, 1800);

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        flushDwell();
        stopWakeWord();
      } else {
        lastFocusAt = Date.now();
        refreshQuietMood();
        syncWakeWord();
      }
    });

    // Push-to-talk: hold Alt+G to speak, release to send
    let pttActive = false;
    document.addEventListener('keydown', (event) => {
      if (event.altKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'g') {
        if (event.repeat) return;
        event.preventDefault();
        pttActive = true;
        if (!open) openBubble();
        startListening();
      }
    });
    document.addEventListener('keyup', (event) => {
      if (pttActive && (event.key.toLowerCase() === 'g' || event.key === 'Alt')) {
        pttActive = false;
        if (state === 'listening' && recognition) stopListening();
      }
    });

    document.addEventListener(
      'click',
      (event) => {
        const satLink = event.target.closest?.('satellite-links a[href]');
        if (satLink) {
          trackSatellite(satLink.getAttribute('aria-label') || satLink.textContent, satLink.href);
        }
        // Reading a story at its source is the strongest interest signal — credit the focused orbit.
        const storyLink = event.target.closest?.('.lead a.explore, .lead a.desk-headline');
        if (storyLink) {
          const sel = window.phoneUI?.getSelected?.();
          if (sel) trackOrbitView(sel.w.id, true);
        }
      },
      true,
    );

    document.addEventListener('pointerdown', (event) => {
      if (!open || !anchorEl) return;
      if (anchorEl.contains(event.target)) return;
      if (event.target.closest?.('#sheet, [data-action="glance-toggle"]')) return;
      if (store.prefs.docked) return;
      if (!event.target.closest?.('.orb, .headline-row')) {
        closeBubble(false);
      }
    });

    probeRelay();
  }

  return {
    STORAGE_KEY,
    init,
    mount,
    toggle,
    open: openBubble,
    close: closeBubble,
    isOpen: () => open,
    trackAction,
    trackOrbitView,
    trackScenario,
    trackSatellite,
    summarizePatterns,
    detectAnomalies,
    reload,
    reset,
    _sessionStartedAt: () => sessionStartedAt,
  };
})();
