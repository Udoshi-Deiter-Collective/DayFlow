import type { OAuthProviderConfig, RelayConfig } from '../config.js';
import { decryptSecret, encryptSecret } from '../crypto/envelope.js';
import type { AdminRepository } from '../db/admin-repository.js';

export type AdminOAuthProviderId =
  'google' | 'microsoft' | 'slack' | 'github' | 'dropbox' | 'spotify';

export const ADMIN_OAUTH_PROVIDERS: readonly AdminOAuthProviderId[] = [
  'google',
  'microsoft',
  'slack',
  'github',
  'dropbox',
  'spotify',
];

const SETTINGS_KEY = 'oauth_credentials';
const AAD_SUBJECT = 'system:oauth';

interface StoredEncryptedProvider {
  readonly clientId: string;
  readonly secretEnvelope: string; // base64 AES-256-GCM envelope
  readonly tenant?: string; // microsoft only
  readonly updatedAt: string;
  readonly updatedBy: string;
}

type StoredOAuthMap = Partial<Record<AdminOAuthProviderId, StoredEncryptedProvider>>;

export interface AdminOAuthProviderSummary {
  readonly id: AdminOAuthProviderId;
  readonly name: string;
  readonly category: string;
  readonly scopesHint: string;
  readonly configured: boolean;
  readonly source: 'admin' | 'env' | 'none';
  readonly envConfigured: boolean;
  readonly adminConfigured: boolean;
  readonly clientId: string | null;
  readonly tenant: string | null;
  readonly hasSecret: boolean;
  readonly updatedAt: string | null;
  readonly updatedBy: string | null;
  readonly connectedAccounts: number;
  readonly hubCallbackUri: string;
  readonly authCallbackUri: string | null;
  readonly consoleUrl: string;
  readonly consoleLabel: string;
}

export interface SaveOAuthProviderInput {
  readonly clientId: string;
  readonly clientSecret?: string;
  readonly tenant?: string;
}

type MutableOAuthConfig = {
  -readonly [K in keyof OAuthProviderConfig]: OAuthProviderConfig[K];
};

const PROVIDER_META: Record<
  AdminOAuthProviderId,
  {
    readonly name: string;
    readonly category: string;
    readonly scopesHint: string;
    readonly integrationKey: string;
    readonly hasAuthSignIn: boolean;
    readonly consoleLabel: string;
    readonly consoleUrl: string;
  }
> = {
  google: {
    name: 'Google Workspace',
    category: 'Gmail · Calendar · Drive · Classroom · Sign-In',
    scopesHint:
      'Enable Gmail, Google Calendar, Google Drive, and Google Classroom APIs in your Google Cloud project.',
    integrationKey: 'google_workspace',
    hasAuthSignIn: true,
    consoleLabel: 'Google Cloud Console',
    consoleUrl: 'https://console.cloud.google.com/apis/credentials',
  },
  microsoft: {
    name: 'Microsoft 365',
    category: 'Outlook · Calendar · OneDrive · Teams · Sign-In',
    scopesHint:
      'Add delegated Microsoft Graph permissions: User.Read, Mail.ReadWrite, Mail.Send, Calendars.ReadWrite, Files.Read, Chat.Read, offline_access.',
    integrationKey: 'microsoft_365',
    hasAuthSignIn: true,
    consoleLabel: 'Microsoft Entra ID',
    consoleUrl:
      'https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade',
  },
  slack: {
    name: 'Slack',
    category: 'Direct Mentions & Saved Item Triage',
    scopesHint:
      'Add User Token Scopes: channels:read, im:read, search:read, stars:read under OAuth & Permissions.',
    integrationKey: 'slack',
    hasAuthSignIn: false,
    consoleLabel: 'Slack API Apps',
    consoleUrl: 'https://api.slack.com/apps',
  },
  github: {
    name: 'GitHub',
    category: 'PR Reviews · Issues · Notifications · Sign-In',
    scopesHint:
      'Create a GitHub OAuth App; DayFlow requests read:user, notifications, and optional repo scope.',
    integrationKey: 'github_workspace',
    hasAuthSignIn: true,
    consoleLabel: 'GitHub OAuth Apps',
    consoleUrl: 'https://github.com/settings/developers',
  },
  dropbox: {
    name: 'Dropbox',
    category: 'Recent Files',
    scopesHint:
      'Create a scoped app with Full Dropbox access and tick account_info.read and files.metadata.read under Permissions. The App key is the Client ID and the App secret is the Client Secret.',
    integrationKey: 'dropbox',
    hasAuthSignIn: false,
    consoleLabel: 'Dropbox App Console',
    consoleUrl: 'https://www.dropbox.com/developers/apps',
  },
  spotify: {
    name: 'Spotify',
    category: 'Now Playing · Playback Control · Playlists · Queue',
    scopesHint:
      'Create a Web API app in the Spotify Developer Dashboard and add the exact Redirect URI (Spotify requires http://127.0.0.1 for local dev, not localhost, or HTTPS in production). Development Mode allows up to 5 allowlisted Premium users.',
    integrationKey: 'spotify',
    hasAuthSignIn: false,
    consoleLabel: 'Spotify Developer Dashboard',
    consoleUrl: 'https://developer.spotify.com/dashboard',
  },
};

function encryptProviderSecret(
  masterKey: Buffer,
  provider: AdminOAuthProviderId,
  plaintext: string,
): string {
  const envelope = encryptSecret(
    masterKey,
    Buffer.from(plaintext, 'utf8'),
    AAD_SUBJECT,
    `oauth-secret:${provider}`,
  );
  return envelope.toString('base64');
}

function decryptProviderSecret(
  masterKey: Buffer,
  provider: AdminOAuthProviderId,
  envelopeB64: string,
): string | null {
  try {
    const buf = Buffer.from(envelopeB64, 'base64');
    return decryptSecret(masterKey, buf, AAD_SUBJECT, `oauth-secret:${provider}`).toString('utf8');
  } catch {
    return null;
  }
}

function parseStoredMap(raw: unknown): StoredOAuthMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const src = raw as Record<string, unknown>;
  const out: StoredOAuthMap = {};
  for (const id of ADMIN_OAUTH_PROVIDERS) {
    const item = src[id];
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj['clientId'] !== 'string' || typeof obj['secretEnvelope'] !== 'string') continue;
    out[id] = {
      clientId: obj['clientId'],
      secretEnvelope: obj['secretEnvelope'],
      ...(typeof obj['tenant'] === 'string' && obj['tenant'].trim()
        ? { tenant: obj['tenant'].trim() }
        : {}),
      updatedAt: typeof obj['updatedAt'] === 'string' ? obj['updatedAt'] : new Date().toISOString(),
      updatedBy: typeof obj['updatedBy'] === 'string' ? obj['updatedBy'] : 'admin',
    };
  }
  return out;
}

export interface OAuthCredentialManager {
  hydrate(): Promise<void>;
  listProviders(
    connectedCounts: Readonly<Record<string, number>>,
  ): Promise<readonly AdminOAuthProviderSummary[]>;
  saveProvider(
    provider: AdminOAuthProviderId,
    input: SaveOAuthProviderInput,
    updatedBy: string,
  ): Promise<{ updatedSecret: boolean }>;
  clearProvider(provider: AdminOAuthProviderId, updatedBy: string): Promise<boolean>;
}

/**
 * Manages AES-256-GCM encrypted OAuth client credentials in `system_settings`
 * and applies them live to the server's runtime `config.oauth` object with zero restart.
 */
export function createOAuthCredentialManager(opts: {
  readonly config: RelayConfig;
  readonly baseEnvOAuth: OAuthProviderConfig;
  readonly adminRepo: AdminRepository;
}): OAuthCredentialManager {
  const { config, baseEnvOAuth, adminRepo } = opts;
  const targetOAuth = config.oauth as MutableOAuthConfig;
  let storedCache: StoredOAuthMap = {};

  function applyOne(
    provider: AdminOAuthProviderId,
    entry: StoredEncryptedProvider | undefined,
  ): void {
    if (entry) {
      const secret = decryptProviderSecret(config.masterKey, provider, entry.secretEnvelope);
      if (secret && entry.clientId.trim()) {
        if (provider === 'microsoft') {
          targetOAuth.microsoft = {
            clientId: entry.clientId.trim(),
            clientSecret: secret,
            tenant: entry.tenant?.trim() || 'common',
          };
        } else if (provider === 'google') {
          targetOAuth.google = { clientId: entry.clientId.trim(), clientSecret: secret };
        } else if (provider === 'slack') {
          targetOAuth.slack = { clientId: entry.clientId.trim(), clientSecret: secret };
        } else if (provider === 'dropbox') {
          targetOAuth.dropbox = { clientId: entry.clientId.trim(), clientSecret: secret };
        } else if (provider === 'spotify') {
          targetOAuth.spotify = { clientId: entry.clientId.trim(), clientSecret: secret };
        } else {
          targetOAuth.github = { clientId: entry.clientId.trim(), clientSecret: secret };
        }
        return;
      }
    }

    // Fall back to static .env configuration if no valid admin override exists.
    if (provider === 'microsoft') {
      targetOAuth.microsoft = baseEnvOAuth.microsoft ? { ...baseEnvOAuth.microsoft } : null;
    } else if (provider === 'google') {
      targetOAuth.google = baseEnvOAuth.google ? { ...baseEnvOAuth.google } : null;
    } else if (provider === 'slack') {
      targetOAuth.slack = baseEnvOAuth.slack ? { ...baseEnvOAuth.slack } : null;
    } else if (provider === 'dropbox') {
      targetOAuth.dropbox = baseEnvOAuth.dropbox ? { ...baseEnvOAuth.dropbox } : null;
    } else if (provider === 'spotify') {
      targetOAuth.spotify = baseEnvOAuth.spotify ? { ...baseEnvOAuth.spotify } : null;
    } else {
      targetOAuth.github = baseEnvOAuth.github ? { ...baseEnvOAuth.github } : null;
    }
  }

  async function loadMap(): Promise<StoredOAuthMap> {
    const raw = await adminRepo.getRawSystemSetting(SETTINGS_KEY);
    storedCache = parseStoredMap(raw?.value);
    return storedCache;
  }

  return {
    async hydrate() {
      const map = await loadMap();
      for (const id of ADMIN_OAUTH_PROVIDERS) {
        applyOne(id, map[id]);
      }
    },

    async listProviders(connectedCounts) {
      const map = await loadMap();
      const base = config.publicUrl.replace(/\/+$/, '');
      return ADMIN_OAUTH_PROVIDERS.map((id) => {
        const meta = PROVIDER_META[id];
        const adminEntry = map[id];
        const envCfg = baseEnvOAuth[id];
        const activeCfg = config.oauth[id];
        const adminValid = Boolean(
          adminEntry && decryptProviderSecret(config.masterKey, id, adminEntry.secretEnvelope),
        );
        const envConfigured = Boolean(envCfg);
        const source: 'admin' | 'env' | 'none' = adminValid
          ? 'admin'
          : envConfigured
            ? 'env'
            : 'none';

        const tenant =
          id === 'microsoft'
            ? (adminEntry?.tenant ??
              (activeCfg && 'tenant' in activeCfg ? activeCfg.tenant : null) ??
              'common')
            : null;

        return {
          id,
          name: meta.name,
          category: meta.category,
          scopesHint: meta.scopesHint,
          configured: Boolean(activeCfg),
          source,
          envConfigured,
          adminConfigured: adminValid,
          clientId: adminValid ? (adminEntry?.clientId ?? null) : envCfg ? envCfg.clientId : null,
          tenant,
          hasSecret: Boolean(activeCfg),
          updatedAt: adminValid ? (adminEntry?.updatedAt ?? null) : null,
          updatedBy: adminValid ? (adminEntry?.updatedBy ?? null) : null,
          connectedAccounts: connectedCounts[meta.integrationKey] ?? 0,
          hubCallbackUri: `${base}/v1/integrations/${id}/callback`,
          authCallbackUri: meta.hasAuthSignIn ? `${base}/v1/auth/oauth/${id}/callback` : null,
          consoleUrl: meta.consoleUrl,
          consoleLabel: meta.consoleLabel,
        };
      });
    },

    async saveProvider(provider, input, updatedBy) {
      const map = await loadMap();
      const existing = map[provider];
      const cleanClientId = input.clientId.trim();
      const rawSecret = input.clientSecret?.trim() ?? '';

      let secretEnvelope: string;
      let updatedSecret = false;
      if (rawSecret.length > 0) {
        secretEnvelope = encryptProviderSecret(config.masterKey, provider, rawSecret);
        updatedSecret = true;
      } else if (existing?.secretEnvelope) {
        // Keep existing encrypted secret if admin only changed clientId or Microsoft tenant.
        const check = decryptProviderSecret(config.masterKey, provider, existing.secretEnvelope);
        if (!check) {
          throw new Error('Existing encrypted client secret could not be decrypted; re-enter it.');
        }
        secretEnvelope = existing.secretEnvelope;
      } else {
        throw new Error(
          'Client Secret is required when configuring a provider for the first time.',
        );
      }

      const nextEntry: StoredEncryptedProvider = {
        clientId: cleanClientId,
        secretEnvelope,
        ...(provider === 'microsoft' ? { tenant: input.tenant?.trim() || 'common' } : {}),
        updatedAt: new Date().toISOString(),
        updatedBy,
      };

      const nextMap: StoredOAuthMap = { ...map, [provider]: nextEntry };
      await adminRepo.setRawSystemSetting(SETTINGS_KEY, nextMap, updatedBy);
      storedCache = nextMap;
      applyOne(provider, nextEntry);
      return { updatedSecret };
    },

    async clearProvider(provider, updatedBy) {
      const map = await loadMap();
      if (!map[provider]) return false;
      const nextMap: StoredOAuthMap = { ...map };
      delete nextMap[provider];
      if (Object.keys(nextMap).length === 0) {
        await adminRepo.deleteRawSystemSetting(SETTINGS_KEY);
      } else {
        await adminRepo.setRawSystemSetting(SETTINGS_KEY, nextMap, updatedBy);
      }
      storedCache = nextMap;
      applyOne(provider, undefined);
      return true;
    },
  };
}
