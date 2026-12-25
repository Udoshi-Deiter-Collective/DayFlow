/**
 * Comparable per-source snapshots, account-scoped spoken checkpoints and ranked change diffing.
 *
 * Security & sync invariants:
 * - Checkpoints are account-scoped locally and NEVER written to glanceSync.ts.
 * - A spoken checkpoint is saved ONLY after successful spoken/text delivery.
 * - Visual unread markers on the board remain completely independent.
 */

import type { TaskRecord } from '../../../content-host/task-types';
import type { HubCalendarEvent } from '../../hub/hubApi';
import type { RankedWatchEntry } from '../../state/boardModel';
import { type StorageLike, workspaceStorage } from '../../state/storage';

const CHECKPOINT_STORAGE_KEY = 'df_glance_wearable_checkpoint_v1';

export interface ComparableEventSnapshot {
  readonly id: string;
  readonly title: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly location?: string;
}

export interface ComparableTaskSnapshot {
  readonly id: string;
  readonly title: string;
  readonly dueKey: string | null;
  readonly priority: 'low' | 'normal' | 'high';
  readonly done: boolean;
}

export interface ComparableRankSnapshot {
  readonly id: string;
  readonly name: string;
  readonly rank: number;
  readonly score: number;
}

export interface WearableSourceSnapshot {
  readonly capturedAtMs: number;
  readonly calendarAvailable: boolean;
  readonly events: readonly ComparableEventSnapshot[];
  readonly tasks: readonly ComparableTaskSnapshot[];
  readonly unreadMailCount: number | null;
  readonly rankings: readonly ComparableRankSnapshot[];
}

export interface WearableSpokenCheckpoint {
  readonly accountScope: string;
  readonly savedAtMs: number;
  readonly snapshot: WearableSourceSnapshot;
}

export interface WearableChangeItem {
  readonly id: string;
  readonly kind:
    | 'meeting_moved_earlier'
    | 'meeting_moved_later'
    | 'meeting_cancelled'
    | 'meeting_added'
    | 'meeting_location_changed'
    | 'task_added'
    | 'deadline_risk'
    | 'mail_delta'
    | 'rank_moved_up';
  readonly rankScore: number;
  readonly publicSpoken: string;
  readonly privateSpoken: string;
  readonly phoneLine: string;
  readonly itemId?: string;
  readonly itemKind?: 'event' | 'task' | 'brief';
  readonly deltaMinutes?: number;
}

export function buildComparableSnapshot(params: {
  readonly nowMs: number;
  readonly events: readonly HubCalendarEvent[];
  readonly calendarAvailable: boolean;
  readonly tasks: readonly TaskRecord[];
  readonly unreadMailCount: number | null;
  readonly entries: readonly RankedWatchEntry[];
}): WearableSourceSnapshot {
  const events: ComparableEventSnapshot[] = [];
  for (const ev of params.events) {
    const startMs = Date.parse(ev.start);
    const endMs = Date.parse(ev.end);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) continue;
    events.push({
      id: ev.id,
      title: ev.title,
      startMs,
      endMs,
      ...(ev.location ? { location: ev.location } : {}),
    });
  }
  events.sort((a, b) => a.startMs - b.startMs);

  const tasks: ComparableTaskSnapshot[] = params.tasks
    .filter((t) => t.deletedAt === null)
    .map((t) => ({
      id: t.id,
      title: t.title,
      dueKey: t.due ? `${t.due.date}${t.due.time ? ` ${t.due.time}` : ''}` : null,
      priority: t.priority,
      done: t.doneAt !== null,
    }));

  const rankings: ComparableRankSnapshot[] = params.entries.slice(0, 12).map((e, idx) => ({
    id: e.watch.id,
    name: e.watch.name,
    rank: idx + 1,
    score: e.rankItem.salienceScore,
  }));

  return {
    capturedAtMs: params.nowMs,
    calendarAvailable: params.calendarAvailable,
    events,
    tasks,
    unreadMailCount: params.unreadMailCount,
    rankings,
  };
}

function formatMinutesPhrase(mins: number): string {
  const abs = Math.max(1, Math.round(Math.abs(mins)));
  return abs === 1 ? '1 minute' : `${abs} minutes`;
}

/**
 * Computes verified, salience-ranked changes between a baseline checkpoint and the current snapshot.
 */
export function diffWearableSnapshots(
  baseline: WearableSourceSnapshot,
  current: WearableSourceSnapshot,
  nowMs: number,
): readonly WearableChangeItem[] {
  const changes: WearableChangeItem[] = [];

  if (baseline.calendarAvailable && current.calendarAvailable) {
    const prevById = new Map(baseline.events.map((e) => [e.id, e]));
    const currById = new Map(current.events.map((e) => [e.id, e]));
    const upcomingCurr = current.events.filter((e) => e.endMs > nowMs);
    const nextUpcomingId = upcomingCurr[0]?.id;

    for (const ev of upcomingCurr) {
      const prev = prevById.get(ev.id);
      const isNext = ev.id === nextUpcomingId;
      const minsUntil = Math.max(0, Math.round((ev.startMs - nowMs) / 60_000));

      if (!prev) {
        changes.push({
          id: `add-ev:${ev.id}`,
          kind: 'meeting_added',
          rankScore: isNext ? 92 : 70,
          publicSpoken: isNext
            ? `A new next meeting starts in ${minsUntil} minutes.`
            : 'A new meeting was added to your calendar.',
          privateSpoken: isNext
            ? `${ev.title} was added and starts in ${minsUntil} minutes.`
            : `${ev.title} was added to your calendar.`,
          phoneLine: `Added event: ${ev.title} (starts in ${minsUntil} min)`,
          itemId: ev.id,
          itemKind: 'event',
        });
        continue;
      }

      const shiftMin = Math.round((ev.startMs - prev.startMs) / 60_000);
      if (shiftMin !== 0) {
        const movedUp = shiftMin < 0;
        const deltaPhrase = formatMinutesPhrase(shiftMin);
        const startPhrase = minsUntil <= 0 ? 'It is starting now.' : `It starts in ${minsUntil}.`;
        changes.push({
          id: `shift-ev:${ev.id}:${ev.startMs}`,
          kind: movedUp ? 'meeting_moved_earlier' : 'meeting_moved_later',
          rankScore: isNext ? (movedUp ? 100 : 95) : 82,
          publicSpoken: isNext
            ? `Your next meeting moved ${movedUp ? 'up' : 'back'} ${deltaPhrase}. ${startPhrase}`
            : `An upcoming meeting moved ${movedUp ? 'up' : 'back'} ${deltaPhrase}.`,
          privateSpoken: isNext
            ? `${ev.title} moved ${movedUp ? 'up' : 'back'} ${deltaPhrase}. ${startPhrase}`
            : `${ev.title} moved ${movedUp ? 'up' : 'back'} ${deltaPhrase}.`,
          phoneLine: `${ev.title} moved ${movedUp ? 'up' : 'back'} ${deltaPhrase} (${minsUntil <= 0 ? 'starting now' : `in ${minsUntil} min`})`,
          itemId: ev.id,
          itemKind: 'event',
          deltaMinutes: shiftMin,
        });
      }

      if (prev.location !== ev.location && ev.location) {
        changes.push({
          id: `loc-ev:${ev.id}:${ev.location}`,
          kind: 'meeting_location_changed',
          rankScore: isNext ? 88 : 65,
          publicSpoken: isNext
            ? 'Your next meeting location changed.'
            : 'An upcoming meeting location changed.',
          privateSpoken: isNext
            ? `${ev.title} moved to ${ev.location}.`
            : `${ev.title} location changed to ${ev.location}.`,
          phoneLine: `Location updated for ${ev.title}: ${ev.location}`,
          itemId: ev.id,
          itemKind: 'event',
        });
      }
    }

    for (const prev of baseline.events) {
      if (prev.endMs > nowMs && !currById.has(prev.id)) {
        changes.push({
          id: `cancel-ev:${prev.id}`,
          kind: 'meeting_cancelled',
          rankScore: 85,
          publicSpoken: 'An upcoming meeting was removed from your calendar.',
          privateSpoken: `${prev.title} was removed from your calendar.`,
          phoneLine: `Removed event: ${prev.title}`,
          itemId: prev.id,
          itemKind: 'event',
        });
      }
    }
  }

  // Task additions / newly high-priority deadlines
  const prevTasks = new Map(baseline.tasks.map((t) => [t.id, t]));
  for (const t of current.tasks) {
    if (t.done) continue;
    const prev = prevTasks.get(t.id);
    if (!prev) {
      changes.push({
        id: `add-task:${t.id}`,
        kind: t.priority === 'high' ? 'deadline_risk' : 'task_added',
        rankScore: t.priority === 'high' ? 84 : 60,
        publicSpoken:
          t.priority === 'high' ? 'One high-priority task was added.' : 'One new task was added.',
        privateSpoken:
          t.priority === 'high'
            ? `High-priority task added: ${t.title}.`
            : `Task added: ${t.title}.`,
        phoneLine: `New task${t.dueKey ? ` (${t.dueKey})` : ''}: ${t.title}`,
        itemId: t.id,
        itemKind: 'task',
      });
    } else if (prev.dueKey !== t.dueKey && t.dueKey) {
      changes.push({
        id: `due-task:${t.id}:${t.dueKey}`,
        kind: 'deadline_risk',
        rankScore: 80,
        publicSpoken: 'One task deadline changed.',
        privateSpoken: `Deadline changed for ${t.title}.`,
        phoneLine: `Deadline changed: ${t.title} → ${t.dueKey}`,
        itemId: t.id,
        itemKind: 'task',
      });
    }
  }

  // Mail delta (counts only in public speech)
  if (
    baseline.unreadMailCount !== null &&
    current.unreadMailCount !== null &&
    current.unreadMailCount > baseline.unreadMailCount
  ) {
    const delta = current.unreadMailCount - baseline.unreadMailCount;
    changes.push({
      id: `mail-delta:${delta}`,
      kind: 'mail_delta',
      rankScore: delta >= 5 ? 72 : 55,
      publicSpoken: `${delta} new unread ${delta === 1 ? 'message' : 'messages'} arrived.`,
      privateSpoken: `${delta} new unread ${delta === 1 ? 'message' : 'messages'} arrived.`,
      phoneLine: `Unread inbox increased by ${delta} (${current.unreadMailCount} total)`,
      itemKind: 'brief',
    });
  }

  // Ranking jumps
  const prevRanks = new Map(baseline.rankings.map((r) => [r.id, r]));
  for (const r of current.rankings.slice(0, 3)) {
    const prev = prevRanks.get(r.id);
    if (prev && prev.rank - r.rank >= 2) {
      changes.push({
        id: `rank-up:${r.id}:${r.rank}`,
        kind: 'rank_moved_up',
        rankScore: 68,
        publicSpoken: 'One board topic moved up in priority.',
        privateSpoken: `${r.name} moved up to priority ${r.rank}.`,
        phoneLine: `${r.name} rose from #${prev.rank} to #${r.rank}`,
        itemKind: 'brief',
      });
    }
  }

  return changes.sort((a, b) => b.rankScore - a.rankScore);
}

export function loadSpokenCheckpoint(
  accountScope: string,
  storage: StorageLike | null = null,
): WearableSpokenCheckpoint | null {
  try {
    const raw = storage
      ? storage.getItem(`${CHECKPOINT_STORAGE_KEY}:${accountScope}`)
      : workspaceStorage.getItem(CHECKPOINT_STORAGE_KEY, { accountId: accountScope });
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WearableSpokenCheckpoint;
    if (!parsed || parsed.accountScope !== accountScope || !parsed.snapshot) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveSpokenCheckpoint(
  checkpoint: WearableSpokenCheckpoint,
  storage: StorageLike | null = null,
): void {
  try {
    const serialized = JSON.stringify(checkpoint);
    if (storage) {
      storage.setItem(`${CHECKPOINT_STORAGE_KEY}:${checkpoint.accountScope}`, serialized);
    } else {
      workspaceStorage.setItem(CHECKPOINT_STORAGE_KEY, serialized, {
        accountId: checkpoint.accountScope,
      });
    }
  } catch {
    // Storage quota or private browsing; never crash a turn.
  }
}

export function clearSpokenCheckpoint(
  accountScope: string,
  storage: StorageLike | null = null,
): void {
  try {
    if (storage) {
      storage.removeItem(`${CHECKPOINT_STORAGE_KEY}:${accountScope}`);
    } else {
      workspaceStorage.removeItem(CHECKPOINT_STORAGE_KEY, { accountId: accountScope });
    }
  } catch {
    // Ignore storage removal failure.
  }
}
