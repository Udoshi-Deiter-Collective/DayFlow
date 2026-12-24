window.alphaOnboarding = (() => {
  const accountKey = 'df_alpha_account_v1';
  const liveAccountKey = 'df_alpha_live_account';

  function accountPage() {
    const page = location.hash.split('?')[0];
    return page === '#login' || page === '#request-account' ? page.slice(1) : '';
  }

  function orbitPage() {
    return document.documentElement.hasAttribute('data-mobile') ? 'mobile' : 'overview';
  }

  const ALERT_PRESETS = {
    emergencies: {
      id: 'emergencies',
      label: 'Only emergencies',
      tierTag: 'T0 only · up to 2/day',
      limit: 2,
      quiet: true,
      summary:
        'Safety, urgent travel disruptions, and critical changes only. Everything else waits quietly on your board.',
    },
    important: {
      id: 'important',
      label: 'Important things',
      tierTag: 'T0–T1 · up to 5/day',
      limit: 5,
      quiet: true,
      summary:
        'Emergencies plus time-sensitive changes like venue moves or major rule updates, bundled calmly.',
    },
    keep_me_posted: {
      id: 'keep_me_posted',
      label: 'Keep me posted',
      tierTag: 'T0–T2 · up to 8/day',
      limit: 8,
      quiet: false,
      summary:
        'Broader awareness across your watched topics, still bounded by your daily cap and quiet hours.',
    },
  };

  const STEPS = [
    { id: 1, label: 'Sign in' },
    { id: 2, label: 'Interests' },
    { id: 3, label: 'Board mode' },
    { id: 4, label: 'Alerts & city' },
    { id: 5, label: 'Ready' },
  ];

  const TOPIC_HINTS = {
    local: 'Transit shifts, neighborhood news, and weekend plans.',
    weather: 'Local conditions, rain timing, and six-hour outlook.',
    world: 'Major international events and calm explainers.',
    culture: 'Film, music releases, and cultural reporting.',
    fintech: 'Payments, banking rules, and market reference rates.',
    social: 'Digital habits, creator economy, and platform shifts.',
    tech: 'Software tools, AI developments, and work technology.',
    0: 'Venue moves, set times, and concert schedule changes.',
    1: 'Client releases and network synchronization updates.',
    2: 'Contract cutoffs and settlement rule clarifications.',
    3: 'Full production tutorials and studio breakdowns.',
    4: 'Mission bulletins and revised launch windows.',
    solana: 'Validator software releases and recovery improvements.',
  };

  const STARTER_BUNDLES = {
    morning: {
      label: 'Morning orient',
      ids: ['local', 'weather', 'world', 'fintech', 'tech'],
    },
    culture: {
      label: 'Culture & creators',
      ids: ['local', 'weather', 'culture', 'social', '0', '3'],
    },
    all: {
      label: 'All topics',
      ids: null,
    },
  };

  const AUDIT_LABELS = {
    'login.email': 'Signed in with email code or link',
    'login.passkey': 'Signed in with passkey',
    'login.oauth': 'Signed in with federated account',
    'session.logout': 'Signed out',
    'session.reuse_detected': 'Security alert: replayed session token revoked',
    'passkey.added': 'Added a new passkey',
    'passkey.removed': 'Removed a passkey',
    'passkey.counter_anomaly': 'Blocked suspicious passkey sign-in',
    'totp.enrollment_started': 'Started authenticator app setup',
    'totp.enabled': 'Turned on authenticator app',
    'totp.replaced': 'Replaced authenticator app',
    'totp.enrollment_abandoned': 'Stopped authenticator app setup',
    'totp.disabled': 'Turned off authenticator app',
    'device.pending_approval': 'New device requested approval',
    'device.approved': 'Approved a new device',
    'device.recovery_approved': 'Approved device via recovery factor',
    'device.revoked': 'Revoked a device',
    'account.updated': 'Updated profile settings',
    'account.exported': 'Exported account data (.json)',
    'account.deletion_requested': 'Scheduled account deletion (30-day grace)',
    'account.deletion_cancelled': 'Cancelled scheduled account deletion',
    'preferences.updated': 'Synced board preferences',
  };

  let deps = null;
  let account = loadAccount();
  let draft = null;

  // Memory-only live relay session state (NEVER persisted to localStorage!)
  let memoryAccessToken = null;
  let liveDevice = null;
  let liveDeviceStatus = null; // 'approved' | 'pending_approval' | null
  let pendingVerificationCode = null;
  let pendingPollTimer = null;
  let liveAccountId = null;
  let refreshInFlight = null;
  let relayProbe = null;
  let authCallback = '';
  let sessionVersion = 0;
  let relayState = {
    probed: false,
    reachable: false,
    providers: null,
  };
  const accountPanelState = {
    loading: false,
    error: '',
    profile: null,
    devices: [],
    audit: [],
    totpEnrollment: null,
    endedSetup: null,
    /** What the last action did: { text, failed }. It stays until the next one. */
    notice: null,
    newPasskeys: [],
    /** The last passkey, while the person decides: { id, text }. */
    removing: null,
    totpDisableOpen: false,
  };

  function defaultAccount() {
    return {
      signedIn: false,
      relayConnected: false,
      authMethod: 'guest',
      displayName: '',
      email: '',
      syncRequested: false,
      completedAt: null,
      alertPreset: 'important',
    };
  }

  function normalizeAccount(raw) {
    const base = defaultAccount();
    if (!raw || typeof raw !== 'object') return base;
    const authMethod = [
      'guest',
      'email',
      'passkey',
      'google',
      'microsoft',
      'apple',
      'github',
    ].includes(raw.authMethod)
      ? raw.authMethod
      : 'guest';
    const alertPreset = Object.hasOwn(ALERT_PRESETS, raw.alertPreset)
      ? raw.alertPreset
      : base.alertPreset;
    return {
      signedIn: Boolean(raw.signedIn),
      relayConnected: Boolean(raw.relayConnected),
      authMethod,
      displayName: typeof raw.displayName === 'string' ? raw.displayName.trim().slice(0, 40) : '',
      email: typeof raw.email === 'string' ? raw.email.trim().slice(0, 120) : '',
      syncRequested: Boolean(raw.syncRequested),
      completedAt: typeof raw.completedAt === 'string' ? raw.completedAt : null,
      alertPreset,
    };
  }

  function loadAccount(accountId = null) {
    try {
      const stored = normalizeAccount(
        JSON.parse(localStorage.getItem(window.alphaWorkspace.key(accountKey, accountId))),
      );
      return !accountId && stored.relayConnected ? defaultAccount() : stored;
    } catch {
      return defaultAccount();
    }
  }

  function saveAccount(accountId = liveAccountId) {
    try {
      localStorage.setItem(
        window.alphaWorkspace.key(accountKey, accountId),
        JSON.stringify(account),
      );
    } catch {}
  }

  function markLiveAccount(id) {
    try {
      if (id) localStorage.setItem(liveAccountKey, id);
      else localStorage.removeItem(liveAccountKey);
    } catch {}
  }

  function inferNameFromEmail(email) {
    const local = String(email || '')
      .split('@')[0]
      .replace(/[._-]+/g, ' ')
      .trim();
    if (!local) return 'Member';
    return local.charAt(0).toUpperCase() + local.slice(1, 24);
  }

  function methodLabel(method, live = false) {
    const suffix = live ? '' : ' (local preview)';
    switch (method) {
      case 'email':
        return 'Email' + suffix;
      case 'passkey':
        return 'Passkey' + suffix;
      case 'google':
        return 'Google' + suffix;
      case 'microsoft':
        return 'Microsoft' + suffix;
      case 'apple':
        return 'Apple' + suffix;
      case 'github':
        return 'GitHub' + suffix;
      default:
        return 'Local only (no account)';
    }
  }

  function clearPendingPoller() {
    if (pendingPollTimer) {
      clearInterval(pendingPollTimer);
      pendingPollTimer = null;
    }
  }

  function b64UrlToBytes(str) {
    const norm = String(str).replaceAll('-', '+').replaceAll('_', '/');
    const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
    const bin = atob(norm + pad);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  }

  function bytesToB64Url(buf) {
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  }

  async function relayFetch(path, options = {}, retried = false) {
    if (location.protocol === 'file:') {
      return { ok: false, status: 0, data: null, error: 'Offline file mode' };
    }
    const headers = { ...(options.headers || {}) };
    if (options.body !== undefined && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    if (memoryAccessToken && !options.skipAuth) {
      headers['Authorization'] = `Bearer ${memoryAccessToken}`;
    }
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), options.timeoutMs || 8000);
    try {
      const res = await fetch(path, {
        method: options.method || 'GET',
        credentials: 'include',
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: controller.signal,
        keepalive: options.keepalive === true,
      });
      clearTimeout(timeoutId);
      let data = null;
      try {
        data = await res.json();
      } catch {}
      if (
        res.status === 401 &&
        !retried &&
        !options.skipAuth &&
        path !== '/v1/auth/refresh' &&
        data?.error?.code === 'INVALID_TOKEN'
      ) {
        const refreshed = await tryRefreshSession();
        if (refreshed) return relayFetch(path, options, true);
      }
      return {
        ok: res.ok,
        status: res.status,
        data,
        error: data?.error?.message || (res.ok ? '' : `Request failed (${res.status})`),
        code: data?.error?.code || '',
      };
    } catch {
      clearTimeout(timeoutId);
      return { ok: false, status: 0, data: null, error: 'Relay unreachable', code: 'NETWORK' };
    }
  }

  async function probeRelay(force = false) {
    if (location.protocol === 'file:') {
      relayState = { probed: true, reachable: false, providers: null };
      return relayState;
    }
    if (relayProbe) return relayProbe;
    if (relayState.probed && !force) return relayState;
    relayProbe = (async () => {
      const res = await relayFetch('/v1/auth/providers', { skipAuth: true, timeoutMs: 1500 });
      relayState = {
        probed: true,
        reachable: Boolean(res.ok && res.data && typeof res.data.email === 'boolean'),
        providers: res.ok ? res.data : null,
      };
      return relayState;
    })();
    try {
      return await relayProbe;
    } finally {
      relayProbe = null;
    }
  }

  function applyLiveAuthSuccess(payload, authMethod) {
    const id = payload.account?.id;
    if (!id) return;
    memoryAccessToken = payload.accessToken || null;
    liveDevice = payload.device || null;
    liveDeviceStatus = payload.deviceStatus || 'approved';
    pendingVerificationCode = payload.verificationCode || null;
    liveAccountId = id;
    const approved = liveDeviceStatus === 'approved';
    const profile = approved ? loadAccount(id) : defaultAccount();
    account = normalizeAccount({
      ...profile,
      signedIn: true,
      relayConnected: true,
      authMethod: authMethod || profile.authMethod,
      displayName: payload.account.displayName || inferNameFromEmail(payload.account.email),
      email: payload.account.email,
      syncRequested: true,
    });
    if (approved) {
      saveAccount();
    }
    markLiveAccount(id);
    const switchedWorkspace = deps.selectWorkspace(approved ? id : null);
    if (draft) {
      if (switchedWorkspace) Object.assign(draft, createDraft());
      draft.signedIn = true;
      draft.authMethod = authMethod || draft.authMethod || 'email';
      draft.syncRequested = true;
      draft.email = payload.account.email || draft.email;
      draft.displayName = account.displayName;
      draft.otpChallengeId = null;
      draft.otpError = '';
      draft.pendingDevice = liveDeviceStatus === 'pending_approval';
      draft.pendingCode = pendingVerificationCode || '';
      draft.suggestPasskeyUpgrade = Boolean(payload.suggestPasskeyUpgrade);
    }
  }

  function tryRefreshSession() {
    if (refreshInFlight) return refreshInFlight;
    const version = sessionVersion;
    const refresh = async () => {
      if (version !== sessionVersion) return false;
      const res = await relayFetch('/v1/auth/refresh', { method: 'POST', skipAuth: true });
      if (version !== sessionVersion) return false;
      if (!res.ok || !res.data?.accessToken || !res.data.account?.id) {
        if (res.status === 401) {
          markLiveAccount(null);
          clearLiveAccount();
        }
        return false;
      }
      const method = loadAccount(res.data.account.id).authMethod;
      applyLiveAuthSuccess(res.data, method === 'guest' ? 'email' : method);
      return true;
    };
    // The relay rotates the refresh cookie. Tabs on this origin must refresh in sequence.
    refreshInFlight = (
      navigator.locks ? navigator.locks.request('dayflow-auth-refresh', refresh) : refresh()
    ).finally(() => {
      refreshInFlight = null;
    });
    return refreshInFlight;
  }

  async function hydrateSyncedPreferencesIntoDraft() {
    if (!memoryAccessToken || liveDeviceStatus !== 'approved') return;
    const res = await relayFetch('/v1/preferences');
    if (!res.ok || !res.data?.preferences) return;
    const p = res.data.preferences;
    if (!p.onboardingDoneAt || !draft) return;
    const decoded = window.alphaTuning.decode(p.tuningCode);
    if (decoded) {
      draft.tuning = window.alphaTuning.normalize({
        ...draft.tuning,
        ...decoded,
        uiMode: p.uiMode,
      });
    }
    draft.uiMode = p.uiMode === 'advanced' ? 'advanced' : 'simple';
    if (Object.hasOwn(ALERT_PRESETS, p.alertPreset)) draft.alertPreset = p.alertPreset;
    draft.limit = Number(p.alertLimit) || draft.limit;
    draft.quiet = Boolean(p.quietEnabled);
    if (p.quietStart) draft.start = p.quietStart;
    if (p.quietEnd) draft.end = p.quietEnd;
    if (p.city && Object.hasOwn(window.alphaBriefing.cities, p.city)) {
      draft.city = p.city;
      draft.locale = window.alphaBriefing.normalizeLocale(p.city);
    }
    if (Array.isArray(p.selectedInterests)) {
      draft.selectedIds = new Set(p.selectedInterests);
    }
    return true;
  }

  async function finishApprovedSignIn(note) {
    const d = ensureDraft();
    const page = accountPage();
    if (page && account.completedAt) {
      draft = null;
      location.hash = orbitPage();
      return;
    }
    const hydrated = await hydrateSyncedPreferencesIntoDraft();
    if (draft !== d || accountPage() !== page) return;
    d.authNote = note;
    if (page && hydrated) {
      commitOnboarding(false);
      return;
    }
    if (page) {
      d.step = d.maxVisited = 2;
      location.hash = 'welcome';
      return;
    }
    advanceStep(2);
  }

  function startPendingDevicePoller() {
    clearPendingPoller();
    pendingPollTimer = setInterval(() => {
      void checkPendingDeviceStatus(true);
    }, 4000);
  }

  async function checkPendingDeviceStatus(silent = false) {
    if (!memoryAccessToken) return;
    const res = await relayFetch('/v1/devices/status');
    if (!res.ok || !res.data) {
      if (!silent) deps.toast(res.error || 'Could not check device status');
      return;
    }
    if (res.data.verificationCode) {
      pendingVerificationCode = res.data.verificationCode;
      if (draft) draft.pendingCode = res.data.verificationCode;
    }
    if (res.data.deviceStatus === 'approved') {
      clearPendingPoller();
      if (!(await tryRefreshSession())) return;
      if (draft) {
        draft.pendingDevice = false;
        draft.authNote = `Device approved (${liveDevice?.label || 'this browser'}). Sync is active.`;
      }
      deps.toast('Device approved — sync is now active');
      if (draft) await finishApprovedSignIn(draft.authNote);
      return;
    }
    if (!silent) {
      deps.toast('Still waiting for approval from an already-approved device');
      renderStepBody();
    }
  }

  async function handleWelcomeCallbackParams() {
    const hash = location.hash || '';
    const qIdx = hash.indexOf('?');
    if (qIdx === -1) return false;
    const params = new URLSearchParams(hash.slice(qIdx + 1));
    const magicToken = params.get('token');
    const oauthResult = params.get('oauth');
    const oauthReason = params.get('reason');
    // Immediately scrub sensitive/one-time query params from the URL bar
    try {
      history.replaceState(null, '', '#' + (accountPage() || 'welcome'));
    } catch {}

    const d = ensureDraft();
    if (magicToken) {
      const res = await relayFetch('/v1/auth/email/verify', {
        method: 'POST',
        skipAuth: true,
        body: { token: magicToken },
      });
      if (!res.ok || !res.data) {
        d.authError = res.error || 'That sign-in link expired or was already used.';
        renderStepBody();
        return true;
      }
      applyLiveAuthSuccess(res.data, 'email');
      if (res.data.deviceStatus === 'pending_approval') {
        startPendingDevicePoller();
        renderStepBody();
      } else {
        await finishApprovedSignIn(`Signed in as ${account.displayName} (${account.email}).`);
      }
      return true;
    }

    if (oauthResult === 'error') {
      d.authError =
        oauthReason === 'cancelled'
          ? 'Sign-in was cancelled before finishing.'
          : 'Could not complete provider sign-in. Try again or use email.';
      renderStepBody();
      return true;
    }

    if (oauthResult === 'ok' || oauthResult === 'pending') {
      const ok = await tryRefreshSession();
      if (!ok) {
        d.authError = 'Could not restore sign-in session from cookie. Please try again.';
        renderStepBody();
        return true;
      }
      if (oauthResult === 'pending' || liveDeviceStatus === 'pending_approval') {
        const statusRes = await relayFetch('/v1/devices/status');
        if (statusRes.ok && statusRes.data?.verificationCode) {
          pendingVerificationCode = statusRes.data.verificationCode;
          d.pendingCode = statusRes.data.verificationCode;
        }
        d.pendingDevice = true;
        startPendingDevicePoller();
        renderStepBody();
      } else {
        await finishApprovedSignIn(`Signed in as ${account.displayName} (${account.email}).`);
      }
      return true;
    }
    return false;
  }

  function createDraft() {
    const st = deps.getState();
    const curTuning = window.alphaTuning.get();
    const activeIds = st.w.filter((w) => !w.paused).map((w) => w.id);
    const selectedIds = new Set(activeIds.length ? activeIds : st.w.slice(0, 5).map((w) => w.id));
    const alertPreset = account.completedAt ? account.alertPreset || 'important' : 'important';
    const limit = account.completedAt ? st.limit || 5 : ALERT_PRESETS[alertPreset].limit;
    return {
      step: 1,
      maxVisited: 1,
      uiMode: curTuning.uiMode === 'advanced' ? 'advanced' : 'simple',
      authMethod: account.authMethod || 'guest',
      signedIn: account.signedIn,
      syncRequested: account.syncRequested,
      email: account.email || '',
      displayName: account.displayName || '',
      firstName: '',
      authNote: '',
      authError: '',
      otpChallengeId: null,
      otpCode: '',
      otpError: '',
      pendingDevice: liveDeviceStatus === 'pending_approval',
      pendingCode: pendingVerificationCode || '',
      suggestPasskeyUpgrade: false,
      selectedIds,
      focusId: [...selectedIds][0] || st.w[0]?.id || 'local',
      topicQuery: '',
      customWatches: [],
      tuning: window.alphaTuning.normalize({ ...curTuning }),
      alertPreset,
      limit,
      quiet: Boolean(st.quiet),
      start: st.start || '22:00',
      end: st.end || '07:00',
      city: st.city || 'nyc',
      locale: window.alphaBriefing.normalizeLocale(st.locale || st.city),
      units: ['auto', 'imperial', 'metric'].includes(st.units) ? st.units : 'auto',
      localeResults: [],
    };
  }

  function ensureDraft() {
    if (!draft) draft = createDraft();
    return draft;
  }

  function allDraftWatches() {
    const st = deps.getState();
    return [...draft.customWatches, ...st.w, ...window.alphaCatalog.available(st.w, true)];
  }

  function previewWatchIds() {
    const d = ensureDraft();
    const chosen = [...d.selectedIds];
    if (d.tuning.essentialOnly && chosen.length > 2) {
      const essential = chosen.filter((id) => id === 'weather' || id === 'local');
      return essential.length >= 2 ? essential : chosen.slice(0, 2);
    }
    return chosen;
  }

  function renderPreviewSphere() {
    const target = document.querySelector('#onb-orbit-preview');
    if (!target || !window.phoneUI?.renderPreview) return;
    const d = ensureDraft();
    const ids = previewWatchIds();
    const focus = ids.includes(d.focusId) ? d.focusId : ids[0];
    window.phoneUI.renderPreview(target, ids, focus, allDraftWatches());
  }

  function refreshStageMeta() {
    const d = ensureDraft();
    const { esc } = deps;
    const { cities } = window.alphaBriefing;
    const meta = document.querySelector('#onb-stage-meta');
    if (!meta) return;
    const presetLabel =
      d.tuning.preset === 'custom'
        ? 'Custom'
        : window.alphaTuning.presets[d.tuning.preset]?.label || 'Orient';
    const alertLabel = ALERT_PRESETS[d.alertPreset]?.label || 'Important things';
    const who = d.displayName || (d.email ? inferNameFromEmail(d.email) : 'Local device');
    meta.innerHTML = `
      <div><small>Profile</small><strong>${esc(who)}</strong></div>
      <div><small>Interests</small><strong class="tabular">${d.selectedIds.size} active</strong></div>
      <div><small>Mode</small><strong>${esc(presetLabel)}</strong></div>
      <div><small>Alerts · Location</small><strong>${esc(alertLabel)} · ${esc(d.locale?.name || cities[d.city]?.[0] || 'New York City')}</strong></div>`;
  }

  function renderTopBar() {
    const d = ensureDraft();
    const { button, esc, I } = deps;
    const isAdv = d.uiMode === 'advanced';
    const stepper = STEPS.map((s) => {
      const active = d.step === s.id;
      const done = s.id < d.step;
      const reachable = s.id <= d.maxVisited || done;
      return `<button type="button" data-action="onb-step:${s.id}" class="onb-step${active ? ' active' : ''}${done ? ' done' : ''}" ${active ? 'aria-current="step"' : ''} ${reachable ? '' : 'disabled'}>
        <span class="onb-step-num">${done ? I('check') : s.id}</span>
        <span>${esc(s.label)}</span>
      </button>`;
    }).join('');

    document.querySelector('#top').innerHTML = `<div class="mast onb-mast">
      <div class="onb-brand-wrap">
        ${button('view:Overview', '<span class="brand-logo" aria-hidden="true"></span><span class="brand-wordmark"><span class="showcase-wordmark__day">Day</span><span class="showcase-wordmark__flow">Flow</span></span>', 'brand', 'DayFlow')}
        <span class="tag">Setup</span>
      </div>
      <nav class="onb-stepper" aria-label="Onboarding steps">${stepper}</nav>
      <div class="onb-mast-tools">
        <div class="tune-view-switch" role="group" aria-label="Setup mode">
          <button type="button" data-action="onb-mode:simple" class="mode${!isAdv ? ' active' : ''}" aria-pressed="${!isAdv}">Simple</button>
          <button type="button" data-action="onb-mode:advanced" class="mode${isAdv ? ' active' : ''}" aria-pressed="${isAdv}">Advanced</button>
        </div>
        ${button('view:Overview', 'Skip to Overview' + I('arrow-right'), 'soft')}
        ${memoryAccessToken ? button('logout', 'Sign out', 'soft') : ''}
      </div>
    </div>`;
  }

  function renderPendingApprovalBox(d) {
    const { button, esc, I } = deps;
    return `<div class="onb-pending-box" role="status">
      <div class="onb-card-head">
        <div class="tune-cat-title">${I('shield-check')}<h3>Approve this new device</h3></div>
        <span class="tune-cat-badge">DF-141</span>
      </div>
      <p>Your account already has an approved device. Open <strong>Account &amp; Devices</strong> on an approved device and enter this confirmation code:</p>
      <output class="onb-verify-code" aria-label="Device approval code">${esc(d.pendingCode || 'Waiting…')}</output>
      <div class="onb-login-btns">
        ${button('onb-check-approval', 'Check approval status', 'primary')}
        ${button('onb-signout', 'Cancel sign-in', 'soft')}
      </div>
      <details class="onb-recover-details">
        <summary>Lost all previously approved devices? Recover with authenticator or recovery code</summary>
        <form id="onb-recover-form" class="onb-inline-form">
          <label for="onb-recover-code">6-digit authenticator code or recovery code</label>
          <div class="tune-code-row">
            <input id="onb-recover-code" type="text" autocomplete="one-time-code" placeholder="123456 or ABCD-EFGH">
            <button type="submit" class="soft">Approve this device</button>
          </div>
          <div id="onb-recover-err" class="onb-field-err" role="alert"></div>
        </form>
      </details>
    </div>`;
  }

  function renderAuthForm(d, page = '') {
    const { button, esc, I } = deps;
    const requestAccount = page === 'request-account';
    const live = relayState.reachable;
    const emailAvailable = live ? Boolean(relayState.providers?.email) : true;
    const oauthCfg = relayState.providers?.oauth || {
      google: true,
      microsoft: true,
      apple: true,
      github: true,
    };
    const enabledProviders = requestAccount
      ? []
      : live
        ? [
            oauthCfg.google ? ['google', 'Google'] : null,
            oauthCfg.microsoft ? ['microsoft', 'Microsoft'] : null,
            oauthCfg.apple ? ['apple', 'Apple'] : null,
            oauthCfg.github ? ['github', 'GitHub'] : null,
          ].filter(Boolean)
        : [
            ['google', 'Google'],
            ['microsoft', 'Microsoft'],
            ['apple', 'Apple'],
            ['github', 'GitHub'],
          ];

    if (live && d.pendingDevice) {
      return renderPendingApprovalBox(d);
    }
    if (live && d.otpChallengeId) {
      return `<form id="onb-otp-form" class="onb-otp-box" novalidate>
        <label for="onb-otp-code">Enter the 6-digit code sent to ${esc(d.email)}</label>
        <p class="onb-card-copy">Check your inbox (or click the magic link in the email). Codes expire in 10 minutes.</p>
        <div class="tune-code-row">
          <input id="onb-otp-code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" placeholder="123-456" value="${esc(d.otpCode || '')}">
          <button type="submit" class="primary">Verify code</button>
        </div>
        <div id="onb-otp-err" class="onb-field-err" role="alert">${esc(d.otpError || '')}</div>
        <div class="onb-login-btns">
          ${button('onb-otp-back', 'Use another email', 'soft')}
        </div>
      </form>`;
    }
    if (emailAvailable) {
      return `<form id="onb-login-form" class="onb-login-form" novalidate>
        ${
          requestAccount
            ? `<label for="onb-first-name">First name</label>
        <div class="glass-input-wrap">
          <span class="glass-input-icon" aria-hidden="true">${I('user')}</span>
          <input id="onb-first-name" name="firstName" type="text" autocomplete="given-name" maxlength="40" placeholder="First name" value="${esc(d.firstName)}">
        </div>`
            : ''
        }
        <label for="onb-email">Email address</label>
        <div class="glass-input-wrap">
          <span class="glass-input-icon" aria-hidden="true">${I('mail')}</span>
          <input id="onb-email" name="email" type="email" autocomplete="email" placeholder="you@example.com" value="${esc(d.email)}">
        </div>
        <div id="onb-email-err" class="onb-field-err" role="alert">${esc(d.authError || '')}</div>
        <div class="onb-login-btns">
          <button type="submit" class="primary auth-submit-btn">${requestAccount ? 'Create workspace' : live ? 'Send sign-in code' : 'Sign in'}</button>
          ${requestAccount ? '' : button('onb-passkey', I('key-round') + 'Use Passkey', 'soft')}
        </div>
      </form>
      ${
        enabledProviders.length
          ? `<div class="onb-divider"><span>${live ? 'Or continue with' : 'Or preview with'}</span></div>
             <div class="onb-providers" style="--onb-provider-cols:${enabledProviders.length === 4 ? 2 : Math.min(enabledProviders.length, 3)}">
               ${enabledProviders.map(([id, label]) => button('onb-provider:' + id, label, 'mode')).join('')}
             </div>`
          : ''
      }`;
    }
    return `<p class="onb-card-copy">${page ? 'Email verification is currently unavailable.' : 'Email sign-up is currently unavailable.'}</p>
      ${d.authError ? `<p class="onb-field-err" role="alert">${esc(d.authError)}</p>` : ''}
      ${requestAccount ? '' : button('onb-passkey', I('shield-check') + 'Use Passkey', 'soft')}
      ${enabledProviders.map(([id, label]) => button('onb-provider:' + id, label, 'mode')).join(' ')}`;
  }

  function renderAccountPageBody(page) {
    const { esc, button, I } = deps;
    const d = ensureDraft();
    const requestAccount = page === 'request-account';
    const signedIn = memoryAccessToken && liveDeviceStatus === 'approved';
    const live = relayState.reachable;
    const heading = signedIn
      ? `Welcome back, ${account.displayName}`
      : d.pendingDevice
        ? 'Confirm this device'
        : d.otpChallengeId
          ? 'Check your inbox'
          : requestAccount
            ? 'Create workspace'
            : 'Welcome back!';
    return `${
      !signedIn && !d.pendingDevice
        ? `<div class="auth-card-top">
            <nav class="auth-mode-capsule" aria-label="Account mode">
              <a href="#request-account" class="auth-mode-pill${requestAccount ? ' active' : ''}"${requestAccount ? ' aria-current="page"' : ''}>Sign Up</a>
              <a href="#login" class="auth-mode-pill${!requestAccount ? ' active' : ''}"${!requestAccount ? ' aria-current="page"' : ''}>Sign In</a>
            </nav>
          </div>`
        : ''
    }
      <div class="onb-step-head auth-step-head">
        <div class="between">
          <h1>${esc(heading)}</h1>
          <span class="glass-tag"><i class="status-dot ${live ? 'status-dot--live' : 'status-dot--ice'}" aria-hidden="true"></i>${live ? 'Relay sync' : 'Local-first'}</span>
        </div>
        <p class="onb-lede">${
          signedIn
            ? esc(account.email)
            : d.pendingDevice || d.otpChallengeId
              ? ''
              : requestAccount
                ? 'Start your encrypted workspace or configure your local-first board.'
                : 'Enter your email for a one-time code, use a passkey, or explore locally.'
        }</p>
      </div>
      ${
        signedIn
          ? `<div class="actions">${button('view:Overview', 'Open DayFlow' + I('arrow-right'), 'primary')}${button('welcome', 'Run setup', 'soft')}</div>`
          : renderAuthForm(d, page)
      }
      <div class="account-panel-actions">
        ${
          signedIn
            ? button('logout', 'Sign out', 'soft')
            : !memoryAccessToken && !d.pendingDevice
              ? button('view:Overview', 'Explore as a Guest' + I('arrow-right'), 'soft guest-pill')
              : ''
        }
        <div class="auth-links-row">
          ${button('onb-privacy-manifest', 'What DayFlow collects', 'text')}
          ${window.alphaLoginVideo ? button('login-video-toggle', window.alphaLoginVideo.label(), 'text') : ''}
        </div>
      </div>`;
  }

  function renderStep1() {
    const d = ensureDraft();
    const { button, esc, I } = deps;
    const isAdv = d.uiMode === 'advanced';
    const live = relayState.reachable;
    const emailAvailable = !live || relayState.providers.email;

    return `<div class="onb-step-head">
        <p class="onb-kicker">Step 1 of 5 · ${isAdv ? 'Advanced setup' : 'Simple setup'}</p>
        <h1>Welcome to DayFlow</h1>
        <p class="onb-lede">Turn the waterfall of digital life into a calm, living Orbit. Start immediately on this device or sign in to sync your board across approved devices.</p>
      </div>

      ${
        d.signedIn && d.authNote
          ? `<div class="onb-notice" role="status">${I('badge-check')}<span>${esc(d.authNote)}</span></div>`
          : ''
      }

      <div class="onb-auth-grid">
        <section class="onb-card onb-card--featured">
          <div class="onb-card-head">
            <div class="tune-cat-title">${I('shield-check')}<h2>Continue locally</h2></div>
            <span class="tune-cat-badge">Recommended</span>
          </div>
          <p class="onb-card-copy">No account required. Your interests, tuning choices, saved items, and alert rules stay in this browser. Nothing leaves your device unless you sign in.</p>
          <ul class="onb-privacy-list">
            <li>Keyless weather, headlines, and reference rates work immediately.</li>
            <li>Zero ads, zero tracking feeds, and one-click reset anytime.</li>
          </ul>
          <div class="onb-card-actions">
            ${button('onb-guest', 'Continue locally without an account' + I('arrow-right'), 'primary')}
          </div>
        </section>

        <section class="onb-card">
          <div class="onb-card-head">
            <div class="tune-cat-title">${I('badge-check')}<h2>Create an account or sign in</h2></div>
            <small>${live ? 'Relay connected' : 'Local preview'}</small>
          </div>
          <p class="onb-card-copy">${
            live && emailAvailable
              ? 'Use your own email address. The first verified sign-in creates your account and a personal workspace.'
              : live
                ? 'Existing accounts can use their registered sign-in method.'
                : 'Offline mode — preview the sign-in flow locally. Connect a DayFlow relay to enable real passkey and email sync.'
          }</p>
          ${renderAuthForm(d)}
          ${
            account.signedIn
              ? `<div class="onb-signed-row">
                  <small>Current profile: ${esc(account.displayName || account.email || 'Local')} · ${esc(methodLabel(account.authMethod, Boolean(memoryAccessToken)))}</small>
                  <div class="actions">
                    ${memoryAccessToken && liveDeviceStatus === 'approved' ? button('account', 'Account & devices', 'soft') : ''}
                    ${button('onb-signout', 'Sign out', 'text')}
                  </div>
                </div>`
              : ''
          }
        </section>
      </div>

      ${
        isAdv
          ? `<section class="onb-card onb-adv-box">
              <div class="onb-card-head">
                <div class="tune-cat-title">${I('settings-2')}<h2>Profile &amp; privacy defaults</h2></div>
                <small>Advanced</small>
              </div>
              <div class="onb-adv-fields">
                <div>
                  <label for="onb-display-name">Display name on board</label>
                  <input id="onb-display-name" type="text" maxlength="40" placeholder="Your name" value="${esc(d.displayName)}">
                </div>
                <div class="onb-adv-toggle-col">
                  <span class="onb-field-label">Starting protection</span>
                  <button type="button" data-action="onb-privacy" class="mode${d.tuning.privacy ? ' active' : ''}" aria-pressed="${Boolean(d.tuning.privacy)}">${I(d.tuning.privacy ? 'eye-off' : 'eye')}${d.tuning.privacy ? 'Privacy curtain: On (P)' : 'Privacy curtain: Off (P)'}</button>
                  <small>Masks market figures as •••• on launch.</small>
                </div>
              </div>
            </section>`
          : ''
      }

      <footer class="onb-actions">
        <div>
          ${button('onb-privacy-manifest', 'What is this app collecting?', 'text')}
        </div>
        <div class="actions">
          ${button('onb-next', 'Next: Pick interests' + I('arrow-right'), 'soft')}
        </div>
      </footer>`;
  }

  function renderStep2() {
    const d = ensureDraft();
    const { button, esc, I, kinds } = deps;
    const { desks, deskIcon } = window.alphaBriefing;
    const isAdv = d.uiMode === 'advanced';
    const watches = allDraftWatches();
    const query = d.topicQuery.trim().toLowerCase();
    const filtered = watches.filter(
      (w) =>
        !query ||
        w.name.toLowerCase().includes(query) ||
        String(w.kind || '')
          .toLowerCase()
          .includes(query),
    );
    const count = d.selectedIds.size;
    const hintText =
      count === 0
        ? 'Pick at least one topic to build your Orbit.'
        : count < 3
          ? `${count} selected — we recommend at least 3 for a balanced Orbit.`
          : `${count} topics selected — your Orbit preview is live on the right.`;

    return `<div class="onb-step-head">
        <p class="onb-kicker">Step 2 of 5 · ${isAdv ? 'Advanced setup' : 'Simple setup'}</p>
        <h1>What matters to you?</h1>
        <p class="onb-lede">Pick the areas of your day you want in view. Your Orbit populates immediately using keyless public data—no connector wall required.</p>
      </div>

      ${
        d.suggestPasskeyUpgrade && memoryAccessToken
          ? `<div class="onb-notice" role="status">${I('shield-check')}<span>Signed in via email. Want faster one-tap sign-in next time?</span>${button('acct-add-passkey', 'Add passkey on this device', 'soft')}</div>`
          : ''
      }

      <div class="onb-starter-bar">
        <span>Quick bundles:</span>
        <div class="tune-pills" role="group" aria-label="Starter bundles">
          ${Object.entries(STARTER_BUNDLES)
            .map(([id, b]) => button('onb-bundle:' + id, esc(b.label), 'mode'))
            .join('')}
        </div>
        <output class="onb-count tabular" aria-live="polite">${esc(hintText)}</output>
      </div>

      ${
        isAdv
          ? `<div class="onb-search-row">
              <label for="onb-topic-search">Filter topics</label>
              <input id="onb-topic-search" type="search" placeholder="Search weather, markets, music, tech…" value="${esc(d.topicQuery)}">
            </div>`
          : ''
      }

      <div class="onb-topic-grid" role="group" aria-label="Available interests">
        ${filtered
          .map((w) => {
            const checked = d.selectedIds.has(w.id);
            const iconKey = w.desk ? desks[w.desk]?.[1] || 'orbit' : kinds[w.kind]?.[0] || 'radio';
            const desc =
              TOPIC_HINTS[w.id] ||
              (w.desk
                ? desks[w.desk]?.[3] || w.name
                : `${w.kind || 'Custom'} · ${w.mode || 'Daily brief'}`);
            return `<label class="onb-topic-card${checked ? ' checked' : ''}">
              <input type="checkbox" data-onb-topic="${esc(w.id)}" ${checked ? 'checked' : ''}>
              <span class="onb-topic-icon">${deskIcon(iconKey)}</span>
              <span class="onb-topic-body">
                <strong>${esc(w.name)}</strong>
                <small>${esc(desc)}</small>
              </span>
            </label>`;
          })
          .join('')}
      </div>

      ${
        isAdv
          ? `<div class="onb-adv-split">
              <section class="onb-card">
                <div class="onb-card-head">
                  <div class="tune-cat-title">${I('plus')}<h2>Add a custom watch</h2></div>
                  <small>Advanced</small>
                </div>
                <form id="onb-custom-watch" class="onb-inline-form">
                  <label for="onb-watch-name">Interest name</label>
                  <input id="onb-watch-name" type="text" maxlength="55" placeholder="e.g. Brooklyn jazz shows">
                  <div class="onb-inline-row">
                    <div>
                      <label for="onb-watch-kind">Category</label>
                      <select id="onb-watch-kind">
                        ${Object.keys(kinds)
                          .map((k) => `<option value="${esc(k)}">${esc(k)}</option>`)
                          .join('')}
                      </select>
                    </div>
                    <button type="submit" class="soft">${I('plus')}Add to Orbit</button>
                  </div>
                </form>
              </section>

              <section class="onb-card">
                <div class="onb-card-head">
                  <div class="tune-cat-title">${I('bookmark')}<h2>Import a profile code</h2></div>
                  <small>DF-TUNE-v1</small>
                </div>
                <p class="onb-card-copy">Already have a shareable tuning code? Apply it now to prefill Step 3.</p>
                <div class="tune-code-row">
                  <input id="onb-code-in" type="text" aria-label="Profile code" placeholder="DF-TUNE-v1::PRE-FOCUS::...">
                  ${button('onb-import-code', 'Apply', 'soft')}
                </div>
              </section>
            </div>`
          : ''
      }

      <footer class="onb-actions">
        ${button('onb-prev', I('arrow-left') + 'Back', 'soft')}
        <div class="actions">
          <button type="button" data-action="onb-next" class="primary" ${count === 0 ? 'disabled' : ''}>Next: Board mode ${I('arrow-right')}</button>
        </div>
      </footer>`;
  }

  function renderStep3() {
    const d = ensureDraft();
    const { button, esc, I } = deps;
    const isAdv = d.uiMode === 'advanced';
    const t = d.tuning;
    const info = window.alphaTuning.describe(t);
    const presetButtons = Object.entries(window.alphaTuning.presets)
      .map(
        ([id, p]) =>
          `<button type="button" data-action="onb-preset:${id}" class="mode${t.preset === id ? ' active' : ''}" aria-pressed="${t.preset === id}">${esc(p.label)}</button>`,
      )
      .join('');
    const depthLabels = [
      ['orient', '30s Orient'],
      ['brief', '2m Brief'],
      ['deep', '10m Deep'],
    ];
    const capLabels = [
      [3, '3'],
      [4, '4'],
      [5, '5'],
      [99, 'All'],
    ];
    const hlLabel =
      t.halfLife <= 48
        ? `${t.halfLife}h · Latest`
        : t.halfLife >= 108
          ? `${t.halfLife}h · Durable`
          : `${t.halfLife}h · Balanced`;

    return `<div class="onb-step-head">
        <p class="onb-kicker">Step 3 of 5 · ${isAdv ? 'Advanced setup' : 'Simple setup'}</p>
        <h1>How should your board feel?</h1>
        <p class="onb-lede">${
          isAdv
            ? 'Start from a preset or dial in reading depth, decay half-life, publisher diversity, and motion directly.'
            : 'Choose a starting posture. Below is a plain-language breakdown of every default choice it makes for you.'
        }</p>
      </div>

      <section class="tune-preset-bar" aria-label="Starting board mode">
        <div class="tune-preset-top">
          <div class="tune-cat-title">
            ${I('compass')}
            <h2>Mode preset</h2>
            ${t.preset === 'custom' ? '<span class="tag">Custom</span>' : ''}
          </div>
          <div class="tune-pills" role="group" aria-label="Starting mode presets">
            ${presetButtons}
          </div>
        </div>
        <p class="tune-preset-lead"><strong>${esc(info.title)}</strong> — ${esc(info.lead)}</p>
      </section>

      ${
        !isAdv
          ? `<div class="onb-cat-grid" aria-label="Default choices explained">
              ${info.categories
                .map(
                  (cat) => `<section class="tune-cat" data-onb-cat="${cat.id}">
                    <div class="tune-cat-head">
                      <div class="tune-cat-title">${I(cat.icon)}<h3>${esc(cat.title)}</h3></div>
                      <span class="tune-cat-badge">${esc(cat.badge)}</span>
                    </div>
                    <p class="tune-cat-copy">${esc(cat.text)}</p>
                  </section>`,
                )
                .join('')}
              <section class="tune-cat" data-onb-cat="protection">
                <div class="tune-cat-head">
                  <div class="tune-cat-title">${I('shield-check')}<h3>Protection</h3></div>
                  <span class="tune-cat-badge">${t.privacy ? 'Privacy on' : 'Privacy off'}</span>
                </div>
                <div class="tune-row">
                  <button type="button" data-action="onb-privacy" class="mode${t.privacy ? ' active' : ''}" aria-pressed="${Boolean(t.privacy)}">${I(t.privacy ? 'eye-off' : 'eye')}${t.privacy ? 'Privacy curtain: On (P)' : 'Privacy curtain: Off (P)'}</button>
                </div>
                <small>Masks market figures with structural text redaction (••••) on shared screens.</small>
              </section>
            </div>`
          : `<div class="onb-cat-grid" aria-label="Advanced tuning controls">
              <section class="tune-cat">
                <div class="tune-cat-head">
                  <div class="tune-cat-title">${I('newspaper')}<h3>Reading &amp; pacing</h3></div>
                  <small>Depth &amp; cap</small>
                </div>
                <div class="tune-pills" role="group" aria-label="Reading depth">
                  ${depthLabels
                    .map(
                      ([id, label]) =>
                        `<button type="button" data-action="onb-depth:${id}" class="mode${t.depth === id ? ' active' : ''}" aria-pressed="${t.depth === id}">${esc(label)}</button>`,
                    )
                    .join('')}
                </div>
                <div class="between tune-subrow">
                  <span>Related items cap</span>
                  <div class="tune-pills" role="group" aria-label="Related items cap">
                    ${capLabels
                      .map(
                        ([val, label]) =>
                          `<button type="button" data-action="onb-cap:${val}" class="mode${t.dropCap === val ? ' active' : ''}" aria-pressed="${t.dropCap === val}">${esc(label)}</button>`,
                      )
                      .join('')}
                  </div>
                </div>
                <label class="tune-check"><input id="onb-mindful" type="checkbox" ${t.mindfulGate ? 'checked' : ''}><span>Mindful paging — load 4 updates at a time in full lists</span></label>
              </section>

              <section class="tune-cat">
                <div class="tune-cat-head">
                  <div class="tune-cat-title">${I('sliders-horizontal')}<h3>Ranking &amp; freshness</h3></div>
                  <small>Decay &amp; diversity</small>
                </div>
                <div class="tune-slider-block">
                  <div class="between"><label for="onb-halflife">Half-life (Latest ↔ Durable)</label><output id="onb-hl-out" class="tabular">${esc(hlLabel)}</output></div>
                  <input id="onb-halflife" class="tune-range" type="range" min="24" max="168" step="12" value="${t.halfLife}">
                </div>
                <div class="tune-slider-block">
                  <div class="between"><label for="onb-diversity">Distinct source floor</label><output id="onb-div-out" class="tabular">${t.diversity}% distinct</output></div>
                  <input id="onb-diversity" class="tune-range" type="range" min="0" max="50" step="10" value="${t.diversity}">
                </div>
              </section>

              <section class="tune-cat onb-cat-wide">
                <div class="tune-cat-head">
                  <div class="tune-cat-title">${I('shield-check')}<h3>Protection &amp; motion</h3></div>
                  <small>Privacy &amp; stillness</small>
                </div>
                <div class="onb-prot-row">
                  <button type="button" data-action="onb-privacy" class="mode${t.privacy ? ' active' : ''}" aria-pressed="${Boolean(t.privacy)}">${I(t.privacy ? 'eye-off' : 'eye')}${t.privacy ? 'Privacy curtain: On (P)' : 'Privacy curtain: Off (P)'}</button>
                  <label class="tune-check"><input id="onb-still" type="checkbox" ${t.stillMotion ? 'checked' : ''}><span>Still motion — settle sphere immediately with no coasting</span></label>
                </div>
              </section>
            </div>`
      }

      <footer class="onb-actions">
        ${button('onb-prev', I('arrow-left') + 'Back', 'soft')}
        <div class="actions">
          ${!isAdv ? button('onb-mode:advanced', 'Customize dials in Advanced', 'text') : ''}
          ${button('onb-next', 'Next: Alerts & city' + I('arrow-right'), 'primary')}
        </div>
      </footer>`;
  }

  function renderStep4() {
    const d = ensureDraft();
    const { button, esc, I } = deps;
    const { cities } = window.alphaBriefing;
    const isAdv = d.uiMode === 'advanced';
    return `<div class="onb-step-head">
        <p class="onb-kicker">Step 4 of 5 · ${isAdv ? 'Advanced setup' : 'Simple setup'}</p>
        <h1>When should DayFlow speak up?</h1>
        <p class="onb-lede">Interrupts are budgeted. Set your alert contract and local city before your first notification arrives.</p>
      </div>

      <div class="onb-alert-grid" role="group" aria-label="Alert contract presets">
        ${Object.values(ALERT_PRESETS)
          .map((p) => {
            const active = d.alertPreset === p.id;
            return `<button type="button" data-action="onb-alert:${p.id}" class="onb-alert-card${active ? ' active' : ''}" aria-pressed="${active}">
              <div class="onb-card-head">
                <strong>${esc(p.label)}</strong>
                <span class="tune-cat-badge">${esc(p.tierTag)}</span>
              </div>
              <p>${esc(p.summary)}</p>
            </button>`;
          })
          .join('')}
      </div>

      <section class="onb-card">
        <div class="onb-card-head">
          <div class="tune-cat-title">${I('orbit')}<h2>Location for weather &amp; local news</h2></div>
          <span class="tune-cat-badge">${esc(d.locale.name)}</span>
        </div>
        <p class="onb-card-copy">Search any city, town, or ZIP / postal code worldwide, or pick a featured city below.</p>
        <div class="locale-search-row">
          <label class="visually-hidden" for="onb-locale-search">Search city, town, or ZIP / postal code</label>
          <input id="onb-locale-search" type="search" autocomplete="off" placeholder="Search Pittsburgh, 15213, Bangalore, 560001…">
          <button type="button" id="onb-locale-detect" class="soft">${I('compass')}Use my location</button>
        </div>
        <div id="onb-locale-status" class="locale-status" aria-live="polite"></div>
        <div id="onb-locale-results" class="locale-results"></div>
        <div class="tune-pills" role="group" aria-label="Local city">
          ${Object.entries(cities)
            .map(
              ([id, info]) =>
                `<button type="button" data-action="onb-city:${id}" class="mode${d.locale.presetKey === id ? ' active' : ''}" aria-pressed="${d.locale.presetKey === id}">${esc(info[0])}</button>`,
            )
            .join('')}
        </div>
        <div class="between tune-subrow">
          <span>Weather units</span>
          <div class="tune-pills" role="group" aria-label="Weather units">
            ${[
              [
                'auto',
                `Auto (${window.alphaBriefing.effectiveUnits(d.locale, 'auto') === 'metric' ? '°C' : '°F'})`,
              ],
              ['imperial', '°F · mph'],
              ['metric', '°C · km/h'],
            ]
              .map(
                ([u, label]) =>
                  `<button type="button" data-action="onb-units:${u}" class="mode${d.units === u ? ' active' : ''}" aria-pressed="${d.units === u}">${esc(label)}</button>`,
              )
              .join('')}
          </div>
        </div>
      </section>

      ${
        isAdv
          ? `<section class="onb-card onb-adv-box">
              <div class="onb-card-head">
                <div class="tune-cat-title">${I('clock-3')}<h2>Budget &amp; quiet hours</h2></div>
                <small>Advanced</small>
              </div>
              <div class="onb-adv-fields onb-adv-fields--three">
                <div>
                  <label for="onb-limit">Daily alert cap</label>
                  <select id="onb-limit">
                    ${Array.from({ length: 10 }, (_, i) => i + 1)
                      .map(
                        (n) =>
                          `<option value="${n}" ${Number(d.limit) === n ? 'selected' : ''}>${n} per day</option>`,
                      )
                      .join('')}
                  </select>
                </div>
                <div>
                  <label for="onb-start">Quiet from</label>
                  <input id="onb-start" type="time" value="${esc(d.start)}">
                </div>
                <div>
                  <label for="onb-end">Until</label>
                  <input id="onb-end" type="time" value="${esc(d.end)}">
                </div>
              </div>
              <label class="tune-check"><input id="onb-quiet" type="checkbox" ${d.quiet ? 'checked' : ''}><span>Enable quiet hours (overflow routes to Daily brief instead of interrupting)</span></label>
            </section>`
          : ''
      }

      <footer class="onb-actions">
        ${button('onb-prev', I('arrow-left') + 'Back', 'soft')}
        <div class="actions">
          ${button('onb-next', 'Next: Review & launch' + I('arrow-right'), 'primary')}
        </div>
      </footer>`;
  }

  function renderStep5() {
    const d = ensureDraft();
    const { button, esc, I } = deps;
    const { cities } = window.alphaBriefing;
    const isAdv = d.uiMode === 'advanced';
    const info = window.alphaTuning.describe(d.tuning);
    const alertInfo = ALERT_PRESETS[d.alertPreset] || ALERT_PRESETS.important;
    const watches = allDraftWatches().filter((w) => d.selectedIds.has(w.id));
    const who = d.displayName || (d.email ? inferNameFromEmail(d.email) : 'Local profile');
    const code = window.alphaTuning.encode(d.tuning);
    const liveApproved = Boolean(memoryAccessToken && liveDeviceStatus === 'approved');

    return `<div class="onb-step-head">
        <p class="onb-kicker">Step 5 of 5 · Ready</p>
        <h1>Your Orbit is ready</h1>
        <p class="onb-lede">Review your starting setup below. Every choice stays reversible in one click from Tune board.</p>
      </div>

      <div class="onb-cat-grid" aria-label="Setup summary">
        <section class="tune-cat">
          <div class="tune-cat-head">
            <div class="tune-cat-title">${I('badge-check')}<h3>Account &amp; privacy</h3></div>
            <span class="tune-cat-badge">${esc(liveApproved ? 'Relay sync' : d.syncRequested ? 'Sync preview' : 'Local only')}</span>
          </div>
          <p class="tune-cat-copy"><strong>${esc(who)}</strong> · ${esc(methodLabel(d.authMethod, liveApproved))}.${d.email ? ' ' + esc(d.email) + '.' : ''} Privacy curtain is ${d.tuning.privacy ? 'on' : 'off'}.</p>
        </section>

        <section class="tune-cat">
          <div class="tune-cat-head">
            <div class="tune-cat-title">${I('orbit')}<h3>Interests &amp; location</h3></div>
            <span class="tune-cat-badge">${watches.length} active</span>
          </div>
          <p class="tune-cat-copy">${esc(d.locale?.name || cities[d.city]?.[0] || 'New York City')} · ${esc(
            watches
              .slice(0, 6)
              .map((w) => w.name)
              .join(', '),
          )}${watches.length > 6 ? ` + ${watches.length - 6} more` : ''}.</p>
        </section>

        <section class="tune-cat">
          <div class="tune-cat-head">
            <div class="tune-cat-title">${I('compass')}<h3>Board mode</h3></div>
            <span class="tune-cat-badge">${esc(info.title)}</span>
          </div>
          <p class="tune-cat-copy">${esc(info.lead)}</p>
        </section>

        <section class="tune-cat">
          <div class="tune-cat-head">
            <div class="tune-cat-title">${I('bell')}<h3>Alert contract</h3></div>
            <span class="tune-cat-badge">${esc(alertInfo.label)}</span>
          </div>
          <p class="tune-cat-copy">Capped at ${d.limit} alerts/day. Quiet hours ${d.quiet ? `on (${d.start}–${d.end})` : 'off'}.</p>
        </section>
      </div>

      ${
        isAdv
          ? `<section class="onb-card">
              <div class="onb-card-head">
                <div class="tune-cat-title">${I('bookmark')}<h2>Your shareable profile code</h2></div>
                <small>Zero personal data</small>
              </div>
              <div class="tune-code-row">
                <input id="onb-code-out" type="text" readonly value="${esc(code)}">
                ${button('onb-copy-code', 'Copy', 'soft')}
              </div>
            </section>`
          : ''
      }

      <div class="onb-tip">
        ${I('circle-help')}
        <span><strong>First glance tip:</strong> Drag the 3D sphere or press Arrow keys to rotate topics. Press <kbd>Enter</kbd> to open, <kbd>T</kbd> to tune, and <kbd>P</kbd> for Privacy Curtain.</span>
      </div>

      <footer class="onb-actions">
        ${button('onb-prev', I('arrow-left') + 'Back', 'soft')}
        <div class="actions">
          ${button('onb-finish', 'Enter your Orbit' + I('arrow-right'), 'primary')}
        </div>
      </footer>`;
  }

  function wireStepEvents() {
    const d = ensureDraft();
    // The choices live in this page until the setup is finished, and a code belongs to this sign-in.
    // A reload asks first.
    document
      .querySelector('#onb-panel')
      ?.toggleAttribute('data-unsaved', d.step > 1 || Boolean(d.otpChallengeId));

    const loginForm = document.querySelector('#onb-login-form');
    if (loginForm) {
      const emailInput = document.querySelector('#onb-email');
      const firstName = document.querySelector('#onb-first-name');
      const errEl = document.querySelector('#onb-email-err');
      if (firstName)
        firstName.oninput = () => {
          d.firstName = firstName.value;
        };
      emailInput.oninput = () => {
        d.email = emailInput.value;
        d.authError = '';
        errEl.textContent = '';
        emailInput.removeAttribute('aria-invalid');
        refreshStageMeta();
      };
      loginForm.onsubmit = async (e) => {
        e.preventDefault();
        const page = accountPage();
        const email = emailInput.value.trim();
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          errEl.textContent = 'Enter a valid email address.';
          emailInput.setAttribute('aria-invalid', 'true');
          emailInput.focus();
          return;
        }
        d.email = email;
        if (relayState.reachable) {
          const btn = loginForm.querySelector('button[type="submit"]');
          if (btn) btn.disabled = true;
          const res = await relayFetch('/v1/auth/email/start', {
            method: 'POST',
            skipAuth: true,
            body: {
              email,
              ...(page ? { intent: page === 'login' ? 'sign-in' : page } : {}),
              ...(firstName?.value.trim() ? { firstName: firstName.value.trim() } : {}),
            },
          });
          if (draft !== d || accountPage() !== page) return;
          if (btn) btn.disabled = false;
          if (!res.ok || !res.data?.challengeId) {
            d.authError = res.error || 'Could not send sign-in code.';
            errEl.textContent = d.authError;
            return;
          }
          d.otpChallengeId = res.data.challengeId;
          d.otpCode = '';
          d.otpError = '';
          renderStepBody('onb-otp-code');
          return;
        }

        // Offline local preview fallback
        const chosenName = firstName?.value.trim() || d.displayName || inferNameFromEmail(email);
        d.displayName = chosenName;
        d.signedIn = true;
        d.authMethod = 'email';
        d.syncRequested = true;
        d.authNote = `Signed in locally as ${chosenName} (${email}) — simulated alpha preview.`;
        if (page === 'login') {
          account = normalizeAccount({
            ...account,
            signedIn: true,
            relayConnected: false,
            authMethod: 'email',
            displayName: chosenName,
            email,
            syncRequested: true,
            completedAt: account.completedAt || new Date().toISOString(),
          });
          saveAccount();
          draft = null;
          location.hash = orbitPage();
          deps.toast(`Welcome back, ${chosenName}`);
          return;
        }
        if (page === 'request-account') {
          d.step = 2;
          d.maxVisited = Math.max(d.maxVisited, 2);
          location.hash = 'welcome';
          return;
        }
        advanceStep(2);
      };
    }

    const otpForm = document.querySelector('#onb-otp-form');
    if (otpForm) {
      const codeInput = document.querySelector('#onb-otp-code');
      const errEl = document.querySelector('#onb-otp-err');
      codeInput.oninput = () => {
        d.otpCode = codeInput.value;
        d.otpError = '';
        errEl.textContent = '';
      };
      otpForm.onsubmit = async (e) => {
        e.preventDefault();
        const page = accountPage();
        const code = codeInput.value.trim();
        if (code.replace(/\D/g, '').length !== 6) {
          errEl.textContent = 'Enter the 6-digit code from your email.';
          codeInput.focus();
          return;
        }
        const btn = otpForm.querySelector('button[type="submit"]');
        if (btn) btn.disabled = true;
        const res = await relayFetch('/v1/auth/email/verify', {
          method: 'POST',
          skipAuth: true,
          body: { challengeId: d.otpChallengeId, code },
        });
        if (draft !== d || accountPage() !== page) return;
        if (btn) btn.disabled = false;
        if (!res.ok || !res.data) {
          d.otpError = res.error || 'Incorrect or expired code.';
          errEl.textContent = d.otpError;
          return;
        }
        applyLiveAuthSuccess(res.data, 'email');
        window.dispatchEvent(new Event('dayflow:signed-in'));
        if (res.data.deviceStatus === 'pending_approval') {
          startPendingDevicePoller();
          renderStepBody();
          return;
        }
        await finishApprovedSignIn(`Signed in as ${account.displayName} (${account.email}).`);
      };
    }

    const recoverForm = document.querySelector('#onb-recover-form');
    if (recoverForm) {
      recoverForm.onsubmit = async (e) => {
        e.preventDefault();
        const input = document.querySelector('#onb-recover-code');
        const errEl = document.querySelector('#onb-recover-err');
        const code = input.value.trim();
        if (!code) {
          errEl.textContent = 'Enter an authenticator or recovery code.';
          input.focus();
          return;
        }
        const res = await relayFetch('/v1/devices/recover', {
          method: 'POST',
          body: { code },
        });
        if (!res.ok) {
          errEl.textContent = res.error || 'Recovery verification failed.';
          return;
        }
        clearPendingPoller();
        if (!(await tryRefreshSession())) return;
        d.pendingDevice = false;
        await finishApprovedSignIn('Device approved via recovery factor. Sync is now active.');
      };
    }

    const nameInput = document.querySelector('#onb-display-name');
    if (nameInput) {
      nameInput.oninput = () => {
        d.displayName = nameInput.value;
        refreshStageMeta();
      };
    }

    const topicSearch = document.querySelector('#onb-topic-search');
    if (topicSearch) {
      topicSearch.oninput = () => {
        d.topicQuery = topicSearch.value;
        renderStepBody('onb-topic-search');
      };
    }

    for (const cb of document.querySelectorAll('[data-onb-topic]')) {
      cb.onchange = () => {
        const id = cb.dataset.onbTopic;
        if (cb.checked) {
          d.selectedIds.add(id);
          d.focusId = id;
        } else {
          d.selectedIds.delete(id);
        }
        cb.closest('.onb-topic-card')?.classList.toggle('checked', cb.checked);
        const out = document.querySelector('.onb-count');
        const nextBtn = document.querySelector('[data-action="onb-next"]');
        const n = d.selectedIds.size;
        if (out) {
          out.textContent =
            n === 0
              ? 'Pick at least one topic to build your Orbit.'
              : n < 3
                ? `${n} selected — we recommend at least 3 for a balanced Orbit.`
                : `${n} topics selected — your Orbit preview is live on the right.`;
        }
        if (nextBtn) nextBtn.disabled = n === 0;
        refreshStageMeta();
        renderPreviewSphere();
      };
    }

    const customForm = document.querySelector('#onb-custom-watch');
    if (customForm) {
      customForm.onsubmit = (e) => {
        e.preventDefault();
        const nameEl = document.querySelector('#onb-watch-name');
        const kindEl = document.querySelector('#onb-watch-kind');
        const name = nameEl.value.trim();
        if (!name) {
          nameEl.focus();
          return;
        }
        const kind = kindEl.value;
        const id = 'custom-' + Date.now();
        const source = kind === 'Music' ? 'Organizer' : deps.kinds[kind]?.[3] || 'Organizer';
        d.customWatches.unshift({
          id,
          name,
          kind,
          source,
          mode: 'Daily brief',
          skip: '',
          paused: false,
          original: false,
        });
        d.selectedIds.add(id);
        d.focusId = id;
        deps.toast(`Added ${name} to your Orbit preview`);
        renderView(true);
      };
    }

    const hlInput = document.querySelector('#onb-halflife');
    const hlOut = document.querySelector('#onb-hl-out');
    if (hlInput && hlOut) {
      hlInput.oninput = () => {
        const v = Number(hlInput.value);
        hlOut.textContent =
          v <= 48 ? `${v}h · Latest` : v >= 108 ? `${v}h · Durable` : `${v}h · Balanced`;
      };
      hlInput.onchange = () => {
        d.tuning = window.alphaTuning.normalize({
          ...d.tuning,
          preset: 'custom',
          halfLife: Number(hlInput.value),
        });
        refreshStageMeta();
        renderStepBody('onb-halflife');
      };
    }

    const divInput = document.querySelector('#onb-diversity');
    const divOut = document.querySelector('#onb-div-out');
    if (divInput && divOut) {
      divInput.oninput = () => {
        divOut.textContent = `${divInput.value}% distinct`;
      };
      divInput.onchange = () => {
        d.tuning = window.alphaTuning.normalize({
          ...d.tuning,
          preset: 'custom',
          diversity: Number(divInput.value),
        });
        refreshStageMeta();
        renderStepBody('onb-diversity');
      };
    }

    const mindfulCb = document.querySelector('#onb-mindful');
    if (mindfulCb) {
      mindfulCb.onchange = () => {
        d.tuning = window.alphaTuning.normalize({
          ...d.tuning,
          preset: 'custom',
          mindfulGate: mindfulCb.checked,
        });
        refreshStageMeta();
      };
    }

    const stillCb = document.querySelector('#onb-still');
    if (stillCb) {
      stillCb.onchange = () => {
        d.tuning = window.alphaTuning.normalize({
          ...d.tuning,
          preset: 'custom',
          stillMotion: stillCb.checked,
        });
        refreshStageMeta();
      };
    }

    const limitEl = document.querySelector('#onb-limit');
    if (limitEl) {
      limitEl.onchange = () => {
        d.limit = Number(limitEl.value) || 5;
      };
    }
    const startEl = document.querySelector('#onb-start');
    if (startEl) {
      startEl.onchange = () => {
        d.start = startEl.value || '22:00';
      };
    }
    const endEl = document.querySelector('#onb-end');
    if (endEl) {
      endEl.onchange = () => {
        d.end = endEl.value || '07:00';
      };
    }
    const quietEl = document.querySelector('#onb-quiet');
    if (quietEl) {
      quietEl.onchange = () => {
        d.quiet = quietEl.checked;
      };
    }

    const onbLocInput = document.querySelector('#onb-locale-search');
    const onbLocResults = document.querySelector('#onb-locale-results');
    const onbLocStatus = document.querySelector('#onb-locale-status');
    const onbLocDetect = document.querySelector('#onb-locale-detect');
    if (onbLocInput && onbLocResults && onbLocStatus) {
      let locTimer;
      const runOnbSearch = async () => {
        const q = onbLocInput.value.trim();
        if (q.length < 2) {
          d.localeResults = [];
          onbLocResults.innerHTML = '';
          onbLocStatus.textContent = '';
          return;
        }
        onbLocStatus.textContent = 'Searching locations…';
        const { results, offline } = await window.alphaBriefing.searchLocales(q);
        if (!onbLocResults.isConnected) return;
        d.localeResults = results;
        if (!results.length) {
          onbLocStatus.textContent = offline
            ? 'Offline mode — try Pittsburgh, Bengaluru, London, or a featured city.'
            : `No matches found for “${q}”. Try a city name or include a country code.`;
          onbLocResults.innerHTML = '';
          return;
        }
        onbLocStatus.textContent = `${results.length} location${results.length === 1 ? '' : 's'} found`;
        onbLocResults.innerHTML = results
          .map(
            (loc, idx) =>
              `<button type="button" data-action="onb-pick-locale:${idx}" class="locale-result"><span><strong>${deps.esc(loc.name)}</strong><small>${deps.esc(window.alphaBriefing.localeSubtitle(loc))}</small></span>${deps.I('chevron-right')}</button>`,
          )
          .join('');
      };
      onbLocInput.oninput = () => {
        clearTimeout(locTimer);
        locTimer = setTimeout(runOnbSearch, 260);
      };
      onbLocInput.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          clearTimeout(locTimer);
          void runOnbSearch();
        }
      };
    }
    if (onbLocDetect && onbLocStatus) {
      onbLocDetect.onclick = async () => {
        onbLocDetect.disabled = true;
        onbLocStatus.textContent = 'Detecting coarse city location…';
        try {
          const loc = await window.alphaBriefing.detectCurrentLocale();
          d.locale = loc;
          d.city = loc.presetKey || loc.id;
          renderStepBody();
          deps.toast(`Location set to ${loc.name}`);
        } catch {
          if (onbLocStatus.isConnected)
            onbLocStatus.textContent =
              'Couldn’t read device location. Search by city or postal code above.';
          if (onbLocDetect.isConnected) onbLocDetect.disabled = false;
        }
      };
    }
  }

  async function startPasskeyLogin() {
    const d = ensureDraft();
    if (!relayState.reachable) {
      d.signedIn = true;
      d.authMethod = 'passkey';
      d.syncRequested = true;
      if (!d.displayName) d.displayName = d.email ? inferNameFromEmail(d.email) : 'Guest';
      d.authNote = `Passkey verified locally for ${d.displayName} — simulated alpha preview.`;
      advanceStep(2);
      return;
    }

    if (!window.PublicKeyCredential || !navigator.credentials?.get) {
      d.authError = 'This browser does not support WebAuthn passkeys. Use email sign-in instead.';
      renderStepBody();
      return;
    }

    document.body.dataset.passkeyActive = 'true';
    let assertion;
    let challengeId;
    try {
      const optsRes = await relayFetch('/v1/auth/passkey/login/options', {
        method: 'POST',
        skipAuth: true,
        body: d.email ? { email: d.email } : {},
      });
      if (!optsRes.ok || !optsRes.data?.options) {
        d.authError = optsRes.error || 'Could not start passkey sign-in.';
        renderStepBody();
        return;
      }

      challengeId = optsRes.data.challengeId;
      const options = optsRes.data.options;
      try {
        assertion = await askForPasskey(options);
      } catch (err) {
        const name = err && typeof err === 'object' ? String(err.name || '') : '';
        d.authError =
          name === 'AbortError'
            ? 'Passkey prompt was cancelled or timed out. Try again or use email sign-in.'
            : name === 'SecurityError'
              ? 'Passkey prompt was blocked for this origin. Use the canonical HTTPS address.'
              : 'Passkey prompt was cancelled or no matching passkey was found on this device.';
        renderStepBody();
        return;
      }
    } finally {
      delete document.body.dataset.passkeyActive;
    }
    if (!assertion) return;

    const verifyRes = await relayFetch('/v1/auth/passkey/login/verify', {
      method: 'POST',
      skipAuth: true,
      body: { challengeId, response: assertion },
    });
    if (!verifyRes.ok || !verifyRes.data) {
      d.authError = verifyRes.error || 'Passkey verification failed.';
      renderStepBody();
      return;
    }
    applyLiveAuthSuccess(verifyRes.data, 'passkey');
    window.dispatchEvent(new Event('dayflow:signed-in'));
    if (verifyRes.data.deviceStatus === 'pending_approval') {
      startPendingDevicePoller();
      renderStepBody();
      return;
    }
    await finishApprovedSignIn(`Passkey verified for ${account.displayName} (${account.email}).`);
  }

  /** Ask the browser for a passkey. Returns the answer in the form the relay reads, or null. */
  async function askForPasskey(options, signal) {
    const sanitizedAllow = Array.isArray(options.allowCredentials)
      ? options.allowCredentials.map((c) => {
          const transports = Array.isArray(c.transports) ? c.transports.filter(Boolean) : [];
          return {
            id: c.id,
            type: c.type,
            ...(transports.length > 0 ? { transports } : {}),
          };
        })
      : undefined;
    const publicKey =
      typeof window.PublicKeyCredential?.parseRequestOptionsFromJSON === 'function'
        ? window.PublicKeyCredential.parseRequestOptionsFromJSON({
            ...options,
            ...(sanitizedAllow ? { allowCredentials: sanitizedAllow } : {}),
          })
        : {
            ...options,
            challenge: b64UrlToBytes(options.challenge),
            ...(sanitizedAllow
              ? {
                  allowCredentials: sanitizedAllow.map((c) => ({
                    ...c,
                    id: b64UrlToBytes(c.id),
                  })),
                }
              : {}),
          };

    const controller = new AbortController();
    const abortTimer = setTimeout(() => controller.abort(), 65_000);
    const cancel = () => controller.abort();
    signal?.addEventListener('abort', cancel);
    let assertion;
    try {
      assertion = await navigator.credentials.get({ publicKey, signal: controller.signal });
    } finally {
      clearTimeout(abortTimer);
      signal?.removeEventListener('abort', cancel);
    }
    if (!assertion) return null;
    return {
      id: assertion.id,
      rawId: bytesToB64Url(assertion.rawId),
      type: assertion.type,
      response: {
        clientDataJSON: bytesToB64Url(assertion.response.clientDataJSON),
        authenticatorData: bytesToB64Url(assertion.response.authenticatorData),
        signature: bytesToB64Url(assertion.response.signature),
        ...(assertion.response.userHandle
          ? { userHandle: bytesToB64Url(assertion.response.userHandle) }
          : {}),
      },
      clientExtensionResults: assertion.getClientExtensionResults?.() || {},
    };
  }

  const STEP_UP_ACTIONS = {
    'passkey.add': 'add a passkey',
    'passkey.remove': 'remove a passkey',
    'totp.enroll': 'set up an authenticator app',
  };
  const STEP_UP_METHODS = {
    passkey: [
      'Passkey',
      '',
      'Your browser asks for the passkey on this device, your phone or a security key.',
    ],
    totp: [
      'Authenticator app',
      'Code from your authenticator app',
      'The app shows a new 6-digit code every 30 seconds.',
    ],
    recovery_code: [
      'Recovery code',
      'Recovery code',
      'You saved these when you set up your authenticator app. Each one works once.',
    ],
    email: [
      'Code by email',
      'Code from the email',
      'It can take a minute to arrive. The code works for 10 minutes.',
    ],
  };

  /**
   * Send a protected request. If the relay wants a fresh identity check first, ask for it and send
   * the request again with the proof. Resolves to null when the person cancels the check.
   */
  async function withIdentityCheck(purpose, send) {
    const first = await send(undefined);
    if (first.code !== 'STEP_UP_REQUIRED') return first;
    const accountPanelOpen = deps.sheet.open;
    const proof = await askForIdentity(purpose);
    if (proof !== null) return send({ stepUpProof: proof });
    if (accountPanelOpen) await openAccountPanel();
    return null;
  }

  /** The identity check in the shared sheet. Resolves to the proof, or null when it is closed. */
  function askForIdentity(purpose) {
    const { esc, modal, sheet } = deps;
    const aborter = new AbortController();
    const canUsePasskeys = Boolean(window.PublicKeyCredential && navigator.credentials?.get);
    let check = null;
    let method = null;
    let codeSent = false;
    let busy = false;
    let error = '';

    return new Promise((resolve) => {
      let settled = false;
      const settle = (proof) => {
        if (settled) return;
        settled = true;
        sheet.removeEventListener('close', onClose);
        aborter.abort();
        resolve(proof);
      };
      const onClose = () => settle(null);
      sheet.addEventListener('close', onClose);

      const post = (path, body) => relayFetch(path, { method: 'POST', body });
      const needsCode = () => method !== 'passkey' && (method !== 'email' || codeSent);

      const render = (focus) => {
        if (settled) return;
        const draw = () => {
          if (!check) {
            return busy
              ? '<p role="status">Loading…</p>'
              : '<button type="submit" class="primary">Try again</button>';
          }
          if (!method) {
            return '<p>DayFlow cannot check here that it is you, so this change is not possible for now. Ask the person who runs this DayFlow server to turn on sign-in by email, or use a browser that has your passkey. DayFlow cannot skip this check.</p>';
          }
          const [, field, hint] = STEP_UP_METHODS[method];
          const action =
            method === 'passkey' ? 'Use passkey' : needsCode() ? 'Confirm' : 'Send code by email';
          return `${
            check.methods.length > 1
              ? `<fieldset class="stepup-methods"><legend>How do you want to confirm?</legend>${check.methods
                  .map(
                    (m) =>
                      `<label><input type="radio" name="stepup-method" value="${m}"${m === method ? ' checked' : ''}> ${STEP_UP_METHODS[m][0]}</label>`,
                  )
                  .join('')}</fieldset>`
              : ''
          }
          ${method === 'email' ? `<p role="status">${codeSent ? 'We sent a code to' : 'We send a code to'} <strong>${esc(check.email)}</strong>.</p>` : ''}
          ${
            needsCode()
              ? `<label for="stepup-code">${field}</label>
                 <input id="stepup-code" type="text" maxlength="24" spellcheck="false" inputmode="${method === 'recovery_code' ? 'text' : 'numeric'}" autocomplete="${method === 'recovery_code' ? 'off' : 'one-time-code'}" aria-describedby="stepup-hint${error ? ' stepup-error' : ''}"${error ? ' aria-invalid="true"' : ''}>`
              : ''
          }
          ${needsCode() || method === 'passkey' ? `<small id="stepup-hint">${hint}</small>` : ''}
          <div class="tune-row">
            <button type="submit" class="primary"${busy ? ' aria-disabled="true"' : ''}>${busy ? 'Please wait…' : action}</button>
            ${method === 'email' && codeSent ? '<button type="button" class="soft" id="stepup-resend">Send a new code</button>' : ''}
          </div>
          <details><summary>None of these work for me</summary><p>Ask the person who runs this DayFlow server for help. DayFlow cannot skip this check, because then someone else could too.</p></details>`;
        };
        modal(
          'Confirm it is you',
          `<p>Before you ${STEP_UP_ACTIONS[purpose]}, DayFlow checks that this is your account.</p>
          <form id="stepup-form" class="stepup-form" novalidate>
            <div id="stepup-error" class="onb-field-err" role="alert">${esc(error)}</div>
            ${draw()}
          </form>
          <div class="tune-row"><button type="button" class="soft" id="stepup-cancel">Cancel</button></div>`,
          'sheet-tune',
        );
        sheet.querySelector('#stepup-cancel').onclick = () => {
          settle(null);
          sheet.close();
        };
        sheet.querySelector('#stepup-form').onsubmit = (e) => {
          e.preventDefault();
          if (!busy) void submit(sheet.querySelector('#stepup-code')?.value.trim() || '');
        };
        const resend = sheet.querySelector('#stepup-resend');
        if (resend) resend.onclick = () => !busy && void sendEmail();
        for (const radio of sheet.querySelectorAll('[name="stepup-method"]')) {
          radio.onchange = () => {
            method = radio.value;
            error = '';
            render('[name="stepup-method"]:checked');
          };
        }
        const target =
          sheet.querySelector(focus || '[name="stepup-method"]:checked') ||
          sheet.querySelector('#stepup-code') ||
          sheet.querySelector('#stepup-form button') ||
          sheet.querySelector('#stepup-cancel');
        target.focus();
      };

      const open = async (keepError = false) => {
        busy = true;
        if (!keepError) error = '';
        render();
        const res = await post('/v1/auth/step-up', { purpose });
        busy = false;
        check = null;
        if (res.ok && res.data) {
          const methods = res.data.methods.filter((m) => m !== 'passkey' || canUsePasskeys);
          check = { ...res.data, methods };
          if (!methods.includes(method)) method = methods[0] || null;
          codeSent = false;
        } else error = res.error;
        render();
      };

      const fail = async (res) => {
        busy = false;
        error = res.error || 'That did not work. Try again.';
        if (res.code === 'STEP_UP_EXPIRED') await open(true);
        else render(needsCode() ? '#stepup-code' : '#stepup-form [type="submit"]');
      };

      const start = () => {
        busy = true;
        error = '';
        render('#stepup-form [type="submit"]');
      };

      const sendEmail = async () => {
        start();
        // The relay waits up to 40 seconds for its mail server, so this is longer.
        const res = await relayFetch('/v1/auth/step-up/email/start', {
          method: 'POST',
          body: { checkId: check.checkId },
          timeoutMs: 45_000,
        });
        // The relay reports a failure also when its mail server was only slow, and without any answer
        // nobody knows. The email may be on its way in both cases, so the field has to be there.
        if (!res.ok && !['NETWORK', 'STEP_UP_EMAIL_FAILED'].includes(res.code)) return fail(res);
        if (!res.ok) {
          error =
            'DayFlow could not confirm that the email was sent. It may still arrive. Enter the code here, or send a new one. Every code we send you works.';
        }
        busy = false;
        codeSent = true;
        render('#stepup-code');
      };

      const submit = async (code) => {
        if (!check) return open();
        if (method === 'email' && !codeSent) return sendEmail();
        if (method !== 'passkey' && code.length < 6) {
          return fail({ error: 'Enter the whole code.' });
        }
        const { checkId } = check;
        start();
        let answer = { code };
        if (method === 'passkey') {
          const options = await post('/v1/auth/step-up/passkey/options', { checkId });
          if (!options.ok) return fail(options);
          const response = await askForPasskey(options.data.options, aborter.signal).catch(
            () => null,
          );
          if (!response) {
            return fail({
              error: 'The passkey check was cancelled or timed out. Try again or use another way.',
            });
          }
          answer = { response };
        }
        const res = await post('/v1/auth/step-up/verify', { checkId, method, ...answer });
        if (!res.ok) return fail(res);
        settle(res.data.proof);
      };

      void open();
    });
  }

  /**
   * Some browsers create a passkey only right after a click, and an identity check can take longer
   * than that. The check has been passed and used, so this asks for a click and nothing else.
   */
  function askForPasskeyClick() {
    const { modal, sheet } = deps;
    return new Promise((resolve) => {
      const settle = (clicked) => {
        sheet.removeEventListener('close', onClose);
        resolve(clicked);
      };
      // Closing and opening in one step fires this while the sheet is open again.
      const onClose = () => !sheet.open && settle(false);
      modal(
        'Create your passkey',
        `<p>The passkey was not created yet. You do not have to confirm again that it is you.</p>
        <div class="tune-row">
          <button type="button" class="primary" id="passkey-create">Create passkey</button>
          <button type="button" class="soft" id="passkey-stop">Cancel</button>
        </div>`,
        'sheet-tune',
      );
      sheet.addEventListener('close', onClose);
      sheet.querySelector('#passkey-create').onclick = () => settle(true);
      sheet.querySelector('#passkey-stop').onclick = () => settle(false);
      sheet.querySelector('#passkey-create').focus();
    });
  }

  function clearNotice() {
    accountPanelState.notice = null;
    accountPanelState.newPasskeys = [];
    accountPanelState.removing = null;
  }

  /** Say in the panel what an action did. Focus goes there, because the panel is drawn anew. */
  function showNotice(notice) {
    accountPanelState.notice = notice;
    renderAccountPanelDialog();
    deps.sheet.querySelector('#acct-notice')?.focus();
  }

  const dateAndTime = (iso) =>
    new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  /** With the time of day, because two passkeys from one browser have the same name. */
  const passkeyDates = (pk) =>
    `Added ${dateAndTime(pk.createdAt)}${
      pk.lastUsedAt === undefined
        ? ''
        : pk.lastUsedAt
          ? ` · Last used ${dateAndTime(pk.lastUsedAt)}`
          : ' · Not used yet'
    }`;

  /** What to say before the last passkey goes: every way to sign in that is left. */
  function lastPasskeyQuestion(available) {
    const { account: owner, identities, totpEnabled } = accountPanelState.profile;
    const names = { google: 'Google', microsoft: 'Microsoft', apple: 'Apple', github: 'GitHub' };
    const ways = [
      ...(available.email ? [`a code sent to ${owner.email}`] : []),
      ...Object.keys(names)
        .filter((id) => available.oauth?.[id] && identities.some((i) => i.provider === id))
        .map((id) => `your ${names[id]} account`),
    ];
    const left = ways.length
      ? `Without it, you sign in with ${ways.join(' or ')}.`
      : 'Nothing else is left to sign in with, so you could lose access to your account. Add another passkey first.';
    return `${left}${totpEnabled ? ' Your authenticator app stays. It can confirm that it is you, but it cannot sign you in by itself.' : ''}`;
  }

  async function removePasskey(id) {
    const label = accountPanelState.profile?.passkeys.find((pk) => pk.id === id)?.label;
    const res = await withIdentityCheck('passkey.remove', (body) =>
      relayFetch(`/v1/auth/passkeys/${encodeURIComponent(id)}`, { method: 'DELETE', body }),
    );
    if (!res) return;
    await loadAccountPanelData();
    showNotice(
      res.ok
        ? { text: `Passkey “${label}” was removed.` }
        : { text: `The passkey was not removed. ${res.error}`, failed: true },
    );
  }

  async function askBeforeLastPasskey(id) {
    const res = await relayFetch('/v1/auth/providers', { skipAuth: true });
    if (!deps.sheet.open) return;
    if (!res.ok || !res.data) {
      showNotice({
        text: 'This is your last passkey, and DayFlow could not check how else you can sign in. It was not removed. Check your connection and try again.',
        failed: true,
      });
      return;
    }
    accountPanelState.removing = { id, text: lastPasskeyQuestion(res.data) };
    renderAccountPanelDialog();
    deps.sheet.querySelector('.acct-question h4').focus();
  }

  const HAS_PASSKEY =
    'This device already has a DayFlow passkey. Nothing was added, and there is nothing you need to do.';

  /** Why no passkey was added, from the browser's error name or the relay's code. */
  function addPasskeyFailure({ name = '', code = '', message = '' }) {
    if (name === 'InvalidStateError' || code === 'PASSKEY_ALREADY_REGISTERED') {
      return HAS_PASSKEY;
    }
    if (name === 'NotAllowedError' || name === 'AbortError') {
      return 'No passkey was added. The request was cancelled or took too long. You can try again.';
    }
    const reason = message && code !== 'NETWORK' ? message : 'Check your connection and try again.';
    return `No passkey was added. ${reason}`;
  }

  /** The setup panel, loaded with the first setup. It brings the QR code library. */
  const loadSetupPanel = () => import('./authenticator-setup.js');
  let setupPanel = null;
  let unmountSetup = () => {};

  function mountSetup(root) {
    const s = accountPanelState;
    unmountSetup();
    unmountSetup = () => {};
    if (!root || !setupPanel) return;
    if (s.totpEnrollment) {
      unmountSetup = setupPanel.mountSetup(root, s.totpEnrollment, {
        esc: deps.esc,
        confirm: (code) => relayFetch('/v1/auth/totp/verify', { method: 'POST', body: { code } }),
        done: async () => {
          const text = s.totpEnrollment?.replacesCurrent
            ? 'Your new authenticator app is in use. The old one no longer works.'
            : 'Your authenticator app is turned on.';
          s.totpEnrollment = null;
          await loadAccountPanelData();
          // Not when it was closed while the page was loading.
          if (deps.sheet.open) showNotice({ text });
        },
        // The relay has forgotten this setup, so its secret leaves the page and nothing is to cancel.
        ended: (end) => {
          s.endedSetup = { end, replacesCurrent: s.totpEnrollment?.replacesCurrent === true };
          s.totpEnrollment = null;
          const hadFocus = root.contains(document.activeElement);
          mountSetup(root);
          if (hadFocus) root.querySelector('h4').focus();
        },
      });
    } else if (s.endedSetup) {
      setupPanel.showEnd(root, s.endedSetup, { esc: deps.esc, button: deps.button });
    }
  }

  /**
   * End an unconfirmed authenticator setup: take the secret off the page, and tell the relay before
   * someone else at this screen confirms it.
   */
  function endTotpSetup(leaving = false) {
    const setup = accountPanelState.totpEnrollment;
    accountPanelState.totpEnrollment = null;
    accountPanelState.endedSetup = null;
    clearNotice();
    unmountSetup();
    if (!deps.sheet.open && deps.sheet.querySelector('#acct-setup')) {
      deps.sheet.replaceChildren();
    }
    if (!setup?.setupId || !memoryAccessToken) return;
    void relayFetch('/v1/auth/totp/enroll', {
      method: 'DELETE',
      body: { setupId: setup.setupId },
      keepalive: leaving,
    });
  }

  async function registerPasskeyOnThisDevice() {
    if (!memoryAccessToken) {
      deps.toast('Sign in to a relay first to add a passkey');
      return;
    }
    const fromAccountPanel = deps.sheet.open;
    const before = new Set((accountPanelState.profile?.passkeys || []).map((pk) => pk.id));

    /** Next to the passkeys in the account panel, and as a short message anywhere else. */
    const report = async (failure) => {
      if (!fromAccountPanel) {
        if (deps.sheet.open) deps.sheet.close();
        deps.toast(failure || 'Passkey added on this device');
        if (!failure && draft) {
          draft.suggestPasskeyUpgrade = false;
          renderStepBody();
        }
        return;
      }
      await loadAccountPanelData();
      // The list decides: an answer can get lost after the relay has stored the passkey.
      const added = (accountPanelState.profile?.passkeys || []).filter((pk) => !before.has(pk.id));
      accountPanelState.newPasskeys = added.map((pk) => pk.id);
      if (added.length > 0) {
        if (draft) draft.suggestPasskeyUpgrade = false;
        showNotice({
          text: `Passkey “${added[0].label}” was added. It is marked “New” in the list.`,
        });
      } else if (failure) showNotice({ text: failure, failed: failure !== HAS_PASSKEY });
      else
        showNotice({ text: 'The passkey was added, but DayFlow could not load the list again.' });
    };

    if (!window.PublicKeyCredential || !navigator.credentials?.create) {
      await report(
        'No passkey was added. This browser cannot create passkeys. Try another browser.',
      );
      return;
    }
    const optsRes = await withIdentityCheck('passkey.add', (body) =>
      relayFetch('/v1/auth/passkey/register/options', { method: 'POST', body }),
    );
    if (!optsRes) return;
    // The check, if there was one, has taken the place of the account panel.
    if (fromAccountPanel) await openAccountPanel();
    else if (deps.sheet.open) deps.sheet.close();
    if (!optsRes.ok || !optsRes.data?.options) {
      await report(addPasskeyFailure({ code: optsRes.code, message: optsRes.error }));
      return;
    }
    const options = optsRes.data.options;
    const publicKey = {
      ...options,
      challenge: b64UrlToBytes(options.challenge),
      user: { ...options.user, id: b64UrlToBytes(options.user.id) },
      ...(Array.isArray(options.excludeCredentials)
        ? {
            excludeCredentials: options.excludeCredentials.map((c) => ({
              ...c,
              id: b64UrlToBytes(c.id),
            })),
          }
        : {}),
    };
    const create = async () => {
      try {
        return await navigator.credentials.create({ publicKey });
      } catch (err) {
        if (err?.name === 'NotAllowedError' && (await askForPasskeyClick())) return create();
        throw err;
      }
    };
    let cred = null;
    let failure = { name: 'AbortError' };
    try {
      cred = await create();
    } catch (err) {
      failure = {
        name: err?.name,
        message: 'The browser could not create it. Try again or use another browser.',
      };
    }
    if (!cred) {
      await report(addPasskeyFailure(failure));
      return;
    }
    const response = {
      id: cred.id,
      rawId: bytesToB64Url(cred.rawId),
      type: cred.type,
      response: {
        clientDataJSON: bytesToB64Url(cred.response.clientDataJSON),
        attestationObject: bytesToB64Url(cred.response.attestationObject),
        ...(cred.response.getTransports ? { transports: cred.response.getTransports() } : {}),
      },
      clientExtensionResults: cred.getClientExtensionResults?.() || {},
    };
    const verifyRes = await relayFetch('/v1/auth/passkey/register/verify', {
      method: 'POST',
      body: { response },
    });
    await report(
      verifyRes.ok ? '' : addPasskeyFailure({ code: verifyRes.code, message: verifyRes.error }),
    );
  }

  async function openPrivacyManifestDialog() {
    const { esc, modal, button } = deps;
    let body = '';
    const res = await relayFetch('/v1/privacy/manifest', { skipAuth: true, timeoutMs: 2500 });
    if (res.ok && res.data) {
      const m = res.data;
      body = `<p>${esc(m.localFirstGuarantee)}</p>
        <h3>Stored when signed in</h3>
        <div class="manifest-list">${(m.storedWhenSignedIn || [])
          .map(
            (row) => `<div class="manifest-card">
              <strong>${esc(row.category)}</strong>
              <p>${esc(row.what)}</p>
              <p><em>Why:</em> ${esc(row.why)}</p>
            </div>`,
          )
          .join('')}</div>
        <h3>Never stored on this server</h3>
        <ul class="onb-privacy-list">${(m.neverStored || [])
          .map((line) => `<li>${esc(line)}</li>`)
          .join('')}</ul>
        <div class="actions">${button('close', 'Close', 'primary')}</div>`;
    } else {
      body = `<p>You are currently using DayFlow locally in this browser. Zero telemetry, zero analytics, and zero personal data leave your device.</p>
        <ul class="onb-privacy-list">
          <li>Watches, interests, tuning mode, bookmarks, and city choice stay in browser storage.</li>
          <li>When you connect to a DayFlow relay later, only your account identity, approved devices, and board settings are synced—never your personal signal history.</li>
        </ul>
        <div class="actions">${button('close', 'Close', 'primary')}</div>`;
    }
    modal('What DayFlow collects', body);
  }

  async function loadAccountPanelData() {
    accountPanelState.loading = true;
    accountPanelState.error = '';
    if (!memoryAccessToken) {
      await tryRefreshSession();
    }
    if (!memoryAccessToken) {
      accountPanelState.loading = false;
      accountPanelState.error = 'Sign in to a connected DayFlow relay to manage your account.';
      return;
    }
    const [acctRes, devRes, auditRes] = await Promise.all([
      relayFetch('/v1/account'),
      relayFetch('/v1/devices'),
      relayFetch('/v1/account/audit'),
    ]);
    accountPanelState.loading = false;
    if (!acctRes.ok) {
      accountPanelState.error = acctRes.error || 'Could not load account details.';
      return;
    }
    accountPanelState.profile = acctRes.data;
    accountPanelState.devices = devRes.ok ? devRes.data?.devices || [] : [];
    accountPanelState.audit = auditRes.ok ? auditRes.data?.events || [] : [];
  }

  function renderAccountPanelDialog() {
    const { button, esc, I, modal, sheet } = deps;
    const s = accountPanelState;
    if (s.loading) {
      modal('Account & devices', '<p>Loading account details…</p>', 'sheet-tune');
      return;
    }
    if (s.error || !s.profile) {
      modal(
        'Account & devices',
        `<p>${esc(s.error || 'No active relay session.')}</p><div class="actions">${button('welcome', 'Sign in & setup', 'primary')}${button('close', 'Close', 'soft')}</div>`,
        'sheet-tune',
      );
      return;
    }

    const p = s.profile;
    const acct = p.account;
    const deletionBanner = acct.deletionScheduledFor
      ? `<div class="acct-danger-banner" role="alert">
          <span>Account deletion scheduled for <strong>${esc(acct.deletionScheduledFor.slice(0, 10))}</strong> (30-day grace period).</span>
          ${button('acct-cancel-delete', 'Cancel deletion', 'soft')}
        </div>`
      : '';

    const totpSection =
      s.totpEnrollment || s.endedSetup
        ? '<div id="acct-setup"></div>'
        : p.totpEnabled
          ? `<div class="acct-item">
            <div class="acct-item-meta">
              <strong>Authenticator app active</strong>
              <small>${p.totpRecoveryCodesRemaining} recovery codes left</small>
            </div>
            <div class="tune-row">
              ${button('acct-totp-enroll', 'Replace', 'soft')}
              ${button('acct-totp-disable-open', 'Disable', 'soft danger')}
            </div>
          </div>
          ${
            s.totpDisableOpen
              ? `<form id="acct-totp-disable-form" class="tune-code-row">
                  <input id="acct-totp-disable-code" type="text" placeholder="Code from the app or recovery code" aria-label="Verification code to disable authenticator">
                  <button type="submit" class="soft danger">Confirm disable</button>
                </form>`
              : ''
          }`
          : `<p class="tune-cat-desc">An authenticator app on your phone shows codes that prove it is you, also when you have lost your other devices. It is optional. DayFlow never sends codes by text message.</p>
           ${button('acct-totp-enroll', I('shield-check') + 'Set up authenticator app', 'soft')}`;

    const body = `${deletionBanner}
      <div class="acct-grid">
        <section class="tune-cat">
          <div class="tune-cat-head">
            <div class="tune-cat-title">${I('badge-check')}<h3>Profile &amp; sign-in</h3></div>
            <span class="tune-cat-badge">${acct.emailVerified ? 'Verified' : 'Unverified'}</span>
          </div>
          <p class="tune-cat-desc">${esc(acct.email)}</p>
          ${acct.role === 'admin' ? '<p class="tune-cat-desc">Test administrator</p>' : ''}
          <form id="acct-name-form" class="tune-code-row">
            <input id="acct-display-name" type="text" maxlength="40" aria-label="Display name" value="${esc(acct.displayName)}">
            <button type="submit" class="soft">Save name</button>
          </form>
          ${
            p.identities.length
              ? `<div class="acct-list">${p.identities
                  .map(
                    (id) => `<div class="acct-item">
                      <div class="acct-item-meta">
                        <strong>${esc(id.provider.toUpperCase())}</strong>
                        <small>${esc(id.providerEmail || 'Linked')}</small>
                      </div>
                      <span class="tune-cat-badge">Connected</span>
                    </div>`,
                  )
                  .join('')}</div>`
              : '<small>No third-party OAuth providers linked.</small>'
          }
        </section>

        <section class="tune-cat">
          <div class="tune-cat-head">
            <div class="tune-cat-title">${I('shield-check')}<h3 id="acct-sign-in-title" tabindex="-1">Passkeys &amp; authenticator</h3></div>
            <small>${p.passkeys.length} passkey${p.passkeys.length === 1 ? '' : 's'}</small>
          </div>
          <div class="acct-list">
            ${
              p.passkeys.length
                ? p.passkeys
                    .map(
                      (pk) => `<div class="acct-item">
                        <div class="acct-item-meta">
                          <strong>${esc(pk.label)}${s.newPasskeys.includes(pk.id) ? ' <span class="tune-cat-badge">New</span>' : ''}</strong>
                          <small>${pk.backedUp ? 'Synced to your other devices' : 'On one device only'}</small>
                          <small>${esc(passkeyDates(pk))}</small>
                        </div>
                        ${button('acct-del-passkey:' + pk.id, 'Remove', 'soft danger', `Remove ${pk.label}. ${passkeyDates(pk)}`)}
                      </div>`,
                    )
                    .join('')
                : '<small>No passkeys registered yet.</small>'
            }
          </div>
          ${
            s.removing
              ? `<div class="acct-question">
                  <h4 tabindex="-1">Remove your last passkey?</h4>
                  <p>${esc(s.removing.text)}</p>
                  <div class="tune-row">
                    ${button('acct-del-last-passkey:' + s.removing.id, 'Yes, remove it', 'soft danger')}
                    ${button('acct-keep-passkey:' + s.removing.id, 'Keep passkey', 'soft')}
                  </div>
                </div>`
              : ''
          }
          ${
            s.notice
              ? `<p id="acct-notice" class="acct-notice${s.notice.failed ? ' failed' : ''}" role="${s.notice.failed ? 'alert' : 'status'}" tabindex="-1">${esc(s.notice.text)}</p>`
              : ''
          }
          <div class="tune-row">
            ${button('acct-add-passkey', I('plus') + 'Add passkey on this device', 'soft')}
          </div>
          ${totpSection}
        </section>

        <section class="tune-cat">
          <div class="tune-cat-head">
            <div class="tune-cat-title">${I('orbit')}<h3>Devices (DF-141)</h3></div>
            <small>${s.devices.length} active</small>
          </div>
          <p class="tune-cat-desc">New devices stay pending until you confirm their 6-digit code here. Revoking any device kills its session immediately.</p>
          <div class="acct-list">
            ${s.devices
              .map(
                (dev) => `<div class="acct-item">
                  <div class="acct-item-meta">
                    <strong>${esc(dev.label)}${dev.isCurrent ? ' · This device' : ''}</strong>
                    <small>${esc(dev.platform)} · ${dev.approvalStatus === 'pending' ? 'Pending approval' : 'Approved'} · Active ${esc(dev.lastSeenAt.slice(0, 10))}</small>
                  </div>
                  ${button('acct-revoke-device:' + dev.id, dev.isCurrent ? 'Sign out device' : 'Revoke', 'soft danger')}
                  ${
                    dev.approvalStatus === 'pending'
                      ? `<form class="acct-approve-row" data-approve-device="${esc(dev.id)}">
                          <input type="text" inputmode="numeric" placeholder="123-456" aria-label="6-digit approval code for ${esc(dev.label)}">
                          <button type="submit" class="primary">Approve device</button>
                        </form>`
                      : ''
                  }
                </div>`,
              )
              .join('')}
          </div>
        </section>

        <section class="tune-cat">
          <div class="tune-cat-head">
            <div class="tune-cat-title">${I('clock-3')}<h3>Security log &amp; data</h3></div>
            <small>${s.audit.length} recent</small>
          </div>
          <div class="acct-audit-list" role="region" aria-label="Security log" tabindex="0">
            ${
              s.audit.length
                ? s.audit
                    .slice(0, 12)
                    .map(
                      (ev) => `<div class="acct-item">
                        <div class="acct-item-meta">
                          <strong>${esc(AUDIT_LABELS[ev.eventType] || ev.eventType)}</strong>
                          <small>${esc(ev.createdAt.replace('T', ' ').slice(0, 16))} UTC</small>
                        </div>
                      </div>`,
                    )
                    .join('')
                : '<small>No security events recorded yet.</small>'
            }
          </div>
          <div class="tune-row">
            ${button('onb-privacy-manifest', 'What is this app collecting?', 'soft')}
            ${button('acct-export', 'Export data (.json)', 'soft')}
          </div>
        </section>
      </div>

      <footer class="tune-footer">
        <div class="actions">
          ${button('onb-signout', 'Sign out', 'soft')}
          ${acct.deletionScheduledFor ? '' : button('acct-delete', 'Delete account (30-day grace)', 'soft danger')}
        </div>
        <div class="actions">
          ${button('close', 'Done', 'primary')}
        </div>
      </footer>`;

    modal('Account & devices', body, 'sheet-tune');

    const nameForm = sheet.querySelector('#acct-name-form');
    if (nameForm) {
      nameForm.onsubmit = async (e) => {
        e.preventDefault();
        const val = sheet.querySelector('#acct-display-name').value.trim();
        if (!val) return;
        const res = await relayFetch('/v1/account', {
          method: 'PATCH',
          body: { displayName: val },
        });
        if (!res.ok) {
          deps.toast(res.error || 'Could not update display name');
          return;
        }
        account = normalizeAccount({ ...account, displayName: val });
        saveAccount();
        deps.toast('Display name updated');
        deps.render();
        await openAccountPanel();
      };
    }

    mountSetup(sheet.querySelector('#acct-setup'));

    const totpDisableForm = sheet.querySelector('#acct-totp-disable-form');
    if (totpDisableForm) {
      totpDisableForm.onsubmit = async (e) => {
        e.preventDefault();
        const code = sheet.querySelector('#acct-totp-disable-code').value.trim();
        if (code.length < 6 || code.length > 24) {
          deps.toast('Enter the 6-digit code from the app, or one recovery code.');
          return;
        }
        const res = await relayFetch('/v1/auth/totp', {
          method: 'DELETE',
          body: { code },
        });
        if (!res.ok) {
          deps.toast(res.error || 'Could not disable authenticator');
          return;
        }
        accountPanelState.totpDisableOpen = false;
        deps.toast('Authenticator app disabled');
        await openAccountPanel();
      };
    }

    for (const form of sheet.querySelectorAll('[data-approve-device]')) {
      form.onsubmit = async (e) => {
        e.preventDefault();
        const deviceId = form.dataset.approveDevice;
        const code = form.querySelector('input').value.trim();
        if (!code) return;
        const res = await relayFetch('/v1/devices/approve', {
          method: 'POST',
          body: { deviceId, verificationCode: code },
        });
        if (!res.ok) {
          deps.toast(res.error || 'Approval code did not match');
          return;
        }
        deps.toast('Device approved');
        await openAccountPanel();
      };
    }
  }

  async function openAccountPanel() {
    renderAccountPanelDialog();
    await loadAccountPanelData();
    renderAccountPanelDialog();
  }

  function stepMarkup() {
    const d = ensureDraft();
    switch (d.step) {
      case 1:
        return renderStep1();
      case 2:
        return renderStep2();
      case 3:
        return renderStep3();
      case 4:
        return renderStep4();
      default:
        return renderStep5();
    }
  }

  function renderStepBody(focusId = '') {
    const panel = document.querySelector('#onb-panel');
    if (!panel) return renderView(true);
    const page = accountPage();
    panel.innerHTML = page ? renderAccountPageBody(page) : stepMarkup();
    wireStepEvents();
    refreshStageMeta();
    renderPreviewSphere();
    if (focusId) {
      const el = document.getElementById(focusId);
      if (el) {
        el.focus({ preventScroll: true });
        if ('selectionStart' in el && typeof el.value === 'string') {
          el.selectionStart = el.selectionEnd = el.value.length;
        }
      }
    }
  }

  function renderView(force = false, focusAction = '') {
    const page = accountPage();
    const root = document.querySelector('#welcome-root');
    const firstRender = !root || root.dataset.page !== page;
    const hash = location.hash;
    const callback = hash.includes('?') && hash !== authCallback;
    if (!force && !firstRender && !callback) return;
    if (callback) authCallback = hash;
    if (page && root && root.dataset.page !== page) draft = null;
    ensureDraft();
    if (page) {
      document.querySelector('#top').innerHTML = '';
      document.querySelector('#board').innerHTML =
        `<section id="welcome-root" data-page="${page}" class="account-shell">
        <div id="onb-panel" class="onb-panel account-panel glass-auth-card">${renderAccountPageBody(page)}</div>
        <aside class="account-showcase glass-showcase-card" aria-label="DayFlow brand showcase">
          <div class="showcase-head">
            <div class="showcase-wordmark" aria-label="DayFlow"><span class="showcase-wordmark__day">Day</span><span class="showcase-wordmark__flow">Flow</span></div>
          </div>
          <div class="showcase-logo-stage">
            <div class="showcase-logo-hero">
              <img src="../dayflow-logo.png" alt="DayFlow" class="showcase-logo-img" width="280" height="280" />
            </div>
            <div class="showcase-copy">
              <h2>Eleven seconds to clarity.</h2>
              <p>A living control deck and 3D Orbit that promotes what deviates from your baseline—and quiets the rest.</p>
            </div>
          </div>
          <div class="showcase-footer">
            <div class="showcase-pills">
              <span class="glass-tag"><i class="status-dot status-dot--live" aria-hidden="true"></i>Local-first</span>
              <span class="glass-tag"><i class="status-dot status-dot--ice" aria-hidden="true"></i>E2EE layout sync</span>
              <span class="glass-tag"><i class="status-dot status-dot--warn" aria-hidden="true"></i>Zero feeds</span>
            </div>
          </div>
        </aside>
      </section>`;
    } else {
      renderTopBar();
      document.querySelector('#board').innerHTML =
        `<section id="welcome-root" data-page="" class="onb-shell">
      <div id="onb-panel" class="onb-panel">${stepMarkup()}</div>
      <aside class="onb-stage" aria-label="Live Orbit preview">
        <div class="onb-stage-head">
          <h2>Live Orbit preview</h2>
          <small>Updates as you choose</small>
        </div>
        <div id="onb-orbit-preview" class="onb-orbit-preview"></div>
        <div id="onb-stage-meta" class="onb-stage-meta"></div>
      </aside>
      </section>`;
    }
    wireStepEvents();
    refreshStageMeta();
    renderPreviewSphere();
    if (focusAction) {
      document.querySelector(`[data-action="${focusAction}"]`)?.focus({ preventScroll: true });
    }
    if (firstRender || callback) {
      void (async () => {
        const before = relayState.probed;
        await probeRelay();
        if (accountPage() !== page || !document.querySelector('#welcome-root')) return;
        if (callback && location.hash === hash && relayState.reachable) {
          await handleWelcomeCallbackParams();
          return;
        }
        if (relayState.probed !== before) {
          renderStepBody();
        }
      })();
    }
  }

  function advanceStep(nextStep) {
    const d = ensureDraft();
    const clamped = Math.max(1, Math.min(STEPS.length, nextStep));
    d.step = clamped;
    if (clamped > d.maxVisited) d.maxVisited = clamped;
    renderView(true);
    window.scrollTo(0, 0);
    document.querySelector('#onb-panel h1')?.setAttribute('tabindex', '-1');
    document.querySelector('#onb-panel h1')?.focus({ preventScroll: true });
  }

  function commitOnboarding(sync = true) {
    const d = ensureDraft();
    if (liveDeviceStatus === 'pending_approval') {
      deps.toast('Approve this device before saving account settings.');
      return;
    }
    clearPendingPoller();
    const st = deps.getState();

    // Merge custom watches added during Advanced Step 2
    for (const cw of d.customWatches) {
      if (!st.w.some((x) => x.id === cw.id)) st.w.unshift(cw);
    }

    // Apply selected interests
    window.alphaCatalog.commit(d.selectedIds, allDraftWatches());
    if (d.selectedIds.has(d.focusId)) window.phoneUI.focus(d.focusId);

    // Apply alert contract & quiet hours
    st.limit = Math.max(1, Math.min(10, Number(d.limit) || 5));
    st.quiet = Boolean(d.quiet);
    st.start = d.start || '22:00';
    st.end = d.end || '07:00';

    const liveApproved = Boolean(memoryAccessToken && liveDeviceStatus === 'approved');
    // Save local account profile
    account = normalizeAccount({
      signedIn: true,
      relayConnected: liveApproved,
      authMethod: d.authMethod,
      displayName: d.displayName || (d.email ? inferNameFromEmail(d.email) : 'Guest'),
      email: d.email,
      syncRequested: d.syncRequested,
      completedAt: new Date().toISOString(),
      alertPreset: d.alertPreset,
    });
    saveAccount();

    // Apply tuning choices cleanly with ledger entry
    const presetLabel =
      d.tuning.preset === 'custom'
        ? 'Custom'
        : window.alphaTuning.presets[d.tuning.preset]?.label || 'Orient';
    window.alphaTuning.apply(
      {
        uiMode: d.uiMode,
        preset: d.tuning.preset,
        depth: d.tuning.depth,
        halfLife: d.tuning.halfLife,
        diversity: d.tuning.diversity,
        dropCap: d.tuning.dropCap,
        mindfulGate: d.tuning.mindfulGate,
        essentialOnly: d.tuning.essentialOnly,
        stillMotion: d.tuning.stillMotion,
        privacy: d.tuning.privacy,
      },
      'user',
      `Completed setup (${presetLabel})`,
      true,
    );

    const nextLocale = window.alphaBriefing.normalizeLocale(d.locale || d.city);
    const localeChanged =
      st.locale?.id !== nextLocale.id ||
      st.city !== (nextLocale.presetKey || nextLocale.id) ||
      st.units !== d.units;
    st.locale = nextLocale;
    st.city = nextLocale.presetKey || nextLocale.id;
    st.units = d.units;
    deps.persist();

    if (liveApproved && sync) {
      const tuningCode = window.alphaTuning.encode(d.tuning);
      const selectedInterests = [...d.selectedIds];
      const syncDisplayName = account.displayName;
      const accountId = liveAccountId;
      void (async () => {
        let nameSaved = true;
        if (syncDisplayName) {
          const nameResult = await relayFetch('/v1/account', {
            method: 'PATCH',
            body: { displayName: syncDisplayName },
          });
          nameSaved = nameResult.ok;
        }
        if (accountId !== liveAccountId) return;
        const prefsResult = await relayFetch('/v1/preferences', {
          method: 'PUT',
          body: {
            uiMode: d.uiMode,
            tuningCode,
            alertPreset: d.alertPreset,
            alertLimit: st.limit,
            quietEnabled: st.quiet,
            quietStart: st.start,
            quietEnd: st.end,
            city: String(st.city).slice(0, 48),
            selectedInterests,
            onboardingDone: true,
          },
        });
        if (accountId !== liveAccountId) return;
        deps.toast(
          nameSaved && prefsResult.ok
            ? 'Orbit preferences synced'
            : 'Orbit saved on this device. Sync is unavailable right now.',
        );
      })();
    }

    draft = null;
    location.hash = orbitPage();
    if (localeChanged) {
      window.alphaBriefing.briefing.units = st.units;
      deps.setBriefingLocale(st.locale, false);
    }
    deps.toast(`Orbit ready · ${account.displayName || 'Local profile'}`);
  }

  function clearLiveAccount() {
    sessionVersion += 1;
    clearPendingPoller();
    memoryAccessToken = null;
    liveAccountId = null;
    liveDevice = null;
    liveDeviceStatus = null;
    pendingVerificationCode = null;
    accountPanelState.profile = null;
    accountPanelState.totpEnrollment = null;
    accountPanelState.endedSetup = null;
    clearNotice();
    unmountSetup();
    account = loadAccount();
    draft = null;
    if (deps.sheet?.open) deps.sheet.close();
    deps.selectWorkspace(null);
  }

  async function signOutEverywhere(goToLogin = false) {
    if (liveAccountId || memoryAccessToken) {
      const signOut = () => relayFetch('/v1/auth/logout', { method: 'POST', skipAuth: true });
      const result = await (navigator.locks
        ? navigator.locks.request('dayflow-auth-refresh', signOut)
        : signOut());
      if (!result.ok) {
        deps.toast('Could not sign out. Please try again.');
        return;
      }
      markLiveAccount(null);
    } else {
      try {
        localStorage.removeItem(accountKey);
      } catch {}
    }
    clearLiveAccount();
    deps.toast('Signed out');
    if (goToLogin && location.hash !== '#login') location.replace('#login');
    else if (document.querySelector('#welcome-root')) renderView(true);
    else deps.render();
  }

  function handleAction(act, id) {
    if (act === 'login-video-toggle') {
      window.alphaLoginVideo?.toggle();
      return true;
    }
    if (act === 'login') {
      draft = null;
      location.hash = 'login';
      return true;
    }
    if (act === 'logout') {
      void signOutEverywhere(true);
      return true;
    }
    if (act === 'welcome') {
      draft = createDraft();
      location.hash = 'welcome';
      return true;
    }
    if (act === 'account') {
      void openAccountPanel();
      return true;
    }
    if (act.startsWith('acct-')) {
      clearNotice();
      switch (act) {
        case 'acct-add-passkey':
          void registerPasskeyOnThisDevice();
          return true;
        case 'acct-del-passkey':
          void (accountPanelState.profile?.passkeys.length === 1
            ? askBeforeLastPasskey(id)
            : removePasskey(id));
          return true;
        case 'acct-del-last-passkey':
          void removePasskey(id);
          return true;
        case 'acct-keep-passkey':
          renderAccountPanelDialog();
          deps.sheet.querySelector(`[data-action="acct-del-passkey:${CSS.escape(id)}"]`)?.focus();
          return true;
        case 'acct-totp-enroll':
          void (async () => {
            // First, so that a failed download leaves no setup behind that nobody can see.
            setupPanel ??= await loadSetupPanel().catch(() => null);
            if (!setupPanel) {
              window.dispatchEvent(new Event('dayflow:part-missing'));
              deps.toast('Could not start the setup. Check your connection and try again.');
              return;
            }
            const res = await withIdentityCheck('totp.enroll', (body) =>
              relayFetch('/v1/auth/totp/enroll', { method: 'POST', body }),
            );
            if (!res) return;
            if (!res.ok || !res.data) {
              deps.toast(res.error || 'Could not start authenticator setup');
              await openAccountPanel();
              return;
            }
            accountPanelState.totpEnrollment = setupPanel.opened(res.data);
            accountPanelState.endedSetup = null;
            accountPanelState.totpDisableOpen = false;
            // Closed while the relay was still answering.
            if (!deps.sheet.open) {
              endTotpSetup();
              return;
            }
            renderAccountPanelDialog();
            deps.sheet.querySelector('#acct-setup h4')?.focus();
          })();
          return true;
        case 'acct-totp-cancel':
          endTotpSetup();
          void (async () => {
            await openAccountPanel();
            deps.sheet.querySelector('#acct-sign-in-title')?.focus();
          })();
          return true;
        case 'acct-totp-disable-open':
          accountPanelState.totpDisableOpen = !accountPanelState.totpDisableOpen;
          renderAccountPanelDialog();
          return true;
        case 'acct-revoke-device':
          void (async () => {
            const res = await relayFetch(`/v1/devices/${encodeURIComponent(id)}`, {
              method: 'DELETE',
            });
            if (!res.ok) {
              deps.toast(res.error || 'Could not revoke device');
              return;
            }
            if (liveDevice && liveDevice.id === id) {
              await signOutEverywhere();
              return;
            }
            deps.toast('Device revoked immediately');
            await openAccountPanel();
          })();
          return true;
        case 'acct-export':
          void (async () => {
            const res = await relayFetch('/v1/account/export', { method: 'POST' });
            if (!res.ok || !res.data) {
              deps.toast(res.error || 'Could not export account data');
              return;
            }
            const blob = new Blob([JSON.stringify(res.data, null, 2)], {
              type: 'application/json',
            });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'dayflow-account-export.json';
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            deps.toast('Downloaded dayflow-account-export.json');
          })();
          return true;
        case 'acct-delete':
          void (async () => {
            const res = await relayFetch('/v1/account', { method: 'DELETE' });
            deps.toast(
              res.ok
                ? 'Deletion scheduled (30-day grace period)'
                : res.error || 'Could not schedule deletion',
            );
            await openAccountPanel();
          })();
          return true;
        case 'acct-cancel-delete':
          void (async () => {
            const res = await relayFetch('/v1/account/delete/cancel', { method: 'POST' });
            deps.toast(
              res.ok ? 'Account deletion cancelled' : res.error || 'Could not cancel deletion',
            );
            await openAccountPanel();
          })();
          return true;
      }
      return false;
    }

    if (!act.startsWith('onb-')) return false;
    const d = ensureDraft();
    switch (act) {
      case 'onb-privacy-manifest':
        void openPrivacyManifestDialog();
        return true;
      case 'onb-otp-back':
        d.otpChallengeId = null;
        d.otpCode = '';
        d.otpError = '';
        renderStepBody('onb-email');
        return true;
      case 'onb-check-approval':
        void checkPendingDeviceStatus(false);
        return true;
      case 'onb-mode': {
        d.uiMode = id === 'advanced' ? 'advanced' : 'simple';
        renderView(true, 'onb-mode:' + d.uiMode);
        return true;
      }
      case 'onb-step': {
        const target = Number(id);
        if (target >= 1 && target <= d.maxVisited) advanceStep(target);
        return true;
      }
      case 'onb-next':
        if (d.pendingDevice) return true;
        if (d.step === 2 && d.selectedIds.size === 0) return true;
        advanceStep(d.step + 1);
        return true;
      case 'onb-prev':
        advanceStep(d.step - 1);
        return true;
      case 'onb-guest':
        if (liveAccountId) {
          void signOutEverywhere().then(() => {
            if (!liveAccountId) handleAction('onb-guest');
          });
          return true;
        }
        clearPendingPoller();
        d.signedIn = true;
        d.authMethod = 'guest';
        d.syncRequested = false;
        d.authNote = 'Continuing locally on this device — zero data leaves your browser.';
        advanceStep(2);
        return true;
      case 'onb-passkey':
        void startPasskeyLogin();
        return true;
      case 'onb-provider': {
        if (relayState.reachable) {
          location.assign(`/v1/auth/oauth/${encodeURIComponent(id)}/start`);
          return true;
        }
        const label = methodLabel(id, true);
        d.signedIn = true;
        d.authMethod = id;
        d.syncRequested = true;
        if (!d.displayName) d.displayName = 'Guest';
        d.authNote = `Signed in locally with ${label} — simulated alpha preview.`;
        if (accountPage()) {
          account = normalizeAccount({
            ...account,
            signedIn: true,
            relayConnected: false,
            authMethod: id,
            displayName: d.displayName,
            syncRequested: true,
            completedAt: account.completedAt || new Date().toISOString(),
          });
          saveAccount();
          draft = null;
          location.hash = orbitPage();
          deps.toast(`Signed in locally with ${label}`);
          return true;
        }
        advanceStep(2);
        return true;
      }
      case 'onb-signout':
        void signOutEverywhere(true);
        return true;
      case 'onb-bundle': {
        const bundle = STARTER_BUNDLES[id];
        if (!bundle) return true;
        const watches = allDraftWatches();
        d.selectedIds = new Set(bundle.ids ? bundle.ids : watches.map((w) => w.id));
        d.focusId = [...d.selectedIds][0] || d.focusId;
        renderStepBody();
        return true;
      }
      case 'onb-import-code': {
        const input = document.querySelector('#onb-code-in');
        const parsed = window.alphaTuning.decode(input?.value);
        if (!parsed) {
          deps.toast('Invalid code — expected DF-TUNE-v1::...');
          return true;
        }
        d.tuning = window.alphaTuning.normalize({ ...d.tuning, ...parsed });
        deps.toast('Imported DF-TUNE-v1 settings for Step 3');
        refreshStageMeta();
        renderPreviewSphere();
        return true;
      }
      case 'onb-preset': {
        const p = window.alphaTuning.presets[id];
        if (!p) return true;
        d.tuning = window.alphaTuning.normalize({
          ...d.tuning,
          preset: id,
          depth: p.depth,
          halfLife: p.halfLife,
          diversity: p.diversity,
          dropCap: p.dropCap,
          mindfulGate: p.mindfulGate,
          essentialOnly: p.essentialOnly,
          stillMotion: p.stillMotion,
        });
        renderStepBody();
        document.querySelector(`[data-action="onb-preset:${id}"]`)?.focus({ preventScroll: true });
        return true;
      }
      case 'onb-depth':
        d.tuning = window.alphaTuning.normalize({ ...d.tuning, preset: 'custom', depth: id });
        renderStepBody();
        document.querySelector(`[data-action="onb-depth:${id}"]`)?.focus({ preventScroll: true });
        return true;
      case 'onb-cap':
        d.tuning = window.alphaTuning.normalize({
          ...d.tuning,
          preset: 'custom',
          dropCap: Number(id),
        });
        renderStepBody();
        document.querySelector(`[data-action="onb-cap:${id}"]`)?.focus({ preventScroll: true });
        return true;
      case 'onb-privacy':
        d.tuning = window.alphaTuning.normalize({ ...d.tuning, privacy: !d.tuning.privacy });
        renderStepBody();
        document.querySelector('[data-action="onb-privacy"]')?.focus({ preventScroll: true });
        return true;
      case 'onb-alert': {
        const p = ALERT_PRESETS[id];
        if (!p) return true;
        d.alertPreset = p.id;
        d.limit = p.limit;
        d.quiet = p.quiet;
        renderStepBody();
        document.querySelector(`[data-action="onb-alert:${id}"]`)?.focus({ preventScroll: true });
        return true;
      }
      case 'onb-city':
        d.locale = window.alphaBriefing.normalizeLocale(id);
        d.city = d.locale.presetKey || d.locale.id;
        renderStepBody();
        document.querySelector(`[data-action="onb-city:${id}"]`)?.focus({ preventScroll: true });
        return true;
      case 'onb-pick-locale': {
        const chosen = d.localeResults?.[Number(id)];
        if (!chosen) return true;
        d.locale = chosen;
        d.city = chosen.presetKey || chosen.id;
        d.localeResults = [];
        renderStepBody();
        deps.toast(`Location set to ${chosen.name}`);
        return true;
      }
      case 'onb-units':
        if (['auto', 'imperial', 'metric'].includes(id)) {
          d.units = id;
          renderStepBody();
          document.querySelector(`[data-action="onb-units:${id}"]`)?.focus({ preventScroll: true });
        }
        return true;
      case 'onb-copy-code':
        deps.copyPlainText(window.alphaTuning.encode(d.tuning), 'Copied DF-TUNE-v1 profile code');
        return true;
      case 'onb-finish':
        commitOnboarding();
        return true;
    }
    return false;
  }

  return {
    init(bridge) {
      deps = bridge;
      // Closing and opening in one step fires this while the sheet is open again.
      deps.sheet.addEventListener('close', () => !deps.sheet.open && endTotpSetup());
      window.addEventListener('pagehide', () => {
        if (!accountPanelState.totpEnrollment) return;
        deps.sheet.close();
        endTotpSetup(true);
      });
      window.addEventListener('storage', (event) => {
        if (event.key !== liveAccountKey || !liveAccountId || event.newValue === liveAccountId)
          return;
        clearLiveAccount();
        if (!event.newValue && location.hash !== '#login') location.replace('#login');
        else if (document.querySelector('#welcome-root')) renderView(true);
        else deps.render();
      });
      try {
        if (!location.hash.includes('?') && localStorage.getItem(liveAccountKey)) {
          void tryRefreshSession().then((restored) => {
            if (!restored) return;
            if (
              liveDeviceStatus === 'approved' &&
              location.hash === '#login' &&
              new URLSearchParams(location.search).get('entry') === 'home'
            ) {
              draft = null;
              location.replace('#' + orbitPage());
              return;
            }
            if (document.querySelector('#welcome-root')) {
              if (liveDeviceStatus === 'pending_approval') startPendingDevicePoller();
              renderView(true);
            } else deps.render();
          });
        }
      } catch {}
    },
    getAccount: () => account,
    getAccessToken: () => memoryAccessToken,
    accountPage,
    hasLiveSession: () => Boolean(memoryAccessToken && liveDeviceStatus === 'approved'),
    ownerName: () => account.displayName,
    render: (force = false) => renderView(force),
    handle: handleAction,
    reset: () => {
      clearPendingPoller();
      memoryAccessToken = null;
      liveDevice = null;
      liveDeviceStatus = null;
      pendingVerificationCode = null;
      account = defaultAccount();
      draft = null;
      try {
        localStorage.removeItem(accountKey);
      } catch {}
    },
  };
})();
