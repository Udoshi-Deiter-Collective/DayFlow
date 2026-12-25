import {
  createContext,
  type JSX,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  type AuthDeviceSummary,
  type AuthMethod,
  type AuthProvidersResponse,
  authApi,
  type DeviceApprovalStatus,
  inferNameFromEmail,
  type LiveAuthPayload,
  type OAuthProviderId,
  runBrowserPasskeyLogin,
} from '../api/authApi';
import { RelayApiError, relayClient } from '../api/relayClient';
import { messengerNote } from '../messenger/signOutRequest';
import { STORAGE_KEYS, workspaceStorage } from './storage';

export type AlertPresetId = 'emergencies' | 'important' | 'keep_me_posted';

export interface StoredAccount {
  readonly signedIn: boolean;
  readonly relayConnected: boolean;
  readonly authMethod: AuthMethod;
  readonly displayName: string;
  readonly email: string;
  readonly syncRequested: boolean;
  readonly completedAt: string | null;
  readonly alertPreset: AlertPresetId;
}

export interface RelayProbeState {
  readonly probed: boolean;
  readonly reachable: boolean;
  readonly providers: AuthProvidersResponse | null;
}

/** How the last refresh failed. The codes are passed on as they came; nobody judges them here. */
export type FailedRefresh =
  | {
      readonly kind: 'ended';
      readonly code: string;
      readonly firstCode: string;
      readonly accountId: string | null;
    }
  /** 403, 429, 503, a broken connection, anything else: no end of the sign-in. */
  | { readonly kind: 'no_answer' };

export interface AuthContextValue {
  readonly account: StoredAccount;
  readonly hasLiveSession: boolean;
  /** Also while this device waits for approval. */
  readonly accountId: string | null;
  /** Null after a renewal, and after a chosen sign-out. */
  readonly failedRefresh: FailedRefresh | null;
  readonly getAccessToken: () => string | null;
  readonly deviceStatus: DeviceApprovalStatus | null;
  readonly currentDevice: AuthDeviceSummary | null;
  readonly pendingVerificationCode: string | null;
  readonly suggestPasskeyUpgrade: boolean;
  readonly relay: RelayProbeState;
  readonly authError: string;
  readonly clearAuthError: () => void;
  readonly probeRelay: (force?: boolean) => Promise<RelayProbeState>;
  readonly refreshSession: () => Promise<boolean>;
  readonly applyLiveSuccess: (payload: LiveAuthPayload, method: AuthMethod) => void;
  readonly startEmailSignIn: (params: {
    email: string;
    intent?: 'sign-in' | 'request-account';
    firstName?: string;
  }) => Promise<{ mode: 'otp'; challengeId: string } | { mode: 'local'; displayName: string }>;
  readonly verifyEmailCode: (challengeId: string, code: string) => Promise<LiveAuthPayload>;
  readonly signInWithPasskey: (
    email?: string,
    opts?: { readonly signal?: AbortSignal },
  ) => Promise<{
    mode: 'live' | 'local';
    pending: boolean;
  }>;
  readonly signInWithProvider: (provider: OAuthProviderId) => { redirected: boolean };
  readonly continueAsGuest: () => void;
  readonly checkDeviceApproval: () => Promise<'approved' | 'pending'>;
  readonly recoverPendingDevice: (code: string) => Promise<boolean>;
  readonly updateLocalDisplayName: (displayName: string) => void;
  /** Like `refreshSession`, but it tells an ended sign-in from no answer. */
  readonly askSignIn: () => Promise<'live' | FailedRefresh['kind']>;
  /** `beforeCleared` runs once the relay has ended the sign-in, and before this app forgets it. */
  readonly signOut: (beforeCleared?: () => Promise<void>) => Promise<boolean>;
}

const VALID_AUTH_METHODS: readonly AuthMethod[] = [
  'guest',
  'email',
  'passkey',
  'google',
  'microsoft',
  'apple',
  'github',
];

const VALID_ALERT_PRESETS: readonly AlertPresetId[] = [
  'emergencies',
  'important',
  'keep_me_posted',
];

export function defaultStoredAccount(): StoredAccount {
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

export function normalizeStoredAccount(raw: unknown): StoredAccount {
  const base = defaultStoredAccount();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Record<string, unknown>;
  const authMethod = VALID_AUTH_METHODS.includes(obj['authMethod'] as AuthMethod)
    ? (obj['authMethod'] as AuthMethod)
    : 'guest';
  const alertPreset = VALID_ALERT_PRESETS.includes(obj['alertPreset'] as AlertPresetId)
    ? (obj['alertPreset'] as AlertPresetId)
    : base.alertPreset;

  return {
    signedIn: Boolean(obj['signedIn']),
    relayConnected: Boolean(obj['relayConnected']),
    authMethod,
    displayName:
      typeof obj['displayName'] === 'string' ? obj['displayName'].trim().slice(0, 40) : '',
    email: typeof obj['email'] === 'string' ? obj['email'].trim().slice(0, 120) : '',
    syncRequested: Boolean(obj['syncRequested']),
    completedAt: typeof obj['completedAt'] === 'string' ? obj['completedAt'] : null,
    alertPreset,
  };
}

function loadStoredAccount(accountId: string | null = null): StoredAccount {
  const raw = workspaceStorage.getJson<unknown>(STORAGE_KEYS.account, null, {
    scoped: true,
    accountId,
  });
  const stored = normalizeStoredAccount(raw);
  return !accountId && stored.relayConnected ? defaultStoredAccount() : stored;
}

function saveStoredAccount(next: StoredAccount, accountId: string | null): void {
  workspaceStorage.setJson(STORAGE_KEYS.account, next, { scoped: true, accountId });
}

function markLiveAccountId(id: string | null): void {
  if (id) workspaceStorage.setItem(STORAGE_KEYS.liveAccount, id, { scoped: false });
  else workspaceStorage.removeItem(STORAGE_KEYS.liveAccount, { scoped: false });
}

async function runWithAuthLock<T>(task: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    return (await navigator.locks.request('dayflow-auth-refresh', () => task())) as T;
  }
  return task();
}

/** Signing in without a page load is a good moment to look for a new version. */
const tellSignedIn = (): void => {
  window.dispatchEvent(new Event('dayflow:signed-in'));
};

const AuthContext = createContext<AuthContextValue | null>(null);

export interface AuthProviderProps {
  readonly onSignedOut?: () => void;
  readonly children: ReactNode;
}

export function AuthProvider({ onSignedOut, children }: AuthProviderProps): JSX.Element {
  const [account, setAccount] = useState<StoredAccount>(() => loadStoredAccount(null));
  const [deviceStatus, setDeviceStatus] = useState<DeviceApprovalStatus | null>(null);
  const [currentDevice, setCurrentDevice] = useState<AuthDeviceSummary | null>(null);
  const [pendingVerificationCode, setPendingVerificationCode] = useState<string | null>(null);
  const [suggestPasskeyUpgrade, setSuggestPasskeyUpgrade] = useState(false);
  const [authError, setAuthError] = useState('');
  const [failedRefresh, setFailedRefresh] = useState<FailedRefresh | null>(null);
  const [relay, setRelay] = useState<RelayProbeState>({
    probed: false,
    reachable: false,
    providers: null,
  });

  // Memory-only bearer token — NEVER persisted to localStorage.
  const accessTokenRef = useRef<string | null>(null);
  const liveAccountIdRef = useRef<string | null>(null);
  const sessionVersionRef = useRef(0);
  const refreshInFlightRef = useRef<Promise<boolean> | null>(null);
  const failedRefreshRef = useRef<FailedRefresh['kind']>('no_answer');
  const probeInFlightRef = useRef<Promise<RelayProbeState> | null>(null);
  const relayRef = useRef(relay);
  relayRef.current = relay;

  const clearLiveState = useCallback((): void => {
    sessionVersionRef.current += 1;
    accessTokenRef.current = null;
    liveAccountIdRef.current = null;
    setDeviceStatus(null);
    setCurrentDevice(null);
    setPendingVerificationCode(null);
    setSuggestPasskeyUpgrade(false);
    workspaceStorage.selectAccount(null);
    setAccount(loadStoredAccount(null));
  }, []);

  const applyLiveSuccess = useCallback((payload: LiveAuthPayload, method: AuthMethod): void => {
    const id = payload.account?.id;
    if (!id) return;
    // The mark comes first, and never both.
    messengerNote.set(payload.startedAgain ?? payload.startAgainWait);
    accessTokenRef.current = payload.accessToken ?? null;
    liveAccountIdRef.current = id;
    const status: DeviceApprovalStatus = payload.deviceStatus ?? 'approved';
    const approved = status === 'approved';
    setDeviceStatus(status);
    setCurrentDevice(payload.device ?? null);
    setPendingVerificationCode(payload.verificationCode ?? null);
    setSuggestPasskeyUpgrade(Boolean(payload.suggestPasskeyUpgrade));

    const existing = approved ? loadStoredAccount(id) : defaultStoredAccount();
    const next = normalizeStoredAccount({
      ...existing,
      signedIn: true,
      relayConnected: true,
      authMethod: method || existing.authMethod,
      displayName: payload.account?.displayName || inferNameFromEmail(payload.account?.email ?? ''),
      email: payload.account?.email ?? '',
      syncRequested: true,
    });
    if (approved) {
      saveStoredAccount(next, id);
    }
    markLiveAccountId(id);
    workspaceStorage.selectAccount(approved ? id : null);
    setAccount(next);
    setAuthError('');
    setFailedRefresh(null);
  }, []);

  const refreshSession = useCallback(
    (firstCode = ''): Promise<boolean> => {
      if (refreshInFlightRef.current) return refreshInFlightRef.current;
      const version = sessionVersionRef.current;

      const run = async (): Promise<boolean> => {
        if (version !== sessionVersionRef.current) return false;
        try {
          const data = await authApi.refreshSession();
          if (version !== sessionVersionRef.current) return false;
          if (!data?.accessToken || !data.account?.id) {
            setFailedRefresh({ kind: 'no_answer' });
            return false;
          }
          const saved = loadStoredAccount(data.account.id);
          applyLiveSuccess(data, saved.authMethod === 'guest' ? 'email' : saved.authMethod);
          return true;
        } catch (err) {
          // A sign-out or another sign-in came first, so this says nothing about the present one.
          const isCurrent = version === sessionVersionRef.current;
          let failed: FailedRefresh = { kind: 'no_answer' };
          if (err instanceof RelayApiError && err.status === 401) {
            const accountId =
              liveAccountIdRef.current ??
              workspaceStorage.getItem(STORAGE_KEYS.liveAccount, { scoped: false });
            failed = { kind: 'ended', code: err.code, firstCode, accountId };
            markLiveAccountId(null);
            clearLiveState();
          }
          failedRefreshRef.current = failed.kind;
          if (isCurrent) setFailedRefresh(failed);
          return false;
        }
      };

      const promise = runWithAuthLock(run).finally(() => {
        refreshInFlightRef.current = null;
      });
      refreshInFlightRef.current = promise;
      return promise;
    },
    [applyLiveSuccess, clearLiveState],
  );

  const askSignIn = useCallback(async () => {
    failedRefreshRef.current = 'no_answer';
    return (await refreshSession()) ? 'live' : failedRefreshRef.current;
  }, [refreshSession]);

  const probeRelay = useCallback((force = false): Promise<RelayProbeState> => {
    if (typeof window !== 'undefined' && window.location.protocol === 'file:') {
      const offline: RelayProbeState = { probed: true, reachable: false, providers: null };
      setRelay(offline);
      return Promise.resolve(offline);
    }
    if (probeInFlightRef.current) return probeInFlightRef.current;
    if (relayRef.current.probed && !force) return Promise.resolve(relayRef.current);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    const promise = authApi
      .getProviders(controller.signal)
      .then((providers): RelayProbeState => {
        const next: RelayProbeState = {
          probed: true,
          reachable: typeof providers?.email === 'boolean',
          providers,
        };
        setRelay(next);
        return next;
      })
      .catch((): RelayProbeState => {
        const next: RelayProbeState = { probed: true, reachable: false, providers: null };
        setRelay(next);
        return next;
      })
      .finally(() => {
        clearTimeout(timer);
        probeInFlightRef.current = null;
      });
    probeInFlightRef.current = promise;
    return promise;
  }, []);

  // Configure shared RelayClient auth handlers once.
  useEffect(() => {
    relayClient.configureAuth({
      getAccessToken: () => accessTokenRef.current,
      onRefreshToken: async (firstCode) => {
        const ok = await refreshSession(firstCode);
        return ok ? accessTokenRef.current : null;
      },
      onUnauthorized: () => {
        markLiveAccountId(null);
        clearLiveState();
      },
    });
  }, [clearLiveState, refreshSession]);

  // Initial relay probe + silent cookie restore + magic-link / OAuth callback handling.
  useEffect(() => {
    let active = true;
    const search = new URLSearchParams(window.location.search);
    const hashQ = window.location.hash.indexOf('?');
    const hashParams =
      hashQ !== -1 ? new URLSearchParams(window.location.hash.slice(hashQ + 1)) : null;

    const magicToken = search.get('token') ?? hashParams?.get('token');
    const oauthResult = search.get('oauth') ?? hashParams?.get('oauth');
    const oauthReason = search.get('reason') ?? hashParams?.get('reason');

    if (magicToken || oauthResult) {
      // Scrub one-time tokens synchronously before any async call so they cannot leak
      // into error telemetry, Referer headers, or browser history.
      try {
        const cleanSearch = new URLSearchParams(window.location.search);
        cleanSearch.delete('token');
        cleanSearch.delete('oauth');
        cleanSearch.delete('reason');
        const nextSearch = cleanSearch.toString() ? `?${cleanSearch.toString()}` : '';
        const cleanHash =
          hashQ !== -1 ? window.location.hash.slice(0, hashQ) : window.location.hash;
        const normalizedHash =
          cleanHash === '#welcome' || cleanHash === '#login' || cleanHash === '#request-account'
            ? ''
            : cleanHash;
        window.history.replaceState(
          null,
          '',
          `${window.location.pathname}${nextSearch}${normalizedHash}`,
        );
      } catch {
        /* Ignore restricted history */
      }
    }

    void (async () => {
      const probed = await probeRelay();
      if (!active) return;

      if (probed.reachable && magicToken) {
        try {
          const data = await authApi.verifyMagicToken(magicToken);
          if (active) applyLiveSuccess(data, 'email');
        } catch (err) {
          if (active) {
            setAuthError(
              err instanceof Error ? err.message : 'That sign-in link expired or was already used.',
            );
          }
        }
        return;
      }

      if (oauthResult === 'error') {
        setAuthError(
          oauthReason === 'cancelled'
            ? 'Sign-in was cancelled before finishing.'
            : 'Could not complete provider sign-in. Try again or use email.',
        );
        return;
      }

      if (probed.reachable && (oauthResult === 'ok' || oauthResult === 'pending')) {
        const restored = await refreshSession();
        if (!active) return;
        if (!restored) {
          setAuthError('Could not restore sign-in session from cookie. Please try again.');
          return;
        }
        if (oauthResult === 'pending') {
          const status = await authApi.getDeviceStatus().catch(() => null);
          if (active && status?.verificationCode) {
            setPendingVerificationCode(status.verificationCode);
          }
        }
        return;
      }

      const persistedLiveId = workspaceStorage.getItem(STORAGE_KEYS.liveAccount, { scoped: false });
      if (persistedLiveId) {
        // Also after a probe without an answer: it waits two seconds only, and a slow connection
        // must not look like a sign-out. A renewal without an answer changes nothing.
        const restored = await refreshSession();
        if (active && restored && !probed.reachable) void probeRelay(true);
      }
    })();

    return () => {
      active = false;
    };
  }, [applyLiveSuccess, probeRelay, refreshSession]);

  // Cross-tab sign-out sync on `df_alpha_live_account`.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onStorage = (event: StorageEvent): void => {
      if (
        event.key !== STORAGE_KEYS.liveAccount ||
        !liveAccountIdRef.current ||
        event.newValue === liveAccountIdRef.current
      ) {
        return;
      }
      clearLiveState();
      setFailedRefresh(null);
      if (!event.newValue) onSignedOut?.();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [clearLiveState, onSignedOut]);

  const checkDeviceApproval = useCallback(async (): Promise<'approved' | 'pending'> => {
    if (!accessTokenRef.current) return 'pending';
    const status = await authApi.getDeviceStatus();
    if (status.verificationCode) {
      setPendingVerificationCode(status.verificationCode);
    }
    if (status.deviceStatus === 'approved') {
      await refreshSession();
      return 'approved';
    }
    return 'pending';
  }, [refreshSession]);

  // Poll pending device approval every 4s while waiting.
  useEffect(() => {
    if (deviceStatus !== 'pending_approval') return;
    const timer = setInterval(() => {
      void checkDeviceApproval().catch(() => {});
    }, 4000);
    return () => clearInterval(timer);
  }, [deviceStatus, checkDeviceApproval]);

  const startEmailSignIn = useCallback(
    async (params: {
      email: string;
      intent?: 'sign-in' | 'request-account';
      firstName?: string;
    }): Promise<{ mode: 'otp'; challengeId: string } | { mode: 'local'; displayName: string }> => {
      setAuthError('');
      const probed = relayRef.current.probed ? relayRef.current : await probeRelay();
      if (probed.reachable) {
        const res = await authApi.startEmailAuth(params);
        return { mode: 'otp', challengeId: res.challengeId };
      }

      const displayName =
        params.firstName?.trim() || account.displayName || inferNameFromEmail(params.email);
      const next = normalizeStoredAccount({
        ...account,
        signedIn: true,
        relayConnected: false,
        authMethod: 'email',
        displayName,
        email: params.email,
        syncRequested: true,
        completedAt: account.completedAt ?? new Date().toISOString(),
      });
      saveStoredAccount(next, null);
      setAccount(next);
      return { mode: 'local', displayName };
    },
    [account, probeRelay],
  );

  const verifyEmailCode = useCallback(
    async (challengeId: string, code: string): Promise<LiveAuthPayload> => {
      setAuthError('');
      const data = await authApi.verifyEmailCode(challengeId, code);
      applyLiveSuccess(data, 'email');
      tellSignedIn();
      return data;
    },
    [applyLiveSuccess],
  );

  const signInWithPasskey = useCallback(
    async (
      email?: string,
      opts?: { readonly signal?: AbortSignal },
    ): Promise<{ mode: 'live' | 'local'; pending: boolean }> => {
      setAuthError('');
      const probed = relayRef.current.probed ? relayRef.current : await probeRelay();
      if (!probed.reachable) {
        const displayName = account.displayName || (email ? inferNameFromEmail(email) : 'Guest');
        const next = normalizeStoredAccount({
          ...account,
          signedIn: true,
          relayConnected: false,
          authMethod: 'passkey',
          displayName,
          email: email ?? account.email,
          syncRequested: true,
          completedAt: account.completedAt ?? new Date().toISOString(),
        });
        saveStoredAccount(next, null);
        setAccount(next);
        return { mode: 'local', pending: false };
      }

      const payload = await runBrowserPasskeyLogin(authApi, email, opts);
      applyLiveSuccess(payload, 'passkey');
      tellSignedIn();
      return { mode: 'live', pending: payload.deviceStatus === 'pending_approval' };
    },
    [account, applyLiveSuccess, probeRelay],
  );

  const signInWithProvider = useCallback(
    (provider: OAuthProviderId): { redirected: boolean } => {
      setAuthError('');
      if (relayRef.current.reachable) {
        window.location.assign(`/v1/auth/oauth/${encodeURIComponent(provider)}/start`);
        return { redirected: true };
      }
      const next = normalizeStoredAccount({
        ...account,
        signedIn: true,
        relayConnected: false,
        authMethod: provider,
        displayName: account.displayName || 'Guest',
        syncRequested: true,
        completedAt: account.completedAt ?? new Date().toISOString(),
      });
      saveStoredAccount(next, null);
      setAccount(next);
      return { redirected: false };
    },
    [account],
  );

  const continueAsGuest = useCallback((): void => {
    setAuthError('');
    const next = normalizeStoredAccount({
      ...account,
      signedIn: false,
      relayConnected: false,
      authMethod: 'guest',
      syncRequested: false,
    });
    setAccount(next);
  }, [account]);

  const recoverPendingDevice = useCallback(
    async (code: string): Promise<boolean> => {
      await authApi.recoverDevice(code);
      return refreshSession();
    },
    [refreshSession],
  );

  const updateLocalDisplayName = useCallback((displayName: string): void => {
    setAccount((prev) => {
      const next = normalizeStoredAccount({ ...prev, displayName });
      saveStoredAccount(next, liveAccountIdRef.current);
      return next;
    });
  }, []);

  const signOut = useCallback(
    async (beforeCleared?: () => Promise<void>): Promise<boolean> => {
      if (liveAccountIdRef.current || accessTokenRef.current) {
        try {
          await runWithAuthLock(() => authApi.logout());
        } catch {
          return false;
        }
        await beforeCleared?.();
        markLiveAccountId(null);
      } else {
        workspaceStorage.removeItem(STORAGE_KEYS.account, { scoped: false });
      }
      clearLiveState();
      setFailedRefresh(null);
      onSignedOut?.();
      return true;
    },
    [clearLiveState, onSignedOut],
  );

  const hasLiveSession = Boolean(accessTokenRef.current && deviceStatus === 'approved');

  const value = useMemo<AuthContextValue>(
    () => ({
      account,
      hasLiveSession,
      accountId: liveAccountIdRef.current,
      failedRefresh,
      getAccessToken: () => accessTokenRef.current,
      deviceStatus,
      currentDevice,
      pendingVerificationCode,
      suggestPasskeyUpgrade,
      relay,
      authError,
      clearAuthError: () => setAuthError(''),
      probeRelay,
      refreshSession,
      askSignIn,
      applyLiveSuccess,
      startEmailSignIn,
      verifyEmailCode,
      signInWithPasskey,
      signInWithProvider,
      continueAsGuest,
      checkDeviceApproval,
      recoverPendingDevice,
      updateLocalDisplayName,
      signOut,
    }),
    [
      account,
      hasLiveSession,
      failedRefresh,
      deviceStatus,
      currentDevice,
      pendingVerificationCode,
      suggestPasskeyUpgrade,
      relay,
      authError,
      probeRelay,
      refreshSession,
      askSignIn,
      applyLiveSuccess,
      startEmailSignIn,
      verifyEmailCode,
      signInWithPasskey,
      signInWithProvider,
      continueAsGuest,
      checkDeviceApproval,
      recoverPendingDevice,
      updateLocalDisplayName,
      signOut,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth() must be used inside <AuthProvider>.');
  }
  return ctx;
}
