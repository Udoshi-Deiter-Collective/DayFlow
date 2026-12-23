import { type RelayClient, relayClient } from './relayClient';

export type AuthMethod =
  'guest' | 'email' | 'passkey' | 'google' | 'microsoft' | 'apple' | 'github';

export type OAuthProviderId = 'google' | 'microsoft' | 'apple' | 'github';
export type DeviceApprovalStatus = 'approved' | 'pending_approval';

export interface AuthProvidersResponse {
  readonly email: boolean;
  readonly passkey?: boolean;
  readonly oauth?: Partial<Record<OAuthProviderId, boolean>>;
}

export interface AuthAccountSummary {
  readonly id: string;
  readonly email: string;
  readonly displayName?: string;
  readonly emailVerified?: boolean;
  readonly role?: string;
  readonly deletionScheduledFor?: string | null;
}

export interface AuthDeviceSummary {
  readonly id: string;
  readonly label: string;
  readonly platform?: string;
  readonly approvalStatus?: 'approved' | 'pending';
  readonly isCurrent?: boolean;
  readonly lastSeenAt?: string;
}

export interface LiveAuthPayload {
  readonly accessToken?: string;
  readonly account?: AuthAccountSummary;
  readonly device?: AuthDeviceSummary;
  readonly deviceStatus?: DeviceApprovalStatus;
  readonly verificationCode?: string;
  readonly suggestPasskeyUpgrade?: boolean;
}

export interface EmailStartResponse {
  readonly challengeId: string;
}

export interface DeviceStatusResponse {
  readonly deviceStatus: DeviceApprovalStatus;
  readonly verificationCode?: string;
}

export interface PasskeySummary {
  readonly id: string;
  readonly label: string;
  readonly backedUp?: boolean;
  readonly createdAt: string;
}

export interface LinkedIdentitySummary {
  readonly provider: string;
  readonly providerEmail?: string | null;
}

export interface AccountProfileResponse {
  readonly account: AuthAccountSummary & {
    readonly displayName: string;
    readonly emailVerified: boolean;
  };
  readonly identities: readonly LinkedIdentitySummary[];
  readonly passkeys: readonly PasskeySummary[];
  readonly totpEnabled: boolean;
  readonly totpRecoveryCodesRemaining: number;
}

export interface TotpEnrollmentResponse {
  readonly secret: string;
  readonly otpauthUri?: string;
  readonly recoveryCodes: readonly string[];
}

export interface AuditEventSummary {
  readonly id?: string;
  readonly eventType: string;
  readonly createdAt: string;
}

export interface PrivacyManifestResponse {
  readonly localFirstGuarantee: string;
  readonly storedWhenSignedIn?: readonly {
    readonly category: string;
    readonly what: string;
    readonly why: string;
  }[];
  readonly neverStored?: readonly string[];
}

interface SerializedCredentialDescriptor {
  readonly id: string;
  readonly type: PublicKeyCredentialType;
  readonly transports?: AuthenticatorTransport[];
}

interface PasskeyLoginOptionsResponse {
  readonly challengeId: string;
  readonly options: Omit<PublicKeyCredentialRequestOptions, 'challenge' | 'allowCredentials'> & {
    readonly challenge: string;
    readonly allowCredentials?: readonly SerializedCredentialDescriptor[];
  };
}

interface PasskeyRegisterOptionsResponse {
  readonly options: Omit<
    PublicKeyCredentialCreationOptions,
    'challenge' | 'user' | 'excludeCredentials'
  > & {
    readonly challenge: string;
    readonly user: Omit<PublicKeyCredentialUserEntity, 'id'> & { readonly id: string };
    readonly excludeCredentials?: readonly SerializedCredentialDescriptor[];
  };
}

export const AUDIT_LABELS: Record<string, string> = {
  'login.email': 'Signed in with email code or link',
  'login.passkey': 'Signed in with passkey',
  'login.oauth': 'Signed in with federated account',
  'session.logout': 'Signed out',
  'session.reuse_detected': 'Security alert: replayed session token revoked',
  'passkey.added': 'Added a new passkey',
  'passkey.removed': 'Removed a passkey',
  'passkey.counter_anomaly': 'Blocked suspicious passkey sign-in',
  'totp.enrollment_started': 'Started authenticator app setup',
  'totp.enabled': 'Enabled authenticator app (TOTP)',
  'totp.disabled': 'Disabled authenticator app',
  'device.pending_approval': 'New device requested approval',
  'device.approved': 'Approved a new device',
  'device.recovery_approved': 'Approved device via recovery factor',
  'device.revoked': 'Revoked a device',
  'account.updated': 'Updated profile settings',
  'account.exported': 'Exported account data (.json)',
  'account.deletion_requested': 'Scheduled account deletion (30-day grace)',
  'account.deletion_cancelled': 'Cancelled scheduled account deletion',
  'preferences.updated': 'Synced board preferences',
  'sync.started': 'Turned on encrypted sync',
  'sync.replaced': 'Changed the sync passphrase',
  'sync.deleted': 'Deleted the synced copy',
};

/** Decode base64url string into Uint8Array for WebAuthn challenges and credential IDs. */
export function b64UrlToBytes(input: string): Uint8Array<ArrayBuffer> {
  const normalized = String(input).replaceAll('-', '+').replaceAll('_', '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  const binary = atob(normalized + pad);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/** Encode ArrayBuffer / Uint8Array into unpadded base64url string for WebAuthn responses. */
export function bytesToB64Url(input: ArrayBuffer | Uint8Array): string {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

export function inferNameFromEmail(email: string): string {
  const local = String(email || '')
    .split('@')[0]
    ?.replace(/[._-]+/g, ' ')
    .trim();
  if (!local) return 'Member';
  return local.charAt(0).toUpperCase() + local.slice(1, 24);
}

export function methodLabel(method: AuthMethod, live = false): string {
  const suffix = live ? '' : ' (local preview)';
  switch (method) {
    case 'email':
      return `Email${suffix}`;
    case 'passkey':
      return `Passkey${suffix}`;
    case 'google':
      return `Google${suffix}`;
    case 'microsoft':
      return `Microsoft${suffix}`;
    case 'apple':
      return `Apple${suffix}`;
    case 'github':
      return `GitHub${suffix}`;
    default:
      return 'Local only (no account)';
  }
}

export interface AuthApi {
  getProviders(signal?: AbortSignal): Promise<AuthProvidersResponse>;
  refreshSession(): Promise<LiveAuthPayload>;
  logout(): Promise<void>;
  startEmailAuth(params: {
    email: string;
    intent?: 'sign-in' | 'request-account';
    firstName?: string;
  }): Promise<EmailStartResponse>;
  verifyEmailCode(challengeId: string, code: string): Promise<LiveAuthPayload>;
  verifyMagicToken(token: string): Promise<LiveAuthPayload>;
  getPasskeyLoginOptions(email?: string): Promise<PasskeyLoginOptionsResponse>;
  verifyPasskeyLogin(
    challengeId: string,
    response: Record<string, unknown>,
  ): Promise<LiveAuthPayload>;
  getPasskeyRegisterOptions(): Promise<PasskeyRegisterOptionsResponse>;
  verifyPasskeyRegister(response: Record<string, unknown>): Promise<{ ok?: boolean }>;
  deletePasskey(id: string): Promise<void>;
  getAccountProfile(): Promise<AccountProfileResponse>;
  updateDisplayName(displayName: string): Promise<void>;
  exportAccountData(): Promise<unknown>;
  scheduleAccountDeletion(): Promise<void>;
  cancelAccountDeletion(): Promise<void>;
  getAccountAudit(): Promise<{ events: readonly AuditEventSummary[] }>;
  enrollTotp(): Promise<TotpEnrollmentResponse>;
  verifyTotp(code: string): Promise<void>;
  disableTotp(code: string): Promise<void>;
  listDevices(): Promise<{ devices: readonly AuthDeviceSummary[] }>;
  getDeviceStatus(): Promise<DeviceStatusResponse>;
  approveDevice(deviceId: string, verificationCode: string): Promise<void>;
  recoverDevice(code: string): Promise<void>;
  revokeDevice(deviceId: string): Promise<void>;
  getPrivacyManifest(signal?: AbortSignal): Promise<PrivacyManifestResponse>;
}

export function createAuthApi(client: RelayClient = relayClient): AuthApi {
  return {
    getProviders: (signal) =>
      client.get<AuthProvidersResponse>('/v1/auth/providers', {
        skipAuthRefresh: true,
        ...(signal ? { signal } : {}),
      }),
    refreshSession: () =>
      client.post<LiveAuthPayload>('/v1/auth/refresh', undefined, { skipAuthRefresh: true }),
    logout: () => client.post<void>('/v1/auth/logout', undefined, { skipAuthRefresh: true }),
    startEmailAuth: ({ email, intent, firstName }) => {
      const body: Record<string, string> = { email };
      if (intent) body['intent'] = intent;
      if (firstName?.trim()) body['firstName'] = firstName.trim();
      return client.post<EmailStartResponse>('/v1/auth/email/start', body, {
        skipAuthRefresh: true,
      });
    },
    verifyEmailCode: (challengeId, code) =>
      client.post<LiveAuthPayload>(
        '/v1/auth/email/verify',
        { challengeId, code },
        { skipAuthRefresh: true },
      ),
    verifyMagicToken: (token) =>
      client.post<LiveAuthPayload>('/v1/auth/email/verify', { token }, { skipAuthRefresh: true }),
    getPasskeyLoginOptions: (email) =>
      client.post<PasskeyLoginOptionsResponse>(
        '/v1/auth/passkey/login/options',
        email ? { email } : {},
        { skipAuthRefresh: true },
      ),
    verifyPasskeyLogin: (challengeId, response) =>
      client.post<LiveAuthPayload>(
        '/v1/auth/passkey/login/verify',
        { challengeId, response },
        { skipAuthRefresh: true },
      ),
    getPasskeyRegisterOptions: () =>
      client.post<PasskeyRegisterOptionsResponse>('/v1/auth/passkey/register/options'),
    verifyPasskeyRegister: (response) =>
      client.post<{ ok?: boolean }>('/v1/auth/passkey/register/verify', { response }),
    deletePasskey: (id) => client.delete<void>(`/v1/auth/passkeys/${encodeURIComponent(id)}`),
    getAccountProfile: () => client.get<AccountProfileResponse>('/v1/account'),
    updateDisplayName: (displayName) => client.patch<void>('/v1/account', { displayName }),
    exportAccountData: () => client.post<unknown>('/v1/account/export'),
    scheduleAccountDeletion: () => client.delete<void>('/v1/account'),
    cancelAccountDeletion: () => client.post<void>('/v1/account/delete/cancel'),
    getAccountAudit: () =>
      client.get<{ events: readonly AuditEventSummary[] }>('/v1/account/audit'),
    enrollTotp: () => client.post<TotpEnrollmentResponse>('/v1/auth/totp/enroll'),
    verifyTotp: (code) => client.post<void>('/v1/auth/totp/verify', { code }),
    disableTotp: (code) => client.delete<void>('/v1/auth/totp', { code }),
    listDevices: () => client.get<{ devices: readonly AuthDeviceSummary[] }>('/v1/devices'),
    getDeviceStatus: () => client.get<DeviceStatusResponse>('/v1/devices/status'),
    approveDevice: (deviceId, verificationCode) =>
      client.post<void>('/v1/devices/approve', { deviceId, verificationCode }),
    recoverDevice: (code) => client.post<void>('/v1/devices/recover', { code }),
    revokeDevice: (deviceId) => client.delete<void>(`/v1/devices/${encodeURIComponent(deviceId)}`),
    getPrivacyManifest: (signal) =>
      client.get<PrivacyManifestResponse>('/v1/privacy/manifest', {
        skipAuthRefresh: true,
        ...(signal ? { signal } : {}),
      }),
  };
}

export const authApi = createAuthApi();

const PASSKEY_TIMEOUT_MS = 65_000;

interface PublicKeyCredentialJsonParsers {
  parseRequestOptionsFromJSON?: (options: unknown) => PublicKeyCredentialRequestOptions;
  parseCreationOptionsFromJSON?: (options: unknown) => PublicKeyCredentialCreationOptions;
}

function sanitizeDescriptors(
  list: readonly SerializedCredentialDescriptor[] | undefined,
): SerializedCredentialDescriptor[] | undefined {
  if (!Array.isArray(list)) return undefined;
  return list.map((cred) => {
    const transports = Array.isArray(cred.transports) ? cred.transports.filter(Boolean) : [];
    return {
      id: cred.id,
      type: cred.type,
      ...(transports.length > 0 ? { transports } : {}),
    };
  });
}

function toPublicKeyRequestOptions(
  options: PasskeyLoginOptionsResponse['options'],
): PublicKeyCredentialRequestOptions {
  const sanitizedAllow = sanitizeDescriptors(options.allowCredentials);
  const parser = (window.PublicKeyCredential as unknown as PublicKeyCredentialJsonParsers)
    .parseRequestOptionsFromJSON;
  if (typeof parser === 'function') {
    const jsonPayload = {
      ...options,
      ...(sanitizedAllow ? { allowCredentials: sanitizedAllow } : {}),
    };
    if (!sanitizedAllow) delete (jsonPayload as { allowCredentials?: unknown }).allowCredentials;
    return parser(jsonPayload);
  }

  const { challenge, allowCredentials: _ignored, ...restOptions } = options;
  return {
    ...restOptions,
    challenge: b64UrlToBytes(challenge),
    ...(sanitizedAllow
      ? {
          allowCredentials: sanitizedAllow.map(
            (cred): PublicKeyCredentialDescriptor => ({
              type: cred.type,
              id: b64UrlToBytes(cred.id),
              ...(cred.transports && cred.transports.length > 0
                ? { transports: cred.transports }
                : {}),
            }),
          ),
        }
      : {}),
  };
}

function toPublicKeyCreationOptions(
  options: PasskeyRegisterOptionsResponse['options'],
): PublicKeyCredentialCreationOptions {
  const sanitizedExclude = sanitizeDescriptors(options.excludeCredentials);
  const parser = (window.PublicKeyCredential as unknown as PublicKeyCredentialJsonParsers)
    .parseCreationOptionsFromJSON;
  if (typeof parser === 'function') {
    const jsonPayload = {
      ...options,
      ...(sanitizedExclude ? { excludeCredentials: sanitizedExclude } : {}),
    };
    if (!sanitizedExclude)
      delete (jsonPayload as { excludeCredentials?: unknown }).excludeCredentials;
    return parser(jsonPayload);
  }

  const { challenge, user, excludeCredentials: _ignored, ...restOptions } = options;
  return {
    ...restOptions,
    challenge: b64UrlToBytes(challenge),
    user: { ...user, id: b64UrlToBytes(user.id) },
    ...(sanitizedExclude
      ? {
          excludeCredentials: sanitizedExclude.map(
            (cred): PublicKeyCredentialDescriptor => ({
              type: cred.type,
              id: b64UrlToBytes(cred.id),
              ...(cred.transports && cred.transports.length > 0
                ? { transports: cred.transports }
                : {}),
            }),
          ),
        }
      : {}),
  };
}

function createWebAuthnAbortScope(externalSignal?: AbortSignal): {
  readonly signal: AbortSignal;
  readonly cleanup: () => void;
} {
  const controller = new AbortController();
  const onExternalAbort = (): void => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), PASSKEY_TIMEOUT_MS);
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    },
  };
}

function formatWebAuthnError(err: unknown, mode: 'login' | 'register'): Error {
  const name = err instanceof Error ? err.name : '';
  if (name === 'AbortError') {
    return new Error(
      mode === 'login'
        ? 'Passkey prompt was cancelled or timed out. Try again or use email sign-in.'
        : 'Passkey creation was cancelled or timed out.',
    );
  }
  if (name === 'SecurityError') {
    return new Error(
      'Passkey prompt was blocked for this origin. Make sure you are on the canonical HTTPS address.',
    );
  }
  if (name === 'InvalidStateError') {
    return new Error(
      mode === 'register'
        ? 'A passkey for this account is already registered on this authenticator.'
        : 'This authenticator could not complete passkey verification.',
    );
  }
  if (name === 'NotAllowedError') {
    return new Error(
      mode === 'login'
        ? 'Passkey prompt was cancelled or no matching passkey was found on this device.'
        : 'Passkey creation was cancelled or declined.',
    );
  }
  if (err instanceof Error && err.message) {
    return new Error(
      mode === 'login'
        ? `Passkey prompt failed (${name || 'Error'}): ${err.message}`
        : `Passkey creation failed (${name || 'Error'}): ${err.message}`,
    );
  }
  return new Error(
    mode === 'login' ? 'Passkey prompt was cancelled.' : 'Passkey creation cancelled.',
  );
}

/** Browser WebAuthn assertion helper preserving Alpha's exact serialization format. */
export async function runBrowserPasskeyLogin(
  api: AuthApi = authApi,
  email?: string,
  opts?: { readonly signal?: AbortSignal },
): Promise<LiveAuthPayload> {
  if (
    typeof window === 'undefined' ||
    typeof window.PublicKeyCredential === 'undefined' ||
    !navigator.credentials?.get
  ) {
    throw new Error('This browser does not support WebAuthn passkeys. Use email sign-in instead.');
  }

  const { challengeId, options } = await api.getPasskeyLoginOptions(email);
  if (opts?.signal?.aborted) {
    throw new Error('Passkey prompt was cancelled.');
  }

  const publicKey = toPublicKeyRequestOptions(options);
  const abortScope = createWebAuthnAbortScope(opts?.signal);

  let credential: Credential | null;
  try {
    credential = await navigator.credentials.get({ publicKey, signal: abortScope.signal });
  } catch (err) {
    throw formatWebAuthnError(err, 'login');
  } finally {
    abortScope.cleanup();
  }
  if (credential?.type !== 'public-key') {
    throw new Error('Passkey prompt was cancelled.');
  }

  const assertion = credential as PublicKeyCredential;
  const response = assertion.response as AuthenticatorAssertionResponse;
  const serialized: Record<string, unknown> = {
    id: assertion.id,
    rawId: bytesToB64Url(assertion.rawId),
    type: assertion.type,
    response: {
      clientDataJSON: bytesToB64Url(response.clientDataJSON),
      authenticatorData: bytesToB64Url(response.authenticatorData),
      signature: bytesToB64Url(response.signature),
      ...(response.userHandle ? { userHandle: bytesToB64Url(response.userHandle) } : {}),
    },
    clientExtensionResults: assertion.getClientExtensionResults?.() ?? {},
  };

  return api.verifyPasskeyLogin(challengeId, serialized);
}

/** Browser WebAuthn registration helper preserving Alpha's exact serialization format. */
export async function runBrowserPasskeyRegister(
  api: AuthApi = authApi,
  opts?: { readonly signal?: AbortSignal },
): Promise<void> {
  if (
    typeof window === 'undefined' ||
    typeof window.PublicKeyCredential === 'undefined' ||
    !navigator.credentials?.create
  ) {
    throw new Error('This browser does not support WebAuthn passkeys.');
  }

  const { options } = await api.getPasskeyRegisterOptions();
  if (opts?.signal?.aborted) {
    throw new Error('Passkey creation cancelled.');
  }

  const publicKey = toPublicKeyCreationOptions(options);
  const abortScope = createWebAuthnAbortScope(opts?.signal);

  let credential: Credential | null;
  try {
    credential = await navigator.credentials.create({ publicKey, signal: abortScope.signal });
  } catch (err) {
    throw formatWebAuthnError(err, 'register');
  } finally {
    abortScope.cleanup();
  }
  if (credential?.type !== 'public-key') {
    throw new Error('Passkey creation cancelled.');
  }

  const created = credential as PublicKeyCredential;
  const response = created.response as AuthenticatorAttestationResponse;
  const serialized: Record<string, unknown> = {
    id: created.id,
    rawId: bytesToB64Url(created.rawId),
    type: created.type,
    response: {
      clientDataJSON: bytesToB64Url(response.clientDataJSON),
      attestationObject: bytesToB64Url(response.attestationObject),
      ...(typeof response.getTransports === 'function'
        ? { transports: response.getTransports() }
        : {}),
    },
    clientExtensionResults: created.getClientExtensionResults?.() ?? {},
  };

  await api.verifyPasskeyRegister(serialized);
}
