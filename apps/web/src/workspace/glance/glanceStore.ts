import { STORAGE_KEYS, workspaceStorage } from '../state/storage';

export type GlancePersona = 'crisp' | 'warm' | 'detailed';
export type GlanceModelMode = 'fast' | 'deep';
export type GlanceWebSearchMode = 'auto' | 'on' | 'off';
export type GlanceSttMode = 'auto' | 'gemini' | 'browser';
export type GlanceLayoutMode = 'modal' | 'drawer';

export const GEMINI_VOICE_OPTIONS = [
  { id: 'Kore', label: 'Kore · Firm & clear' },
  { id: 'Aoede', label: 'Aoede · Warm & conversational' },
  { id: 'Zephyr', label: 'Zephyr · Bright & upbeat' },
  { id: 'Puck', label: 'Puck · Lively & expressive' },
  { id: 'Charon', label: 'Charon · Calm & informative' },
  { id: 'Fenrir', label: 'Fenrir · Deep & grounded' },
  { id: 'Leda', label: 'Leda · Friendly' },
  { id: 'Orus', label: 'Orus · Confident & executive' },
] as const;

export type GlanceVoiceId = (typeof GEMINI_VOICE_OPTIONS)[number]['id'];

const VOICE_ID_SET = new Set<string>(GEMINI_VOICE_OPTIONS.map((v) => v.id));

export const GLANCE_FACT_CATEGORIES = [
  'VIP',
  'Standing Rule',
  'Project',
  'Preferences',
  'People',
  'Travel',
  'Work',
  'Health',
  'General',
] as const;

export type GlanceFactCategory = (typeof GLANCE_FACT_CATEGORIES)[number];

const FACT_CATEGORY_SET = new Set<string>(GLANCE_FACT_CATEGORIES);

export function normalizeFactCategory(raw: unknown): GlanceFactCategory {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (FACT_CATEGORY_SET.has(trimmed)) return trimmed as GlanceFactCategory;
    const lower = trimmed.toLowerCase();
    for (const cat of GLANCE_FACT_CATEGORIES) {
      if (cat.toLowerCase() === lower) return cat;
    }
  }
  return 'General';
}

export interface GlanceCitation {
  readonly title: string;
  readonly url: string;
  readonly domain: string;
}

export interface GlanceDraft {
  readonly kind: 'email' | 'message' | 'note';
  readonly subject: string;
  readonly body: string;
}

export interface GlanceActionProposal {
  readonly id: string;
  readonly actionType: string;
  readonly target?: string;
  readonly summary: string;
  readonly reason: string;
  readonly status: 'pending' | 'approved' | 'dismissed';
}

export type GlanceExternalProposalStatus =
  'pending' | 'executing' | 'succeeded' | 'failed' | 'unknown' | 'cancelled';

export interface GlanceExternalProposal {
  readonly id: string;
  readonly version: number;
  readonly kind: 'send_email' | 'triage_email' | 'calendar_write';
  readonly provider: 'google' | 'microsoft' | 'imap';
  readonly payload: Readonly<Record<string, unknown>>;
  readonly status: GlanceExternalProposalStatus;
  readonly expiresAt: number;
  readonly resultSummary?: string;
  readonly errorMessage?: string;
}

export type GlanceUndoKind =
  | 'remove_task'
  | 'uncomplete_task'
  | 'remove_note'
  | 'remove_timer'
  | 'remove_agenda'
  | 'remove_waiting_on'
  | 'restore_appearance';

export interface GlanceUndoEntry {
  readonly id: string;
  readonly actionType: string;
  readonly summary: string;
  readonly undoKind: GlanceUndoKind;
  readonly refId?: string;
  readonly previousValue?: string;
  readonly undone?: boolean;
}

export interface GlanceSourceBadge {
  readonly label: string;
  readonly status: 'ok' | 'stale' | 'unavailable';
  readonly detail?: string;
}

export interface GlanceMessage {
  readonly id: string;
  readonly role: 'user' | 'assistant';
  readonly text: string;
  readonly timestamp: number;
  readonly model?: string;
  readonly citations?: readonly GlanceCitation[];
  readonly searchQueries?: readonly string[];
  readonly drafts?: readonly GlanceDraft[];
  readonly proposals?: readonly GlanceActionProposal[];
  readonly externalProposals?: readonly GlanceExternalProposal[];
  readonly undoEntries?: readonly GlanceUndoEntry[];
  readonly followUps?: readonly string[];
  readonly grounded?: boolean;
  readonly sources?: readonly GlanceSourceBadge[];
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
  readonly priority: 'low' | 'normal' | 'high';
  readonly dueAt?: string;
  readonly tag?: string;
  readonly done: boolean;
  readonly createdAt: number;
  readonly updatedAt?: number;
}

export interface GlanceWaitingOnItem {
  readonly id: string;
  readonly person: string;
  readonly item: string;
  readonly dueAt?: string;
  readonly status: 'open' | 'resolved';
  readonly createdAt: number;
  readonly updatedAt?: number;
}

export interface GlanceTimer {
  readonly id: string;
  readonly label: string;
  readonly durationSec: number;
  readonly endsAt: number;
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
  readonly updatedAt?: number;
}

export interface GlanceFact {
  readonly id: string;
  readonly category: GlanceFactCategory;
  readonly text: string;
  readonly createdAt: number;
  readonly updatedAt?: number;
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
  readonly ttsVoice: GlanceVoiceId;
  readonly sttMode: GlanceSttMode;
  readonly syncEnabled: boolean;
  readonly largeText: boolean;
  readonly docked: boolean;
  readonly expanded: boolean;
  readonly layoutMode: GlanceLayoutMode;
}

export interface GlancePersistedStore {
  readonly v: 4;
  readonly prefs: GlancePrefs;
  readonly activeThreadId: string;
  readonly threads: readonly GlanceThread[];
  readonly notes: readonly GlanceNote[];
  readonly tasks: readonly GlanceTask[];
  readonly waitingOn: readonly GlanceWaitingOnItem[];
  readonly timers: readonly GlanceTimer[];
  readonly agenda: readonly GlanceAgendaItem[];
  readonly facts: readonly GlanceFact[];
  readonly routines: readonly GlanceRoutine[];
  readonly tombstones: Readonly<Record<string, number>>;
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
    v: 4,
    prefs: {
      tracking: true,
      autoSpeak: false,
      modelMode: 'fast',
      webSearch: 'auto',
      persona: 'warm',
      ttsVoice: 'Kore',
      sttMode: 'auto',
      syncEnabled: true,
      largeText: false,
      docked: false,
      expanded: true,
      layoutMode: 'modal',
    },
    activeThreadId: initial.id,
    threads: [initial],
    notes: [],
    tasks: [],
    waitingOn: [],
    timers: [],
    agenda: [],
    facts: [],
    routines: DEFAULT_GLANCE_ROUTINES,
    tombstones: {},
  };
}

function normalizeCitations(raw: unknown): readonly GlanceCitation[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: GlanceCitation[] = [];
  for (const item of raw.slice(0, 6)) {
    if (!item || typeof item !== 'object') continue;
    const c = item as Record<string, unknown>;
    if (typeof c['url'] !== 'string' || !/^https:\/\//i.test(c['url'])) continue;
    out.push({
      title: typeof c['title'] === 'string' ? c['title'].slice(0, 120) : 'Source',
      url: c['url'],
      domain: typeof c['domain'] === 'string' ? c['domain'].slice(0, 80) : 'web',
    });
  }
  return out.length > 0 ? out : undefined;
}

function normalizeDrafts(raw: unknown): readonly GlanceDraft[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: GlanceDraft[] = [];
  for (const item of raw.slice(0, 4)) {
    if (!item || typeof item !== 'object') continue;
    const d = item as Record<string, unknown>;
    if (typeof d['body'] !== 'string' || !d['body'].trim()) continue;
    const kind = d['kind'] === 'email' || d['kind'] === 'message' ? d['kind'] : 'note';
    out.push({
      kind,
      subject: typeof d['subject'] === 'string' ? d['subject'].slice(0, 160) : 'Draft',
      body: d['body'].slice(0, 2400),
    });
  }
  return out.length > 0 ? out : undefined;
}

function normalizeProposals(raw: unknown): readonly GlanceActionProposal[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: GlanceActionProposal[] = [];
  for (const item of raw.slice(0, 8)) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    if (typeof p['actionType'] !== 'string' || typeof p['summary'] !== 'string') continue;
    const status =
      p['status'] === 'approved' || p['status'] === 'dismissed' ? p['status'] : 'pending';
    out.push({
      id: typeof p['id'] === 'string' ? p['id'] : makeGlanceId('prop'),
      actionType: p['actionType'],
      ...(typeof p['target'] === 'string' ? { target: p['target'] } : {}),
      summary: p['summary'].slice(0, 240),
      reason:
        typeof p['reason'] === 'string'
          ? p['reason'].slice(0, 180)
          : 'Requires confirmation before changing saved state.',
      status,
    });
  }
  return out.length > 0 ? out : undefined;
}

function normalizeFollowUps(raw: unknown): readonly string[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out = raw
    .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    .map((x) => x.trim().slice(0, 80))
    .slice(0, 4);
  return out.length > 0 ? out : undefined;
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

  const ttsVoice: GlanceVoiceId =
    typeof rawPrefs['ttsVoice'] === 'string' && VOICE_ID_SET.has(rawPrefs['ttsVoice'])
      ? (rawPrefs['ttsVoice'] as GlanceVoiceId)
      : 'Kore';
  const sttMode: GlanceSttMode =
    rawPrefs['sttMode'] === 'gemini' || rawPrefs['sttMode'] === 'browser'
      ? rawPrefs['sttMode']
      : 'auto';

  const layoutMode: GlanceLayoutMode = rawPrefs['layoutMode'] === 'drawer' ? 'drawer' : 'modal';

  const prefs: GlancePrefs = {
    tracking:
      typeof rawPrefs['tracking'] === 'boolean' ? rawPrefs['tracking'] : base.prefs.tracking,
    autoSpeak:
      typeof rawPrefs['autoSpeak'] === 'boolean' ? rawPrefs['autoSpeak'] : base.prefs.autoSpeak,
    modelMode,
    webSearch,
    persona,
    ttsVoice,
    sttMode,
    syncEnabled:
      typeof rawPrefs['syncEnabled'] === 'boolean'
        ? rawPrefs['syncEnabled']
        : base.prefs.syncEnabled,
    largeText:
      typeof rawPrefs['largeText'] === 'boolean' ? rawPrefs['largeText'] : base.prefs.largeText,
    docked: typeof rawPrefs['docked'] === 'boolean' ? rawPrefs['docked'] : base.prefs.docked,
    expanded: layoutMode === 'modal',
    layoutMode,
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
              .map((m): GlanceMessage => {
                const citations = normalizeCitations(m['citations']);
                const drafts = normalizeDrafts(m['drafts']);
                const proposals = normalizeProposals(m['proposals']);
                const followUps = normalizeFollowUps(m['followUps']);
                return {
                  id: typeof m['id'] === 'string' ? m['id'] : makeGlanceId('msg'),
                  role: m['role'] === 'user' ? 'user' : 'assistant',
                  text: String(m['text']),
                  timestamp: typeof m['timestamp'] === 'number' ? m['timestamp'] : Date.now(),
                  ...(typeof m['model'] === 'string' ? { model: m['model'] } : {}),
                  ...(citations ? { citations } : {}),
                  ...(drafts ? { drafts } : {}),
                  ...(proposals ? { proposals } : {}),
                  ...(followUps ? { followUps } : {}),
                  ...(m['grounded'] === true ? { grounded: true } : {}),
                };
              })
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
        .map((t) => {
          const priority: GlanceTask['priority'] =
            t['priority'] === 'high' ? 'high' : t['priority'] === 'low' ? 'low' : 'normal';
          return {
            id: typeof t['id'] === 'string' ? t['id'] : makeGlanceId('task'),
            text: String(t['text']).trim(),
            priority,
            ...(typeof t['dueAt'] === 'string' && t['dueAt'].trim()
              ? { dueAt: t['dueAt'].trim().slice(0, 64) }
              : {}),
            ...(typeof t['tag'] === 'string' && t['tag'].trim()
              ? { tag: t['tag'].trim().slice(0, 32) }
              : {}),
            done: Boolean(t['done']),
            createdAt: typeof t['createdAt'] === 'number' ? t['createdAt'] : Date.now(),
            ...(typeof t['updatedAt'] === 'number' ? { updatedAt: t['updatedAt'] } : {}),
          };
        })
    : [];

  const waitingOn: GlanceWaitingOnItem[] = Array.isArray(obj['waitingOn'])
    ? obj['waitingOn']
        .filter((w): w is Record<string, unknown> =>
          Boolean(
            w &&
              typeof w === 'object' &&
              typeof (w as Record<string, unknown>)['person'] === 'string' &&
              typeof (w as Record<string, unknown>)['item'] === 'string',
          ),
        )
        .slice(0, 60)
        .map((w) => ({
          id: typeof w['id'] === 'string' ? w['id'] : makeGlanceId('wait'),
          person: String(w['person']).trim().slice(0, 80),
          item: String(w['item']).trim().slice(0, 200),
          ...(typeof w['dueAt'] === 'string' && w['dueAt'].trim()
            ? { dueAt: w['dueAt'].trim().slice(0, 64) }
            : {}),
          status: w['status'] === 'resolved' ? 'resolved' : 'open',
          createdAt: typeof w['createdAt'] === 'number' ? w['createdAt'] : Date.now(),
          ...(typeof w['updatedAt'] === 'number' ? { updatedAt: w['updatedAt'] } : {}),
        }))
    : [];

  const timers: GlanceTimer[] = Array.isArray(obj['timers'])
    ? obj['timers']
        .filter((tm): tm is Record<string, unknown> =>
          Boolean(
            tm &&
              typeof tm === 'object' &&
              typeof (tm as Record<string, unknown>)['endsAt'] === 'number',
          ),
        )
        .slice(0, 12)
        .map((tm) => ({
          id: typeof tm['id'] === 'string' ? tm['id'] : makeGlanceId('tmr'),
          label:
            typeof tm['label'] === 'string' && tm['label'].trim()
              ? tm['label'].trim().slice(0, 80)
              : 'Timer',
          durationSec:
            typeof tm['durationSec'] === 'number' && tm['durationSec'] > 0 ? tm['durationSec'] : 60,
          endsAt: Number(tm['endsAt']),
          createdAt: typeof tm['createdAt'] === 'number' ? tm['createdAt'] : Date.now(),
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
          ...(typeof n['updatedAt'] === 'number' ? { updatedAt: n['updatedAt'] } : {}),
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
          category: normalizeFactCategory(f['category']),
          text: String(f['text']).trim(),
          createdAt: typeof f['createdAt'] === 'number' ? f['createdAt'] : Date.now(),
          ...(typeof f['updatedAt'] === 'number' ? { updatedAt: f['updatedAt'] } : {}),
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

  const tombstones: Record<string, number> = {};
  if (
    obj['tombstones'] &&
    typeof obj['tombstones'] === 'object' &&
    !Array.isArray(obj['tombstones'])
  ) {
    const entries = Object.entries(obj['tombstones'] as Record<string, unknown>).slice(0, 200);
    for (const [k, v] of entries) {
      if (typeof v === 'number' && Number.isFinite(v)) tombstones[k] = v;
    }
  }

  return {
    v: 4,
    prefs,
    activeThreadId,
    threads,
    notes,
    tasks,
    waitingOn,
    timers,
    agenda,
    facts,
    routines: DEFAULT_GLANCE_ROUTINES,
    tombstones,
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
