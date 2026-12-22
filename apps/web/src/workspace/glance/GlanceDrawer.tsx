import { type FormEvent, type JSX, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDispatch, useDispatchUnknown } from '../actions/ActionDispatchProvider';
import { fetchLiveMarketSnapshot, formatSpotDelta, formatSpotPrice } from '../api/marketApi';
import { formatWeatherTemp } from '../api/newsApi';
import { useScenarios } from '../scenarios/scenariosStore';
import type { AppearanceMode } from '../state/appearanceBridge';
import { useAuth } from '../state/authStore';
import { useBoard } from '../state/boardStore';
import { Icon } from '../ui/Icon';
import { showToast } from '../ui/Toast';
import {
  type GlanceRelayStatus,
  type GoogleIntegrationStatus,
  INITIAL_GOOGLE_STATUS,
  INITIAL_RELAY_STATUS,
  probeGlanceRelay,
  probeGoogleIntegration,
  speakBrowserText,
  stopBrowserSpeech,
  streamGlanceChat,
} from './glanceApi';
import {
  formatHubContextForGlance,
  matchHubSlashCommand,
  runGlanceHubCommand,
} from './glanceHubCommands';
import {
  createGlanceThread,
  exportThreadMarkdown,
  type GlanceMessage,
  type GlancePersistedStore,
  type GlanceRoutine,
  loadGlanceStore,
  makeGlanceId,
  saveGlanceStore,
} from './glanceStore';
import { SafeMarkdown } from './safeMarkdown';
import './glance-workspace.css';

export interface GlanceDrawerProps {
  readonly open: boolean;
  readonly initialCommand?: string | null;
  readonly onConsumeInitialCommand?: () => void;
  readonly onClose: () => void;
  readonly appearance: AppearanceMode;
  readonly onToggleAppearance: () => void;
}

type GlanceView = 'chat' | 'tools' | 'memory' | 'threads';

const SLASH_COMMANDS = [
  { cmd: '/brief', desc: 'Ranked daily briefing across your active watches' },
  { cmd: '/inbox', desc: 'Triage live unread Gmail & Outlook email headers' },
  { cmd: '/next', desc: 'Show up-next meeting, Join link & 14-day schedule' },
  { cmd: '/due', desc: 'List upcoming Canvas LMS & Google Classroom deadlines' },
  { cmd: '/prs', desc: 'Inspect GitHub PR review requests & notifications' },
  { cmd: '/weather', desc: 'Current local weather & forecast' },
  { cmd: '/markets', desc: 'Reference market snapshot' },
  { cmd: '/work', desc: 'Switch to Work scenario' },
  { cmd: '/personal', desc: 'Switch to Personal scenario' },
  { cmd: '/school', desc: 'Switch to School scenario' },
  { cmd: '/all', desc: 'Show ALL scenarios' },
  { cmd: '/task ', desc: 'Add a task (e.g. /task Renew passport)' },
  { cmd: '/schedule ', desc: 'Add an agenda item (e.g. /schedule Standup 10am)' },
  { cmd: '/remember ', desc: 'Save a long-term memory fact' },
  { cmd: '/note ', desc: 'Save a quick note' },
  { cmd: '/focus', desc: 'Apply Focus tuning preset' },
  { cmd: '/privacy', desc: 'Toggle Privacy Curtain (P)' },
  { cmd: '/new', desc: 'Start a fresh chat thread' },
  { cmd: '/help', desc: 'List Glance commands' },
] as const;

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

function getSpeechRecognitionCtor(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as Record<string, unknown>;
  const ctor = win['SpeechRecognition'] ?? win['webkitSpeechRecognition'];
  return typeof ctor === 'function' ? (ctor as new () => SpeechRecognitionLike) : null;
}

/**
 * Lazy-loaded Glance AI Assistant drawer (Wave 7).
 * Supports SSE Relay streaming, pure-React safe Markdown, local slash commands,
 * Tasks/Agenda/Notes/Routines, Memory facts, Google Calendar/Gmail status, and voice I/O.
 */
export function GlanceDrawer({
  open,
  initialCommand,
  onConsumeInitialCommand,
  onClose,
  appearance,
  onToggleAppearance,
}: GlanceDrawerProps): JSX.Element | null {
  const { getAccessToken } = useAuth();
  const { state: boardState, entries, focusedEntry, hubSignals, weather } = useBoard();
  // Glance steps run registry actions through the same handlers as a click (D-18). Routine targets
  // are stored strings, so presets go through the isActionId guard (T-05-16-01).
  const dispatch = useDispatch();
  const dispatchUnknown = useDispatchUnknown();
  const { state: scenarioState, toggleScenario, filterEntries } = useScenarios();

  const [store, setStore] = useState<GlancePersistedStore>(() => loadGlanceStore());
  const [view, setView] = useState<GlanceView>('chat');
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [listening, setListening] = useState(false);
  const [relay, setRelay] = useState<GlanceRelayStatus>(INITIAL_RELAY_STATUS);
  const [google, setGoogle] = useState<GoogleIntegrationStatus>(INITIAL_GOOGLE_STATUS);
  const [newTaskText, setNewTaskText] = useState('');
  const [newFactText, setNewFactText] = useState('');
  const [threadSearch, setThreadSearch] = useState('');

  const abortRef = useRef<AbortController | null>(null);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  const commit = useCallback(
    (updater: (prev: GlancePersistedStore) => GlancePersistedStore): void => {
      setStore((prev) => {
        const next = updater(prev);
        saveGlanceStore(next);
        return next;
      });
    },
    [],
  );

  useEffect(() => {
    if (!open) return;
    if (!relay.checked) {
      void probeGlanceRelay().then(setRelay);
    }
    if (!google.checked) {
      void probeGoogleIntegration(getAccessToken()).then(setGoogle);
    }
  }, [getAccessToken, google.checked, open, relay.checked]);

  const activeThread = useMemo(
    () => store.threads.find((t) => t.id === store.activeThreadId) ?? store.threads[0],
    [store.activeThreadId, store.threads],
  );

  const scopedEntries = useMemo(() => filterEntries(entries), [entries, filterEntries]);

  const appendMessages = useCallback(
    (newMessages: readonly GlanceMessage[], titleHint?: string): void => {
      commit((prev) => {
        const threads = prev.threads.map((th) => {
          if (th.id !== prev.activeThreadId) return th;
          const nextTitle =
            th.messages.length === 0 && titleHint ? titleHint.slice(0, 48) : th.title;
          return {
            ...th,
            title: nextTitle,
            updatedAt: Date.now(),
            messages: [...th.messages, ...newMessages].slice(-60),
          };
        });
        return { ...prev, threads };
      });
    },
    [commit],
  );

  const updateAssistantMessage = useCallback(
    (msgId: string, text: string, model?: string): void => {
      commit((prev) => ({
        ...prev,
        threads: prev.threads.map((th) => {
          if (th.id !== prev.activeThreadId) return th;
          return {
            ...th,
            updatedAt: Date.now(),
            messages: th.messages.map((m) =>
              m.id === msgId ? { ...m, text, ...(model ? { model } : {}) } : m,
            ),
          };
        }),
      }));
    },
    [commit],
  );

  const buildBoardContext = useCallback((): string => {
    const top = scopedEntries
      .slice(0, 6)
      .map(
        (e) =>
          `${e.watch.name} (${e.rankItem.tier}): ${e.leadStory?.headline ?? e.rankItem.whySummary}`,
      )
      .join('\n');
    const factsText = store.facts
      .slice(0, 6)
      .map((f) => `- ${f.text}`)
      .join('\n');
    const hubText = formatHubContextForGlance(hubSignals, boardState.tuning.privacy);
    const weatherStr =
      weather.temp !== null
        ? `${formatWeatherTemp(weather)} ${weather.condition}`
        : weather.condition;
    return [
      `Location: ${boardState.locale.name}`,
      `Weather: ${weatherStr}`,
      `Scenario: ${scenarioState.active.join(', ')}`,
      `Focused topic: ${focusedEntry?.watch.name ?? 'None'}`,
      `Ranked board:\n${top}`,
      hubText,
      factsText ? `Saved user facts:\n${factsText}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }, [
    boardState.locale.name,
    boardState.tuning.privacy,
    focusedEntry?.watch.name,
    hubSignals,
    scenarioState.active,
    scopedEntries,
    store.facts,
    weather,
  ]);

  const runRoutine = useCallback(
    (routine: GlanceRoutine): string => {
      for (const step of routine.steps) {
        if (step.type === 'switch_scenario') {
          toggleScenario(step.target as 'personal' | 'work' | 'school' | 'all');
        } else if (step.type === 'set_preset') {
          dispatchUnknown(`tune:preset-${step.target}`, { source: 'glance' });
        } else if (step.type === 'toggle_privacy' && !boardState.tuning.privacy) {
          dispatch('privacy:curtain', { source: 'glance' });
        } else if (step.type === 'set_appearance' && appearance !== step.target) {
          onToggleAppearance();
        }
      }
      showToast(`Ran routine: ${routine.name}`);
      return `Ran **${routine.name}** (${routine.summary}).`;
    },
    [
      appearance,
      boardState.tuning.privacy,
      dispatch,
      dispatchUnknown,
      onToggleAppearance,
      toggleScenario,
    ],
  );

  const tryLocalCommand = useCallback(
    (raw: string): string | null => {
      const trimmed = raw.trim();
      const lower = trimmed.toLowerCase();

      if (lower === '/help') {
        return [
          '### Glance Commands',
          ...SLASH_COMMANDS.map((c) => `- \`${c.cmd.trim()}\` — ${c.desc}`),
        ].join('\n');
      }

      if (lower === '/brief' || lower === 'brief me') {
        const topLines = scopedEntries.slice(0, 5).map((e) => {
          const headline =
            boardState.tuning.privacy && e.watch.kind === 'Fintech'
              ? '•••• (Privacy Curtain)'
              : (e.leadStory?.headline ?? e.rankItem.whySummary);
          return `- **${e.watch.name}** (${e.rankItem.tier}): ${headline}`;
        });
        const openTasks = store.tasks.filter((t) => !t.done).length;
        const wxLine =
          weather.temp !== null
            ? `${formatWeatherTemp(weather)}, ${weather.condition}`
            : weather.condition;
        return [
          `## Daily Brief — ${boardState.locale.name}`,
          `**Weather:** ${wxLine} · **Open tasks:** ${openTasks}`,
          ...topLines,
        ].join('\n');
      }

      if (lower === '/weather') {
        if (weather.temp === null) {
          return `**${boardState.locale.name}:** ${weather.condition}`;
        }
        const nextSlots = weather.hourly6
          .slice(0, 4)
          .map((s) => `${s.label} ${s.temp}°`)
          .join(' · ');
        return `**${boardState.locale.name}:** ${formatWeatherTemp(weather)} (feels ${weather.feelsLike ?? weather.temp}${weather.unitSymbol}), ${weather.condition}.${nextSlots ? `\n- Next hours: ${nextSlots}` : ''}`;
      }

      if (lower === '/work' || lower === '/personal' || lower === '/school' || lower === '/all') {
        const target = lower.slice(1) as 'work' | 'personal' | 'school' | 'all';
        toggleScenario(target);
        return `Switched active workspace scenario to **${target.toUpperCase()}**.`;
      }

      if (lower === '/focus') {
        dispatch('tune:preset-focus', { source: 'glance' });
        return 'Applied **Focus** preset across your board.';
      }

      if (lower === '/privacy') {
        dispatch('privacy:curtain', { source: 'glance' });
        return `Toggled **Privacy Curtain** (${boardState.tuning.privacy ? 'Off' : 'On'}).`;
      }

      if (lower === '/new') {
        const fresh = createGlanceThread('New chat', []);
        commit((prev) => ({
          ...prev,
          activeThreadId: fresh.id,
          threads: [fresh, ...prev.threads].slice(0, 24),
        }));
        return null;
      }

      if (lower.startsWith('/task ')) {
        const text = trimmed.slice(6).trim();
        if (text) {
          const high = /\bhigh\b|\burgent\b/i.test(text);
          const priority: 'high' | 'normal' = high ? 'high' : 'normal';
          commit((prev) => ({
            ...prev,
            tasks: [
              {
                id: makeGlanceId('task'),
                text,
                priority,
                done: false,
                createdAt: Date.now(),
              },
              ...prev.tasks,
            ].slice(0, 80),
          }));
          return `Added task: **${text}**${high ? ' (high priority)' : ''}.`;
        }
      }

      if (lower.startsWith('/schedule ')) {
        const title = trimmed.slice(10).trim();
        if (title) {
          commit((prev) => ({
            ...prev,
            agenda: [
              { id: makeGlanceId('ag'), title, when: 'Today', source: 'local' as const },
              ...prev.agenda,
            ].slice(0, 120),
          }));
          return `Scheduled on your local agenda: **${title}**.`;
        }
      }

      if (lower.startsWith('/remember ')) {
        const fact = trimmed.slice(10).trim();
        if (fact) {
          commit((prev) => ({
            ...prev,
            facts: [
              { id: makeGlanceId('fact'), text: fact, createdAt: Date.now() },
              ...prev.facts,
            ].slice(0, 60),
          }));
          return `Saved to memory: _${fact}_.`;
        }
      }

      if (lower.startsWith('/note ')) {
        const text = trimmed.slice(6).trim();
        if (text) {
          commit((prev) => ({
            ...prev,
            notes: [{ id: makeGlanceId('note'), text, createdAt: Date.now() }, ...prev.notes].slice(
              0,
              60,
            ),
          }));
          return `Saved quick note: **${text}**.`;
        }
      }

      return null;
    },
    [
      boardState.locale.name,
      boardState.tuning.privacy,
      commit,
      dispatch,
      scopedEntries,
      store.tasks,
      toggleScenario,
      weather,
    ],
  );

  const sendPrompt = useCallback(
    async (rawText: string): Promise<void> => {
      const text = rawText.trim();
      if (!text || streaming) return;
      setInput('');
      setView('chat');

      if (text.toLowerCase() === '/new') {
        tryLocalCommand('/new');
        showToast('Started a new Glance thread');
        return;
      }

      const userMsg: GlanceMessage = {
        id: makeGlanceId('u'),
        role: 'user',
        text,
        timestamp: Date.now(),
      };

      if (text.toLowerCase() === '/markets') {
        if (boardState.tuning.privacy) {
          const maskedMsg: GlanceMessage = {
            id: makeGlanceId('a'),
            role: 'assistant',
            text: 'Market values are masked while **Privacy Curtain** (`P`) is active.',
            timestamp: Date.now(),
            model: 'market-live',
          };
          appendMessages([userMsg, maskedMsg], text);
          return;
        }
        const assistantId = makeGlanceId('a');
        appendMessages(
          [
            userMsg,
            {
              id: assistantId,
              role: 'assistant',
              text: 'Fetching live Coinbase & Federal Reserve quotes…',
              timestamp: Date.now(),
            },
          ],
          text,
        );
        setStreaming(true);
        const snap = await fetchLiveMarketSnapshot(true);
        setStreaming(false);
        const lines: string[] = ['### Live Markets'];
        for (const q of snap.quotes) {
          lines.push(
            `- **${q.asset} / USD:** \`${formatSpotPrice(q.price)}\` (${formatSpotDelta(q.changePct)})`,
          );
        }
        const us2y = snap.series.find((s) => s.ticker === 'US 2Y');
        if (us2y) {
          lines.push(
            `- **${us2y.ticker} (${us2y.source}):** \`${us2y.value}\` (${us2y.change24h})`,
          );
        }
        const reply =
          lines.length > 1
            ? lines.join('\n')
            : 'Live market feeds are temporarily unavailable. Try again shortly.';
        updateAssistantMessage(assistantId, reply, 'market-live');
        if (store.prefs.autoSpeak) speakBrowserText(reply);
        return;
      }

      const hubCmd = matchHubSlashCommand(text);
      if (hubCmd) {
        const assistantId = makeGlanceId('a');
        appendMessages(
          [
            userMsg,
            {
              id: assistantId,
              role: 'assistant',
              text: `Checking ${hubCmd}…`,
              timestamp: Date.now(),
            },
          ],
          text,
        );
        setStreaming(true);
        const reply = await runGlanceHubCommand(hubCmd, {
          accessToken: getAccessToken(),
          masked: boardState.tuning.privacy,
        });
        setStreaming(false);
        updateAssistantMessage(assistantId, reply, 'hub-live');
        if (store.prefs.autoSpeak) speakBrowserText(reply);
        return;
      }

      const localReply = tryLocalCommand(text);
      if (localReply !== null) {
        const assistantMsg: GlanceMessage = {
          id: makeGlanceId('a'),
          role: 'assistant',
          text: localReply,
          timestamp: Date.now(),
          model: 'local-engine',
        };
        appendMessages([userMsg, assistantMsg], text);
        if (store.prefs.autoSpeak) speakBrowserText(localReply);
        return;
      }

      const assistantId = makeGlanceId('a');
      const placeholder: GlanceMessage = {
        id: assistantId,
        role: 'assistant',
        text: relay.enabled ? 'Thinking…' : '',
        timestamp: Date.now(),
      };
      appendMessages([userMsg, placeholder], text);

      if (relay.enabled) {
        const controller = new AbortController();
        abortRef.current = controller;
        setStreaming(true);
        const streamed = await streamGlanceChat({
          message: text,
          history: activeThread?.messages ?? [],
          context: buildBoardContext(),
          persona: store.prefs.persona,
          mode: store.prefs.modelMode,
          webSearch: store.prefs.webSearch,
          accessToken: getAccessToken(),
          signal: controller.signal,
          onDelta: (acc) => updateAssistantMessage(assistantId, acc),
        });
        setStreaming(false);
        abortRef.current = null;
        if (streamed) {
          updateAssistantMessage(
            assistantId,
            streamed.text,
            streamed.model ?? relay.model ?? 'relay',
          );
          if (store.prefs.autoSpeak) speakBrowserText(streamed.text);
          return;
        }
      }

      // Deterministic offline synthesis fallback when Relay LLM isn't configured
      const hero = scopedEntries[0];
      const wxSummary =
        weather.temp !== null
          ? `${formatWeatherTemp(weather)}, ${weather.condition}`
          : weather.condition;
      const fallback = [
        `Here's what I see on your board for **${boardState.locale.name}** (${wxSummary}):`,
        hero
          ? `- Leading watch: **${hero.watch.name}** — ${hero.leadStory?.headline ?? hero.rankItem.whySummary}`
          : '- No active watches yet.',
        `- Try \`/brief\`, \`/weather\`, \`/work\`, \`/task ...\`, or \`/help\` for instant actions.`,
      ].join('\n');
      updateAssistantMessage(assistantId, fallback, 'local-fallback');
      if (store.prefs.autoSpeak) speakBrowserText(fallback);
    },
    [
      getAccessToken,
      activeThread?.messages,
      appendMessages,
      boardState.locale.name,
      boardState.tuning.privacy,
      buildBoardContext,
      relay.enabled,
      relay.model,
      scopedEntries,
      store.prefs.autoSpeak,
      store.prefs.modelMode,
      store.prefs.persona,
      store.prefs.webSearch,
      streaming,
      tryLocalCommand,
      updateAssistantMessage,
      weather,
    ],
  );

  useEffect(() => {
    if (open && initialCommand) {
      onConsumeInitialCommand?.();
      void sendPrompt(initialCommand);
    }
  }, [initialCommand, onConsumeInitialCommand, open, sendPrompt]);

  const messageCount = activeThread?.messages.length ?? 0;

  useEffect(() => {
    if (messageCount >= 0 && bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
  }, [messageCount]);

  const toggleVoiceInput = (): void => {
    if (listening) {
      recRef.current?.stop();
      setListening(false);
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      showToast('Browser speech recognition is unavailable here');
      return;
    }
    const rec = new Ctor();
    rec.lang = navigator.language || 'en-US';
    rec.interimResults = false;
    rec.onresult = (ev) => {
      const transcript = ev.results[0]?.[0]?.transcript ?? '';
      if (transcript.trim()) {
        setInput(transcript.trim());
        void sendPrompt(transcript.trim());
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  };

  const slashMatches = useMemo(() => {
    if (!input.startsWith('/')) return [];
    const q = input.toLowerCase();
    return SLASH_COMMANDS.filter((c) => c.cmd.toLowerCase().startsWith(q)).slice(0, 5);
  }, [input]);

  const filteredThreads = useMemo(() => {
    const q = threadSearch.trim().toLowerCase();
    if (!q) return store.threads;
    return store.threads.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.messages.some((m) => m.text.toLowerCase().includes(q)),
    );
  }, [store.threads, threadSearch]);

  if (!open) return null;

  const handleSubmit = (ev: FormEvent): void => {
    ev.preventDefault();
    void sendPrompt(input);
  };

  const drawerClass = [
    'df-glance-drawer',
    store.prefs.docked ? 'df-glance-drawer--docked' : '',
    store.prefs.largeText ? 'df-glance-drawer--large' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <aside className={drawerClass} aria-label="Glance personal assistant">
      <header className="df-glance-head">
        <div className="df-glance-id">
          <img src="/alpha/media/glance-avatar-128.webp" alt="" width={34} height={34} />
          <div>
            <h2>Glance</h2>
            <small>
              {relay.enabled
                ? `${relay.provider}${relay.model ? ` · ${relay.model}` : ''}`
                : 'Local board intelligence'}
            </small>
          </div>
        </div>
        <div className="df-glance-head-actions">
          <button
            type="button"
            className="df-ws-icon-btn"
            aria-label={store.prefs.docked ? 'Compact Glance window' : 'Expand Glance window'}
            aria-pressed={store.prefs.docked}
            onClick={() =>
              commit((prev) => ({
                ...prev,
                prefs: { ...prev.prefs, docked: !prev.prefs.docked },
              }))
            }
          >
            <Icon name={store.prefs.docked ? 'minimize-2' : 'maximize-2'} size={15} />
          </button>
          <button
            type="button"
            className="df-ws-icon-btn"
            aria-label="Close Glance"
            onClick={() => {
              stopBrowserSpeech();
              onClose();
            }}
          >
            <Icon name="x" size={16} />
          </button>
        </div>
      </header>

      <fieldset className="df-glance-tabs" aria-label="Glance sections">
        {(['chat', 'tools', 'memory', 'threads'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            className="df-glance-tab"
            aria-pressed={view === tab}
            onClick={() => setView(tab)}
          >
            {tab === 'chat'
              ? 'Chat'
              : tab === 'tools'
                ? `Tools (${store.tasks.filter((t) => !t.done).length})`
                : tab === 'memory'
                  ? 'Memory'
                  : `Threads (${store.threads.length})`}
          </button>
        ))}
      </fieldset>

      {view === 'chat' ? (
        <>
          <div ref={bodyRef} className="df-glance-body" aria-live="polite">
            {(activeThread?.messages.length ?? 0) === 0 ? (
              <div className="df-glance-msg df-glance-msg--assistant">
                <SafeMarkdown
                  content={`Hi — I'm **Glance**. Ask anything about your **${boardState.locale.name}** board, run \`/brief\`, switch scenarios (\`/work\`, \`/personal\`), or add tasks with \`/task\`.`}
                />
              </div>
            ) : null}

            {activeThread?.messages.map((msg) => (
              <div
                key={msg.id}
                className={
                  msg.role === 'user'
                    ? 'df-glance-msg df-glance-msg--user'
                    : 'df-glance-msg df-glance-msg--assistant'
                }
              >
                {msg.role === 'user' ? msg.text : <SafeMarkdown content={msg.text} />}
                {msg.role === 'assistant' ? (
                  <div className="df-glance-msg__meta">
                    <span>{msg.model ?? 'Glance'}</span>
                    <button
                      type="button"
                      className="df-glance-chip"
                      aria-label="Read message aloud"
                      onClick={() => speakBrowserText(msg.text)}
                    >
                      Speak
                    </button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>

          <div className="df-glance-chips">
            {(['/brief', '/weather', '/markets', '/work', '/help'] as const).map((chip) => (
              <button
                key={chip}
                type="button"
                className="df-glance-chip"
                onClick={() => void sendPrompt(chip)}
              >
                {chip}
              </button>
            ))}
          </div>

          {slashMatches.length > 0 ? (
            <div className="df-glance-slash-list">
              {slashMatches.map((m) => (
                <button
                  key={m.cmd}
                  type="button"
                  className="df-glance-slash-item"
                  onClick={() => setInput(m.cmd)}
                >
                  <strong>{m.cmd.trim()}</strong>
                  <span>{m.desc}</span>
                </button>
              ))}
            </div>
          ) : null}

          <form className="df-glance-composer" onSubmit={handleSubmit}>
            <button
              type="button"
              className={listening ? 'df-ws-icon-btn active' : 'df-ws-icon-btn'}
              aria-label={listening ? 'Stop voice input' : 'Speak to Glance'}
              aria-pressed={listening}
              onClick={toggleVoiceInput}
            >
              <Icon name="radio" size={15} />
            </button>
            <input
              type="text"
              className="df-glance-input"
              aria-label="Message Glance"
              placeholder="Ask Glance or type / for commands…"
              value={input}
              onChange={(e) => setInput(e.target.value)}
            />
            {streaming ? (
              <button
                type="button"
                className="df-ws-action-btn"
                onClick={() => {
                  abortRef.current?.abort();
                  setStreaming(false);
                }}
              >
                Stop
              </button>
            ) : (
              <button type="submit" className="df-ws-action-btn df-ws-action-btn--primary">
                Send
              </button>
            )}
          </form>
        </>
      ) : view === 'tools' ? (
        <div className="df-glance-body">
          <section className="df-glance-card">
            <h3>Routines</h3>
            {store.routines.map((routine) => (
              <div key={routine.id} className="df-glance-row">
                <div>
                  <strong>{routine.name}</strong>
                  <div className="df-bento-muted">{routine.summary}</div>
                </div>
                <button
                  type="button"
                  className="df-ws-action-btn"
                  onClick={() => {
                    const summary = runRoutine(routine);
                    appendMessages([
                      {
                        id: makeGlanceId('a'),
                        role: 'assistant',
                        text: summary,
                        timestamp: Date.now(),
                      },
                    ]);
                  }}
                >
                  Run
                </button>
              </div>
            ))}
          </section>

          <section className="df-glance-card">
            <h3>Tasks ({store.tasks.filter((t) => !t.done).length} open)</h3>
            <form
              className="df-glance-row"
              onSubmit={(ev) => {
                ev.preventDefault();
                if (!newTaskText.trim()) return;
                commit((prev) => ({
                  ...prev,
                  tasks: [
                    {
                      id: makeGlanceId('task'),
                      text: newTaskText.trim(),
                      priority: 'normal',
                      done: false,
                      createdAt: Date.now(),
                    },
                    ...prev.tasks,
                  ],
                }));
                setNewTaskText('');
              }}
            >
              <input
                type="text"
                className="df-glance-input"
                aria-label="New task"
                placeholder="Add a task…"
                value={newTaskText}
                onChange={(e) => setNewTaskText(e.target.value)}
              />
              <button type="submit" className="df-ws-action-btn">
                Add
              </button>
            </form>
            {store.tasks.map((task) => (
              <div key={task.id} className="df-glance-row">
                <button
                  type="button"
                  className={
                    task.done ? 'df-glance-row--done df-glance-toast__btn' : 'df-glance-toast__btn'
                  }
                  onClick={() =>
                    commit((prev) => ({
                      ...prev,
                      tasks: prev.tasks.map((t) =>
                        t.id === task.id ? { ...t, done: !t.done } : t,
                      ),
                    }))
                  }
                >
                  {task.done ? '✓ ' : '○ '}
                  {task.text}
                </button>
                <button
                  type="button"
                  className="df-ws-icon-btn"
                  aria-label={`Delete task ${task.text}`}
                  onClick={() =>
                    commit((prev) => ({
                      ...prev,
                      tasks: prev.tasks.filter((t) => t.id !== task.id),
                    }))
                  }
                >
                  <Icon name="x" size={13} />
                </button>
              </div>
            ))}
          </section>

          <section className="df-glance-card">
            <h3>Agenda ({store.agenda.length})</h3>
            {store.agenda.length === 0 ? (
              <p className="df-bento-muted">
                No scheduled items yet. Try `/schedule Standup 10am`.
              </p>
            ) : (
              store.agenda.map((item) => (
                <div key={item.id} className="df-glance-row">
                  <span>{item.title}</span>
                  <small className="df-bento-muted">{item.when}</small>
                </div>
              ))
            )}
          </section>
        </div>
      ) : view === 'memory' ? (
        <div className="df-glance-body">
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
                    aria-pressed={store.prefs.persona === p}
                    onClick={() =>
                      commit((prev) => ({ ...prev, prefs: { ...prev.prefs, persona: p } }))
                    }
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
            <div className="df-glance-row">
              <span>Speak replies automatically</span>
              <button
                type="button"
                className="df-cat-chip"
                aria-pressed={store.prefs.autoSpeak}
                onClick={() =>
                  commit((prev) => ({
                    ...prev,
                    prefs: { ...prev.prefs, autoSpeak: !prev.prefs.autoSpeak },
                  }))
                }
              >
                {store.prefs.autoSpeak ? 'On' : 'Off'}
              </button>
            </div>
            <div className="df-glance-row">
              <span>Large text</span>
              <button
                type="button"
                className="df-cat-chip"
                aria-pressed={store.prefs.largeText}
                onClick={() =>
                  commit((prev) => ({
                    ...prev,
                    prefs: { ...prev.prefs, largeText: !prev.prefs.largeText },
                  }))
                }
              >
                {store.prefs.largeText ? 'On' : 'Off'}
              </button>
            </div>
          </section>

          <section className="df-glance-card">
            <h3>Google Calendar & Gmail</h3>
            <p className="df-bento-muted">
              {google.connected
                ? `Connected as ${google.email ?? 'Google account'} (Calendar: ${google.calendar ? 'On' : 'Off'}, Gmail: ${google.gmail ? 'On' : 'Off'})`
                : google.configured
                  ? 'Google Workspace integration is ready — sign in on Relay to connect.'
                  : 'Google Calendar/Gmail OAuth is not configured on this Relay instance.'}
            </p>
          </section>

          <section className="df-glance-card">
            <h3>Saved Memory Facts ({store.facts.length})</h3>
            <form
              className="df-glance-row"
              onSubmit={(ev) => {
                ev.preventDefault();
                if (!newFactText.trim()) return;
                commit((prev) => ({
                  ...prev,
                  facts: [
                    { id: makeGlanceId('fact'), text: newFactText.trim(), createdAt: Date.now() },
                    ...prev.facts,
                  ],
                }));
                setNewFactText('');
              }}
            >
              <input
                type="text"
                className="df-glance-input"
                aria-label="New memory fact"
                placeholder="Remember a preference or fact…"
                value={newFactText}
                onChange={(e) => setNewFactText(e.target.value)}
              />
              <button type="submit" className="df-ws-action-btn">
                Save
              </button>
            </form>
            {store.facts.map((fact) => (
              <div key={fact.id} className="df-glance-row">
                <span>{fact.text}</span>
                <button
                  type="button"
                  className="df-ws-icon-btn"
                  aria-label={`Remove memory fact ${fact.text}`}
                  onClick={() =>
                    commit((prev) => ({
                      ...prev,
                      facts: prev.facts.filter((f) => f.id !== fact.id),
                    }))
                  }
                >
                  <Icon name="x" size={13} />
                </button>
              </div>
            ))}
          </section>
        </div>
      ) : (
        <div className="df-glance-body">
          <div className="df-glance-row">
            <input
              type="search"
              className="df-glance-input"
              aria-label="Search conversation threads"
              placeholder="Filter threads…"
              value={threadSearch}
              onChange={(e) => setThreadSearch(e.target.value)}
            />
            <button
              type="button"
              className="df-ws-action-btn df-ws-action-btn--primary"
              onClick={() => {
                const fresh = createGlanceThread('New chat', []);
                commit((prev) => ({
                  ...prev,
                  activeThreadId: fresh.id,
                  threads: [fresh, ...prev.threads].slice(0, 24),
                }));
                setView('chat');
              }}
            >
              New
            </button>
          </div>
          {filteredThreads.map((th) => (
            <div key={th.id} className="df-glance-card">
              <div className="df-glance-row">
                <button
                  type="button"
                  className="df-glance-toast__btn"
                  onClick={() => {
                    commit((prev) => ({ ...prev, activeThreadId: th.id }));
                    setView('chat');
                  }}
                >
                  <strong>{th.title}</strong>
                  <div className="df-bento-muted">{th.messages.length} messages</div>
                </button>
                <button
                  type="button"
                  className="df-ws-action-btn"
                  onClick={() => {
                    const md = exportThreadMarkdown(th);
                    void navigator.clipboard
                      ?.writeText(md)
                      .then(() => showToast('Copied thread Markdown'));
                  }}
                >
                  Export
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </aside>
  );
}
