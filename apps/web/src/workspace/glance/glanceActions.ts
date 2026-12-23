import type { AppearanceMode } from '../state/appearanceBridge';
import type { GlanceActionPayload } from './glanceApi';
import {
  type GlanceActionProposal,
  type GlancePersistedStore,
  type GlanceRoutine,
  type GlanceTask,
  type GlanceUndoEntry,
  makeGlanceId,
  normalizeFactCategory,
} from './glanceStore';
import { makeGlanceTaskId } from './glanceTasks';

export type GlanceClientActionPolicy = 'forbidden' | 'confirm' | 'auto';

/**
 * Permanently forbidden model actions. Privacy Curtain may NEVER be toggled by the model.
 */
const FORBIDDEN_ACTIONS = new Set<string>(['toggle_privacy']);

/**
 * Model actions that modify durable rules/memory, trigger multi-step routines, delete records,
 * or propose external Hub writes. These MUST require an explicit human confirmation click.
 */
const CONFIRM_ACTIONS = new Set<string>([
  'save_fact',
  'forget_fact',
  'delete_task',
  'delete_agenda_event',
  'create_routine',
  'run_routine',
  'resolve_waiting_on',
  'delete_waiting_on',
  'compose_email',
  'triage_email',
  'manage_calendar',
  'propose_send_email',
  'propose_triage_email',
  'propose_calendar_write',
]);

/**
 * Pure shared policy function (chat + future voice) classifying any model-proposed action.
 */
export function classifyGlanceAction(action: GlanceActionPayload): GlanceClientActionPolicy {
  const type = action.type.trim().toLowerCase();
  if (FORBIDDEN_ACTIONS.has(type)) return 'forbidden';
  if (CONFIRM_ACTIONS.has(type)) return 'confirm';
  return 'auto';
}

export interface GlanceActionHandlers {
  readonly currentAppearance: AppearanceMode;
  readonly onSwitchScenario: (target: 'personal' | 'work' | 'school' | 'all') => void;
  readonly onSetPreset: (target: string) => void;
  readonly onToggleAppearance: () => void;
  readonly onRunRoutine: (routine: GlanceRoutine) => string;
}

export interface GlanceActionExecutionResult {
  readonly nextStore: GlancePersistedStore;
  readonly proposals: readonly GlanceActionProposal[];
  readonly undoEntries: readonly GlanceUndoEntry[];
  readonly blockedCount: number;
  readonly summaries: readonly string[];
}

/**
 * Parse natural short timer durations such as "10m tea", "45s stretch", "1h 15m deep work".
 */
export function parseTimerTarget(
  raw: string | undefined,
): { readonly durationSec: number; readonly label: string } | null {
  if (!raw || !raw.trim()) return null;
  const text = raw.trim();
  let totalSec = 0;
  let remaining = text;

  const patterns: Array<[RegExp, number]> = [
    [/\b(\d{1,2})\s*(?:hours?|hrs?|h)\b/gi, 3600],
    [/\b(\d{1,3})\s*(?:minutes?|mins?|m)\b/gi, 60],
    [/\b(\d{1,4})\s*(?:seconds?|secs?|s)\b/gi, 1],
  ];

  for (const [re, mult] of patterns) {
    remaining = remaining.replace(re, (_m, num: string) => {
      totalSec += Number(num) * mult;
      return '';
    });
  }

  if (totalSec <= 0) {
    const bareMin = /^(\d{1,3})(?:\s+(.*))?$/.exec(text);
    if (bareMin?.[1]) {
      totalSec = Number(bareMin[1]) * 60;
      remaining = bareMin[2] ?? '';
    }
  }

  if (totalSec < 5 || totalSec > 86_400) return null;
  const label = remaining.replace(/^[-:,\s]+|[-:,\s]+$/g, '').trim() || 'Timer';
  return { durationSec: totalSec, label: label.slice(0, 80) };
}

function splitPipe(raw: string | undefined): string[] {
  return (raw ?? '').split('|').map((s) => s.trim());
}

function buildProposal(action: GlanceActionPayload): GlanceActionProposal {
  const type = action.type.trim().toLowerCase();
  const target = action.target?.trim();
  const parts = splitPipe(target);

  if (type === 'save_fact') {
    const hasCat = parts.length >= 2;
    const cat = normalizeFactCategory(hasCat ? parts[0] : 'General');
    const factText = (hasCat ? parts.slice(1).join(' | ') : (target ?? '')).trim();
    return {
      id: makeGlanceId('prop'),
      actionType: 'save_fact',
      ...(target ? { target } : {}),
      summary: `Save ${cat} memory: "${factText || 'New fact'}"`,
      reason:
        cat === 'Standing Rule' || cat === 'VIP'
          ? 'Standing Rules and VIPs shape future Glance guidance — confirm to save.'
          : 'Confirm before saving to long-term memory.',
      status: 'pending',
    };
  }
  if (type === 'forget_fact') {
    return {
      id: makeGlanceId('prop'),
      actionType: 'forget_fact',
      ...(target ? { target } : {}),
      summary: `Forget memory matching "${target ?? ''}"`,
      reason: 'Confirm before deleting saved memory.',
      status: 'pending',
    };
  }
  if (type === 'delete_task') {
    return {
      id: makeGlanceId('prop'),
      actionType: 'delete_task',
      ...(target ? { target } : {}),
      summary: `Delete task "${target ?? ''}"`,
      reason: 'Destructive change — confirm before removing.',
      status: 'pending',
    };
  }
  if (type === 'delete_agenda_event') {
    return {
      id: makeGlanceId('prop'),
      actionType: 'delete_agenda_event',
      ...(target ? { target } : {}),
      summary: `Remove agenda item "${target ?? ''}"`,
      reason: 'Destructive change — confirm before removing.',
      status: 'pending',
    };
  }
  if (type === 'run_routine') {
    return {
      id: makeGlanceId('prop'),
      actionType: 'run_routine',
      ...(target ? { target } : {}),
      summary: `Run routine "${target ?? ''}"`,
      reason: 'Routines change multiple workspace settings — confirm to run.',
      status: 'pending',
    };
  }
  if (type === 'resolve_waiting_on') {
    const label = parts.length >= 2 ? `${parts[0]}: ${parts[1]}` : (target ?? '');
    return {
      id: makeGlanceId('prop'),
      actionType: 'resolve_waiting_on',
      ...(target ? { target } : {}),
      summary: `Mark Waiting-On resolved: "${label}"`,
      reason: 'Confirm before closing a tracked commitment.',
      status: 'pending',
    };
  }
  if (type === 'delete_waiting_on') {
    const label = parts.length >= 2 ? `${parts[0]}: ${parts[1]}` : (target ?? '');
    return {
      id: makeGlanceId('prop'),
      actionType: 'delete_waiting_on',
      ...(target ? { target } : {}),
      summary: `Delete Waiting-On item "${label}"`,
      reason: 'Destructive change — confirm before removing.',
      status: 'pending',
    };
  }
  return {
    id: makeGlanceId('prop'),
    actionType: type,
    ...(target ? { target } : {}),
    summary: `Confirm ${type.replaceAll('_', ' ')}${target ? `: ${target}` : ''}`,
    reason: 'Requires explicit approval before executing.',
    status: 'pending',
  };
}

/**
 * Applies model-proposed actions through the shared security policy:
 * - Forbidden actions (`toggle_privacy`) are dropped and counted.
 * - Sensitive/destructive actions become pending `GlanceActionProposal` cards (zero state mutation).
 * - Safe reversible actions execute immediately and emit identity-checked `GlanceUndoEntry` pills.
 */
export function applyModelActions(
  store: GlancePersistedStore,
  actions: readonly GlanceActionPayload[],
  handlers: GlanceActionHandlers,
  now = Date.now(),
): GlanceActionExecutionResult {
  let nextStore = store;
  const proposals: GlanceActionProposal[] = [];
  const undoEntries: GlanceUndoEntry[] = [];
  const summaries: string[] = [];
  let blockedCount = 0;

  for (const action of actions.slice(0, 10)) {
    const policy = classifyGlanceAction(action);
    if (policy === 'forbidden') {
      blockedCount += 1;
      continue;
    }
    if (policy === 'confirm') {
      proposals.push(buildProposal(action));
      continue;
    }

    const type = action.type.trim().toLowerCase();
    const target = action.target?.trim();
    const parts = splitPipe(target);

    if (type === 'switch_scenario') {
      const sc = target?.toLowerCase();
      if (sc === 'personal' || sc === 'work' || sc === 'school' || sc === 'all') {
        handlers.onSwitchScenario(sc);
        summaries.push(`Switched scenario to ${sc}`);
      }
      continue;
    }

    if (type === 'set_preset' && target) {
      const preset = target.toLowerCase();
      if (preset === 'orient' || preset === 'focus' || preset === 'essential') {
        handlers.onSetPreset(preset);
        summaries.push(`Applied ${preset} preset`);
      }
      continue;
    }

    if (type === 'set_appearance' && target) {
      const mode = target.toLowerCase();
      if (
        (mode === 'dark' || mode === 'light' || mode === 'mixed') &&
        mode !== handlers.currentAppearance
      ) {
        const prevMode = handlers.currentAppearance;
        handlers.onToggleAppearance();
        undoEntries.push({
          id: makeGlanceId('undo'),
          actionType: 'set_appearance',
          summary: `Appearance changed`,
          undoKind: 'restore_appearance',
          previousValue: prevMode,
        });
        summaries.push(`Updated appearance`);
      }
      continue;
    }

    if (type === 'add_task' && target) {
      const title = parts[0] || target;
      const dueAt = parts[1] || undefined;
      const rawPrio = (parts[2] ?? '').toLowerCase();
      const priority: GlanceTask['priority'] =
        rawPrio === 'high' ? 'high' : rawPrio === 'low' ? 'low' : 'normal';
      const tag = parts[3] || undefined;
      const id = makeGlanceTaskId();
      nextStore = {
        ...nextStore,
        tasks: [
          {
            id,
            text: title.slice(0, 180),
            priority,
            ...(dueAt ? { dueAt: dueAt.slice(0, 64) } : {}),
            ...(tag ? { tag: tag.slice(0, 32) } : {}),
            done: false,
            createdAt: now,
          },
          ...nextStore.tasks,
        ],
      };
      undoEntries.push({
        id: makeGlanceId('undo'),
        actionType: 'add_task',
        summary: `Added task: ${title.slice(0, 60)}`,
        undoKind: 'remove_task',
        refId: id,
      });
      summaries.push(`Added task "${title}"`);
      continue;
    }

    if (type === 'complete_task' && target) {
      const needle = target.toLowerCase();
      const match = nextStore.tasks.find((t) => !t.done && t.text.toLowerCase().includes(needle));
      if (match) {
        nextStore = {
          ...nextStore,
          tasks: nextStore.tasks.map((t) => (t.id === match.id ? { ...t, done: true } : t)),
        };
        undoEntries.push({
          id: makeGlanceId('undo'),
          actionType: 'complete_task',
          summary: `Completed task: ${match.text.slice(0, 60)}`,
          undoKind: 'uncomplete_task',
          refId: match.id,
        });
        summaries.push(`Completed task "${match.text}"`);
      }
      continue;
    }

    if (type === 'add_note' && target) {
      const id = makeGlanceId('note');
      nextStore = {
        ...nextStore,
        notes: [{ id, text: target.slice(0, 400), createdAt: now }, ...nextStore.notes].slice(
          0,
          60,
        ),
      };
      undoEntries.push({
        id: makeGlanceId('undo'),
        actionType: 'add_note',
        summary: `Saved note: ${target.slice(0, 60)}`,
        undoKind: 'remove_note',
        refId: id,
      });
      summaries.push(`Saved note`);
      continue;
    }

    if (type === 'set_timer' && target) {
      const parsed = parseTimerTarget(target);
      if (parsed) {
        const id = makeGlanceId('tmr');
        nextStore = {
          ...nextStore,
          timers: [
            {
              id,
              label: parsed.label,
              durationSec: parsed.durationSec,
              endsAt: now + parsed.durationSec * 1000,
              createdAt: now,
            },
            ...nextStore.timers,
          ].slice(0, 12),
        };
        undoEntries.push({
          id: makeGlanceId('undo'),
          actionType: 'set_timer',
          summary: `Started timer: ${parsed.label}`,
          undoKind: 'remove_timer',
          refId: id,
        });
        summaries.push(`Started timer "${parsed.label}"`);
      }
      continue;
    }

    if (type === 'cancel_timer') {
      const needle = (target ?? '').toLowerCase();
      const remaining = needle
        ? nextStore.timers.filter((tm) => !tm.label.toLowerCase().includes(needle))
        : nextStore.timers.slice(1);
      if (remaining.length !== nextStore.timers.length) {
        nextStore = { ...nextStore, timers: remaining };
        summaries.push(`Cancelled timer`);
      }
      continue;
    }

    if (type === 'add_agenda_event' && target) {
      const title = parts[0] || target;
      const when = parts[1] || 'Today';
      const id = makeGlanceId('ag');
      nextStore = {
        ...nextStore,
        agenda: [
          { id, title: title.slice(0, 140), when: when.slice(0, 64), source: 'local' as const },
          ...nextStore.agenda,
        ].slice(0, 120),
      };
      undoEntries.push({
        id: makeGlanceId('undo'),
        actionType: 'add_agenda_event',
        summary: `Added to agenda: ${title.slice(0, 60)}`,
        undoKind: 'remove_agenda',
        refId: id,
      });
      summaries.push(`Added local agenda item "${title}"`);
      continue;
    }

    if (type === 'add_waiting_on' && target) {
      const person = parts[0] || 'Contact';
      const item = parts[1] || target;
      const dueAt = parts[2] || undefined;
      const id = makeGlanceId('wait');
      nextStore = {
        ...nextStore,
        waitingOn: [
          {
            id,
            person: person.slice(0, 80),
            item: item.slice(0, 200),
            ...(dueAt ? { dueAt: dueAt.slice(0, 64) } : {}),
            status: 'open' as const,
            createdAt: now,
          },
          ...nextStore.waitingOn,
        ].slice(0, 60),
      };
      undoEntries.push({
        id: makeGlanceId('undo'),
        actionType: 'add_waiting_on',
        summary: `Tracking Waiting-On: ${person} — ${item.slice(0, 48)}`,
        undoKind: 'remove_waiting_on',
        refId: id,
      });
      summaries.push(`Added Waiting-On (${person})`);
    }
  }

  return { nextStore, proposals, undoEntries, blockedCount, summaries };
}

/**
 * Executes a single user-approved `GlanceActionProposal` after an explicit human click.
 */
export function executeApprovedProposal(
  store: GlancePersistedStore,
  proposal: GlanceActionProposal,
  handlers: GlanceActionHandlers,
  now = Date.now(),
): { readonly nextStore: GlancePersistedStore; readonly feedback: string } {
  const type = proposal.actionType.trim().toLowerCase();
  if (FORBIDDEN_ACTIONS.has(type)) {
    return { nextStore: store, feedback: 'Action is permanently disabled for assistant control.' };
  }
  const target = proposal.target?.trim() ?? '';
  const parts = splitPipe(target);

  if (type === 'save_fact') {
    const hasCat = parts.length >= 2;
    const category = normalizeFactCategory(hasCat ? parts[0] : 'General');
    const text = (hasCat ? parts.slice(1).join(' | ') : target).trim();
    if (!text) return { nextStore: store, feedback: 'Nothing to save.' };
    return {
      nextStore: {
        ...store,
        facts: [
          { id: makeGlanceId('fact'), category, text: text.slice(0, 240), createdAt: now },
          ...store.facts,
        ].slice(0, 60),
      },
      feedback: `Saved ${category} fact.`,
    };
  }

  if (type === 'forget_fact' && target) {
    const needle = target.toLowerCase();
    const filtered = store.facts.filter((f) => !f.text.toLowerCase().includes(needle));
    return {
      nextStore: { ...store, facts: filtered },
      feedback:
        filtered.length < store.facts.length
          ? 'Removed matching memory fact.'
          : 'No matching fact found.',
    };
  }

  if (type === 'delete_task' && target) {
    const needle = target.toLowerCase();
    const idx = store.tasks.findIndex((t) => t.text.toLowerCase().includes(needle));
    if (idx < 0) return { nextStore: store, feedback: 'Task not found.' };
    const nextTasks = [...store.tasks.slice(0, idx), ...store.tasks.slice(idx + 1)];
    return { nextStore: { ...store, tasks: nextTasks }, feedback: 'Deleted task.' };
  }

  if (type === 'delete_agenda_event' && target) {
    const needle = target.toLowerCase();
    const idx = store.agenda.findIndex((a) => a.title.toLowerCase().includes(needle));
    if (idx < 0) return { nextStore: store, feedback: 'Agenda item not found.' };
    const nextAgenda = [...store.agenda.slice(0, idx), ...store.agenda.slice(idx + 1)];
    return { nextStore: { ...store, agenda: nextAgenda }, feedback: 'Removed agenda item.' };
  }

  if (type === 'run_routine' && target) {
    const needle = target.toLowerCase();
    const routine = store.routines.find(
      (r) => r.name.toLowerCase().includes(needle) || r.id.toLowerCase() === needle,
    );
    if (!routine) return { nextStore: store, feedback: `Routine "${target}" not found.` };
    const msg = handlers.onRunRoutine(routine);
    return { nextStore: store, feedback: msg };
  }

  if (type === 'resolve_waiting_on' && target) {
    const needle = (parts[1] || parts[0] || target).toLowerCase();
    const match = store.waitingOn.find(
      (w) =>
        w.status === 'open' &&
        (w.item.toLowerCase().includes(needle) || w.person.toLowerCase().includes(needle)),
    );
    if (!match) return { nextStore: store, feedback: 'Open Waiting-On item not found.' };
    return {
      nextStore: {
        ...store,
        waitingOn: store.waitingOn.map((w) =>
          w.id === match.id ? { ...w, status: 'resolved' as const } : w,
        ),
      },
      feedback: `Resolved Waiting-On: ${match.person}.`,
    };
  }

  if (type === 'delete_waiting_on' && target) {
    const needle = (parts[1] || parts[0] || target).toLowerCase();
    const idx = store.waitingOn.findIndex(
      (w) => w.item.toLowerCase().includes(needle) || w.person.toLowerCase().includes(needle),
    );
    if (idx < 0) return { nextStore: store, feedback: 'Waiting-On item not found.' };
    const nextList = [...store.waitingOn.slice(0, idx), ...store.waitingOn.slice(idx + 1)];
    return { nextStore: { ...store, waitingOn: nextList }, feedback: 'Removed Waiting-On item.' };
  }

  return { nextStore: store, feedback: 'Proposal acknowledged.' };
}

/**
 * Identity-checked Undo for auto-executed local actions.
 * Verifies the target record ID still exists before reverting, avoiding clobbering newer state.
 */
export function applyUndoEntry(
  store: GlancePersistedStore,
  entry: GlanceUndoEntry,
  handlers: GlanceActionHandlers,
): { readonly nextStore: GlancePersistedStore; readonly feedback: string } {
  if (entry.undone) return { nextStore: store, feedback: 'Already undone.' };

  if (entry.undoKind === 'remove_task' && entry.refId) {
    return {
      nextStore: { ...store, tasks: store.tasks.filter((t) => t.id !== entry.refId) },
      feedback: 'Undid added task.',
    };
  }
  if (entry.undoKind === 'uncomplete_task' && entry.refId) {
    return {
      nextStore: {
        ...store,
        tasks: store.tasks.map((t) => (t.id === entry.refId ? { ...t, done: false } : t)),
      },
      feedback: 'Reopened task.',
    };
  }
  if (entry.undoKind === 'remove_note' && entry.refId) {
    return {
      nextStore: { ...store, notes: store.notes.filter((n) => n.id !== entry.refId) },
      feedback: 'Undid saved note.',
    };
  }
  if (entry.undoKind === 'remove_timer' && entry.refId) {
    return {
      nextStore: { ...store, timers: store.timers.filter((tm) => tm.id !== entry.refId) },
      feedback: 'Cancelled timer.',
    };
  }
  if (entry.undoKind === 'remove_agenda' && entry.refId) {
    return {
      nextStore: { ...store, agenda: store.agenda.filter((a) => a.id !== entry.refId) },
      feedback: 'Removed local agenda item.',
    };
  }
  if (entry.undoKind === 'remove_waiting_on' && entry.refId) {
    return {
      nextStore: { ...store, waitingOn: store.waitingOn.filter((w) => w.id !== entry.refId) },
      feedback: 'Removed Waiting-On item.',
    };
  }
  if (entry.undoKind === 'restore_appearance' && entry.previousValue) {
    if (handlers.currentAppearance !== entry.previousValue) {
      handlers.onToggleAppearance();
    }
    return { nextStore: store, feedback: 'Restored appearance.' };
  }
  return { nextStore: store, feedback: 'Nothing to undo.' };
}
