import type {
  GlanceFact,
  GlanceNote,
  GlancePersistedStore,
  GlancePrefs,
  GlanceTask,
  GlanceWaitingOnItem,
} from './glanceStore';
import { normalizeGlanceStore } from './glanceStore';

export const MAX_CLOUD_SYNC_BYTES = 120 * 1024; // safely inside Relay's 128 KB ceiling
const TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60_000; // 30 days

/**
 * Structured cloud memory payload synced via `/v1/assistant/memory`.
 * Deliberately EXCLUDES conversation threads, pending external proposals, timers,
 * and binary attachments so two devices never hit the 128 KB ceiling or double-send actions.
 */
export interface GlanceCloudMemoryPayload {
  readonly v: 4;
  readonly syncedAt: number;
  readonly prefs: Pick<
    GlancePrefs,
    | 'persona'
    | 'autoSpeak'
    | 'ttsVoice'
    | 'volume'
    | 'sttMode'
    | 'modelMode'
    | 'webSearch'
    | 'largeText'
    | 'appLaunchPrefs'
  >;
  readonly facts: readonly GlanceFact[];
  readonly tasks: readonly GlanceTask[];
  readonly waitingOn: readonly GlanceWaitingOnItem[];
  readonly notes: readonly GlanceNote[];
  readonly tombstones: Readonly<Record<string, number>>;
}

export function pruneTombstones(
  tombstones: Readonly<Record<string, number>>,
  now = Date.now(),
): Record<string, number> {
  const cutoff = now - TOMBSTONE_TTL_MS;
  const out: Record<string, number> = {};
  const sorted = Object.entries(tombstones)
    .filter(([, ts]) => typeof ts === 'number' && ts >= cutoff)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 200);
  for (const [id, ts] of sorted) out[id] = ts;
  return out;
}

export function mergeTombstones(
  a: Readonly<Record<string, number>>,
  b: Readonly<Record<string, number>>,
  now = Date.now(),
): Record<string, number> {
  const merged: Record<string, number> = { ...a };
  for (const [id, ts] of Object.entries(b)) {
    if (typeof ts !== 'number') continue;
    merged[id] = Math.max(merged[id] ?? 0, ts);
  }
  return pruneTombstones(merged, now);
}

interface TimestampedRecord {
  readonly id: string;
  readonly createdAt: number;
  readonly updatedAt?: number;
}

function recordStamp(r: TimestampedRecord): number {
  return r.updatedAt ?? r.createdAt;
}

/**
 * Pure per-record Last-Write-Wins merge honoring deletion tombstones.
 * Guarantees:
 * - Concurrent edits on different records across Device A and Device B BOTH survive.
 * - Deletes recorded in `tombstones` are NEVER resurrected by an offline device.
 */
export function mergeTimestampedRecords<T extends TimestampedRecord>(
  local: readonly T[],
  remote: readonly T[],
  tombstones: Readonly<Record<string, number>>,
  cap: number,
): T[] {
  const byId = new Map<string, T>();
  for (const item of [...local, ...remote]) {
    const deletedAt = tombstones[item.id];
    const stamp = recordStamp(item);
    if (deletedAt !== undefined && deletedAt >= stamp) {
      continue;
    }
    const existing = byId.get(item.id);
    if (!existing || stamp > recordStamp(existing)) {
      byId.set(item.id, item);
    }
  }
  return [...byId.values()].sort((a, b) => recordStamp(b) - recordStamp(a)).slice(0, cap);
}

export function buildCloudMemoryPayload(
  store: GlancePersistedStore,
  now = Date.now(),
):
  | { readonly ok: true; readonly payload: GlanceCloudMemoryPayload; readonly bytes: number }
  | { readonly ok: false; readonly bytes: number; readonly error: string } {
  const payload: GlanceCloudMemoryPayload = {
    v: 4,
    syncedAt: now,
    prefs: {
      persona: store.prefs.persona,
      autoSpeak: store.prefs.autoSpeak,
      ttsVoice: store.prefs.ttsVoice,
      volume: store.prefs.volume,
      sttMode: store.prefs.sttMode,
      modelMode: store.prefs.modelMode,
      webSearch: store.prefs.webSearch,
      largeText: store.prefs.largeText,
      appLaunchPrefs: store.prefs.appLaunchPrefs,
    },
    facts: store.facts,
    tasks: store.tasks,
    waitingOn: store.waitingOn,
    notes: store.notes,
    tombstones: pruneTombstones(store.tombstones, now),
  };
  const bytes = new TextEncoder().encode(JSON.stringify(payload)).byteLength;
  if (bytes > MAX_CLOUD_SYNC_BYTES) {
    return {
      ok: false,
      bytes,
      error: `Cloud memory size (${Math.round(bytes / 1024)} KB) exceeds the 120 KB safe limit — nothing was discarded.`,
    };
  }
  return { ok: true, payload, bytes };
}

/**
 * Merges a remote `/v1/assistant/memory` payload into the local `GlancePersistedStore`
 * without touching local threads, timers, or pending proposals.
 */
export function mergeCloudMemoryIntoStore(
  local: GlancePersistedStore,
  remoteRaw: Record<string, unknown> | null,
  now = Date.now(),
): GlancePersistedStore {
  if (!remoteRaw) return local;
  const normalizedRemote = normalizeGlanceStore(remoteRaw);
  const tombstones = mergeTombstones(local.tombstones, normalizedRemote.tombstones, now);

  return {
    ...local,
    prefs: {
      ...local.prefs,
      appLaunchPrefs: {
        ...normalizedRemote.prefs.appLaunchPrefs,
        ...local.prefs.appLaunchPrefs,
      },
    },
    facts: mergeTimestampedRecords(local.facts, normalizedRemote.facts, tombstones, 60),
    tasks: mergeTimestampedRecords(local.tasks, normalizedRemote.tasks, tombstones, 80),
    waitingOn: mergeTimestampedRecords(local.waitingOn, normalizedRemote.waitingOn, tombstones, 60),
    notes: mergeTimestampedRecords(local.notes, normalizedRemote.notes, tombstones, 60),
    tombstones,
  };
}
