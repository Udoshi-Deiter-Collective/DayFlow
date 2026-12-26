/**
 * Platform-independent Voice & Meta Glasses turn contract, allowlist, settings, and session state
 * machine. Kept free of DOM/React dependencies so a future native iOS/Android companion can share
 * the exact JSON schema and versioned test vectors.
 */

import type { HubSurfaceScreen } from '../glanceSurfaceContext';

export const WEARABLE_CONTRACT_VERSION = 1 as const;
export const CLARIFICATION_TTL_MS = 60_000;
export const DEFAULT_SPOKEN_WORD_BUDGET = 25;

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
  'spotifyControl',
  'spotifyStatus',
  'focusTimer',
  // P2 visual capture & drafts
  'photoEventDraft',
  'photoActionItems',
  'readNextStep',
  'runningLateDraft',
  // P3 display
  'displayCard',
] as const;

export type WearableIntentName = (typeof ALLOWLISTED_WEARABLE_INTENTS)[number];

const ALLOWLIST_SET = new Set<string>(ALLOWLISTED_WEARABLE_INTENTS);

export function isAllowlistedWearableIntent(value: unknown): value is WearableIntentName {
  return typeof value === 'string' && ALLOWLIST_SET.has(value);
}

/** The choices of Glance → Voice & glasses, kept on this device. Everything starts off. */
export interface WearableSettings {
  readonly enabled: boolean;
  /** Speak times and counts only, even into a confirmed headset. */
  readonly publicListening: boolean;
  /** Off: only voices and speech recognition that run on this device. */
  readonly cloudSpeechEnabled: boolean;
  readonly meetingPrepMailOptIn: boolean;
  readonly photoCaptureEnabled: boolean;
  readonly syntheticMaiEnabled: boolean;
}

export const DEFAULT_WEARABLE_SETTINGS: WearableSettings = {
  enabled: false,
  publicListening: true,
  cloudSpeechEnabled: false,
  meetingPrepMailOptIn: false,
  photoCaptureEnabled: false,
  syntheticMaiEnabled: false,
};

export function normalizeWearableSettings(raw: unknown): WearableSettings {
  if (!raw || typeof raw !== 'object') return DEFAULT_WEARABLE_SETTINGS;
  const r = raw as Record<string, unknown>;
  return {
    enabled: r['enabled'] === true,
    publicListening: r['publicListening'] !== false,
    cloudSpeechEnabled: r['cloudSpeechEnabled'] === true,
    meetingPrepMailOptIn: r['meetingPrepMailOptIn'] === true,
    photoCaptureEnabled: r['photoCaptureEnabled'] === true,
    syntheticMaiEnabled: r['syntheticMaiEnabled'] === true,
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
  return 'Browser audio';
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
  /** Set when an option of the pending question was pressed instead of spoken. */
  readonly selectedOptionId?: string;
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
  | {
      readonly kind: 'relative_to_event';
      readonly minutesBefore: number;
      /** The words that named the event; absent for "before the meeting". */
      readonly eventHint?: string;
      readonly eventId?: string;
    }
  | { readonly kind: 'relative_minutes'; readonly minutesFromNow: number }
  | {
      readonly kind: 'wall_clock';
      readonly date: string; // YYYY-MM-DD
      /** False when only a time was said and today was assumed. */
      readonly dateSaid: boolean;
      /** The days that "next Friday" can mean. */
      readonly dateChoices?: readonly string[];
      readonly time: string | null; // HH:MM
      readonly ambiguousHour?: number; // e.g. 9 when AM/PM omitted
    }
  /** Something about time was said that cannot be read for certain. */
  | { readonly kind: 'unclear'; readonly phrase: string };

export type WearableParsedIntent =
  | { readonly intent: 'stop' }
  | { readonly intent: 'repeat' }
  | { readonly intent: 'more' }
  | { readonly intent: 'openItem'; readonly target?: string }
  | { readonly intent: 'cancel' }
  | { readonly intent: 'undo' }
  | { readonly intent: 'brief' }
  | { readonly intent: 'changes' }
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
  readonly kind: 'calendar_draft' | 'running_late_message' | 'task_draft' | 'whiteboard_tasks';
  readonly destination: string;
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
  /** What this option makes of the time that was asked about. */
  readonly due?: SpokenDueSpec;
}

export interface WearableClarificationContext {
  readonly id: string;
  readonly kind:
    | 'overlap_event'
    | 'due'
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
  readonly pendingClarification: WearableClarificationContext | null;
  readonly lastResult: WearableTurnResult | null;
  readonly lastResultExpiresAtMs: number;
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
    pendingClarification: null,
    lastResult: null,
    lastResultExpiresAtMs: 0,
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
  if (!clarificationExpired && !resultExpired) {
    return session;
  }
  return {
    ...session,
    state: clarificationExpired && session.state === 'clarifying' ? 'idle' : session.state,
    pendingClarification: clarificationExpired ? null : session.pendingClarification,
    lastResult: resultExpired ? null : session.lastResult,
    lastResultExpiresAtMs: resultExpired ? 0 : session.lastResultExpiresAtMs,
  };
}

/**
 * Pure helper computing whether spoken output must be restricted to generic counts/times.
 */
export function shouldRedactSpokenOutput(params: {
  readonly privacyCurtain: boolean;
  readonly settings: WearableSettings;
  readonly route: WearableAudioRoute;
  /** The person confirmed this route, and it has not changed since. */
  readonly routeConfirmed: boolean;
  readonly source: WearableSource;
}): boolean {
  if (params.privacyCurtain || params.source === 'synthetic_mai') return true;
  const privateRoute =
    params.routeConfirmed && (params.route === 'paired_headset' || params.route === 'meta_glasses');
  return !privateRoute || params.settings.publicListening;
}
