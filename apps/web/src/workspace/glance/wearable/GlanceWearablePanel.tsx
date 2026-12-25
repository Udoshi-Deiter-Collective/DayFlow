import { type JSX, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RankedWatchEntry } from '../../state/boardModel';
import { newTask } from '../../tasks/taskModel';
import { Icon } from '../../ui/Icon';
import { showToast } from '../../ui/Toast';
import type { GlanceHubSnapshot } from '../glanceHubEngine';
import { GLANCE_LANGUAGES, type GlanceFact, type GlanceWaitingOnItem } from '../glanceStore';
import type { HubSurfaceScreen } from '../glanceSurfaceContext';
import { MAI_UPSTREAM_COMMIT, type MaiPairedDevice, MaiSyntheticAdapterHost } from './maiAdapter';
import { clearSpokenCheckpoint, loadMeetingWatch, saveMeetingWatch } from './wearableCheckpoints';
import {
  createInitialWearableSession,
  describeActiveAudioPath,
  interruptWearableSession,
  WEARABLE_CONTRACT_VERSION,
  type WearableAttachmentRef,
  type WearableAudioRoute,
  type WearableItemLink,
  type WearablePhoneProposal,
  type WearableSessionSnapshot,
  type WearableSettings,
  type WearableTurnResult,
} from './wearableContract';
import {
  deterministicWearableTaskId,
  executeWearableTurn,
  type WearableExecutionContext,
  type WearableNotebookGateway,
  type WearableTaskGateway,
} from './wearableExecutor';
import { stripPhotoExifInBrowser, TemporaryPhotoBufferPool } from './wearablePhoto';
import { countSpokenWords } from './wearableSpeechRenderer';
import {
  type DetectedAudioRouteInfo,
  loadWearableSettings,
  probeBrowserAudioRoute,
  saveWearableSettings,
  subscribeAudioRouteChanges,
} from './wearableStore';
import './wearable.css';

interface BrowserSpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult:
    | ((ev: { results: ArrayLike<{ isFinal?: boolean; 0?: { transcript: string } }> }) => void)
    | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

function getSpeechCtor(): (new () => BrowserSpeechRecognitionLike) | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as Record<string, unknown>;
  const ctor = win['SpeechRecognition'] ?? win['webkitSpeechRecognition'];
  return typeof ctor === 'function' ? (ctor as new () => BrowserSpeechRecognitionLike) : null;
}

export interface GlanceWearablePanelProps {
  readonly accountScope: string;
  readonly signedIn: boolean;
  readonly accessToken: string | null;
  readonly privacyCurtain: boolean;
  readonly activeScenario: 'personal' | 'work' | 'school' | 'all';
  readonly entries: readonly RankedWatchEntry[];
  readonly hubSnapshot: GlanceHubSnapshot | null;
  readonly facts: readonly GlanceFact[];
  readonly waitingOn: readonly GlanceWaitingOnItem[];
  readonly tasksGateway: WearableTaskGateway;
  readonly notebookGateway: WearableNotebookGateway;
  readonly onSpeakText: (text: string) => void;
  readonly onStopSpeech: () => void;
  readonly onStartFocusTimer: (durationMin: number, label: string, endsAtMs: number) => void;
  readonly onOpenNotebookPage: (pageId: string) => void;
  readonly onSwitchHubTab: (tab: HubSurfaceScreen) => void;
  readonly onEnabledChange?: (enabled: boolean) => void;
}

const SAMPLE_PROMPTS = [
  'Give me my Glance.',
  'What changed?',
  'When am I due next?',
  'Remind me five minutes before to bring the prototype.',
  'Show the next two things.',
] as const;

export function GlanceWearablePanel({
  accountScope,
  signedIn,
  accessToken,
  privacyCurtain,
  activeScenario,
  entries,
  hubSnapshot,
  facts,
  waitingOn,
  tasksGateway,
  notebookGateway,
  onSpeakText,
  onStopSpeech,
  onStartFocusTimer,
  onOpenNotebookPage,
  onSwitchHubTab,
  onEnabledChange,
}: GlanceWearablePanelProps): JSX.Element {
  const [settings, setSettings] = useState<WearableSettings>(() =>
    loadWearableSettings(accountScope),
  );
  const [routeInfo, setRouteInfo] = useState<DetectedAudioRouteInfo>({
    route: 'unverified',
    deviceLabel: 'Unverified browser audio',
    verifiable: false,
  });
  const [session, setSession] = useState<WearableSessionSnapshot>(() =>
    createInitialWearableSession({
      sessionId: `wear-${Date.now()}`,
      accountScope,
    }),
  );
  const [results, setResults] = useState<readonly WearableTurnResult[]>([]);
  const [textInput, setTextInput] = useState('');
  const [interimCaption, setInterimCaption] = useState('');
  const [busy, setBusy] = useState(false);
  const [showSettings, setShowSettings] = useState(false);

  // P2 Photo picker state
  const [photoConsent, setPhotoConsent] = useState(false);
  const [photoAttachment, setPhotoAttachment] = useState<WearableAttachmentRef | null>(null);
  const [photoOcrText, setPhotoOcrText] = useState('');
  const [selectedWhiteboardIds, setSelectedWhiteboardIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [resolvedProposalIds, setResolvedProposalIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  // Synthetic Mai pilot seam state (in-memory, never synced)
  const maiHostRef = useRef<MaiSyntheticAdapterHost | null>(null);
  if (!maiHostRef.current) {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://dayflow.local';
    maiHostRef.current = new MaiSyntheticAdapterHost([origin]);
  }
  const [maiCode, setMaiCode] = useState<string | null>(null);
  const [maiDevices, setMaiDevices] = useState<readonly MaiPairedDevice[]>([]);
  const [maiTestText, setMaiTestText] = useState('When am I due next?');

  const recRef = useRef<BrowserSpeechRecognitionLike | null>(null);
  const photoPoolRef = useRef(new TemporaryPhotoBufferPool());
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const updateSettings = useCallback(
    (patch: Partial<WearableSettings>) => {
      setSettings((prev) => {
        const next: WearableSettings = { ...prev, ...patch };
        saveWearableSettings(accountScope, next);
        if (patch.enabled !== undefined) {
          onEnabledChange?.(patch.enabled);
        }
        return next;
      });
    },
    [accountScope, onEnabledChange],
  );

  // Reload settings and wipe conversational context immediately on account switch (§7).
  useEffect(() => {
    setSettings(loadWearableSettings(accountScope));
    setSession((prev) =>
      createInitialWearableSession({
        sessionId: `wear-${Date.now()}`,
        accountScope,
        route: prev.route,
      }),
    );
    setResults([]);
    setMaiCode(null);
    setMaiDevices(maiHostRef.current?.listDevices(accountScope) ?? []);
  }, [accountScope]);

  // Audio route probing + immediate interruption on route change (§4 & §5).
  useEffect(() => {
    let active = true;
    void probeBrowserAudioRoute().then((info) => {
      if (!active) return;
      setRouteInfo(info);
      setSession((prev) => ({ ...prev, route: info.route }));
    });
    const unsub = subscribeAudioRouteChanges((info) => {
      if (!active) return;
      onStopSpeech();
      recRef.current?.stop();
      recRef.current = null;
      setRouteInfo(info);
      setSession((prev) => ({
        ...interruptWearableSession(prev, 'route_change'),
        route: info.route,
      }));
      showToast(`Audio route changed (${info.deviceLabel}). Private speech paused.`);
    });
    return () => {
      active = false;
      unsub();
    };
  }, [onStopSpeech]);

  // Privacy Curtain takes immediate precedence even mid-turn (§5).
  useEffect(() => {
    if (!privacyCurtain) return;
    onStopSpeech();
    recRef.current?.stop();
    recRef.current = null;
    setInterimCaption('');
    setSession((prev) => interruptWearableSession(prev, 'privacy_curtain'));
  }, [privacyCurtain, onStopSpeech]);

  // Clean up temporary photo buffers & speech recognition on unmount.
  useEffect(() => {
    const pool = photoPoolRef.current;
    return () => {
      recRef.current?.stop();
      recRef.current = null;
      pool.clearAll();
    };
  }, []);

  const effectiveRoute: WearableAudioRoute = settings.audioRouteConfirmed
    ? settings.confirmedRouteKind
    : routeInfo.route;

  const activePathLabel = useMemo(
    () =>
      describeActiveAudioPath(
        settings.syntheticMaiEnabled && maiDevices.some((d) => !d.revoked)
          ? 'synthetic_mai'
          : effectiveRoute === 'paired_headset'
            ? 'paired_headset'
            : 'phone_browser',
        effectiveRoute,
        settings.audioRouteConfirmed,
      ),
    [effectiveRoute, maiDevices, settings.audioRouteConfirmed, settings.syntheticMaiEnabled],
  );

  const handleOpenItem = useCallback(
    (link: WearableItemLink) => {
      if (link.pageId) {
        onOpenNotebookPage(link.pageId);
        return;
      }
      if (link.hubTab) {
        onSwitchHubTab(link.hubTab);
      }
    },
    [onOpenNotebookPage, onSwitchHubTab],
  );

  const buildExecutionContext = useCallback((): WearableExecutionContext => {
    const watch = loadMeetingWatch(accountScope);
    const notifPerm: WearableExecutionContext['notificationPermission'] =
      typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';

    return {
      accountScope,
      signedIn,
      accessToken,
      privacyCurtain,
      route: effectiveRoute,
      settings: settingsRef.current,
      activeScenario,
      entries,
      hubSnapshot,
      facts,
      waitingOn,
      notificationPermission: notifPerm,
      activeEventWatcherActive: watch !== null && watch.expiresAtMs > Date.now(),
      tasksGateway,
      notebookGateway,
      onFocusTimerStarted: onStartFocusTimer,
      onOpenItem: handleOpenItem,
      onStopSpeech,
    };
  }, [
    accessToken,
    accountScope,
    activeScenario,
    effectiveRoute,
    entries,
    facts,
    handleOpenItem,
    hubSnapshot,
    notebookGateway,
    onStartFocusTimer,
    onStopSpeech,
    privacyCurtain,
    signedIn,
    tasksGateway,
    waitingOn,
  ]);

  const submitTurn = useCallback(
    async (
      rawText: string,
      recognitionMs = 0,
      source: 'phone_browser' | 'paired_headset' = 'phone_browser',
    ) => {
      const trimmed = rawText.trim();
      if (!trimmed) return;
      setBusy(true);
      setSession((prev) => ({ ...prev, state: 'resolving' }));
      try {
        const tz =
          typeof Intl !== 'undefined'
            ? Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
            : 'UTC';
        const locale =
          settingsRef.current.language !== 'auto'
            ? settingsRef.current.language
            : typeof navigator !== 'undefined'
              ? navigator.language || 'en-US'
              : 'en-US';
        const turnId = `turn-${crypto.randomUUID()}`;
        const opId = `op-${crypto.randomUUID()}`;
        const attach: WearableAttachmentRef | undefined = photoAttachment
          ? {
              ...photoAttachment,
              extractedText: photoOcrText.trim() || photoAttachment.extractedText || '',
              consentConfirmed: photoConsent,
              keepOriginal: settingsRef.current.keepOriginalPhotos,
            }
          : undefined;

        const exec = await executeWearableTurn(
          {
            version: WEARABLE_CONTRACT_VERSION,
            source,
            sessionId: sessionRef.current.sessionId,
            turnId,
            operationId: opId,
            text: trimmed,
            ...(attach ? { attachmentRef: attach } : {}),
            locale,
            timeZone: tz,
            capturedAtMs: Date.now(),
            isFinal: true,
            recognitionMs,
          },
          sessionRef.current,
          buildExecutionContext(),
        );
        setSession(exec.nextSession);
        setResults((prev) => [exec.result, ...prev].slice(0, 12));
        if (!privacyCurtain && exec.result.spoken) {
          onSpeakText(exec.result.spoken);
        }
      } finally {
        setBusy(false);
      }
    },
    [
      buildExecutionContext,
      onSpeakText,
      photoAttachment,
      photoConsent,
      photoOcrText,
      privacyCurtain,
    ],
  );

  const stopListening = useCallback(() => {
    recRef.current?.stop();
    recRef.current = null;
    setInterimCaption('');
    onStopSpeech();
    setSession((prev) => interruptWearableSession(prev, 'user_stop'));
  }, [onStopSpeech]);

  const startListening = useCallback(() => {
    if (privacyCurtain) {
      showToast('Voice listening is disabled while Privacy Curtain is active.');
      return;
    }
    if (!settings.enabled) {
      showToast('Enable Voice & glasses first.');
      return;
    }
    const Ctor = getSpeechCtor();
    if (!Ctor) {
      showToast('Browser speech recognition is unavailable here. Use the text input below.');
      return;
    }
    if (recRef.current) {
      stopListening();
      return;
    }
    onStopSpeech();
    const rec = new Ctor();
    rec.lang =
      settings.language !== 'auto'
        ? settings.language
        : typeof navigator !== 'undefined'
          ? navigator.language || 'en-US'
          : 'en-US';
    rec.continuous = false;
    rec.interimResults = true;
    const startedAt = Date.now();
    let finalText = '';

    rec.onresult = (ev) => {
      let interim = '';
      for (let i = 0; i < ev.results.length; i += 1) {
        const r = ev.results[i];
        const transcript = r?.[0]?.transcript ?? '';
        if (r?.isFinal) finalText += `${transcript} `;
        else interim += transcript;
      }
      setInterimCaption(interim || finalText.trim());
    };
    rec.onerror = () => {
      recRef.current = null;
      setInterimCaption('');
      setSession((prev) => ({ ...prev, state: 'idle' }));
    };
    rec.onend = () => {
      recRef.current = null;
      const committed = finalText.trim();
      setInterimCaption('');
      setSession((prev) => ({ ...prev, state: 'idle' }));
      if (committed) {
        void submitTurn(
          committed,
          Math.max(0, Date.now() - startedAt),
          effectiveRoute === 'paired_headset' ? 'paired_headset' : 'phone_browser',
        );
      }
    };

    recRef.current = rec;
    setSession((prev) => ({ ...prev, state: 'listening' }));
    try {
      rec.start();
    } catch {
      recRef.current = null;
      setSession((prev) => ({ ...prev, state: 'idle' }));
    }
  }, [
    effectiveRoute,
    onStopSpeech,
    privacyCurtain,
    settings.enabled,
    settings.language,
    stopListening,
    submitTurn,
  ]);

  const handlePhotoFileChange = useCallback(
    async (file: File | null) => {
      if (!file) return;
      const stripped = await stripPhotoExifInBrowser(file, photoPoolRef.current);
      if (!stripped.ok) {
        showToast(stripped.error);
        return;
      }
      setPhotoAttachment({
        id: `photo-${crypto.randomUUID()}`,
        mimeType: stripped.blob.type || file.type,
        byteLength: stripped.blob.size,
        width: stripped.width,
        height: stripped.height,
        exifStripped: stripped.exifStripped,
        consentConfirmed: photoConsent,
        keepOriginal: settingsRef.current.keepOriginalPhotos,
        sourceKind: 'picker',
      });
      showToast('Photo sanitized (EXIF/GPS stripped). Ready for review.');
    },
    [photoConsent],
  );

  const discardPhoto = useCallback(() => {
    photoPoolRef.current.clearAll();
    setPhotoAttachment(null);
    setPhotoOcrText('');
    setSelectedWhiteboardIds(new Set());
  }, []);

  const handleApproveProposal = useCallback(
    async (proposal: WearablePhoneProposal) => {
      if (Date.now() >= proposal.expiresAtMs) {
        showToast('That draft expired. Ask again for a fresh draft.');
        return;
      }
      if (proposal.status === 'unsupported') {
        showToast('No supported provider connected for this draft. Copy it manually.');
        return;
      }
      const existing = await tasksGateway.read().catch(() => []);

      if (proposal.kind === 'task_draft' && proposal.taskPayload) {
        const p = proposal.taskPayload;
        const id = deterministicWearableTaskId(accountScope, p.operationId);
        const record = newTask(
          {
            title: p.title,
            due: p.dueDate ? { date: p.dueDate, time: p.dueTime ?? null } : null,
            remindBeforeMin: p.remindBeforeMin ?? null,
            tags: ['voice', 'mai-draft'],
          },
          existing,
          id,
          Date.now(),
        );
        await tasksGateway.run({ op: 'create', task: record }, p.operationId);
        setResolvedProposalIds((prev) => new Set([...prev, proposal.id]));
        showToast('Task confirmed and saved.');
        return;
      }

      if (proposal.kind === 'whiteboard_tasks' && proposal.candidateTasks) {
        const chosen = proposal.candidateTasks.filter((c) => selectedWhiteboardIds.has(c.id));
        if (chosen.length === 0) {
          showToast('Select at least one whiteboard item first.');
          return;
        }
        let known = existing;
        for (const item of chosen) {
          const opId = `${proposal.id}:${item.id}`;
          const record = newTask(
            { title: item.text, notes: item.supportingText, tags: ['whiteboard'] },
            known,
            deterministicWearableTaskId(accountScope, opId),
            Date.now(),
          );
          await tasksGateway.run({ op: 'create', task: record }, opId);
          known = [...known, record];
        }
        setResolvedProposalIds((prev) => new Set([...prev, proposal.id]));
        discardPhoto();
        showToast(`Saved ${chosen.length} selected whiteboard item(s).`);
        return;
      }

      if (proposal.kind === 'calendar_draft') {
        setResolvedProposalIds((prev) => new Set([...prev, proposal.id]));
        discardPhoto();
        onSwitchHubTab('calendar');
        showToast('Opened Calendar with your reviewed draft.');
        return;
      }

      if (proposal.kind === 'running_late_message') {
        setResolvedProposalIds((prev) => new Set([...prev, proposal.id]));
        onSwitchHubTab('mail');
        showToast('Opened Mail Studio with your running-late draft for final send.');
      }
    },
    [accountScope, discardPhoto, onSwitchHubTab, selectedWhiteboardIds, tasksGateway],
  );

  const handleGenerateMaiPairing = useCallback(() => {
    const host = maiHostRef.current;
    if (!host) return;
    const now = Date.now();
    const issued = host.issuePairingCode({
      accountScope,
      allowedConversationId: 'conv-glance-pilot-1',
      expectedSenderId: 'wearer-self',
      expectedParticipants: ['wearer-self', 'glance-assistant'],
      nowMs: now,
    });
    setMaiCode(issued.code);
    showToast(`One-use pairing code issued: ${issued.code}`);
  }, [accountScope]);

  const handlePairSyntheticAdapter = useCallback(() => {
    const host = maiHostRef.current;
    if (!host || !maiCode) return;
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://dayflow.local';
    const res = host.redeemPairingCode({
      code: maiCode,
      adapterInstanceId: `synth-mai-${Date.now().toString(36)}`,
      origin,
      nowMs: Date.now(),
    });
    if (!res.ok) {
      showToast(res.error);
      return;
    }
    setMaiCode(null);
    setMaiDevices(host.listDevices(accountScope));
    showToast('Synthetic Mai adapter paired (AI_CHAT only, revocable).');
  }, [accountScope, maiCode]);

  const handleRunSyntheticMaiTurn = useCallback(async () => {
    const host = maiHostRef.current;
    const activeDev = maiDevices.find((d) => !d.revoked);
    if (!host || !activeDev) {
      showToast('Pair a synthetic adapter instance first.');
      return;
    }
    const res = await host.handleEnvelope({
      envelope: {
        origin: activeDev.origin,
        adapterInstanceId: activeDev.adapterInstanceId,
        capabilityToken: activeDev.capabilityToken,
        action: 'AI_CHAT',
        direction: 'incoming',
        messageId: `synth-msg-${Date.now()}`,
        conversationId: activeDev.allowedConversationId,
        senderId: activeDev.expectedSenderId,
        participants: activeDev.expectedParticipants,
        sentAtMs: Date.now(),
        text: maiTestText,
      },
      workspaceOpen: true,
      session: sessionRef.current,
      ctx: buildExecutionContext(),
    });
    setMaiDevices(host.listDevices(accountScope));
    if (res.ok && res.turnResult) {
      setResults((prev) => [res.turnResult as WearableTurnResult, ...prev].slice(0, 12));
      if (res.nextSession) setSession(res.nextSession);
      showToast('Synthetic Mai turn completed.');
    } else {
      showToast(`Mai seam dropped message: ${res.dropReason ?? 'rejected'}`);
    }
  }, [accountScope, buildExecutionContext, maiDevices, maiTestText]);

  const latest = results[0] ?? null;

  return (
    <div className="df-glance-body df-wearable">
      {/* Status & active path header */}
      <section className="df-glance-card df-wearable__header">
        <div className="df-glance-row">
          <div>
            <h3>Voice &amp; glasses</h3>
            <p className="df-bento-muted">
              Active path: <strong>{activePathLabel}</strong> · State:{' '}
              <span className="df-glance-badge">{session.state}</span>
            </p>
          </div>
          <div className="df-glance-toolbar__group">
            <button
              type="button"
              className="df-cat-chip"
              aria-pressed={settings.enabled}
              onClick={() => updateSettings({ enabled: !settings.enabled })}
            >
              {settings.enabled ? 'Enabled' : 'Disabled'}
            </button>
            <button
              type="button"
              className="df-glance-chip"
              aria-pressed={showSettings}
              onClick={() => setShowSettings((v) => !v)}
            >
              {showSettings ? 'Hide controls' : 'Controls'}
            </button>
          </div>
        </div>

        <div className="df-wearable__badges">
          <span className="df-glance-badge">
            {settings.publicListening ? 'Public listening (counts & times)' : 'Private route mode'}
          </span>
          <span className="df-glance-badge">{routeInfo.deviceLabel}</span>
          {privacyCurtain ? (
            <span className="df-glance-badge df-glance-badge--warn">Privacy Curtain active</span>
          ) : null}
        </div>
      </section>

      {!settings.enabled ? (
        <section className="df-glance-card">
          <p className="df-bento-muted">
            Voice &amp; glasses starts disabled by default. Turn it on to ask Glance what changed,
            check your next meeting, capture reminders, or test the synthetic Mai pilot seam.
          </p>
          <button
            type="button"
            className="df-ws-action-btn df-ws-action-btn--primary"
            onClick={() => updateSettings({ enabled: true })}
          >
            Enable Voice &amp; glasses
          </button>
        </section>
      ) : (
        <>
          {/* Foreground Listening & Text Alternative */}
          <section className="df-glance-card">
            <div className="df-wearable__listen-bar">
              {session.state === 'listening' ? (
                <button type="button" className="df-ws-action-btn" onClick={stopListening}>
                  <Icon name="mic-off" size={14} /> Stop listening
                </button>
              ) : (
                <button
                  type="button"
                  className="df-ws-action-btn df-ws-action-btn--primary"
                  disabled={privacyCurtain || busy}
                  onClick={startListening}
                >
                  <Icon name="mic" size={14} /> Start turn
                </button>
              )}
              <button
                type="button"
                className="df-glance-chip"
                onClick={() => void submitTurn('Stop')}
              >
                Stop
              </button>
              <button
                type="button"
                className="df-glance-chip"
                onClick={() => void submitTurn('Repeat')}
              >
                Repeat
              </button>
              <button
                type="button"
                className="df-glance-chip"
                onClick={() => void submitTurn('More')}
              >
                More
              </button>
              <button
                type="button"
                className="df-glance-chip"
                disabled={!latest?.itemLink}
                onClick={() => void submitTurn('Open on phone')}
              >
                Open on phone
              </button>
            </div>

            {interimCaption ? (
              <div className="df-bento-muted" role="status">
                Hearing: {interimCaption}
              </div>
            ) : null}

            <form
              className="df-wearable__form"
              onSubmit={(e) => {
                e.preventDefault();
                const val = textInput.trim();
                if (!val) return;
                setTextInput('');
                void submitTurn(val);
              }}
            >
              <input
                type="text"
                className="df-glance-input"
                aria-label="Type a voice or glasses command"
                placeholder="Type a turn (works offline with speech off)…"
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
              />
              <button
                type="submit"
                className="df-ws-action-btn df-ws-action-btn--primary"
                disabled={busy || !textInput.trim()}
              >
                Send
              </button>
            </form>

            <fieldset className="df-glance-chips" aria-label="Sample voice turns">
              {SAMPLE_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className="df-glance-chip"
                  disabled={busy}
                  onClick={() => void submitTurn(prompt)}
                >
                  {prompt}
                </button>
              ))}
            </fieldset>
          </section>

          {/* Latest Spoken Output + Private Phone Detail Card */}
          {latest ? (
            <section className="df-glance-card df-wearable__result" aria-live="polite">
              <div className="df-glance-row">
                <strong>Spoken answer</strong>
                <span className="df-glance-badge">
                  {countSpokenWords(latest.spoken)} words ·{' '}
                  {latest.redactedForPublic ? 'Public-safe' : 'Private'}
                </span>
              </div>
              <p className="df-wearable__spoken">{latest.spoken}</p>
              <div className="df-bento-muted">
                Intent: {latest.intent} · Status: {latest.status} · Latency:{' '}
                {latest.latency.totalMs}
                ms
              </div>

              {latest.clarification && latest.clarification.options.length > 0 ? (
                <div className="df-glance-chips">
                  {latest.clarification.options.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className="df-glance-chip df-glance-chip--accent"
                      onClick={() => void submitTurn(opt.spokenLabel)}
                    >
                      {opt.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="df-glance-chip"
                    onClick={() => void submitTurn('Cancel')}
                  >
                    Cancel
                  </button>
                </div>
              ) : null}

              {latest.phoneCard && !privacyCurtain ? (
                <div className="df-wearable__phone-card">
                  <div className="df-glance-row">
                    <strong>{latest.phoneCard.title}</strong>
                    <span className="df-bento-muted">{latest.phoneCard.provenance}</span>
                  </div>

                  {latest.phoneCard.displayCard ? (
                    <section
                      className="df-wearable__display-card"
                      aria-label="Glanceable display card"
                    >
                      {latest.phoneCard.displayCard.map((item) => (
                        <div
                          key={`${item.timeLabel}-${item.shortLabel}`}
                          className="df-wearable__display-row"
                        >
                          <span className="df-wearable__display-time">{item.timeLabel}</span>
                          <span className="df-wearable__display-label">{item.shortLabel}</span>
                        </div>
                      ))}
                    </section>
                  ) : null}

                  <ul className="df-wearable__lines">
                    {latest.phoneCard.lines.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>

                  <div className="df-glance-toolbar__group">
                    {latest.phoneCard.itemLink ? (
                      <button
                        type="button"
                        className="df-glance-chip df-glance-chip--link"
                        onClick={() => handleOpenItem(latest.phoneCard!.itemLink!)}
                      >
                        Open in DayFlow
                      </button>
                    ) : null}
                    {latest.undoRef ? (
                      <button
                        type="button"
                        className="df-glance-chip"
                        onClick={() => void submitTurn('Undo')}
                      >
                        Undo
                      </button>
                    ) : null}
                  </div>

                  {latest.phoneCard.proposal &&
                  !resolvedProposalIds.has(latest.phoneCard.proposal.id) ? (
                    <div className="df-wearable__proposal">
                      <div className="df-bento-muted">
                        Destination: <strong>{latest.phoneCard.proposal.destination}</strong> ·{' '}
                        {latest.phoneCard.proposal.source}
                      </div>

                      {latest.phoneCard.proposal.candidateTasks ? (
                        <div className="df-wearable__candidates">
                          {latest.phoneCard.proposal.candidateTasks.map((c) => {
                            const checked = selectedWhiteboardIds.has(c.id);
                            return (
                              <label key={c.id} className="df-wearable__check-row">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setSelectedWhiteboardIds((prev) => {
                                      const next = new Set(prev);
                                      if (checked) next.delete(c.id);
                                      else next.add(c.id);
                                      return next;
                                    })
                                  }
                                />
                                <span>
                                  {c.text} <em className="df-bento-muted">({c.supportingText})</em>
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      ) : null}

                      <div className="df-glance-toolbar__group">
                        <button
                          type="button"
                          className="df-ws-action-btn df-ws-action-btn--primary"
                          disabled={latest.phoneCard.proposal.status === 'unsupported'}
                          onClick={() => void handleApproveProposal(latest.phoneCard!.proposal!)}
                        >
                          Confirm on phone
                        </button>
                        <button
                          type="button"
                          className="df-glance-chip"
                          onClick={() =>
                            setResolvedProposalIds(
                              (prev) => new Set([...prev, latest.phoneCard!.proposal!.id]),
                            )
                          }
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </section>
          ) : null}

          {/* P2 Photo Picker (opt-in) */}
          {settings.photoCaptureEnabled ? (
            <section className="df-glance-card">
              <div className="df-glance-row">
                <h3>Photo to draft (picker)</h3>
                {photoAttachment ? (
                  <button type="button" className="df-glance-chip" onClick={discardPhoto}>
                    Discard photo
                  </button>
                ) : null}
              </div>
              <label className="df-wearable__check-row">
                <input
                  type="checkbox"
                  checked={photoConsent}
                  onChange={(e) => setPhotoConsent(e.target.checked)}
                />
                <span>I confirm permission to capture this flyer, page, or whiteboard.</span>
              </label>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                aria-label="Choose photo for event or whiteboard extraction"
                onChange={(e) => void handlePhotoFileChange(e.target.files?.[0] ?? null)}
              />
              <textarea
                className="df-glance-input"
                rows={3}
                aria-label="Extracted or pasted text from selected photo"
                placeholder="Extracted text (local OCR or pasted flyer/whiteboard text; treated strictly as untrusted data)…"
                value={photoOcrText}
                onChange={(e) => setPhotoOcrText(e.target.value)}
              />
              <div className="df-glance-toolbar__group">
                <button
                  type="button"
                  className="df-glance-chip"
                  disabled={!photoAttachment || !photoConsent}
                  onClick={() => void submitTurn('Save this event.')}
                >
                  Save event draft
                </button>
                <button
                  type="button"
                  className="df-glance-chip"
                  disabled={!photoAttachment || !photoConsent}
                  onClick={() => void submitTurn('Pull out my action items.')}
                >
                  Extract action items
                </button>
                <button
                  type="button"
                  className="df-glance-chip"
                  disabled={!photoOcrText.trim()}
                  onClick={() => void submitTurn('Read the next step.')}
                >
                  Read next step
                </button>
              </div>
            </section>
          ) : null}

          {/* Guided Setup, Kill Switches & Synthetic Mai Pilot */}
          {showSettings ? (
            <section className="df-glance-card">
              <h3>Setup &amp; kill switches</h3>
              <div className="df-glance-row">
                <label htmlFor="df-wearable-lang">Language</label>
                <select
                  id="df-wearable-lang"
                  className="df-glance-select"
                  value={settings.language}
                  onChange={(e) => updateSettings({ language: e.target.value })}
                >
                  {GLANCE_LANGUAGES.map(([code, label]) => (
                    <option key={code} value={code}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="df-glance-row">
                <span>Test audio route (nonsensitive)</span>
                <button
                  type="button"
                  className="df-glance-chip"
                  disabled={privacyCurtain}
                  onClick={() =>
                    onSpeakText(
                      'Testing audio route. Public listening speaks counts and times only.',
                    )
                  }
                >
                  Play test phrase
                </button>
              </div>
              <div className="df-glance-row">
                <span>Confirm paired headset route</span>
                <button
                  type="button"
                  className="df-cat-chip"
                  aria-pressed={settings.audioRouteConfirmed}
                  onClick={() =>
                    updateSettings({
                      audioRouteConfirmed: !settings.audioRouteConfirmed,
                      confirmedRouteKind: !settings.audioRouteConfirmed
                        ? 'paired_headset'
                        : 'unverified',
                    })
                  }
                >
                  {settings.audioRouteConfirmed ? 'Confirmed' : 'Unverified'}
                </button>
              </div>
              <div className="df-glance-row">
                <span>Public listening (suppress titles)</span>
                <button
                  type="button"
                  className="df-cat-chip"
                  aria-pressed={settings.publicListening}
                  onClick={() => updateSettings({ publicListening: !settings.publicListening })}
                >
                  {settings.publicListening ? 'On' : 'Off'}
                </button>
              </div>
              <div className="df-glance-row">
                <span>Cloud speech (STT/TTS)</span>
                <button
                  type="button"
                  className="df-cat-chip"
                  aria-pressed={settings.cloudSpeechEnabled}
                  onClick={() =>
                    updateSettings({ cloudSpeechEnabled: !settings.cloudSpeechEnabled })
                  }
                >
                  {settings.cloudSpeechEnabled ? 'On' : 'Off'}
                </button>
              </div>
              <div className="df-glance-row">
                <span>Related mail in Meeting Prep</span>
                <button
                  type="button"
                  className="df-cat-chip"
                  aria-pressed={settings.meetingPrepMailOptIn}
                  onClick={() =>
                    updateSettings({
                      meetingPrepMailOptIn: !settings.meetingPrepMailOptIn,
                      permittedSources: {
                        ...settings.permittedSources,
                        mail: !settings.meetingPrepMailOptIn,
                      },
                    })
                  }
                >
                  {settings.meetingPrepMailOptIn ? 'On' : 'Off'}
                </button>
              </div>
              <div className="df-glance-row">
                <span>Photo capture (picker to draft)</span>
                <button
                  type="button"
                  className="df-cat-chip"
                  aria-pressed={settings.photoCaptureEnabled}
                  onClick={() =>
                    updateSettings({ photoCaptureEnabled: !settings.photoCaptureEnabled })
                  }
                >
                  {settings.photoCaptureEnabled ? 'On' : 'Off'}
                </button>
              </div>
              <div className="df-glance-row">
                <span>Proactive meeting watcher (max {settings.dailyProactiveCap}/day)</span>
                <button
                  type="button"
                  className="df-cat-chip"
                  aria-pressed={settings.proactiveAlertsEnabled}
                  onClick={() => {
                    const next = !settings.proactiveAlertsEnabled;
                    updateSettings({ proactiveAlertsEnabled: next });
                    if (!next) saveMeetingWatch(null, accountScope);
                  }}
                >
                  {settings.proactiveAlertsEnabled ? 'On' : 'Off'}
                </button>
              </div>
              <div className="df-glance-row">
                <span>Synthetic Mai pilot seam (ADR-0016)</span>
                <button
                  type="button"
                  className="df-cat-chip"
                  aria-pressed={settings.syntheticMaiEnabled}
                  onClick={() => {
                    const next = !settings.syntheticMaiEnabled;
                    updateSettings({ syntheticMaiEnabled: next });
                    if (!next) {
                      maiHostRef.current?.revokeAllForAccount(accountScope);
                      setMaiDevices(maiHostRef.current?.listDevices(accountScope) ?? []);
                    }
                  }}
                >
                  {settings.syntheticMaiEnabled ? 'On' : 'Off'}
                </button>
              </div>
              <div className="df-glance-row">
                <span>Reset spoken checkpoint</span>
                <button
                  type="button"
                  className="df-glance-chip"
                  onClick={() => {
                    clearSpokenCheckpoint(accountScope);
                    showToast('Spoken change checkpoint cleared.');
                  }}
                >
                  Clear checkpoint
                </button>
              </div>

              {settings.syntheticMaiEnabled ? (
                <div className="df-wearable__mai-box">
                  <strong>Synthetic Mai pilot seam</strong>
                  <p className="df-bento-muted">
                    Pinned seam commit {MAI_UPSTREAM_COMMIT.slice(0, 8)} · AI_CHAT only · zero
                    external credentials or cookies.
                  </p>
                  <div className="df-glance-toolbar__group">
                    <button
                      type="button"
                      className="df-glance-chip"
                      onClick={handleGenerateMaiPairing}
                    >
                      Issue one-use pairing code
                    </button>
                    {maiCode ? (
                      <button
                        type="button"
                        className="df-glance-chip df-glance-chip--accent"
                        onClick={handlePairSyntheticAdapter}
                      >
                        Pair synthetic adapter ({maiCode})
                      </button>
                    ) : null}
                  </div>
                  {maiDevices.length > 0 ? (
                    <div className="df-wearable__devices">
                      {maiDevices.map((dev) => (
                        <div key={dev.adapterInstanceId} className="df-glance-row">
                          <span>
                            {dev.adapterInstanceId}{' '}
                            <span className="df-glance-badge">
                              {dev.revoked ? 'Revoked' : 'Paired'}
                            </span>
                          </span>
                          {!dev.revoked ? (
                            <button
                              type="button"
                              className="df-glance-chip"
                              onClick={() => {
                                maiHostRef.current?.revokeDevice(dev.adapterInstanceId);
                                setMaiDevices(maiHostRef.current?.listDevices(accountScope) ?? []);
                                showToast('Disconnected synthetic Mai adapter.');
                              }}
                            >
                              Disconnect
                            </button>
                          ) : null}
                        </div>
                      ))}
                      <div className="df-wearable__form">
                        <input
                          type="text"
                          className="df-glance-input"
                          aria-label="Synthetic Mai fixture message"
                          value={maiTestText}
                          onChange={(e) => setMaiTestText(e.target.value)}
                        />
                        <button
                          type="button"
                          className="df-glance-chip"
                          onClick={() => void handleRunSyntheticMaiTurn()}
                        >
                          Send fixture
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
