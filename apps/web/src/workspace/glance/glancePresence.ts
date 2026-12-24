import { useSyncExternalStore } from 'react';
import { STORAGE_KEYS, workspaceStorage } from '../state/storage';

export type GlanceAvatarState = 'idle' | 'listening' | 'thinking' | 'speaking' | 'live';
export type GlanceAvatarMood = 'neutral' | 'blink' | 'happy' | 'sleepy' | 'shield' | 'alert';
export type GlanceAnchorPlacement = 'orbit-top-right' | 'corner-bottom-right';

export interface GlancePresenceHint {
  readonly text: string;
  readonly prompt: string;
  readonly urgent?: boolean;
}

export interface GlancePresenceSnapshot {
  readonly state: GlanceAvatarState;
  readonly mood: GlanceAvatarMood;
  readonly expanded: boolean;
  readonly timerText: string | null;
  readonly badge: boolean;
  readonly hint: GlancePresenceHint | null;
  readonly anchorEl: HTMLDivElement | null;
  readonly anchorPlacement: GlanceAnchorPlacement;
}

type Listener = () => void;

const listeners = new Set<Listener>();
const pttListeners = new Set<(event: 'start' | 'stop') => void>();

let snapshot: GlancePresenceSnapshot = {
  state: 'idle',
  mood: 'neutral',
  expanded: false,
  timerText: null,
  badge: false,
  hint: null,
  anchorEl: null,
  anchorPlacement: 'orbit-top-right',
};

let moodResetHandle: ReturnType<typeof setTimeout> | null = null;

function emit(): void {
  for (const fn of listeners) fn();
}

export function getGlancePresence(): GlancePresenceSnapshot {
  return snapshot;
}

export function setGlancePresence(patch: Partial<GlancePresenceSnapshot>): void {
  const next = { ...snapshot, ...patch };
  if (
    next.state === snapshot.state &&
    next.mood === snapshot.mood &&
    next.expanded === snapshot.expanded &&
    next.timerText === snapshot.timerText &&
    next.badge === snapshot.badge &&
    next.hint === snapshot.hint &&
    next.anchorEl === snapshot.anchorEl &&
    next.anchorPlacement === snapshot.anchorPlacement
  ) {
    return;
  }
  snapshot = next;
  emit();
}

export function flashGlanceMood(mood: GlanceAvatarMood, durationMs: number): void {
  if (moodResetHandle) {
    clearTimeout(moodResetHandle);
    moodResetHandle = null;
  }
  const prev = snapshot.mood;
  setGlancePresence({ mood });
  if (durationMs > 0) {
    moodResetHandle = setTimeout(() => {
      moodResetHandle = null;
      if (snapshot.mood === mood) {
        setGlancePresence({ mood: prev === 'blink' || prev === 'happy' ? 'neutral' : prev });
      }
    }, durationMs);
  }
}

export function registerGlanceAnchor(
  el: HTMLDivElement | null,
  placement: GlanceAnchorPlacement = 'orbit-top-right',
): void {
  const nextPlacement = el ? placement : 'orbit-top-right';
  if (snapshot.anchorEl !== el || snapshot.anchorPlacement !== nextPlacement) {
    snapshot = { ...snapshot, anchorEl: el, anchorPlacement: nextPlacement };
    emit();
  }
}

export function emitGlancePtt(event: 'start' | 'stop'): void {
  for (const fn of pttListeners) fn(event);
}

export function subscribeGlancePtt(fn: (event: 'start' | 'stop') => void): () => void {
  pttListeners.add(fn);
  return () => {
    pttListeners.delete(fn);
  };
}

export function subscribeGlancePresence(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useGlancePresence(): GlancePresenceSnapshot {
  return useSyncExternalStore(subscribeGlancePresence, getGlancePresence, getGlancePresence);
}

/**
 * Lightweight cold-start probe so GlanceLauncher displays active countdown timers,
 * quiet-hours mood, and morning proactive hints before the lazy GlanceDrawer chunk loads.
 */
export function readLightweightGlanceStatus(
  privacyCurtain: boolean,
  nowMs = Date.now(),
): {
  readonly timerText: string | null;
  readonly quietNow: boolean;
  readonly expanded: boolean;
  readonly hint: GlancePresenceHint | null;
} {
  const raw = workspaceStorage.getJson<Record<string, unknown> | null>(STORAGE_KEYS.glance, null);
  const prefs =
    raw && typeof raw === 'object' && raw['prefs'] && typeof raw['prefs'] === 'object'
      ? (raw['prefs'] as Record<string, unknown>)
      : {};

  const expanded =
    prefs['layoutMode'] === 'expanded' ||
    (prefs['layoutMode'] === undefined && prefs['docked'] === true);

  let quietNow = false;
  if (prefs['quietEnabled'] === true) {
    const parseMin = (v: unknown, fb: number): number => {
      if (typeof v !== 'string') return fb;
      const [h, m] = v.split(':').map(Number);
      return Number.isFinite(h) && Number.isFinite(m) ? (h ?? 0) * 60 + (m ?? 0) : fb;
    };
    const d = new Date(nowMs);
    const cur = d.getHours() * 60 + d.getMinutes();
    const start = parseMin(prefs['quietStart'], 22 * 60);
    const end = parseMin(prefs['quietEnd'], 7 * 60);
    quietNow =
      start !== end && (start < end ? cur >= start && cur < end : cur >= start || cur < end);
  }

  let timerText: string | null = null;
  const timers = Array.isArray(raw?.['timers']) ? (raw['timers'] as Record<string, unknown>[]) : [];
  let soonest = Infinity;
  for (const tm of timers) {
    const endsAt = typeof tm?.['endsAt'] === 'number' ? tm['endsAt'] : 0;
    if (endsAt > nowMs && endsAt < soonest) soonest = endsAt;
  }
  if (Number.isFinite(soonest)) {
    const rem = Math.max(0, Math.ceil((soonest - nowMs) / 1000));
    const m = Math.floor(rem / 60);
    const s = rem % 60;
    timerText = `${m}:${String(s).padStart(2, '0')}`;
  }

  let hint: GlancePresenceHint | null = null;
  if (!privacyCurtain && !quietNow) {
    const patterns =
      raw && raw['patterns'] && typeof raw['patterns'] === 'object'
        ? (raw['patterns'] as Record<string, unknown>)
        : {};
    const d = new Date(nowMs);
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const hour = d.getHours();
    if (patterns['lastBriefDay'] !== today && hour >= 6 && hour <= 11) {
      hint = { text: 'Good morning — want your 30-second brief?', prompt: '/brief' };
    } else if (typeof patterns['sessions'] === 'number' && patterns['sessions'] >= 1) {
      hint = { text: 'Ask Glance for a quick board brief or type /', prompt: '/brief' };
    }
  }

  return { timerText, quietNow, expanded, hint };
}
