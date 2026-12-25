import { STORAGE_KEYS, workspaceStorage } from '../state/storage';

export type GlancePersona = 'crisp' | 'warm' | 'detailed';
export type GlanceModelMode = 'fast' | 'deep';
export type GlanceWebSearchMode = 'auto' | 'on' | 'off';
export type GlanceSttMode = 'auto' | 'gemini' | 'browser';
export type GlanceVoiceEngine = 'auto' | 'neural' | 'browser';
export type GlanceLayoutMode = 'bubble' | 'expanded';
export type GlanceTaskRecurrence = 'none' | 'daily' | 'weekdays' | 'weekly';

export const GLANCE_LANGUAGES = [
  ['auto', 'Auto (browser)'],
  ['en-US', 'English (US)'],
  ['en-GB', 'English (UK)'],
  ['es-ES', 'Español'],
  ['fr-FR', 'Français'],
  ['de-DE', 'Deutsch'],
  ['pt-BR', 'Português'],
  ['hi-IN', 'हिन्दी'],
  ['ja-JP', '日本語'],
  ['zh-CN', '中文'],
] as const;

export const GEMINI_VOICE_OPTIONS = [
  { id: 'Kore', label: 'Kore · Firm & clear (FRIDAY)' },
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

export interface GlanceActionPill {
  readonly label: string;
  readonly href?: string;
  readonly appId?: string;
  readonly appMode?: 'desktop' | 'web';
  readonly pageId?: string;
  readonly hubTab?: 'command' | 'mail' | 'calendar' | 'tasks' | 'notebook' | 'workspace';
}

export interface GlanceAppChoice {
  readonly appId: string;
  readonly appName: string;
  readonly desktopUri: string;
  readonly webUrl: string;
  readonly chosen?: 'desktop' | 'web';
}

export interface GlanceMessageAttachmentMeta {
  readonly name: string;
  readonly mimeType: string;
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
  | 'restore_appearance'
  | 'restore_ticker';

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
  readonly actionPills?: readonly GlanceActionPill[];
  readonly appChoice?: GlanceAppChoice;
  readonly attachments?: readonly GlanceMessageAttachmentMeta[];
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
  readonly recurrence?: GlanceTaskRecurrence;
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
  readonly start?: string;
  readonly end?: string;
  readonly location?: string;
  readonly url?: string;
  readonly source: 'local' | 'google' | 'ics';
}

export interface GlanceNote {
  readonly id: string;
  readonly text: string;
  readonly done?: boolean;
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
  readonly type: string;
  readonly target?: string;
}

export interface GlanceRoutine {
  readonly id: string;
  readonly name: string;
  readonly summary: string;
  readonly steps: readonly GlanceRoutineStep[];
}

export interface GlanceOrbitPattern {
  readonly views: number;
  readonly explores: number;
  readonly dwellSec: number;
  readonly name?: string;
  readonly lastAt: number;
}

export interface GlanceScenarioPattern {
  readonly switches: number;
  readonly hours: readonly number[];
  readonly lastAt: number;
}

export interface GlanceSatellitePattern {
  readonly clicks: number;
  readonly url?: string;
  readonly lastAt: number;
}

export interface GlancePatterns {
  readonly sessions: number;
  readonly lastVisitAt: number;
  readonly firstVisitAt: number;
  readonly activeDays: readonly string[];
  readonly hours: readonly number[];
  readonly weekdays: readonly number[];
  readonly orbits: Readonly<Record<string, GlanceOrbitPattern>>;
  readonly scenarios: Readonly<Record<string, GlanceScenarioPattern>>;
  readonly satellites: Readonly<Record<string, GlanceSatellitePattern>>;
  readonly actions: Readonly<Record<string, number>>;
  readonly searches: Readonly<Record<string, number>>;
  readonly misses: Readonly<Record<string, number>>;
  readonly baselines: {
    readonly marketDeltaEma: Readonly<Record<string, number>>;
    readonly tempEma: number | null;
  };
  readonly totalDwellSec: number;
  readonly lastBriefDay: string;
  readonly recent: readonly {
    readonly type: string;
    readonly label: string;
    readonly at: number;
  }[];
}

export interface GlancePrefs {
  readonly tracking: boolean;
  readonly autoSpeak: boolean;
  readonly handsFree: boolean;
  readonly wakeWord: boolean;
  readonly autoSwitchRoutine: boolean;
  readonly modelMode: GlanceModelMode;
  readonly webSearch: GlanceWebSearchMode;
  readonly persona: GlancePersona;
  readonly lang: string;
  readonly voiceEngine: GlanceVoiceEngine;
  readonly voiceName: string;
  readonly ttsVoice: GlanceVoiceId;
  readonly volume: number;
  readonly sttMode: GlanceSttMode;
  readonly syncEnabled: boolean;
  readonly largeText: boolean;
  readonly docked: boolean;
  readonly expanded: boolean;
  readonly layoutMode: GlanceLayoutMode;
  readonly showContextRail: boolean;
  readonly quietEnabled: boolean;
  readonly quietStart: string;
  readonly quietEnd: string;
  readonly appLaunchPrefs: Readonly<Record<string, 'desktop' | 'web'>>;
}

/** When each preference was last chosen. One without a time was never chosen, or is from before. */
export type GlancePrefsAt = Readonly<Partial<Record<keyof GlancePrefs, number>>>;

export interface GlancePersistedStore {
  readonly v: 4;
  readonly prefs: GlancePrefs;
  readonly prefsAt: GlancePrefsAt;
  readonly activeThreadId: string;
  readonly threads: readonly GlanceThread[];
  readonly notes: readonly GlanceNote[];
  readonly tasks: readonly GlanceTask[];
  readonly waitingOn: readonly GlanceWaitingOnItem[];
  readonly timers: readonly GlanceTimer[];
  readonly agenda: readonly GlanceAgendaItem[];
  readonly facts: readonly GlanceFact[];
  readonly routines: readonly GlanceRoutine[];
  readonly patterns: GlancePatterns;
  readonly tombstones: Readonly<Record<string, number>>;
}

const MAX_THREADS = 24;
const MAX_HISTORY = 60;
const MAX_ROUTINES = 20;

export const DEFAULT_GLANCE_ROUTINES: readonly GlanceRoutine[] = [
  {
    id: 'workday',
    name: 'Start my workday',
    summary: 'Work · Focus · Ticker on',
    steps: [
      { type: 'switch_scenario', target: 'work' },
      { type: 'set_preset', target: 'focus' },
      { type: 'toggle_ticker', target: 'on' },
    ],
  },
  {
    id: 'winddown',
    name: 'Wind down',
    summary: 'Personal · Orient · Dark · Ticker off',
    steps: [
      { type: 'switch_scenario', target: 'personal' },
      { type: 'set_preset', target: 'orient' },
      { type: 'set_appearance', target: 'dark' },
      { type: 'toggle_ticker', target: 'off' },
    ],
  },
  {
    id: 'study',
    name: 'Study session',
    summary: 'School · Focus · Privacy · 25m timer',
    steps: [
      { type: 'switch_scenario', target: 'school' },
      { type: 'set_preset', target: 'focus' },
      { type: 'toggle_privacy', target: 'on' },
      { type: 'set_timer', target: '25m Study sprint' },
    ],
  },
];

export function defaultGlancePatterns(now = Date.now()): GlancePatterns {
  return {
    sessions: 0,
    lastVisitAt: 0,
    firstVisitAt: now,
    activeDays: [],
    hours: new Array<number>(24).fill(0),
    weekdays: new Array<number>(7).fill(0),
    orbits: {},
    scenarios: {},
    satellites: {},
    actions: {},
    searches: {},
    misses: {},
    baselines: { marketDeltaEma: {}, tempEma: null },
    totalDwellSec: 0,
    lastBriefDay: '',
    recent: [],
  };
}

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
      handsFree: false,
      wakeWord: false,
      autoSwitchRoutine: false,
      modelMode: 'fast',
      webSearch: 'auto',
      persona: 'warm',
      lang: 'auto',
      voiceEngine: 'auto',
      voiceName: '',
      ttsVoice: 'Kore',
      volume: 1,
      sttMode: 'auto',
      syncEnabled: true,
      largeText: false,
      docked: false,
      expanded: false,
      layoutMode: 'bubble',
      showContextRail: true,
      quietEnabled: false,
      quietStart: '22:00',
      quietEnd: '07:00',
      appLaunchPrefs: {},
    },
    prefsAt: {},
    activeThreadId: initial.id,
    threads: [initial],
    notes: [],
    tasks: [],
    waitingOn: [],
    timers: [],
    agenda: [],
    facts: [],
    routines: DEFAULT_GLANCE_ROUTINES,
    patterns: defaultGlancePatterns(),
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

function normalizeActionPills(raw: unknown): readonly GlanceActionPill[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: GlanceActionPill[] = [];
  for (const item of raw.slice(0, 8)) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    if (typeof p['label'] !== 'string' || !p['label'].trim()) continue;
    const href =
      typeof p['href'] === 'string' && /^https:\/\//i.test(p['href']) ? p['href'] : undefined;
    const appId =
      typeof p['appId'] === 'string' && /^[a-z0-9-]{1,32}$/.test(p['appId'])
        ? p['appId']
        : undefined;
    const appMode = p['appMode'] === 'desktop' || p['appMode'] === 'web' ? p['appMode'] : undefined;
    out.push({
      label: p['label'].trim().slice(0, 80),
      ...(href ? { href } : {}),
      ...(appId ? { appId } : {}),
      ...(appMode ? { appMode } : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

function normalizeAppChoice(raw: unknown): GlanceAppChoice | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const c = raw as Record<string, unknown>;
  if (
    typeof c['appId'] !== 'string' ||
    !/^[a-z0-9-]{1,32}$/.test(c['appId']) ||
    typeof c['appName'] !== 'string' ||
    typeof c['desktopUri'] !== 'string' ||
    typeof c['webUrl'] !== 'string' ||
    !/^https:\/\//i.test(c['webUrl'])
  ) {
    return undefined;
  }
  const chosen = c['chosen'] === 'desktop' || c['chosen'] === 'web' ? c['chosen'] : undefined;
  return {
    appId: c['appId'],
    appName: c['appName'].slice(0, 64),
    desktopUri: c['desktopUri'].slice(0, 80),
    webUrl: c['webUrl'],
    ...(chosen ? { chosen } : {}),
  };
}

function normalizeAppLaunchPrefs(raw: unknown): Record<string, 'desktop' | 'web'> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, 'desktop' | 'web'> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 60)) {
    if (/^[a-z0-9-]{1,32}$/.test(k) && (v === 'desktop' || v === 'web')) {
      out[k] = v;
    }
  }
  return out;
}

function normalizeAttachmentsMeta(
  raw: unknown,
): readonly GlanceMessageAttachmentMeta[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: GlanceMessageAttachmentMeta[] = [];
  for (const item of raw.slice(0, 4)) {
    if (!item || typeof item !== 'object') continue;
    const a = item as Record<string, unknown>;
    if (typeof a['name'] !== 'string' || !a['name'].trim()) continue;
    out.push({
      name: a['name'].trim().slice(0, 100),
      mimeType:
        typeof a['mimeType'] === 'string' ? a['mimeType'].slice(0, 60) : 'application/octet-stream',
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

function normalizeNumberMap(raw: unknown, cap = 60): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, cap)) {
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
  }
  return out;
}

function normalizePatterns(raw: unknown): GlancePatterns {
  const base = defaultGlancePatterns();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  const p = raw as Record<string, unknown>;

  const hours =
    Array.isArray(p['hours']) && p['hours'].length === 24
      ? p['hours'].map((n) => (typeof n === 'number' && Number.isFinite(n) ? n : 0))
      : base.hours;
  const weekdays =
    Array.isArray(p['weekdays']) && p['weekdays'].length === 7
      ? p['weekdays'].map((n) => (typeof n === 'number' && Number.isFinite(n) ? n : 0))
      : base.weekdays;
  const activeDays = Array.isArray(p['activeDays'])
    ? p['activeDays'].filter((d): d is string => typeof d === 'string').slice(-60)
    : [];

  const orbits: Record<string, GlanceOrbitPattern> = {};
  if (p['orbits'] && typeof p['orbits'] === 'object' && !Array.isArray(p['orbits'])) {
    for (const [k, v] of Object.entries(p['orbits'] as Record<string, unknown>).slice(0, 60)) {
      if (!v || typeof v !== 'object') continue;
      const o = v as Record<string, unknown>;
      orbits[k] = {
        views: typeof o['views'] === 'number' ? o['views'] : 0,
        explores: typeof o['explores'] === 'number' ? o['explores'] : 0,
        dwellSec: typeof o['dwellSec'] === 'number' ? o['dwellSec'] : 0,
        ...(typeof o['name'] === 'string' && o['name'] ? { name: o['name'].slice(0, 60) } : {}),
        lastAt: typeof o['lastAt'] === 'number' ? o['lastAt'] : 0,
      };
    }
  }

  const scenarios: Record<string, GlanceScenarioPattern> = {};
  if (p['scenarios'] && typeof p['scenarios'] === 'object' && !Array.isArray(p['scenarios'])) {
    for (const [k, v] of Object.entries(p['scenarios'] as Record<string, unknown>).slice(0, 12)) {
      if (!v || typeof v !== 'object') continue;
      const s = v as Record<string, unknown>;
      scenarios[k] = {
        switches: typeof s['switches'] === 'number' ? s['switches'] : 0,
        hours:
          Array.isArray(s['hours']) && s['hours'].length === 24
            ? s['hours'].map((n) => (typeof n === 'number' && Number.isFinite(n) ? n : 0))
            : new Array<number>(24).fill(0),
        lastAt: typeof s['lastAt'] === 'number' ? s['lastAt'] : 0,
      };
    }
  }

  const satellites: Record<string, GlanceSatellitePattern> = {};
  if (p['satellites'] && typeof p['satellites'] === 'object' && !Array.isArray(p['satellites'])) {
    for (const [k, v] of Object.entries(p['satellites'] as Record<string, unknown>).slice(0, 40)) {
      if (!v || typeof v !== 'object') continue;
      const s = v as Record<string, unknown>;
      satellites[k] = {
        clicks: typeof s['clicks'] === 'number' ? s['clicks'] : 0,
        ...(typeof s['url'] === 'string' && /^https:\/\//i.test(s['url']) ? { url: s['url'] } : {}),
        lastAt: typeof s['lastAt'] === 'number' ? s['lastAt'] : 0,
      };
    }
  }

  const rawBase =
    p['baselines'] && typeof p['baselines'] === 'object'
      ? (p['baselines'] as Record<string, unknown>)
      : {};

  const recent = Array.isArray(p['recent'])
    ? p['recent']
        .slice(-140)
        .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
        .map((r) => ({
          type: typeof r['type'] === 'string' ? r['type'].slice(0, 32) : 'event',
          label: typeof r['label'] === 'string' ? r['label'].slice(0, 80) : '',
          at: typeof r['at'] === 'number' ? r['at'] : Date.now(),
        }))
    : [];

  return {
    sessions: typeof p['sessions'] === 'number' ? p['sessions'] : 0,
    lastVisitAt: typeof p['lastVisitAt'] === 'number' ? p['lastVisitAt'] : 0,
    firstVisitAt: typeof p['firstVisitAt'] === 'number' ? p['firstVisitAt'] : base.firstVisitAt,
    activeDays,
    hours,
    weekdays,
    orbits,
    scenarios,
    satellites,
    actions: normalizeNumberMap(p['actions']),
    searches: normalizeNumberMap(p['searches']),
    misses: normalizeNumberMap(p['misses']),
    baselines: {
      marketDeltaEma: normalizeNumberMap(rawBase['marketDeltaEma'], 20),
      tempEma:
        typeof rawBase['tempEma'] === 'number' && Number.isFinite(rawBase['tempEma'])
          ? rawBase['tempEma']
          : null,
    },
    totalDwellSec: typeof p['totalDwellSec'] === 'number' ? p['totalDwellSec'] : 0,
    lastBriefDay: typeof p['lastBriefDay'] === 'string' ? p['lastBriefDay'].slice(0, 16) : '',
    recent,
  };
}

function normalizeRoutines(raw: unknown): readonly GlanceRoutine[] {
  if (!Array.isArray(raw)) return DEFAULT_GLANCE_ROUTINES;
  const out: GlanceRoutine[] = [];
  for (const item of raw.slice(0, MAX_ROUTINES)) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    if (typeof r['name'] !== 'string' || !r['name'].trim()) continue;
    const rawSteps = Array.isArray(r['steps']) ? r['steps'] : [];
    const steps: GlanceRoutineStep[] = [];
    for (const st of rawSteps.slice(0, 8)) {
      if (!st || typeof st !== 'object') continue;
      const s = st as Record<string, unknown>;
      if (typeof s['type'] !== 'string' || !s['type'].trim()) continue;
      steps.push({
        type: s['type'].trim(),
        ...(typeof s['target'] === 'string' ? { target: s['target'] } : {}),
      });
    }
    if (steps.length === 0) continue;
    out.push({
      id: typeof r['id'] === 'string' ? r['id'] : makeGlanceId('r'),
      name: r['name'].trim().slice(0, 48),
      summary:
        typeof r['summary'] === 'string' && r['summary'].trim()
          ? r['summary'].trim().slice(0, 96)
          : `${steps.length} step${steps.length === 1 ? '' : 's'}`,
      steps,
    });
  }
  return out;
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

  const rawVoice = rawPrefs['ttsVoice'] ?? rawPrefs['geminiVoice'];
  const ttsVoice: GlanceVoiceId =
    typeof rawVoice === 'string' && VOICE_ID_SET.has(rawVoice)
      ? (rawVoice as GlanceVoiceId)
      : 'Kore';

  const rawStt = rawPrefs['sttMode'] ?? rawPrefs['sttEngine'];
  const sttMode: GlanceSttMode = rawStt === 'gemini' || rawStt === 'browser' ? rawStt : 'auto';

  const voiceEngine: GlanceVoiceEngine =
    rawPrefs['voiceEngine'] === 'neural' || rawPrefs['voiceEngine'] === 'browser'
      ? rawPrefs['voiceEngine']
      : 'auto';

  const docked = typeof rawPrefs['docked'] === 'boolean' ? rawPrefs['docked'] : false;
  // Alpha-first layout: default to anchored draggable bubble; expand into Orbit panel only when
  // explicitly set to 'expanded' (or Alpha's docked: true). Legacy 'modal'/'drawer' normalize to bubble.
  const layoutMode: GlanceLayoutMode =
    rawPrefs['layoutMode'] === 'expanded' || (rawPrefs['layoutMode'] === undefined && docked)
      ? 'expanded'
      : 'bubble';

  const hhmm = (v: unknown, fallback: string): string =>
    typeof v === 'string' && /^\d{2}:\d{2}$/.test(v) ? v : fallback;

  const rawVol = rawPrefs['volume'];
  const volume =
    typeof rawVol === 'number' && Number.isFinite(rawVol)
      ? Math.max(0, Math.min(1, Math.round(rawVol * 100) / 100))
      : base.prefs.volume;

  const prefs: GlancePrefs = {
    tracking:
      typeof rawPrefs['tracking'] === 'boolean' ? rawPrefs['tracking'] : base.prefs.tracking,
    autoSpeak:
      typeof rawPrefs['autoSpeak'] === 'boolean' ? rawPrefs['autoSpeak'] : base.prefs.autoSpeak,
    handsFree:
      typeof rawPrefs['handsFree'] === 'boolean' ? rawPrefs['handsFree'] : base.prefs.handsFree,
    wakeWord:
      typeof rawPrefs['wakeWord'] === 'boolean' ? rawPrefs['wakeWord'] : base.prefs.wakeWord,
    autoSwitchRoutine:
      typeof rawPrefs['autoSwitchRoutine'] === 'boolean'
        ? rawPrefs['autoSwitchRoutine']
        : base.prefs.autoSwitchRoutine,
    modelMode,
    webSearch,
    persona,
    lang:
      typeof rawPrefs['lang'] === 'string' && rawPrefs['lang'].trim() ? rawPrefs['lang'] : 'auto',
    voiceEngine,
    voiceName: typeof rawPrefs['voiceName'] === 'string' ? rawPrefs['voiceName'].slice(0, 120) : '',
    ttsVoice,
    volume,
    sttMode,
    syncEnabled:
      typeof rawPrefs['syncEnabled'] === 'boolean'
        ? rawPrefs['syncEnabled']
        : typeof rawPrefs['syncMemory'] === 'boolean'
          ? rawPrefs['syncMemory']
          : base.prefs.syncEnabled,
    largeText:
      typeof rawPrefs['largeText'] === 'boolean' ? rawPrefs['largeText'] : base.prefs.largeText,
    docked: layoutMode === 'expanded',
    expanded: layoutMode === 'expanded',
    layoutMode,
    showContextRail:
      typeof rawPrefs['showContextRail'] === 'boolean'
        ? rawPrefs['showContextRail']
        : base.prefs.showContextRail,
    quietEnabled:
      typeof rawPrefs['quietEnabled'] === 'boolean'
        ? rawPrefs['quietEnabled']
        : base.prefs.quietEnabled,
    quietStart: hhmm(rawPrefs['quietStart'], base.prefs.quietStart),
    quietEnd: hhmm(rawPrefs['quietEnd'], base.prefs.quietEnd),
    appLaunchPrefs: normalizeAppLaunchPrefs(rawPrefs['appLaunchPrefs']),
  };

  const rawTimes: object =
    obj['prefsAt'] && typeof obj['prefsAt'] === 'object' ? obj['prefsAt'] : {};
  const prefsAt: GlancePrefsAt = Object.fromEntries(
    Object.entries(rawTimes).filter(
      ([key, at]) => key in prefs && typeof at === 'number' && Number.isFinite(at) && at > 0,
    ),
  );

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
                const actionPills = normalizeActionPills(m['actionPills'] ?? m['chips']);
                const appChoice = normalizeAppChoice(m['appChoice']);
                const attachments = normalizeAttachmentsMeta(m['attachments']);
                const proposals = normalizeProposals(m['proposals']);
                const followUps = normalizeFollowUps(m['followUps']);
                const ts =
                  typeof m['timestamp'] === 'number'
                    ? m['timestamp']
                    : typeof m['t'] === 'number'
                      ? m['t']
                      : Date.now();
                return {
                  id: typeof m['id'] === 'string' ? m['id'] : makeGlanceId('msg'),
                  role: m['role'] === 'user' ? 'user' : 'assistant',
                  text: String(m['text']),
                  timestamp: ts,
                  ...(typeof m['model'] === 'string' ? { model: m['model'] } : {}),
                  ...(citations ? { citations } : {}),
                  ...(drafts ? { drafts } : {}),
                  ...(actionPills ? { actionPills } : {}),
                  ...(appChoice ? { appChoice } : {}),
                  ...(attachments ? { attachments } : {}),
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
              (typeof (t as Record<string, unknown>)['text'] === 'string' ||
                typeof (t as Record<string, unknown>)['title'] === 'string'),
          ),
        )
        .slice(0, 80)
        .map((t) => {
          const priority: GlanceTask['priority'] =
            t['priority'] === 'high' ? 'high' : t['priority'] === 'low' ? 'low' : 'normal';
          const rawRec = t['recurrence'];
          const recurrence: GlanceTaskRecurrence | undefined =
            rawRec === 'daily' || rawRec === 'weekdays' || rawRec === 'weekly' || rawRec === 'none'
              ? rawRec
              : undefined;
          const rawDue =
            typeof t['dueAt'] === 'string'
              ? t['dueAt']
              : typeof t['due'] === 'string'
                ? t['due']
                : '';
          return {
            id: typeof t['id'] === 'string' ? t['id'] : makeGlanceId('task'),
            text: String(t['text'] ?? t['title'] ?? '').trim(),
            priority,
            ...(rawDue.trim() ? { dueAt: rawDue.trim().slice(0, 64) } : {}),
            ...(typeof t['tag'] === 'string' && t['tag'].trim()
              ? { tag: t['tag'].trim().slice(0, 32) }
              : {}),
            ...(recurrence ? { recurrence } : {}),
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
          ...(typeof n['done'] === 'boolean' ? { done: n['done'] } : {}),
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
        .map((a) => {
          const source: GlanceAgendaItem['source'] =
            a['source'] === 'google' ? 'google' : a['source'] === 'ics' ? 'ics' : 'local';
          const start =
            typeof a['start'] === 'string' && a['start'].trim() ? a['start'].trim() : undefined;
          const end = typeof a['end'] === 'string' && a['end'].trim() ? a['end'].trim() : undefined;
          const location =
            typeof a['location'] === 'string' && a['location'].trim()
              ? a['location'].trim().slice(0, 140)
              : undefined;
          const url =
            typeof a['url'] === 'string' && /^https:\/\//i.test(a['url']) ? a['url'] : undefined;
          return {
            id: typeof a['id'] === 'string' ? a['id'] : makeGlanceId('ag'),
            title: String(a['title']).trim().slice(0, 140),
            when:
              typeof a['when'] === 'string' && a['when'].trim()
                ? a['when'].trim()
                : (start ?? 'Today'),
            ...(start ? { start } : {}),
            ...(end ? { end } : {}),
            ...(location ? { location } : {}),
            ...(url ? { url } : {}),
            source,
          };
        })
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
    prefsAt,
    activeThreadId,
    threads,
    notes,
    tasks,
    waitingOn,
    timers,
    agenda,
    facts,
    routines: normalizeRoutines(obj['routines']),
    patterns: normalizePatterns(obj['patterns']),
    tombstones,
  };
}

export function loadGlanceStore(): GlancePersistedStore {
  const raw = workspaceStorage.getJson<unknown>(STORAGE_KEYS.glance, null);
  return normalizeGlanceStore(raw);
}

/** False when the browser did not store it, such as when its space for DayFlow is full. */
export function saveGlanceStore(store: GlancePersistedStore): boolean {
  const active = store.threads.find((t) => t.id === store.activeThreadId) ?? store.threads[0];
  return workspaceStorage.setJson(STORAGE_KEYS.glance, {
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

export function downloadThreadMarkdown(thread: GlanceThread): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const md = exportThreadMarkdown(thread);
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const slug = thread.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  a.download = `glance-${slug || 'thread'}.md`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
