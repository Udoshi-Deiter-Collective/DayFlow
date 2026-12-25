import { type JSX, useEffect, useMemo, useState } from 'react';
import type { SatelliteLink } from '../state/satellitesStore';
import { Icon } from '../ui/Icon';
import { ServiceLogo } from '../ui/ServiceLogo';
import { showToast } from '../ui/Toast';
import type { GlanceRelayStatus, GoogleIntegrationStatus } from './glanceApi';
import { getGlanceAppById } from './glanceApps';
import { formatHourLabel, type PatternSummary } from './glancePatterns';
import {
  GEMINI_VOICE_OPTIONS,
  GLANCE_FACT_CATEGORIES,
  GLANCE_LANGUAGES,
  type GlanceFact,
  type GlanceFactCategory,
  type GlancePrefs,
  type GlanceSttMode,
  type GlanceVoiceEngine,
  type GlanceVoiceId,
} from './glanceStore';

export interface GlanceMemoryPanelProps {
  readonly prefs: GlancePrefs;
  readonly facts: readonly GlanceFact[];
  readonly patternSummary: PatternSummary;
  readonly anomalies: readonly string[];
  readonly recommendedSite: { readonly site: SatelliteLink; readonly count: number } | null;
  readonly relay: GlanceRelayStatus;
  readonly google: GoogleIntegrationStatus;
  readonly signedIn: boolean;
  readonly speechRecognitionSupported: boolean;
  readonly privacyCurtain: boolean;
  readonly syncStatus: string;
  readonly onUpdatePrefs: (patch: Partial<GlancePrefs>, sync?: boolean) => void;
  readonly onChangeVolume: (volume: number) => void;
  readonly onPreviewVoice: () => void;
  readonly onAddFact: (category: GlanceFactCategory, text: string) => void;
  readonly onDeleteFact: (factId: string) => void;
  readonly onSyncNow: () => void;
  readonly onConnectLocalGemini: (apiKey: string) => Promise<void>;
  readonly onClearLocalGemini: () => Promise<void>;
  readonly onConnectGoogle: () => Promise<void>;
  readonly onSyncGoogle: () => void;
  readonly onDisconnectGoogle: () => Promise<void>;
  readonly onPinRecommendedSite: (name: string) => void;
  readonly onClearChat: () => void;
  readonly onResetPatterns: () => void;
  readonly wearableEnabled?: boolean;
  readonly onOpenWearable?: () => void;
}

export function GlanceMemoryPanel({
  prefs,
  facts,
  patternSummary,
  anomalies,
  recommendedSite,
  relay,
  google,
  signedIn,
  speechRecognitionSupported,
  privacyCurtain,
  syncStatus,
  onUpdatePrefs,
  onChangeVolume,
  onPreviewVoice,
  onAddFact,
  onDeleteFact,
  onSyncNow,
  onConnectLocalGemini,
  onClearLocalGemini,
  onConnectGoogle,
  onSyncGoogle,
  onDisconnectGoogle,
  onPinRecommendedSite,
  onClearChat,
  onResetPatterns,
  wearableEnabled = false,
  onOpenWearable,
}: GlanceMemoryPanelProps): JSX.Element {
  const [newFactText, setNewFactText] = useState('');
  const [newFactCategory, setNewFactCategory] = useState<GlanceFactCategory>('General');
  const [factFilter, setFactFilter] = useState<GlanceFactCategory | 'All'>('All');
  const [localGeminiKey, setLocalGeminiKey] = useState('');
  const [localSetupBusy, setLocalSetupBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [browserVoices, setBrowserVoices] = useState<readonly SpeechSynthesisVoice[]>([]);
  const [notifPerm, setNotifPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported',
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const loadVoices = (): void => {
      setBrowserVoices(window.speechSynthesis.getVoices());
    };
    loadVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', loadVoices);
    };
  }, []);

  const filteredVoices = useMemo(() => {
    const langPrefix = (
      prefs.lang && prefs.lang !== 'auto'
        ? prefs.lang
        : typeof navigator !== 'undefined'
          ? navigator.language
          : 'en-US'
    )
      .slice(0, 2)
      .toLowerCase();
    return browserVoices.filter((v) => v.lang.toLowerCase().startsWith(langPrefix)).slice(0, 24);
  }, [browserVoices, prefs.lang]);

  const filteredFacts = useMemo(() => {
    if (factFilter === 'All') return facts;
    return facts.filter((f) => f.category === factFilter);
  }, [factFilter, facts]);

  const maxHourVal = Math.max(1, ...patternSummary.hours);

  return (
    <div className="df-glance-body">
      {/* Usage Patterns & Daily Rhythm */}
      <section className="df-glance-card">
        <h3>Usage Patterns & Rhythm</h3>
        <div className="df-glance-stat-grid">
          <div className="df-glance-stat">
            <span>Sessions</span>
            <strong>
              {patternSummary.sessions} ({patternSummary.activeDays}d)
            </strong>
          </div>
          <div className="df-glance-stat">
            <span>Peak time</span>
            <strong>{patternSummary.peakLabel}</strong>
          </div>
          <div className="df-glance-stat">
            <span>Top orbit</span>
            <strong>{patternSummary.topOrbits[0]?.name ?? 'Learning…'}</strong>
          </div>
          <div className="df-glance-stat">
            <span>Memory facts</span>
            <strong>{facts.length}</strong>
          </div>
        </div>

        {anomalies.length > 0 && !privacyCurtain ? (
          <div className="df-glance-rail-warn" role="status">
            <strong>Unusual right now:</strong> {anomalies.join(' ')}
          </div>
        ) : null}

        {recommendedSite && !privacyCurtain ? (
          <div className="df-glance-row">
            <span className="df-bento-muted">
              Pin frequently used site: <strong>{recommendedSite.site.name}</strong>
            </span>
            <button
              type="button"
              className="df-glance-chip"
              onClick={() => onPinRecommendedSite(recommendedSite.site.name)}
            >
              Pin
            </button>
          </div>
        ) : null}

        <div>
          <div
            className="df-glance-rhythm"
            role="img"
            aria-label={`24-hour usage rhythm, peak around ${patternSummary.peakLabel}`}
          >
            {patternSummary.hours.map((v, i) => {
              const pct = Math.max(6, Math.round((v / maxHourVal) * 100));
              const isPeak = i === patternSummary.peakHour && v > 0;
              return (
                <span
                  key={formatHourLabel(i)}
                  style={{ height: `${pct}%` }}
                  className={isPeak ? 'is-peak' : undefined}
                  title={`${formatHourLabel(i)}: ${v} events`}
                />
              );
            })}
          </div>
          <div className="df-glance-rhythm-axis" aria-hidden="true">
            <span>12a</span>
            <span>6a</span>
            <span>12p</span>
            <span>6p</span>
            <span>11p</span>
          </div>
        </div>
      </section>

      {/* Personal Memory Facts */}
      <section className="df-glance-card">
        <h3>Saved Memory Facts ({facts.length})</h3>
        <div className="df-sc-chips">
          {(['All', 'VIP', 'Standing Rule', 'Project', 'General'] as const).map((cat) => (
            <button
              key={cat}
              type="button"
              className="df-cat-chip"
              aria-pressed={factFilter === cat}
              onClick={() => setFactFilter(cat)}
            >
              {cat}
            </button>
          ))}
        </div>
        <form
          className="df-glance-row"
          onSubmit={(ev) => {
            ev.preventDefault();
            if (!newFactText.trim()) return;
            onAddFact(newFactCategory, newFactText.trim());
            setNewFactText('');
          }}
        >
          <select
            aria-label="Memory category"
            className="df-glance-select"
            value={newFactCategory}
            onChange={(e) => setNewFactCategory(e.target.value as GlanceFactCategory)}
          >
            {GLANCE_FACT_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <input
            type="text"
            className="df-glance-input"
            aria-label="New memory fact"
            placeholder="Remember a preference, VIP, or rule…"
            value={newFactText}
            onChange={(e) => setNewFactText(e.target.value)}
          />
          <button type="submit" className="df-ws-action-btn">
            Save
          </button>
        </form>
        {filteredFacts.map((fact) => (
          <div key={fact.id} className="df-glance-row">
            <span>
              <span className="df-glance-badge">{fact.category}</span> {fact.text}
            </span>
            <button
              type="button"
              className="df-ws-icon-btn"
              aria-label={`Remove memory fact ${fact.text}`}
              onClick={() => onDeleteFact(fact.id)}
            >
              <Icon name="trash-2" size={13} />
            </button>
          </div>
        ))}
      </section>

      {/* Persona & Voice */}
      <section className="df-glance-card">
        <h3>Persona & Voice</h3>
        <div className="df-glance-row">
          <span>Style</span>
          <div className="df-sc-chips">
            {(['crisp', 'warm', 'detailed'] as const).map((p) => (
              <button
                key={p}
                type="button"
                className="df-cat-chip"
                aria-pressed={prefs.persona === p}
                onClick={() => onUpdatePrefs({ persona: p }, true)}
              >
                {p}
              </button>
            ))}
          </div>
        </div>
        <div className="df-glance-row">
          <label htmlFor="df-glance-lang">Language</label>
          <select
            id="df-glance-lang"
            className="df-glance-select"
            value={prefs.lang}
            onChange={(e) => onUpdatePrefs({ lang: e.target.value, voiceName: '' }, true)}
          >
            {GLANCE_LANGUAGES.map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div className="df-glance-row">
          <span>Speak replies automatically</span>
          <button
            type="button"
            className="df-cat-chip"
            aria-pressed={prefs.autoSpeak}
            onClick={() => onUpdatePrefs({ autoSpeak: !prefs.autoSpeak }, true)}
          >
            {prefs.autoSpeak ? 'On' : 'Off'}
          </button>
        </div>
        <div className="df-glance-row">
          <label htmlFor="df-glance-volume">Volume</label>
          <div className="df-glance-vol-wrap">
            <input
              id="df-glance-volume"
              type="range"
              min={0}
              max={100}
              step={5}
              className="df-glance-vol-slider"
              value={Math.round(prefs.volume * 100)}
              onChange={(e) => onChangeVolume(Number(e.target.value) / 100)}
            />
            <span className="df-glance-vol-val">{Math.round(prefs.volume * 100)}%</span>
          </div>
        </div>
        {relay.ttsEnabled ? (
          <div className="df-glance-row">
            <label htmlFor="df-glance-voice-engine">Voice engine</label>
            <select
              id="df-glance-voice-engine"
              className="df-glance-select"
              value={prefs.voiceEngine}
              onChange={(e) =>
                onUpdatePrefs({ voiceEngine: e.target.value as GlanceVoiceEngine }, true)
              }
            >
              <option value="auto">Auto (Gemini HD)</option>
              <option value="neural">Neural (Gemini HD)</option>
              <option value="browser">Browser</option>
            </select>
          </div>
        ) : null}
        <div className="df-glance-row">
          <span>Gemini HD Voice</span>
          <div className="df-glance-toolbar__group">
            <select
              aria-label="Gemini HD voice"
              className="df-glance-select"
              value={prefs.ttsVoice}
              onChange={(e) => onUpdatePrefs({ ttsVoice: e.target.value as GlanceVoiceId }, true)}
            >
              {GEMINI_VOICE_OPTIONS.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="df-glance-chip"
              disabled={privacyCurtain}
              onClick={onPreviewVoice}
            >
              Preview
            </button>
          </div>
        </div>
        {filteredVoices.length > 0 ? (
          <div className="df-glance-row">
            <label htmlFor="df-glance-browser-voice">Browser voice</label>
            <select
              id="df-glance-browser-voice"
              className="df-glance-select"
              value={prefs.voiceName}
              onChange={(e) => onUpdatePrefs({ voiceName: e.target.value })}
            >
              <option value="">Auto (best match)</option>
              {filteredVoices.map((v) => (
                <option key={v.name} value={v.name}>
                  {v.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <div className="df-glance-row">
          <span>Voice input (STT)</span>
          <div className="df-sc-chips">
            {(['auto', 'gemini', 'browser'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                className="df-cat-chip"
                aria-pressed={prefs.sttMode === mode}
                onClick={() => onUpdatePrefs({ sttMode: mode as GlanceSttMode }, true)}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>
        <div className="df-glance-row">
          <span>Hands-free follow-up</span>
          <button
            type="button"
            className="df-cat-chip"
            aria-pressed={prefs.handsFree}
            onClick={() => onUpdatePrefs({ handsFree: !prefs.handsFree })}
          >
            {prefs.handsFree ? 'On' : 'Off'}
          </button>
        </div>
        <div className="df-glance-row">
          <span>Wake word (&quot;Hey Glance&quot;)</span>
          <button
            type="button"
            className="df-cat-chip"
            disabled={!speechRecognitionSupported}
            aria-pressed={prefs.wakeWord}
            onClick={() => onUpdatePrefs({ wakeWord: !prefs.wakeWord })}
          >
            {prefs.wakeWord ? 'On' : 'Off'}
          </button>
        </div>
        {onOpenWearable ? (
          <div className="df-glance-row">
            <span>
              Voice &amp; glasses{' '}
              <span className="df-glance-badge">{wearableEnabled ? 'On' : 'Off'}</span>
            </span>
            <button type="button" className="df-glance-chip" onClick={onOpenWearable}>
              Open Voice &amp; glasses
            </button>
          </div>
        ) : null}
      </section>

      {/* Awareness & Accessibility */}
      <section className="df-glance-card">
        <h3>Awareness & Accessibility</h3>
        <div className="df-glance-row">
          <span>Track usage patterns</span>
          <button
            type="button"
            className="df-cat-chip"
            aria-pressed={prefs.tracking}
            onClick={() => onUpdatePrefs({ tracking: !prefs.tracking })}
          >
            {prefs.tracking ? 'On' : 'Off'}
          </button>
        </div>
        <div className="df-glance-row">
          <span>Auto-switch by routine</span>
          <button
            type="button"
            className="df-cat-chip"
            aria-pressed={prefs.autoSwitchRoutine}
            onClick={() => onUpdatePrefs({ autoSwitchRoutine: !prefs.autoSwitchRoutine })}
          >
            {prefs.autoSwitchRoutine ? 'On' : 'Off'}
          </button>
        </div>
        <div className="df-glance-row">
          <span>Quiet hours</span>
          <div className="df-glance-time-pair">
            <input
              type="time"
              aria-label="Quiet hours start"
              value={prefs.quietStart}
              onChange={(e) => onUpdatePrefs({ quietStart: e.target.value })}
            />
            <span>–</span>
            <input
              type="time"
              aria-label="Quiet hours end"
              value={prefs.quietEnd}
              onChange={(e) => onUpdatePrefs({ quietEnd: e.target.value })}
            />
            <button
              type="button"
              className="df-cat-chip"
              aria-pressed={prefs.quietEnabled}
              onClick={() => onUpdatePrefs({ quietEnabled: !prefs.quietEnabled })}
            >
              {prefs.quietEnabled ? 'On' : 'Off'}
            </button>
          </div>
        </div>
        <div className="df-glance-row">
          <span>Large text</span>
          <button
            type="button"
            className="df-cat-chip"
            aria-pressed={prefs.largeText}
            onClick={() => onUpdatePrefs({ largeText: !prefs.largeText }, true)}
          >
            {prefs.largeText ? 'On' : 'Off'}
          </button>
        </div>
        {notifPerm === 'default' ? (
          <div className="df-glance-row">
            <span>Task & timer notifications</span>
            <button
              type="button"
              className="df-ws-action-btn"
              onClick={() => {
                void Notification.requestPermission().then((p) => {
                  setNotifPerm(p);
                  showToast(p === 'granted' ? 'Notifications enabled' : 'Notifications declined');
                });
              }}
            >
              Enable
            </button>
          </div>
        ) : null}
      </section>

      {/* App Launch Preferences (Desktop vs Web) */}
      <section className="df-glance-card">
        <h3>App Launch Preferences</h3>
        {Object.keys(prefs.appLaunchPrefs).length === 0 ? (
          <p className="df-bento-muted">
            No saved app preferences yet. Ask Glance to open <strong>Claude</strong>,{' '}
            <strong>Codex</strong>, <strong>Antigravity</strong>, <strong>VS Code</strong>, or{' '}
            <strong>Word</strong> and pick Desktop or Web.
          </p>
        ) : (
          Object.entries(prefs.appLaunchPrefs).map(([appId, mode]) => {
            const app = getGlanceAppById(appId);
            const label = app?.name ?? appId;
            const nextMode = mode === 'desktop' ? 'web' : 'desktop';
            return (
              <div key={appId} className="df-glance-row">
                <span>
                  <strong>{label}</strong>{' '}
                  <span className="df-glance-badge">{mode === 'desktop' ? 'Desktop' : 'Web'}</span>
                </span>
                <div className="df-glance-toolbar__group">
                  <button
                    type="button"
                    className="df-glance-chip"
                    onClick={() =>
                      onUpdatePrefs(
                        {
                          appLaunchPrefs: {
                            ...prefs.appLaunchPrefs,
                            [appId]: nextMode,
                          },
                        },
                        true,
                      )
                    }
                  >
                    Switch to {nextMode === 'desktop' ? 'Desktop' : 'Web'}
                  </button>
                  <button
                    type="button"
                    className="df-ws-icon-btn"
                    aria-label={`Reset launch preference for ${label}`}
                    onClick={() => {
                      const next = { ...prefs.appLaunchPrefs };
                      delete next[appId];
                      onUpdatePrefs({ appLaunchPrefs: next }, true);
                    }}
                  >
                    <Icon name="x" size={13} />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </section>

      {/* App Launch Preferences (Desktop vs Web) */}
      <section className="df-glance-card">
        <h3>App Launch Preferences</h3>
        {Object.keys(prefs.appLaunchPrefs).length === 0 ? (
          <p className="df-bento-muted">
            No saved app preferences yet. Ask Glance to open <strong>Claude</strong>,{' '}
            <strong>Codex</strong>, <strong>Antigravity</strong>, <strong>VS Code</strong>, or{' '}
            <strong>Word</strong> and pick Desktop or Web.
          </p>
        ) : (
          Object.entries(prefs.appLaunchPrefs).map(([appId, mode]) => {
            const app = getGlanceAppById(appId);
            const label = app?.name ?? appId;
            const nextMode = mode === 'desktop' ? 'web' : 'desktop';
            return (
              <div key={appId} className="df-glance-row">
                <span>
                  <strong>{label}</strong>{' '}
                  <span className="df-glance-badge">{mode === 'desktop' ? 'Desktop' : 'Web'}</span>
                </span>
                <div className="df-glance-toolbar__group">
                  <button
                    type="button"
                    className="df-glance-chip"
                    onClick={() =>
                      onUpdatePrefs(
                        {
                          appLaunchPrefs: {
                            ...prefs.appLaunchPrefs,
                            [appId]: nextMode,
                          },
                        },
                        true,
                      )
                    }
                  >
                    Switch to {nextMode === 'desktop' ? 'Desktop' : 'Web'}
                  </button>
                  <button
                    type="button"
                    className="df-ws-icon-btn"
                    aria-label={`Reset launch preference for ${label}`}
                    onClick={() => {
                      const next = { ...prefs.appLaunchPrefs };
                      delete next[appId];
                      onUpdatePrefs({ appLaunchPrefs: next }, true);
                    }}
                  >
                    <Icon name="x" size={13} />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </section>

      {/* Encrypted Memory Sync */}
      <section className="df-glance-card">
        <div className="df-glance-row">
          <h3>Encrypted Memory Sync</h3>
          <span className="df-glance-badge">{syncStatus}</span>
        </div>
        <p className="df-bento-muted">
          Syncs structured Facts, tasks added in Glance, Waiting-On, Notes & Voice prefs
          (AES-256-GCM with tombstone conflict resolution). Threads & pending approvals stay local.
        </p>
        <div className="df-glance-row">
          <button
            type="button"
            className="df-cat-chip"
            aria-pressed={prefs.syncEnabled}
            onClick={() => onUpdatePrefs({ syncEnabled: !prefs.syncEnabled })}
          >
            {prefs.syncEnabled ? 'Sync On' : 'Sync Paused'}
          </button>
          <button
            type="button"
            className="df-ws-action-btn"
            disabled={!signedIn || !prefs.syncEnabled}
            onClick={onSyncNow}
          >
            Sync Now
          </button>
        </div>
      </section>

      {/* Inline Google Workspace Integration */}
      <section className="df-glance-card">
        <h3>Google Workspace (Calendar & Gmail)</h3>
        {google.connected ? (
          <div className="df-glance-row">
            <div>
              <strong>Connected{google.email ? `: ${google.email}` : ''}</strong>
              <div className="df-bento-muted">
                Calendar: {google.calendar ? 'On' : 'Off'} · Gmail: {google.gmail ? 'On' : 'Off'}
              </div>
            </div>
            <div className="df-glance-toolbar__group">
              <button type="button" className="df-ws-action-btn" onClick={onSyncGoogle}>
                <span>Sync</span>
                <ServiceLogo id="google" size={14} />
              </button>
              <button
                type="button"
                className="df-ws-action-btn df-glance-btn--danger"
                disabled={googleBusy}
                onClick={async () => {
                  setGoogleBusy(true);
                  await onDisconnectGoogle();
                  setGoogleBusy(false);
                }}
              >
                <span>Disconnect</span>
                <ServiceLogo id="google" size={14} />
              </button>
            </div>
          </div>
        ) : signedIn && google.configured ? (
          <div className="df-glance-row">
            <span className="df-bento-muted">
              Link Google Calendar & Gmail for live briefings, `/next`, and `/inbox`.
            </span>
            <button
              type="button"
              className="df-ws-action-btn df-ws-action-btn--primary"
              disabled={googleBusy}
              onClick={async () => {
                setGoogleBusy(true);
                await onConnectGoogle();
                setGoogleBusy(false);
              }}
            >
              <span>{googleBusy ? 'Opening…' : 'Connect Google'}</span>
              <ServiceLogo id="google" size={15} />
            </button>
          </div>
        ) : (
          <p className="df-bento-muted">
            {signedIn
              ? 'Google Workspace OAuth is not configured on this Relay instance (or manage additional connectors in Hub).'
              : 'Sign in to DayFlow to connect Google Calendar & Gmail (or import/export .ics anytime in Tools → Agenda).'}
          </p>
        )}
      </section>

      {/* Localhost Gemini Helper or Admin Link */}
      {relay.localSetupAllowed ? (
        <section className="df-glance-card">
          <h3>Localhost Gemini Dev Setup</h3>
          <p className="df-bento-muted">
            Available only on direct non-production localhost connections.
          </p>
          <form
            className="df-glance-row"
            onSubmit={async (ev) => {
              ev.preventDefault();
              if (localGeminiKey.trim().length < 16) {
                showToast('Enter a valid Gemini API key.');
                return;
              }
              setLocalSetupBusy(true);
              await onConnectLocalGemini(localGeminiKey.trim());
              setLocalSetupBusy(false);
              setLocalGeminiKey('');
            }}
          >
            <input
              type="password"
              className="df-glance-input"
              autoComplete="off"
              aria-label="Local Gemini API key"
              placeholder="AIza…"
              value={localGeminiKey}
              onChange={(e) => setLocalGeminiKey(e.target.value)}
            />
            <button type="submit" className="df-ws-action-btn" disabled={localSetupBusy}>
              <span>{localSetupBusy ? 'Verifying…' : 'Connect'}</span>
              <ServiceLogo id="gemini" size={14} />
            </button>
            {relay.localOverrideActive ? (
              <button
                type="button"
                className="df-ws-action-btn"
                onClick={() => void onClearLocalGemini()}
              >
                Reset
              </button>
            ) : null}
          </form>
        </section>
      ) : !relay.enabled && relay.checked ? (
        <section className="df-glance-card">
          <div className="df-glance-row">
            <h3>Gemini AI Provider</h3>
            <a className="df-glance-chip df-glance-chip--link df-glance-chip--accent" href="/admin">
              <span>Open Admin →</span>
              <ServiceLogo id="gemini" size={13} />
            </a>
          </div>
          <p className="df-bento-muted">
            Connect your Gemini API key in Admin → Integrations (encrypted vault) to unlock
            Fast/Deep models, Web Search grounding, HD Voice, Multimodal attachments, and Live Voice
            calls.
          </p>
        </section>
      ) : null}

      {/* Maintenance Footer */}
      <div className="df-glance-memory-footer">
        <button type="button" className="df-ws-action-btn" onClick={onClearChat}>
          Clear chat
        </button>
        <button
          type="button"
          className="df-ws-action-btn df-glance-btn--danger"
          onClick={onResetPatterns}
        >
          Reset patterns
        </button>
      </div>
    </div>
  );
}
