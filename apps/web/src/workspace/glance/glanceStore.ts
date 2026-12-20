import { STORAGE_KEYS, workspaceStorage } from '../state/storage';

export type GlancePersona = 'crisp' | 'warm' | 'detailed';
export type GlanceModelMode = 'fast' | 'deep';
export type GlanceWebSearchMode = 'auto' | 'on' | 'off';

export interface GlanceMessage {
  readonly id: string;
  readonly role: 'user' | 'assistant';
  readonly text: string;
  readonly timestamp: number;
  readonly model?: string;
}

export interface GlanceThread {
  readonly id: string;
  readonly title: string;
  readonly pinned: boolean;
  readonly updatedAt: number;
  readonly messages: readonly GlanceMessage[];
}

export interface GlanceTask {
  readonly id: string;
  readonly text: string;
  readonly priority: 'normal' | 'high';
  readonly done: boolean;
  readonly createdAt: number;
}

export interface GlanceAgendaItem {
  readonly id: string;
  readonly title: string;
  readonly when: string;
  readonly source: 'local' | 'google';
}

export interface GlanceNote {
  readonly id: string;
  readonly text: string;
  readonly createdAt: number;
}

export interface GlanceFact {
  readonly id: string;
  readonly text: string;
  readonly createdAt: number;
}

export interface GlanceRoutineStep {
  readonly type: 'switch_scenario' | 'set_preset' | 'toggle_privacy' | 'set_appearance';
  readonly target: string;
}

export interface GlanceRoutine {
  readonly id: string;
  readonly name: string;
  readonly summary: string;
  readonly steps: readonly GlanceRoutineStep[];
}

export interface GlancePrefs {
  readonly tracking: boolean;
  readonly autoSpeak: boolean;
  readonly modelMode: GlanceModelMode;
  readonly webSearch: GlanceWebSearchMode;
  readonly persona: GlancePersona;
  readonly largeText: boolean;
  readonly docked: boolean;
}

export interface GlancePersistedStore {
  readonly v: 3;
  readonly prefs: GlancePrefs;
  readonly activeThreadId: string;
  readonly threads: readonly GlanceThread[];
  readonly notes: readonly GlanceNote[];
  readonly tasks: readonly GlanceTask[];
  readonly agenda: readonly GlanceAgendaItem[];
  readonly facts: readonly GlanceFact[];
  readonly routines: readonly GlanceRoutine[];
}

const MAX_THREADS = 24;
const MAX_HISTORY = 60;

export const DEFAULT_GLANCE_ROUTINES: readonly GlanceRoutine[] = [
  {
    id: 'workday',
    name: 'Start my workday',
    summary: 'Work scenario · Focus preset',
    steps: [
      { type: 'switch_scenario', target: 'work' },
      { type: 'set_preset', target: 'focus' },
    ],
  },
  {
    id: 'winddown',
    name: 'Wind down',
    summary: 'Personal scenario · Orient preset · Dark',
    steps: [
      { type: 'switch_scenario', target: 'personal' },
      { type: 'set_preset', target: 'orient' },
      { type: 'set_appearance', target: 'dark' },
    ],
  },
  {
    id: 'study',
    name: 'Study session',
    summary: 'School scenario · Focus · Privacy Curtain',
    steps: [
      { type: 'switch_scenario', target: 'school' },
      { type: 'set_preset', target: 'focus' },
      { type: 'toggle_privacy', target: 'on' },
    ],
  },
];

export function makeGlanceId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function createGlanceThread(
  title = 'Current chat',
  messages: readonly GlanceMessage[] = [],
): GlanceThread {
  return {
    id: makeGlanceId('th'),
    title: title.slice(0, 64),
    pinned: false,
    updatedAt: Date.now(),
    messages,
  };
}

export function defaultGlanceStore(): GlancePersistedStore {
  const initial = createGlanceThread('Current chat', []);
  return {
    v: 3,
    prefs: {
      tracking: true,
      autoSpeak: false,
      modelMode: 'fast',
      webSearch: 'auto',
      persona: 'warm',
      largeText: false,
      docked: false,
    },
    activeThreadId: initial.id,
    threads: [initial],
    notes: [],
    tasks: [],
    agenda: [],
    facts: [],
    routines: DEFAULT_GLANCE_ROUTINES,
  };
}

export function normalizeGlanceStore(raw: unknown): GlancePersistedStore {
  const base = defaultGlanceStore();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Record<string, unknown>;

  const rawPrefs =
    obj['prefs'] && typeof obj['prefs'] === 'object'
      ? (obj['prefs'] as Record<string, unknown>)
      : {};
  const persona: GlancePersona =
    rawPrefs['persona'] === 'crisp' || rawPrefs['persona'] === 'detailed'
      ? rawPrefs['persona']
      : 'warm';
  const modelMode: GlanceModelMode = rawPrefs['modelMode'] === 'deep' ? 'deep' : 'fast';
  const webSearch: GlanceWebSearchMode =
    rawPrefs['webSearch'] === 'on' || rawPrefs['webSearch'] === 'off'
      ? rawPrefs['webSearch']
      : 'auto';

  const prefs: GlancePrefs = {
    tracking:
      typeof rawPrefs['tracking'] === 'boolean' ? rawPrefs['tracking'] : base.prefs.tracking,
    autoSpeak:
      typeof rawPrefs['autoSpeak'] === 'boolean' ? rawPrefs['autoSpeak'] : base.prefs.autoSpeak,
    modelMode,
    webSearch,
    persona,
    largeText:
      typeof rawPrefs['largeText'] === 'boolean' ? rawPrefs['largeText'] : base.prefs.largeText,
    docked: typeof rawPrefs['docked'] === 'boolean' ? rawPrefs['docked'] : base.prefs.docked,
  };

  let threads: GlanceThread[] = [];
  if (Array.isArray(obj['threads']) && obj['threads'].length > 0) {
    threads = obj['threads']
      .slice(0, MAX_THREADS)
      .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object'))
      .map((t) => {
        const msgs = Array.isArray(t['messages'])
          ? t['messages']
              .slice(-MAX_HISTORY)
              .filter((m): m is Record<string, unknown> =>
                Boolean(
                  m &&
                    typeof m === 'object' &&
                    typeof (m as Record<string, unknown>)['text'] === 'string',
                ),
              )
              .map(
                (m): GlanceMessage => ({
                  id: typeof m['id'] === 'string' ? m['id'] : makeGlanceId('msg'),
                  role: m['role'] === 'user' ? 'user' : 'assistant',
                  text: String(m['text']),
                  timestamp: typeof m['timestamp'] === 'number' ? m['timestamp'] : Date.now(),
                  ...(typeof m['model'] === 'string' ? { model: m['model'] } : {}),
                }),
              )
          : [];
        return {
          id: typeof t['id'] === 'string' ? t['id'] : makeGlanceId('th'),
          title: typeof t['title'] === 'string' ? t['title'].slice(0, 64) : 'Chat',
          pinned: Boolean(t['pinned']),
          updatedAt: typeof t['updatedAt'] === 'number' ? t['updatedAt'] : Date.now(),
          messages: msgs,
        };
      });
  }
  if (threads.length === 0) threads = [...base.threads];

  const requestedActive = typeof obj['activeThreadId'] === 'string' ? obj['activeThreadId'] : '';
  const activeThreadId = threads.some((t) => t.id === requestedActive)
    ? requestedActive
    : (threads[0]?.id ?? base.activeThreadId);

  const tasks: GlanceTask[] = Array.isArray(obj['tasks'])
    ? obj['tasks']
        .filter((t): t is Record<string, unknown> =>
          Boolean(
            t &&
              typeof t === 'object' &&
              typeof (t as Record<string, unknown>)['text'] === 'string',
          ),
        )
        .slice(0, 80)
        .map((t) => ({
          id: typeof t['id'] === 'string' ? t['id'] : makeGlanceId('task'),
          text: String(t['text']).trim(),
          priority: t['priority'] === 'high' ? 'high' : 'normal',
          done: Boolean(t['done']),
          createdAt: typeof t['createdAt'] === 'number' ? t['createdAt'] : Date.now(),
        }))
    : [];

  const notes: GlanceNote[] = Array.isArray(obj['notes'])
    ? obj['notes']
        .filter((n): n is Record<string, unknown> =>
          Boolean(
            n &&
              typeof n === 'object' &&
              typeof (n as Record<string, unknown>)['text'] === 'string',
          ),
        )
        .slice(0, 60)
        .map((n) => ({
          id: typeof n['id'] === 'string' ? n['id'] : makeGlanceId('note'),
          text: String(n['text']).trim(),
          createdAt: typeof n['createdAt'] === 'number' ? n['createdAt'] : Date.now(),
        }))
    : [];

  const facts: GlanceFact[] = Array.isArray(obj['facts'])
    ? obj['facts']
        .filter((f): f is Record<string, unknown> =>
          Boolean(
            f &&
              typeof f === 'object' &&
              typeof (f as Record<string, unknown>)['text'] === 'string',
          ),
        )
        .slice(0, 60)
        .map((f) => ({
          id: typeof f['id'] === 'string' ? f['id'] : makeGlanceId('fact'),
          text: String(f['text']).trim(),
          createdAt: typeof f['createdAt'] === 'number' ? f['createdAt'] : Date.now(),
        }))
    : [];

  const agenda: GlanceAgendaItem[] = Array.isArray(obj['agenda'])
    ? obj['agenda']
        .filter((a): a is Record<string, unknown> =>
          Boolean(
            a &&
              typeof a === 'object' &&
              typeof (a as Record<string, unknown>)['title'] === 'string',
          ),
        )
        .slice(0, 120)
        .map((a) => ({
          id: typeof a['id'] === 'string' ? a['id'] : makeGlanceId('ag'),
          title: String(a['title']).trim(),
          when: typeof a['when'] === 'string' ? a['when'] : 'Today',
          source: a['source'] === 'google' ? 'google' : 'local',
        }))
    : [];

  return {
    v: 3,
    prefs,
    activeThreadId,
    threads,
    notes,
    tasks,
    agenda,
    facts,
    routines: DEFAULT_GLANCE_ROUTINES,
  };
}

export function loadGlanceStore(): GlancePersistedStore {
  const raw = workspaceStorage.getJson<unknown>(STORAGE_KEYS.glance, null);
  return normalizeGlanceStore(raw);
}

export function saveGlanceStore(store: GlancePersistedStore): void {
  const active = store.threads.find((t) => t.id === store.activeThreadId) ?? store.threads[0];
  workspaceStorage.setJson(STORAGE_KEYS.glance, {
    ...store,
    messages: active?.messages ?? [],
  });
}

export function exportThreadMarkdown(thread: GlanceThread): string {
  const lines = [`# Glance — ${thread.title}`, ''];
  for (const m of thread.messages) {
    const who = m.role === 'user' ? 'You' : 'Glance';
    lines.push(`**${who}:** ${m.text}`, '');
  }
  return lines.join('\n');
}
