import { type FormEvent, type JSX, useCallback, useEffect, useState } from 'react';
import { resolveServiceLogoId, ServiceLogo } from '../../workspace/ui/ServiceLogo';
import {
  type AdminAiConfigSummary,
  AdminApiError,
  type AdminOAuthProviderId,
  type AdminOAuthProviderSummary,
  adminApi,
} from '../api';
import { formatRelativeTime, KpiSparkCard } from '../charts/AdminCharts';

interface ProviderDraft {
  clientId: string;
  clientSecret: string;
  tenant: string;
}

export function IntegrationsPanel({
  onToast,
  onChanged,
}: {
  readonly onToast: (msg: string) => void;
  readonly onChanged?: () => void;
}): JSX.Element {
  const [providers, setProviders] = useState<readonly AdminOAuthProviderSummary[]>([]);
  const [drafts, setDrafts] = useState<Partial<Record<AdminOAuthProviderId, ProviderDraft>>>({});
  const [aiCfg, setAiCfg] = useState<AdminAiConfigSummary | null>(null);
  const [aiKey, setAiKey] = useState('');
  const [aiModel, setAiModel] = useState('gemini-2.5-flash');
  const [aiProModel, setAiProModel] = useState('gemini-2.5-pro');
  const [aiVoice, setAiVoice] = useState('Kore');
  const [aiVerify, setAiVerify] = useState(true);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiErr, setAiErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<AdminOAuthProviderId | null>(null);
  const [errors, setErrors] = useState<Partial<Record<AdminOAuthProviderId, string>>>({});

  const syncDrafts = useCallback((list: readonly AdminOAuthProviderSummary[]) => {
    setDrafts((prev) => {
      const next: Partial<Record<AdminOAuthProviderId, ProviderDraft>> = {};
      for (const p of list) {
        next[p.id] = {
          clientId: p.clientId ?? prev[p.id]?.clientId ?? '',
          clientSecret: '',
          tenant: p.tenant ?? prev[p.id]?.tenant ?? 'common',
        };
      }
      return next;
    });
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [res, aiRes] = await Promise.all([
        adminApi.oauthIntegrations(),
        adminApi.aiCredentials().catch(() => null),
      ]);
      setProviders(res.providers);
      syncDrafts(res.providers);
      if (aiRes?.ai) {
        setAiCfg(aiRes.ai);
        setAiModel(aiRes.ai.model || 'gemini-2.5-flash');
        setAiProModel(aiRes.ai.proModel || 'gemini-2.5-pro');
        setAiVoice(aiRes.ai.ttsVoice || 'Kore');
      }
    } catch (err) {
      onToast(
        err instanceof AdminApiError ? err.message : 'Failed to load OAuth integration settings.',
      );
    } finally {
      setLoading(false);
    }
  }, [onToast, syncDrafts]);

  const handleSaveAi = async (ev: FormEvent): Promise<void> => {
    ev.preventDefault();
    setAiBusy(true);
    setAiErr(null);
    try {
      const res = await adminApi.saveAiCredentials({
        mode: 'gemini',
        ...(aiKey.trim() ? { geminiApiKey: aiKey.trim() } : {}),
        model: aiModel.trim() || 'gemini-2.5-flash',
        proModel: aiProModel.trim() || 'gemini-2.5-pro',
        ttsVoice: aiVoice,
        verify: aiVerify,
      });
      setAiCfg(res.ai);
      setAiKey('');
      onToast('Glance AI (Gemini) credentials encrypted and activated live.');
      onChanged?.();
    } catch (err) {
      const msg = err instanceof AdminApiError ? err.message : 'Could not save Gemini credentials.';
      setAiErr(msg);
      onToast(msg);
    } finally {
      setAiBusy(false);
    }
  };

  const handleDisableAi = async (): Promise<void> => {
    setAiBusy(true);
    setAiErr(null);
    try {
      const res = await adminApi.saveAiCredentials({ mode: 'disabled' });
      setAiCfg(res.ai);
      onToast('Glance AI explicitly disabled (ignoring .env fallback).');
      onChanged?.();
    } catch (err) {
      const msg = err instanceof AdminApiError ? err.message : 'Could not disable Glance AI.';
      setAiErr(msg);
      onToast(msg);
    } finally {
      setAiBusy(false);
    }
  };

  const handleRevertAi = async (): Promise<void> => {
    setAiBusy(true);
    setAiErr(null);
    try {
      const res = await adminApi.revertAiCredentials();
      setAiCfg(res.ai);
      onToast('Reverted Glance AI to .env defaults.');
      onChanged?.();
    } catch (err) {
      const msg = err instanceof AdminApiError ? err.message : 'Could not revert AI override.';
      setAiErr(msg);
      onToast(msg);
    } finally {
      setAiBusy(false);
    }
  };

  useEffect(() => {
    void load();
  }, [load]);

  const updateDraft = (id: AdminOAuthProviderId, patch: Partial<ProviderDraft>): void => {
    setDrafts((prev) => ({
      ...prev,
      [id]: {
        clientId: prev[id]?.clientId ?? '',
        clientSecret: prev[id]?.clientSecret ?? '',
        tenant: prev[id]?.tenant ?? 'common',
        ...patch,
      },
    }));
    setErrors((prev) => ({ ...prev, [id]: undefined }));
  };

  const copyUri = async (uri: string, label: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(uri);
      onToast(`Copied ${label}.`);
    } catch {
      onToast('Copy failed — select the URI manually.');
    }
  };

  const handleSave = async (ev: FormEvent, provider: AdminOAuthProviderSummary): Promise<void> => {
    ev.preventDefault();
    const draft = drafts[provider.id] ?? { clientId: '', clientSecret: '', tenant: 'common' };
    const clientId = draft.clientId.trim();
    const clientSecret = draft.clientSecret.trim();
    const tenant = draft.tenant.trim();

    if (clientId.length < 4) {
      setErrors((prev) => ({ ...prev, [provider.id]: 'Enter a valid OAuth Client ID.' }));
      return;
    }
    if (!provider.adminConfigured && clientSecret.length < 8) {
      setErrors((prev) => ({
        ...prev,
        [provider.id]: 'Client Secret (at least 8 characters) is required for initial setup.',
      }));
      return;
    }

    setBusyId(provider.id);
    setErrors((prev) => ({ ...prev, [provider.id]: undefined }));
    try {
      const res = await adminApi.saveOAuthIntegration(provider.id, {
        clientId,
        ...(clientSecret.length > 0 ? { clientSecret } : {}),
        ...(provider.id === 'microsoft' ? { tenant: tenant || 'common' } : {}),
      });
      setProviders(res.providers);
      syncDrafts(res.providers);
      onToast(`${provider.name} OAuth credentials encrypted and activated live.`);
      onChanged?.();
    } catch (err) {
      const msg =
        err instanceof AdminApiError ? err.message : `Could not save ${provider.name} credentials.`;
      setErrors((prev) => ({ ...prev, [provider.id]: msg }));
      onToast(msg);
    } finally {
      setBusyId(null);
    }
  };

  const handleClear = async (provider: AdminOAuthProviderSummary): Promise<void> => {
    setBusyId(provider.id);
    setErrors((prev) => ({ ...prev, [provider.id]: undefined }));
    try {
      const res = await adminApi.clearOAuthIntegration(provider.id);
      setProviders(res.providers);
      syncDrafts(res.providers);
      onToast(
        provider.envConfigured
          ? `Cleared Admin Vault override for ${provider.name}; fell back to .env credentials.`
          : `Cleared ${provider.name} OAuth credentials.`,
      );
      onChanged?.();
    } catch (err) {
      onToast(
        err instanceof AdminApiError
          ? err.message
          : `Failed to clear ${provider.name} credentials.`,
      );
    } finally {
      setBusyId(null);
    }
  };

  if (loading && providers.length === 0) {
    return (
      <section className="adm-panel">
        <p className="adm-empty">Loading OAuth integration credentials…</p>
      </section>
    );
  }

  const activeCount = providers.filter((p) => p.configured).length;
  const vaultCount = providers.filter((p) => p.adminConfigured).length;
  const totalConnected = providers.reduce((acc, p) => acc + p.connectedAccounts, 0);

  return (
    <>
      <div className="adm-kpi-grid">
        <KpiSparkCard
          label="Active OAuth Providers"
          value={`${activeCount} / ${providers.length}`}
          status={
            activeCount === providers.length ? 'good' : activeCount > 0 ? 'warning' : 'neutral'
          }
          statusLabel={activeCount > 0 ? 'Live on Hub' : 'Setup needed'}
          subtext="Takes effect instantly across Hub & Sign-In"
          colorVar="var(--df-cat-1)"
        />
        <KpiSparkCard
          label="Admin Vault Credentials"
          value={String(vaultCount)}
          status="good"
          statusLabel="AES-256-GCM"
          subtext="Encrypted at rest with DAYFLOW_MASTER_KEY"
          colorVar="var(--df-cat-3)"
        />
        <KpiSparkCard
          label="Connected User Accounts"
          value={totalConnected.toLocaleString()}
          status="neutral"
          statusLabel="Envelope tokens"
          subtext="Per-account DEK encrypted OAuth grants"
          colorVar="var(--df-cat-4)"
        />
        <KpiSparkCard
          label="Zero-IT Connectors"
          value="2 Active"
          status="good"
          statusLabel="ICS + Canvas"
          subtext="ICS Calendar Proxy & Canvas LMS need no OAuth app"
          colorVar="var(--df-cat-7)"
        />
      </div>

      <section className="adm-panel" aria-label="OAuth security notice">
        <div className="adm-panel__head">
          <div>
            <h3 className="adm-panel__title">Centralized OAuth App Management</h3>
            <p className="adm-panel__sub">
              Client secrets are write-only, encrypted with AES-256-GCM under{' '}
              <span className="adm-mono">DAYFLOW_MASTER_KEY</span> before touching PostgreSQL, and
              never returned to the browser or written to logs. Saving activates the corresponding{' '}
              <strong>Connect</strong> buttons in the Hub immediately with zero service restart.
            </p>
          </div>
          <a className="df-btn df-btn--outline df-btn--sm" href="/hub">
            Open Hub
          </a>
        </div>
      </section>

      {aiCfg ? (
        <section className="adm-panel" aria-label="Glance AI Gemini credentials">
          <div className="adm-panel__head">
            <div>
              <h3 className="adm-panel__title">Glance AI · Gemini Credentials Vault</h3>
              <p className="adm-panel__sub">
                AES-256-GCM encrypted in PostgreSQL (write-only; never returned in API responses).{' '}
                <strong>
                  {aiCfg.source === 'admin'
                    ? 'Active · Admin Vault'
                    : aiCfg.source === 'admin_disabled'
                      ? 'Explicitly Disabled by Admin'
                      : aiCfg.source === 'env'
                        ? 'Active · .env Default'
                        : 'Not Configured'}
                </strong>
                {aiCfg.updatedAt ? ` · Updated ${formatRelativeTime(aiCfg.updatedAt)}` : ''}
              </p>
            </div>
          </div>
          <form className="adm-form-grid" onSubmit={(ev) => void handleSaveAi(ev)}>
            <label className="adm-field">
              <span>
                Gemini API Key {aiCfg.hasApiKey ? '(stored — enter to rotate)' : '(required)'}
              </span>
              <input
                type="password"
                className="adm-input"
                autoComplete="off"
                placeholder={aiCfg.hasApiKey ? '••••••••••••••••' : 'AIza…'}
                value={aiKey}
                onChange={(e) => setAiKey(e.target.value)}
              />
            </label>
            <label className="adm-field">
              <span>Fast Model (Flash)</span>
              <input
                type="text"
                className="adm-input"
                value={aiModel}
                onChange={(e) => setAiModel(e.target.value)}
              />
            </label>
            <label className="adm-field">
              <span>Deep Model (Pro)</span>
              <input
                type="text"
                className="adm-input"
                value={aiProModel}
                onChange={(e) => setAiProModel(e.target.value)}
              />
            </label>
            <label className="adm-field">
              <span>Default Gemini HD Voice</span>
              <select
                className="adm-input"
                value={aiVoice}
                onChange={(e) => setAiVoice(e.target.value)}
              >
                {(
                  ['Kore', 'Aoede', 'Zephyr', 'Puck', 'Charon', 'Fenrir', 'Leda', 'Orus'] as const
                ).map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label className="adm-field">
              <span>
                <input
                  type="checkbox"
                  checked={aiVerify}
                  onChange={(e) => setAiVerify(e.target.checked)}
                />{' '}
                Verify key against Gemini before activating
              </span>
            </label>
            {aiErr ? <p className="adm-error">{aiErr}</p> : null}
            <div className="adm-btn-row">
              <button type="submit" className="df-btn df-btn--primary df-btn--sm" disabled={aiBusy}>
                <span>{aiBusy ? 'Saving…' : 'Save & Activate Live'}</span>
                <ServiceLogo id="gemini" size={14} />
              </button>
              <button
                type="button"
                className="df-btn df-btn--outline df-btn--sm"
                disabled={aiBusy}
                onClick={() => void handleDisableAi()}
              >
                Disable AI
              </button>
              {aiCfg.adminOverrideActive ? (
                <button
                  type="button"
                  className="df-btn df-btn--outline df-btn--sm"
                  disabled={aiBusy}
                  onClick={() => void handleRevertAi()}
                >
                  Revert to .env
                </button>
              ) : null}
            </div>
          </form>
        </section>
      ) : null}

      <div className="adm-grid-2">
        {providers.map((provider) => {
          const draft = drafts[provider.id] ?? {
            clientId: provider.clientId ?? '',
            clientSecret: '',
            tenant: provider.tenant ?? 'common',
          };
          const isBusy = busyId === provider.id;
          const errText = errors[provider.id];
          const statusTone = provider.configured ? 'good' : 'neutral';
          const statusLabel =
            provider.source === 'admin'
              ? 'Active · Admin Vault'
              : provider.source === 'env'
                ? 'Active · .env'
                : 'Not configured';

          return (
            <section
              key={provider.id}
              className="adm-panel"
              aria-label={`${provider.name} OAuth configuration`}
              data-oauth-provider={provider.id}
            >
              <div className="adm-panel__head">
                <div>
                  <h3 className="adm-panel__title">{provider.name}</h3>
                  <p className="adm-panel__sub">{provider.category}</p>
                </div>
                <span className={`adm-status-pill adm-status-pill--${statusTone}`}>
                  <span className="adm-status-dot" aria-hidden="true" />
                  {statusLabel}
                </span>
              </div>

              <p className="adm-panel__sub" style={{ margin: 0 }}>
                {provider.scopesHint}
              </p>

              <div className="adm-oauth-uri-box">
                <div className="adm-oauth-uri-row">
                  <div>
                    <span className="adm-oauth-uri-label">Hub Callback URI</span>
                    <code className="adm-mono adm-oauth-uri-code">{provider.hubCallbackUri}</code>
                  </div>
                  <button
                    type="button"
                    className="df-btn df-btn--outline df-btn--sm"
                    onClick={() =>
                      void copyUri(provider.hubCallbackUri, `${provider.name} Hub callback URI`)
                    }
                  >
                    Copy
                  </button>
                </div>

                {provider.authCallbackUri ? (
                  <div className="adm-oauth-uri-row">
                    <div>
                      <span className="adm-oauth-uri-label">Sign-In Callback URI (optional)</span>
                      <code className="adm-mono adm-oauth-uri-code">
                        {provider.authCallbackUri}
                      </code>
                    </div>
                    <button
                      type="button"
                      className="df-btn df-btn--outline df-btn--sm"
                      onClick={() =>
                        void copyUri(
                          provider.authCallbackUri ?? '',
                          `${provider.name} Sign-In callback URI`,
                        )
                      }
                    >
                      Copy
                    </button>
                  </div>
                ) : null}

                <div className="adm-oauth-meta-row">
                  <span>
                    {provider.connectedAccounts} connected{' '}
                    {provider.connectedAccounts === 1 ? 'account' : 'accounts'}
                    {provider.updatedAt
                      ? ` · Updated ${formatRelativeTime(provider.updatedAt)} by ${provider.updatedBy ?? 'admin'}`
                      : ''}
                  </span>
                  <a
                    className="df-btn df-btn--outline df-btn--sm"
                    href={provider.consoleUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <span>{provider.consoleLabel} ↗</span>
                    <ServiceLogo
                      id={resolveServiceLogoId({ id: provider.id, name: provider.name })}
                      size={14}
                    />
                  </a>
                </div>
              </div>

              <form
                onSubmit={(e) => void handleSave(e, provider)}
                style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
              >
                <div className="adm-field" style={{ marginBottom: 0 }}>
                  <label htmlFor={`oauth-${provider.id}-client-id`}>Client ID</label>
                  <input
                    id={`oauth-${provider.id}-client-id`}
                    type="text"
                    className="adm-input adm-mono"
                    autoComplete="off"
                    placeholder={`Enter ${provider.name} Client ID`}
                    value={draft.clientId}
                    onChange={(e) => updateDraft(provider.id, { clientId: e.target.value })}
                  />
                </div>

                <div className="adm-field" style={{ marginBottom: 0 }}>
                  <label htmlFor={`oauth-${provider.id}-client-secret`}>
                    Client Secret{' '}
                    {provider.adminConfigured ? '(encrypted in vault — leave blank to keep)' : ''}
                  </label>
                  <input
                    id={`oauth-${provider.id}-client-secret`}
                    type="password"
                    className="adm-input adm-mono"
                    autoComplete="new-password"
                    placeholder={
                      provider.adminConfigured
                        ? '•••••••••••••••• (leave blank to preserve existing secret)'
                        : `Paste ${provider.name} Client Secret`
                    }
                    value={draft.clientSecret}
                    onChange={(e) => updateDraft(provider.id, { clientSecret: e.target.value })}
                  />
                </div>

                {provider.id === 'microsoft' ? (
                  <div className="adm-field" style={{ marginBottom: 0 }}>
                    <label htmlFor="oauth-microsoft-tenant">
                      Microsoft Entra Tenant (default: common)
                    </label>
                    <input
                      id="oauth-microsoft-tenant"
                      type="text"
                      className="adm-input adm-mono"
                      autoComplete="off"
                      placeholder="common, organizations, consumers, or tenant GUID"
                      value={draft.tenant}
                      onChange={(e) => updateDraft('microsoft', { tenant: e.target.value })}
                    />
                  </div>
                ) : null}

                {errText ? (
                  <p role="alert" className="adm-oauth-error">
                    {errText}
                  </p>
                ) : null}

                <div className="adm-oauth-actions">
                  <button
                    type="submit"
                    className="df-btn df-btn--primary df-btn--sm"
                    disabled={isBusy}
                  >
                    <span>
                      {isBusy
                        ? 'Saving…'
                        : provider.adminConfigured
                          ? 'Update & Activate'
                          : 'Save & Activate'}
                    </span>
                    <ServiceLogo
                      id={resolveServiceLogoId({ id: provider.id, name: provider.name })}
                      size={14}
                    />
                  </button>
                  {provider.adminConfigured ? (
                    <button
                      type="button"
                      className="df-btn df-btn--outline df-btn--sm"
                      disabled={isBusy}
                      onClick={() => void handleClear(provider)}
                    >
                      Clear Vault Override
                    </button>
                  ) : null}
                </div>
              </form>
            </section>
          );
        })}
      </div>
    </>
  );
}
