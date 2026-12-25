/**
 * Platform-independent Voice & Meta Glasses turn contract, allowlist, settings, and session state
 * machine. Kept free of DOM/React dependencies so a future native iOS/Android companion can share
 * the exact JSON schema and versioned test vectors.
 */

import type { HubSurfaceScreen } from '../glanceSurfaceContext';

export const WEARABLE_CONTRACT_VERSION = 1 as const;
export const CLARIFICATION_TTL_MS = 60_000;
export const DEFAULT_SPOKEN_WORD_BUDGET = 25;
export const DEFAULT_DAILY_PROACTIVE_CAP = 2;

export type WearableSource =
  'phone_browser' | 'paired_headset' | 'meta_sdk_session' | 'synthetic_mai';

export type WearableAudioRoute = 'unverified' | 'phone_speaker' | 'paired_headset' | 'meta_glasses';

export type WearableSessionState =
  'idle' | 'listening' | 'resolving' | 'clarifying' | 'awaiting_review' | 'speaking';

export const ALLOWLISTED_WEARABLE_INTENTS = [
  // Precedence & session controls
  'stop',
  'repeat',
  'more',
  'openItem',
  'cancel',
  'undo',
  // P0 core
  'brief',
  'changes',
  'nextEvent',
  'createTask',
  // P1 expansion
  'saveNote',
  'meetingPrep',
  'explainPriority',
  'scopeFilter',
  'spotifyControl',
  'spotifyStatus',
  'focusTimer',
  // P2 visual capture & drafts
  'photoEventDraft',
  'photoActionItems',
  'readNextStep',
  'runningLateDraft',
  // P3 alerts & display
  'watchNextMeeting',
  'displayCard',
] as const;

export type WearableIntentName = (typeof ALLOWLISTED_WEARABLE_INTENTS)[number];

const ALLOWLIST_SET = new Set<string>(ALLOWLISTED_WEARABLE_INTENTS);

export function isAllowlistedWearableIntent(value: unknown): value is WearableIntentName {
  return typeof value === 'string' && ALLOWLIST_SET.has(value);
}

/**
 * Independent per-capability kill switches and privacy controls for Glance → Voice & glasses.
 * Starts disabled by default per §5 and §6 of DayFlow-Meta-Glasses-Plan.md.
 */
export interface WearableSettings {
  readonly enabled: boolean;
  readonly language: string;
  /** Speak times and counts only unless route is verified private headset/glasses. */
  readonly publicListening: boolean;
  /** Allow verified private route to speak event titles & task summaries. */
  readonly allowPrivateSpeechOnVerifiedRoute: boolean;
  readonly cloudSpeechEnabled: boolean;
  readonly cloudModelAssistEnabled: boolean;
  readonly meetingPrepMailOptIn: boolean;
  readonly photoCaptureEnabled: boolean;
  readonly keepOriginalPhotos: boolean;
  readonly proactiveAlertsEnabled: boolean;
  readonly quietHoursEnabled: boolean;
  readonly quietStart: string;
  readonly quietEnd: string;
  readonly dailyProactiveCap: number;
  readonly syntheticMaiEnabled: boolean;
  readonly audioRouteConfirmed: boolean;
  readonly confirmedRouteKind: WearableAudioRoute;
  readonly permittedSources: {
    readonly calendar: boolean;
    readonly tasks: boolean;
    readonly notebook: boolean;
    readonly mail: boolean;
    readonly spotify: boolean;
  };
}

export const DEFAULT_WEARABLE_SETTINGS: WearableSettings = {
  enabled: false,
  language: 'auto',
  publicListening: true,
  allowPrivateSpeechOnVerifiedRoute: false,
  cloudSpeechEnabled: false,
  cloudModelAssistEnabled: false,
  meetingPrepMailOptIn: false,
  photoCaptureEnabled: false,
  keepOriginalPhotos: false,
  proactiveAlertsEnabled: false,
  quietHoursEnabled: true,
  quietStart: '22:00',
  quietEnd: '07:00',
  dailyProactiveCap: DEFAULT_DAILY_PROACTIVE_CAP,
  syntheticMaiEnabled: false,
  audioRouteConfirmed: false,
  confirmedRouteKind: 'unverified',
  permittedSources: {
    calendar: true,
    tasks: true,
    notebook: true,
    mail: false,
    spotify: true,
  },
};

export function normalizeWearableSettings(raw: unknown): WearableSettings {
  if (!raw || typeof raw !== 'object') return DEFAULT_WEARABLE_SETTINGS;
  const r = raw as Record<string, unknown>;
  const ps =
    r['permittedSources'] && typeof r['permittedSources'] === 'object'
      ? (r['permittedSources'] as Record<string, unknown>)
      : {};
  const route = r['confirmedRouteKind'];
  const validRoute: WearableAudioRoute =
    route === 'phone_speaker' ||
    route === 'paired_headset' ||
    route === 'meta_glasses' ||
    route === 'unverified'
      ? route
      : 'unverified';

  const cap =
    typeof r['dailyProactiveCap'] === 'number' && Number.isFinite(r['dailyProactiveCap'])
      ? Math.max(0, Math.min(10, Math.round(r['dailyProactiveCap'])))
      : DEFAULT_DAILY_PROACTIVE_CAP;

  return {
    enabled: Boolean(r['enabled']),
    language: typeof r['language'] === 'string' && r['language'].trim() ? r['language'] : 'auto',
    publicListening: r['publicListening'] !== undefined ? Boolean(r['publicListening']) : true,
    allowPrivateSpeechOnVerifiedRoute: Boolean(r['allowPrivateSpeechOnVerifiedRoute']),
    cloudSpeechEnabled: Boolean(r['cloudSpeechEnabled']),
    cloudModelAssistEnabled: Boolean(r['cloudModelAssistEnabled']),
    meetingPrepMailOptIn: Boolean(r['meetingPrepMailOptIn']),
    photoCaptureEnabled: Boolean(r['photoCaptureEnabled']),
    keepOriginalPhotos: Boolean(r['keepOriginalPhotos']),
    proactiveAlertsEnabled: Boolean(r['proactiveAlertsEnabled']),
    quietHoursEnabled:
      r['quietHoursEnabled'] !== undefined ? Boolean(r['quietHoursEnabled']) : true,
    quietStart:
      typeof r['quietStart'] === 'string' && /^\d\d:\d\d$/.test(r['quietStart'])
        ? r['quietStart']
        : '22:00',
    quietEnd:
      typeof r['quietEnd'] === 'string' && /^\d\d:\d\d$/.test(r['quietEnd'])
        ? r['quietEnd']
        : '07:00',
    dailyProactiveCap: cap,
    syntheticMaiEnabled: Boolean(r['syntheticMaiEnabled']),
    audioRouteConfirmed: Boolean(r['audioRouteConfirmed']),
    confirmedRouteKind: validRoute,
    permittedSources: {
      calendar: ps['calendar'] !== undefined ? Boolean(ps['calendar']) : true,
      tasks: ps['tasks'] !== undefined ? Boolean(ps['tasks']) : true,
      notebook: ps['notebook'] !== undefined ? Boolean(ps['notebook']) : true,
      mail: Boolean(ps['mail']),
      spotify: ps['spotify'] !== undefined ? Boolean(ps['spotify']) : true,
    },
  };
}

/**
 * Honest active-path label (§5). Generic browser audio is NEVER labeled as verified Meta glasses.
 */
export function describeActiveAudioPath(
  source: WearableSource,
  route: WearableAudioRoute,
  routeConfirmed: boolean,
): string {
  if (source === 'synthetic_mai') return 'Synthetic Mai pilot';
  if (source === 'meta_sdk_session' && route === 'meta_glasses' && routeConfirmed) {
    return 'Meta device session';
  }
  if (route === 'paired_headset' && routeConfirmed) return 'Paired headset';
  return 'Phone audio';
}

export interface WearableAttachmentRef {
  readonly id: string;
  readonly mimeType: string;
  readonly byteLength: number;
  readonly width?: number;
  readonly height?: number;
  readonly extractedText?: string;
  readonly exifStripped: boolean;
  readonly consentConfirmed: boolean;
  readonly keepOriginal: boolean;
  readonly sourceKind: 'picker' | 'share_sheet' | 'fixture';
}

/**
 * Versioned turn input. Identity and permissions are NEVER accepted from this payload; the host
 * derives account scope exclusively from the active authenticated session.
 */
export interface WearableTurnInput {
  readonly version: typeof WEARABLE_CONTRACT_VERSION;
  readonly source: WearableSource;
  readonly sessionId: string;
  readonly turnId: string;
  readonly operationId: string;
  readonly text: string;
  readonly attachmentRef?: WearableAttachmentRef;
  readonly locale: string;
  readonly timeZone: string;
  readonly capturedAtMs: number;
  readonly isFinal: boolean;
  readonly recognitionMs?: number;
}

export interface TurnValidationResult {
  readonly ok: boolean;
  readonly error?: string;
}

const VALID_SOURCES = new Set<string>([
  'phone_browser',
  'paired_headset',
  'meta_sdk_session',
  'synthetic_mai',
]);

export function validateWearableTurnInput(input: unknown): TurnValidationResult {
  if (!input || typeof input !== 'object') {
    return { ok: false, error: 'Turn input must be an object.' };
  }
  const r = input as Record<string, unknown>;
  if (r['version'] !== WEARABLE_CONTRACT_VERSION) {
    return { ok: false, error: `Unsupported turn version: ${String(r['version'])}` };
  }
  if (typeof r['source'] !== 'string' || !VALID_SOURCES.has(r['source'])) {
    return { ok: false, error: 'Invalid turn source.' };
  }
  if (typeof r['sessionId'] !== 'string' || !r['sessionId'].trim()) {
    return { ok: false, error: 'Missing sessionId.' };
  }
  if (typeof r['turnId'] !== 'string' || !r['turnId'].trim()) {
    return { ok: false, error: 'Missing turnId.' };
  }
  if (typeof r['operationId'] !== 'string' || !r['operationId'].trim()) {
    return { ok: false, error: 'Missing operationId.' };
  }
  if (typeof r['text'] !== 'string') {
    return { ok: false, error: 'Turn text must be a string.' };
  }
  if (r['text'].length > 1_000) {
    return { ok: false, error: 'Turn text exceeds 1,000-character bound.' };
  }
  if (typeof r['capturedAtMs'] !== 'number' || !Number.isFinite(r['capturedAtMs'])) {
    return { ok: false, error: 'Invalid capturedAtMs.' };
  }
  if (typeof r['isFinal'] !== 'boolean') {
    return { ok: false, error: 'isFinal must be boolean.' };
  }
  // Explicitly reject privilege-escalation fields if injected by an untrusted caller.
  if ('userId' in r || 'accountId' in r || 'permissions' in r || 'scopes' in r) {
    return {
      ok: false,
      error: 'Untrusted identity or permission claims are rejected; session scope is host-derived.',
    };
  }
  return { ok: true };
}

export type SpokenDueSpec =
  | { readonly kind: 'none' }
  | { readonly kind: 'relative_to_next_event'; readonly minutesBefore: number }
  | { readonly kind: 'relative_minutes'; readonly minutesFromNow: number }
  | {
      readonly kind: 'wall_clock';
      readonly date: string; // YYYY-MM-DD
      readonly time: string | null; // HH:MM
      readonly ambiguousHour?: number; // e.g. 9 when AM/PM omitted
      readonly label: string;
    };

export type WearableParsedIntent =
  | { readonly intent: 'stop' }
  | { readonly intent: 'repeat' }
  | { readonly intent: 'more' }
  | { readonly intent: 'openItem'; readonly target?: string }
  | { readonly intent: 'cancel' }
  | { readonly intent: 'undo' }
  | { readonly intent: 'brief'; readonly scopeOverride?: 'work' | 'personal' | 'school' | 'all' }
  | { readonly intent: 'changes'; readonly sinceHint?: string; readonly sinceMs?: number }
  | { readonly intent: 'nextEvent' }
  | {
      readonly intent: 'createTask';
      readonly title: string;
      readonly due: SpokenDueSpec;
      readonly priority: 'low' | 'normal' | 'high';
    }
  | { readonly intent: 'saveNote'; readonly projectHint?: string; readonly body?: string }
  | { readonly intent: 'meetingPrep'; readonly durationSec: number }
  | { readonly intent: 'explainPriority'; readonly subjectHint?: string }
  | { readonly intent: 'scopeFilter'; readonly scope: 'work' | 'personal' | 'school' | 'all' }
  | {
      readonly intent: 'spotifyControl';
      readonly command: 'pause' | 'play' | 'next' | 'previous';
      readonly deviceHint?: string;
    }
  | { readonly intent: 'spotifyStatus' }
  | { readonly intent: 'focusTimer'; readonly durationMin: number; readonly label: string }
  | { readonly intent: 'photoEventDraft' }
  | { readonly intent: 'photoActionItems' }
  | { readonly intent: 'readNextStep'; readonly direction: 'next' | 'back' | 'repeat' }
  | { readonly intent: 'runningLateDraft'; readonly delayMinutes?: number }
  | { readonly intent: 'watchNextMeeting' }
  | { readonly intent: 'displayCard'; readonly count: number }
  | { readonly intent: 'unknown'; readonly rawText: string };

export type WearableResultStatus =
  | 'ok'
  | 'saved'
  | 'queued_locally'
  | 'needs_clarification'
  | 'needs_review'
  | 'unavailable'
  | 'stale'
  | 'blocked'
  | 'failed';

export interface WearableItemLink {
  readonly kind: 'task' | 'event' | 'note' | 'brief' | 'spotify' | 'proposal';
  readonly id: string;
  readonly label: string;
  readonly hubTab?: HubSurfaceScreen;
  readonly pageId?: string;
}

export interface WearableSourceTimestamp {
  readonly source: string;
  readonly status: 'ok' | 'stale' | 'unavailable';
  readonly atMs: number;
}

export interface WearablePhoneProposal {
  readonly id: string;
  readonly kind:
    | 'calendar_draft'
    | 'running_late_message'
    | 'task_draft'
    | 'whiteboard_tasks'
    | 'routine_approval';
  readonly destination: string;
  readonly provider?: string;
  readonly title: string;
  readonly content: string;
  readonly source: string;
  readonly recipients?: readonly string[];
  readonly uncertainFields?: readonly string[];
  readonly candidateTasks?: readonly {
    readonly id: string;
    readonly text: string;
    readonly supportingText: string;
  }[];
  readonly taskPayload?: {
    readonly title: string;
    readonly dueDate?: string;
    readonly dueTime?: string | null;
    readonly remindBeforeMin?: number | null;
    readonly operationId: string;
  };
  readonly expiresAtMs: number;
  readonly requiresClick: true;
  readonly status: 'pending' | 'approved' | 'dismissed' | 'expired' | 'unsupported';
}

export interface WearableDisplayCardItem {
  readonly timeLabel: string;
  readonly shortLabel: string;
  readonly kind: 'event' | 'task' | 'deadline';
}

export interface WearablePhoneCard {
  readonly title: string;
  readonly lines: readonly string[];
  readonly provenance: string;
  readonly itemLink?: WearableItemLink;
  readonly proposal?: WearablePhoneProposal;
  readonly displayCard?: readonly WearableDisplayCardItem[];
  readonly undoId?: string;
  readonly fixedReminderNote?: string;
}

export interface WearableClarificationOption {
  readonly id: string;
  readonly label: string;
  readonly spokenLabel: string;
  readonly value: Readonly<Record<string, unknown>>;
}

export interface WearableClarificationContext {
  readonly id: string;
  readonly kind:
    | 'overlap_event'
    | 'ambiguous_time'
    | 'ambiguous_project'
    | 'ambiguous_spotify_device'
    | 'note_body';
  readonly prompt: string;
  readonly options: readonly WearableClarificationOption[];
  readonly originalIntent: WearableParsedIntent;
  readonly originalOperationId: string;
  readonly createdAtMs: number;
  readonly expiresAtMs: number;
  /** Snapshot signature of overlapping events so calendar mutations invalidate stale choices. */
  readonly calendarSignature?: string;
}

export interface WearableTurnLatency {
  readonly recognitionMs: number;
  readonly retrievalMs: number;
  readonly speechMs: number;
  readonly totalMs: number;
}

export interface WearableTurnResult {
  readonly version: typeof WEARABLE_CONTRACT_VERSION;
  readonly turnId: string;
  readonly operationId: string;
  readonly intent: WearableIntentName | 'unknown';
  readonly status: WearableResultStatus;
  /** Short speech output (≤ 25 words target, stripped of markdown and public-safe). */
  readonly spoken: string;
  /** Expanded follow-up text when user asks "more". */
  readonly moreSpoken?: string;
  /** Private details shown on phone only. */
  readonly phoneCard?: WearablePhoneCard;
  readonly sourceTimestamps: readonly WearableSourceTimestamp[];
  readonly itemLink?: WearableItemLink;
  readonly proposalRef?: string;
  readonly clarification?: WearableClarificationContext;
  readonly undoRef?: { readonly taskId: string; readonly label: string };
  readonly latency: WearableTurnLatency;
  readonly routeSafe: boolean;
  readonly redactedForPublic: boolean;
  readonly deliveredAtMs: number;
}

export interface WearableSessionSnapshot {
  readonly sessionId: string;
  readonly accountScope: string;
  readonly state: WearableSessionState;
  readonly route: WearableAudioRoute;
  readonly source: WearableSource;
  readonly temporaryScopeFilter: 'work' | 'personal' | 'school' | 'all' | null;
  readonly pendingClarification: WearableClarificationContext | null;
  readonly lastResult: WearableTurnResult | null;
  readonly lastResultExpiresAtMs: number;
  readonly focusEndsAtMs: number | null;
  readonly activeReadingSteps: {
    readonly steps: readonly string[];
    readonly index: number;
    readonly sourceLabel: string;
  } | null;
  readonly lastInterruptReason: string | null;
}

export function createInitialWearableSession(params: {
  readonly sessionId: string;
  readonly accountScope: string;
  readonly source?: WearableSource;
  readonly route?: WearableAudioRoute;
}): WearableSessionSnapshot {
  return {
    sessionId: params.sessionId,
    accountScope: params.accountScope,
    state: 'idle',
    route: params.route ?? 'unverified',
    source: params.source ?? 'phone_browser',
    temporaryScopeFilter: null,
    pendingClarification: null,
    lastResult: null,
    lastResultExpiresAtMs: 0,
    focusEndsAtMs: null,
    activeReadingSteps: null,
    lastInterruptReason: null,
  };
}

export function interruptWearableSession(
  session: WearableSessionSnapshot,
  reason:
    | 'privacy_curtain'
    | 'route_change'
    | 'disconnect'
    | 'account_switch'
    | 'incoming_call'
    | 'user_stop'
    | 'sign_out',
): WearableSessionSnapshot {
  const clearContext = reason === 'account_switch' || reason === 'sign_out';
  return {
    ...session,
    state: 'idle',
    pendingClarification: clearContext ? null : session.pendingClarification,
    lastResult: clearContext ? null : session.lastResult,
    lastResultExpiresAtMs: clearContext ? 0 : session.lastResultExpiresAtMs,
    temporaryScopeFilter: clearContext ? null : session.temporaryScopeFilter,
    focusEndsAtMs: clearContext ? null : session.focusEndsAtMs,
    activeReadingSteps: clearContext ? null : session.activeReadingSteps,
    lastInterruptReason: reason,
  };
}

export function expireWearableReferences(
  session: WearableSessionSnapshot,
  nowMs: number,
): WearableSessionSnapshot {
  const clarificationExpired =
    session.pendingClarification !== null && nowMs >= session.pendingClarification.expiresAtMs;
  const resultExpired = session.lastResult !== null && nowMs >= session.lastResultExpiresAtMs;
  const focusExpired = session.focusEndsAtMs !== null && nowMs >= session.focusEndsAtMs;
  if (!clarificationExpired && !resultExpired && !focusExpired) {
    return session;
  }
  return {
    ...session,
    state: clarificationExpired && session.state === 'clarifying' ? 'idle' : session.state,
    pendingClarification: clarificationExpired ? null : session.pendingClarification,
    lastResult: resultExpired ? null : session.lastResult,
    lastResultExpiresAtMs: resultExpired ? 0 : session.lastResultExpiresAtMs,
    focusEndsAtMs: focusExpired ? null : session.focusEndsAtMs,
  };
}

/**
 * Pure helper computing whether spoken output must be restricted to generic counts/times.
 */
export function shouldRedactSpokenOutput(params: {
  readonly privacyCurtain: boolean;
  readonly settings: WearableSettings;
  readonly route: WearableAudioRoute;
  readonly source: WearableSource;
  readonly deviceLocked?: boolean;
}): boolean {
  if (params.privacyCurtain) return true;
  if (params.deviceLocked) return true;
  if (params.source === 'synthetic_mai') return true;
  const verifiedPrivateRoute =
    params.settings.audioRouteConfirmed &&
    (params.route === 'paired_headset' || params.route === 'meta_glasses');
  if (!verifiedPrivateRoute) return true;
  if (params.settings.publicListening && !params.settings.allowPrivateSpeechOnVerifiedRoute) {
    return true;
  }
  return false;
}
