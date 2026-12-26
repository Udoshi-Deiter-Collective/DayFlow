import { type JSX, useCallback, useEffect, useRef, useState } from 'react';
import type { RankedWatchEntry } from '../../state/boardModel';
import { newTask } from '../../tasks/taskModel';
import { Icon } from '../../ui/Icon';
import { showToast } from '../../ui/Toast';
import type { GlanceHubSnapshot } from '../glanceHubEngine';
import type { GlanceFact, GlanceWaitingOnItem } from '../glanceStore';
import type { HubSurfaceScreen } from '../glanceSurfaceContext';
import { GlanceWearableMai } from './GlanceWearableMai';
import { GlanceWearablePhoto } from './GlanceWearablePhoto';
import { GlanceWearableDrafts, GlanceWearableResult } from './GlanceWearableResult';
import { GlanceWearableSetup } from './GlanceWearableSetup';
import type {
  MaiAdapterResponse,
  MaiIncomingEnvelope,
  MaiSyntheticAdapterHost,
} from './maiAdapter';
import {
  createInitialWearableSession,
  describeActiveAudioPath,
  WEARABLE_CONTRACT_VERSION,
  type WearableAttachmentRef,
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
  type WearableTurnExecution,
} from './wearableExecutor';
import { createWearableMic, installLocalSpeech } from './wearableMic';
import {
  type DetectedAudioRouteInfo,
  loadWearableSettings,
  probeAfterPermission,
  probeBrowserAudioRoute,
  saveWearableSettings,
  subscribeAudioRouteChanges,
} from './wearableStore';
import './wearable.css';

export interface GlanceWearablePanelProps {
  readonly accountScope: string;
  readonly signedIn: boolean;
  readonly accessToken: string | null;
  readonly privacyCurtain: boolean;
  readonly entries: readonly RankedWatchEntry[];
  readonly loadSnapshot: () => Promise<GlanceHubSnapshot | null>;
  readonly facts: readonly GlanceFact[];
  readonly waitingOn: readonly GlanceWaitingOnItem[];
  readonly tasksGateway: WearableTaskGateway;
  readonly notebookGateway: WearableNotebookGateway;
  readonly onSpeakText: (text: string, onDeviceOnly: boolean) => void;
  readonly onStopSpeech: () => void;
  readonly onStartFocusTimer: (durationMin: number, label: string, endsAtMs: number) => void;
  readonly onOpenNotebookPage: (pageId: string) => void;
  readonly onSwitchHubTab: (tab: HubSurfaceScreen) => void;
  /** Hands out the function that silences this panel, and takes it back with null. */
  readonly onStopReady: (stop: (() => void) | null) => void;
}

const SAMPLE_PROMPTS = [
  'Give me my Glance.',
  'What changed?',
  'When am I due next?',
  'Remind me five minutes before to bring the prototype.',
  'Show the next two things.',
] as const;

const UNKNOWN_ROUTE: DetectedAudioRouteInfo = {
  route: 'unverified',
  deviceLabel: 'Unknown audio device',
  verifiable: false,
};
/** Commands are understood in English only, so nothing else is listened for. */
const LOCALE =
  typeof navigator !== 'undefined' && navigator.language.startsWith('en')
    ? navigator.language
    : 'en-US';

const timeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const isDraft = (p: WearablePhoneProposal): boolean =>
  p.kind === 'calendar_draft' || p.kind === 'running_late_message';

/** Mounted once for each account (`key`), so nothing of one person is left for the next. */
export function GlanceWearablePanel(props: GlanceWearablePanelProps): JSX.Element {
  const { accountScope, privacyCurtain, onStopReady } = props;
  const propsRef = useRef(props);
  propsRef.current = props;

  const [settings, setSettings] = useState<WearableSettings>(() =>
    loadWearableSettings(accountScope),
  );
  const [route, setRoute] = useState<DetectedAudioRouteInfo>(UNKNOWN_ROUTE);
  /** The headset that was confirmed. Never stored: it holds until any audio device changes. */
  const headsetRef = useRef<string | null>(null);
  const [headset, setHeadsetState] = useState<string | null>(null);
  const [session, setSessionState] = useState<WearableSessionSnapshot>(() =>
    createInitialWearableSession({ sessionId: `wear-${crypto.randomUUID()}`, accountScope }),
  );
  const sessionRef = useRef(session);
  const [latest, setLatest] = useState<WearableTurnResult | null>(null);
  const [drafts, setDrafts] = useState<readonly WearablePhoneProposal[]>([]);
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set());
  const [textInput, setTextInput] = useState('');
  const [caption, setCaption] = useState('');
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showSetup, setShowSetup] = useState(false);
  const [mic] = useState(createWearableMic);
  const [speechPack, setSpeechPack] = useState<'idle' | 'needed' | 'installing'>('idle');
  const [inputId, setInputId] = useState('');
  const [testResult, setTestResult] = useState('');
  /** Counts up whenever a turn begins or is stopped. A turn may act only while its number is current. */
  const turnRef = useRef(0);

  const setSession = useCallback((next: WearableSessionSnapshot): void => {
    sessionRef.current = next;
    setSessionState(next);
  }, []);
  const setHeadset = useCallback((label: string | null): void => {
    headsetRef.current = label;
    setHeadsetState(label);
  }, []);

  const stopTurn = useCallback((): void => {
    turnRef.current += 1;
    mic.cancel();
    propsRef.current.onStopSpeech();
    setListening(false);
    setBusy(false);
    setCaption('');
    setTestResult('');
  }, [mic]);

  useEffect(() => {
    onStopReady(stopTurn);
    return () => {
      onStopReady(null);
      stopTurn();
    };
  }, [onStopReady, stopTurn]);

  useEffect(() => {
    if (!privacyCurtain) return;
    stopTurn();
    setSession({ ...sessionRef.current, pendingClarification: null, lastResult: null });
  }, [privacyCurtain, setSession, stopTurn]);

  const applyRoute = useCallback(
    (info: DetectedAudioRouteInfo): void => {
      setRoute(info);
      if (info.route !== 'paired_headset' || info.deviceLabel !== headsetRef.current) {
        setHeadset(null);
      }
    },
    [setHeadset],
  );

  // While it is off, nothing here looks at audio devices or listens for anything.
  useEffect(() => {
    if (!settings.enabled) return;
    let active = true;
    const probe = (): void => {
      void probeBrowserAudioRoute().then((info) => {
        if (active) applyRoute(info);
      });
    };
    probe();
    const unsubscribe = subscribeAudioRouteChanges(() => {
      if (headsetRef.current !== null) {
        showToast('An audio device changed. Confirm your headset again for private answers.');
      }
      setHeadset(null);
      stopTurn();
      probe();
    });
    const onHidden = (): void => {
      if (document.visibilityState === 'hidden') {
        stopTurn();
        setHeadset(null);
      }
    };
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      active = false;
      unsubscribe();
      document.removeEventListener('visibilitychange', onHidden);
    };
  }, [applyRoute, setHeadset, settings.enabled, stopTurn]);

  const updateSettings = (patch: Partial<WearableSettings>): void => {
    const next = { ...settings, ...patch };
    stopTurn();
    setSettings(next);
    saveWearableSettings(accountScope, next);
    if (!next.enabled) {
      setHeadset(null);
      setInputId('');
      setRoute(UNKNOWN_ROUTE);
    }
  };

  const openItem = (link: WearableItemLink): void => {
    if (link.pageId) props.onOpenNotebookPage(link.pageId);
    else if (link.hubTab) props.onSwitchHubTab(link.hubTab);
  };

  const context = (isCurrent: () => boolean): WearableExecutionContext => {
    const p = propsRef.current;
    return {
      accountScope,
      signedIn: p.signedIn,
      accessToken: p.accessToken,
      privacyCurtain: p.privacyCurtain,
      route: headsetRef.current === null ? route.route : 'paired_headset',
      routeConfirmed: headsetRef.current !== null,
      settings,
      entries: p.entries,
      hubSnapshot: null,
      loadSnapshot: p.loadSnapshot,
      facts: p.facts,
      waitingOn: p.waitingOn,
      notificationPermission:
        typeof Notification === 'undefined' ? 'unsupported' : Notification.permission,
      tasksGateway: p.tasksGateway,
      notebookGateway: p.notebookGateway,
      onFocusTimerStarted: p.onStartFocusTimer,
      onOpenItem: openItem,
      isCurrent,
    };
  };

  /** Runs one turn. Its answer is shown and spoken only if nothing stopped it on the way. */
  const runTurn = async <T,>(
    act: (ctx: WearableExecutionContext) => Promise<T>,
    done: (value: T) => WearableTurnExecution | null,
  ): Promise<T | null> => {
    if (!settings.enabled || propsRef.current.privacyCurtain) return null;
    stopTurn();
    const mine = turnRef.current;
    const isCurrent = (): boolean => turnRef.current === mine && !propsRef.current.privacyCurtain;
    setBusy(true);
    try {
      if (headsetRef.current !== null) {
        const info = await probeBrowserAudioRoute();
        if (!isCurrent()) return null;
        applyRoute(info);
      }
      const value = await act(context(isCurrent));
      const exec = done(value);
      if (!isCurrent()) {
        const { status, intent } = exec?.result ?? {};
        if (status === 'saved' && (intent === 'createTask' || intent === 'saveNote')) {
          showToast('This had already been saved when you stopped.');
        }
        return null;
      }
      if (exec === null) return value;
      const { result } = exec;
      setSession(exec.nextSession);
      setLatest(result);
      const proposal = result.phoneCard?.proposal;
      if (proposal !== undefined && isDraft(proposal)) {
        setDrafts((prev) => [proposal, ...prev]);
      }
      propsRef.current.onSpeakText(result.spoken, !settings.cloudSpeechEnabled);
      return value;
    } catch {
      if (isCurrent()) showToast('That did not work. Look in DayFlow before you try it again.');
      return null;
    } finally {
      if (turnRef.current === mine) setBusy(false);
    }
  };

  const submit = (
    raw: string,
    extra: {
      readonly recognitionMs?: number;
      readonly selectedOptionId?: string;
      readonly attachmentRef?: WearableAttachmentRef;
    } = {},
  ): void => {
    const text = raw.trim();
    if (text === '') return;
    const id = crypto.randomUUID();
    void runTurn(
      (ctx) =>
        executeWearableTurn(
          {
            version: WEARABLE_CONTRACT_VERSION,
            source: ctx.routeConfirmed ? 'paired_headset' : 'phone_browser',
            sessionId: sessionRef.current.sessionId,
            turnId: `turn-${id}`,
            operationId: `op-${id}`,
            text: text.slice(0, 1_000),
            locale: LOCALE,
            timeZone: timeZone(),
            capturedAtMs: Date.now(),
            isFinal: true,
            ...extra,
          },
          sessionRef.current,
          ctx,
        ),
      (exec) => exec,
    );
  };
  const submitRef = useRef(submit);
  submitRef.current = submit;

  const downloadSpeech = async (): Promise<void> => {
    setSpeechPack('installing');
    const installed = await installLocalSpeech(LOCALE);
    setSpeechPack(installed ? 'idle' : 'needed');
    showToast(
      installed
        ? 'Speech is ready. Try your microphone again.'
        : 'Speech download failed. Check your browser settings.',
    );
  };

  const checkDevices = async (): Promise<void> => {
    stopTurn();
    const mine = turnRef.current;
    const info = await probeAfterPermission();
    if (mine !== turnRef.current) return;
    applyRoute(info);
    if (!info.inputs?.length)
      showToast('Allow microphone access and check your Bluetooth connection.');
  };

  const listen = async (testOnly = false): Promise<void> => {
    stopTurn();
    const startedAt = Date.now();
    if (testOnly) setTestResult('Listening for a test phrase…');
    setListening(true);
    const outcome = await mic.start({
      lang: LOCALE,
      ...(inputId ? { deviceId: inputId } : {}),
      onDeviceOnly: !settings.cloudSpeechEnabled,
      onCaption: setCaption,
      onDone: (text, blocked) => {
        setListening(false);
        setCaption('');
        if (blocked) {
          setTestResult('');
          showToast('The microphone is blocked. Allow it in your browser, or type.');
        } else if (testOnly) {
          setTestResult(
            text
              ? `Heard “${text}”`
              : 'No speech detected. Check your microphone and speech settings.',
          );
        } else if (text !== '') {
          submitRef.current(text, { recognitionMs: Math.max(0, Date.now() - startedAt) });
        }
      },
    });
    if (outcome === 'cancelled') return;
    if (outcome === 'listening') {
      setSpeechPack('idle');
      return;
    }
    setListening(false);
    setTestResult('');
    if (outcome === 'downloadable') {
      setSpeechPack('needed');
      return;
    }
    showToast(
      outcome === 'not_on_device'
        ? 'This browser cannot recognise speech on the device. Type instead, or turn on Cloud speech under Controls.'
        : outcome === 'unsupported'
          ? 'This browser cannot recognise speech. Type instead.'
          : 'The microphone could not be started. Type instead.',
    );
  };

  const confirmHeadset = async (): Promise<void> => {
    if (headset !== null) {
      stopTurn();
      setHeadset(null);
      return;
    }
    const mine = turnRef.current;
    const info = await probeAfterPermission();
    if (turnRef.current !== mine || propsRef.current.privacyCurtain) return;
    setRoute(info);
    if (info.route === 'paired_headset') setHeadset(info.deviceLabel);
    else showToast('Your browser shows no headset, so names stay on the screen.');
  };

  const close = (id: string): void => setClosed((prev) => new Set([...prev, id]));

  const save = async (
    proposal: WearablePhoneProposal,
    chosen: ReadonlySet<string>,
  ): Promise<void> => {
    if (Date.now() >= proposal.expiresAtMs) {
      showToast('That draft is too old. Ask again for a new one.');
      return;
    }
    const { taskPayload: single, candidateTasks = [] } = proposal;
    const wanted = single
      ? [
          {
            opId: single.operationId,
            fields: {
              title: single.title,
              due: single.dueDate ? { date: single.dueDate, time: single.dueTime ?? null } : null,
              remindBeforeMin: single.remindBeforeMin ?? null,
              tags: ['voice', 'mai-draft'],
            },
          },
        ]
      : candidateTasks
          .filter((c) => chosen.has(c.id))
          .map((c) => ({
            opId: `${proposal.id}:${c.id}`,
            fields: { title: c.text, notes: c.supportingText, tags: ['whiteboard'] },
          }));
    if (wanted.length === 0) {
      showToast('Choose at least one.');
      return;
    }
    const mine = turnRef.current;
    const { tasksGateway } = props;
    try {
      let known = await tasksGateway.read();
      for (const { opId, fields } of wanted) {
        // The curtain, a change of account and leaving the tab all count the turn on.
        if (turnRef.current !== mine) return;
        const id = deterministicWearableTaskId(accountScope, opId);
        if (known.some((t) => t.id === id)) continue;
        const task = newTask(fields, known, id, Date.now());
        await tasksGateway.run({ op: 'create', task }, opId);
        known = [...known, task];
      }
      close(proposal.id);
      showToast(wanted.length === 1 ? 'Task saved.' : `${wanted.length} tasks saved.`);
    } catch {
      showToast('Not everything could be saved. Press again to save the rest.');
    }
  };

  const onMai = (
    host: MaiSyntheticAdapterHost,
    envelope: MaiIncomingEnvelope,
  ): Promise<MaiAdapterResponse | null> =>
    runTurn(
      (ctx) =>
        host.handleEnvelope({ envelope, workspaceOpen: true, session: sessionRef.current, ctx }),
      (res) =>
        res.turnResult && res.nextSession
          ? { result: res.turnResult, nextSession: res.nextSession }
          : null,
    );

  const path = describeActiveAudioPath(
    headset === null ? 'phone_browser' : 'paired_headset',
    headset === null ? route.route : 'paired_headset',
    headset !== null,
  );

  return (
    <div className="df-glance-body df-wearable">
      <section className="df-glance-card" aria-label="Voice and glasses">
        <div className="df-glance-row">
          <h3>Voice &amp; glasses</h3>
          <div className="df-glance-toolbar__group">
            <button
              type="button"
              className="df-cat-chip"
              aria-label="Voice and glasses"
              aria-pressed={settings.enabled}
              onClick={() => updateSettings({ enabled: !settings.enabled })}
            >
              {settings.enabled ? 'On' : 'Off'}
            </button>
            {settings.enabled && !privacyCurtain ? (
              <button
                type="button"
                className="df-glance-chip"
                aria-expanded={showSetup}
                onClick={() => setShowSetup((v) => !v)}
              >
                Controls
              </button>
            ) : null}
          </div>
        </div>
        {!settings.enabled ? (
          <p className="df-bento-muted">
            While this is off, nothing listens. Turn it on to ask what changed, check your next
            meeting or save a reminder, by voice or by typing. It understands English.
          </p>
        ) : privacyCurtain ? (
          <p className="df-bento-muted">
            Paused while the Privacy Curtain is on. Answers are hidden, and nothing is heard, said
            or saved.
          </p>
        ) : (
          <div className="df-wearable__badges">
            <span className="df-glance-badge">{path}</span>
            <span className="df-glance-badge">
              {headset !== null && !settings.publicListening
                ? 'Names may be spoken'
                : 'Names stay on the screen'}
            </span>
          </div>
        )}
      </section>

      {settings.enabled && !privacyCurtain ? (
        <>
          <section className="df-glance-card" aria-label="Ask">
            {speechPack !== 'idle' && !settings.cloudSpeechEnabled ? (
              <button
                type="button"
                className="df-glance-chip"
                disabled={speechPack === 'installing'}
                onClick={() => void downloadSpeech()}
              >
                {speechPack === 'installing'
                  ? 'Downloading…'
                  : `Download offline speech (${LOCALE})`}
              </button>
            ) : null}
            <div className="df-wearable__listen-bar">
              <button
                type="button"
                className="df-ws-action-btn df-ws-action-btn--primary"
                disabled={busy || listening}
                onClick={() => void listen()}
              >
                <Icon name="mic" size={14} /> {listening ? 'Listening…' : 'Speak'}
              </button>
              <button type="button" className="df-glance-chip" onClick={stopTurn}>
                Stop
              </button>
              {(['Repeat', 'More'] as const).map((word) => (
                <button
                  key={word}
                  type="button"
                  className="df-glance-chip"
                  disabled={busy || latest === null}
                  onClick={() => submit(word)}
                >
                  {word}
                </button>
              ))}
            </div>
            {caption !== '' ? <p className="df-bento-muted">Hearing: {caption}</p> : null}

            <form
              className="df-wearable__form"
              onSubmit={(e) => {
                e.preventDefault();
                if (busy || textInput.trim() === '') return;
                submit(textInput);
                setTextInput('');
              }}
            >
              <input
                type="text"
                className="df-glance-input"
                aria-label="Type what you would say"
                placeholder="Or type it…"
                maxLength={1_000}
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
              />
              <button
                type="submit"
                className="df-ws-action-btn df-ws-action-btn--primary"
                disabled={busy || textInput.trim() === ''}
              >
                Send
              </button>
            </form>

            <fieldset className="df-glance-chips" aria-label="Examples">
              {SAMPLE_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className="df-glance-chip"
                  disabled={busy}
                  onClick={() => submit(prompt)}
                >
                  {prompt}
                </button>
              ))}
            </fieldset>
          </section>

          {latest !== null ? (
            <GlanceWearableResult
              key={latest.turnId}
              result={latest}
              busy={busy}
              open={!closed.has(latest.phoneCard?.proposal?.id ?? '')}
              onOption={(id, label) => submit(label, { selectedOptionId: id })}
              onSay={submit}
              onOpenItem={openItem}
              onSave={save}
              onDismiss={close}
            />
          ) : null}
          <GlanceWearableDrafts
            drafts={drafts}
            onDismiss={(id) => setDrafts((prev) => prev.filter((d) => d.id !== id))}
          />
          {settings.photoCaptureEnabled ? (
            <GlanceWearablePhoto
              busy={busy}
              onSay={(text, attachmentRef) => submit(text, { attachmentRef })}
            />
          ) : null}
          {showSetup ? (
            <GlanceWearableSetup
              accountScope={accountScope}
              settings={settings}
              onChange={updateSettings}
              headset={headset}
              route={route}
              inputId={inputId}
              onSelectInput={(id) => {
                stopTurn();
                setInputId(id);
              }}
              onCheckDevices={() => void checkDevices()}
              onTestMic={() => void listen(true)}
              testingDisabled={listening || busy}
              testResult={testResult}
              onConfirmHeadset={() => void confirmHeadset()}
              onTestSound={() => {
                stopTurn();
                props.onSpeakText('This is how Glance sounds here.', !settings.cloudSpeechEnabled);
              }}
            />
          ) : null}
          {settings.syntheticMaiEnabled ? (
            <GlanceWearableMai accountScope={accountScope} busy={busy} onMessage={onMai} />
          ) : null}
        </>
      ) : null}
    </div>
  );
}
