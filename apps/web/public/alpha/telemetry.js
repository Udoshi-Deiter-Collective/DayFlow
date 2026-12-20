/*
 * DayFlow Alpha privacy-preserving client usage telemetry beacon.
 * Captures feature navigation, active dwell heartbeats, scenario/orbit interactions,
 * and uncaught client errors — never prompt text, emails, tokens, or private signal values.
 */
(() => {
  if (typeof window === 'undefined' || location.protocol === 'file:') return;

  const SESSION_STORAGE_KEY = 'df_telemetry_sid_v1';
  const FLUSH_INTERVAL_MS = 15_000;
  const HEARTBEAT_INTERVAL_MS = 60_000;
  const MAX_QUEUE = 30;

  let sessionKey = '';
  try {
    sessionKey = sessionStorage.getItem(SESSION_STORAGE_KEY) || '';
    if (!sessionKey) {
      sessionKey = crypto.randomUUID
        ? crypto.randomUUID()
        : String(Date.now()) + '-' + Math.random().toString(36).slice(2, 10);
      sessionStorage.setItem(SESSION_STORAGE_KEY, sessionKey);
    }
  } catch {
    sessionKey = 'anon-' + Math.random().toString(36).slice(2, 12);
  }

  const queue = [];
  let disabled = false;

  function getAccessToken() {
    try {
      return window.alphaOnboarding?.getAccessToken?.() || null;
    } catch {
      return null;
    }
  }

  function track(eventType, metadata = {}, durationMs) {
    if (disabled || typeof eventType !== 'string' || !eventType) return;
    // Guest privacy promise: zero telemetry leaves the browser without an authenticated session.
    if (!getAccessToken()) return;
    const item = { eventType, metadata };
    if (typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs >= 0) {
      item.durationMs = Math.round(durationMs);
    }
    queue.push(item);
    if (queue.length >= MAX_QUEUE) {
      void flush(false);
    }
  }

  async function flush(useKeepalive = false) {
    if (disabled || queue.length === 0) return;
    const tok = getAccessToken();
    if (!tok) {
      queue.length = 0;
      return;
    }
    const batch = queue.splice(0, MAX_QUEUE);
    try {
      const res = await fetch('/v1/telemetry/events', {
        method: 'POST',
        credentials: 'include',
        keepalive: useKeepalive,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tok}`,
        },
        body: JSON.stringify({
          sessionKey,
          surface: 'alpha',
          events: batch,
        }),
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data?.disabled) disabled = true;
      }
    } catch {
      // Never impact user experience if relay is unreachable
    }
  }

  function currentRouteHash() {
    const raw = (location.hash || '#home').split('?')[0];
    return raw.slice(0, 48);
  }

  window.dfTrack = track;

  // Session start
  track('session.start', {
    route: currentRouteHash(),
    viewportW: window.innerWidth,
    viewportH: window.innerHeight,
  });

  // Track hash / view navigation
  window.addEventListener('hashchange', () => {
    track('view.open', { route: currentRouteHash() });
  });

  // Track interactive clicks on key semantic DayFlow controls (scenarios, orbit, glance, watches)
  document.addEventListener(
    'click',
    (ev) => {
      const el =
        ev.target instanceof Element
          ? ev.target.closest('button, a, [data-scenario], [data-glance]')
          : null;
      if (!el) return;
      if (el.hasAttribute('data-scenario')) {
        track('scenario.switch', {
          scenario: String(el.getAttribute('data-scenario') || '').slice(0, 32),
        });
      } else if (el.getAttribute('data-glance') === 'toggle' || el.id === 'glance-fab') {
        track('glance.open', { route: currentRouteHash() });
      } else if (el.getAttribute('data-glance') === 'send') {
        track('glance.query', { route: currentRouteHash() });
      } else if (el.getAttribute('data-action') === 'new-watch') {
        track('watch.create', { route: currentRouteHash() });
      }
    },
    { passive: true },
  );

  // Capture uncaught client JS errors & unhandled rejections (sanitized)
  window.addEventListener('error', (ev) => {
    track('client.error', {
      kind: 'error',
      message: String(ev.message || 'Script error').slice(0, 140),
      source:
        String(ev.filename || '')
          .split('/')
          .pop()
          ?.slice(0, 64) || '',
      line: Number(ev.lineno || 0),
    });
  });

  window.addEventListener('unhandledrejection', (ev) => {
    const reason =
      ev.reason instanceof Error ? ev.reason.message : String(ev.reason || 'Promise rejected');
    track('client.error', {
      kind: 'unhandledrejection',
      message: reason.slice(0, 140),
    });
  });

  // Periodic active dwell heartbeat
  setInterval(() => {
    if (document.visibilityState === 'visible') {
      track('session.heartbeat', { route: currentRouteHash() }, HEARTBEAT_INTERVAL_MS);
    }
  }, HEARTBEAT_INTERVAL_MS);

  // Flush interval + lifecycle flushes
  setInterval(() => {
    void flush(false);
  }, FLUSH_INTERVAL_MS);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      void flush(true);
    }
  });
  window.addEventListener('pagehide', () => {
    void flush(true);
  });
})();
