import type { AppearanceMode } from '../state/appearanceBridge';
import type { GlanceActionPayload } from './glanceApi';
import { formatShortDateTime, parseDateTimeHint } from './glanceIcs';
import {
  type GlanceActionPill,
  type GlanceActionProposal,
  type GlancePersistedStore,
  type GlanceRoutine,
  type GlanceTask,
  type GlanceTaskRecurrence,
  type GlanceUndoEntry,
  makeGlanceId,
  normalizeFactCategory,
} from './glanceStore';
import type { HubSurfaceScreen } from './glanceSurfaceContext';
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
  'open_app',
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
  readonly currentTickerEnabled?: boolean;
  readonly onSwitchScenario: (target: 'personal' | 'work' | 'school' | 'all') => void;
  readonly onSetPreset: (target: string) => void;
  readonly onToggleAppearance: () => void;
  readonly onRunRoutine: (routine: GlanceRoutine) => string;
  // Extended DayFlow board & navigation actions (all optional so existing unit test mocks stay valid)
  readonly onTogglePrivacy?: () => void;
  readonly onToggleTicker?: (mode: 'on' | 'off' | 'toggle') => void;
  readonly onOpenOrbit?: (target: string) => string | null;
  readonly onExploreCurrent?: () => { readonly label: string; readonly href?: string } | null;
  readonly onGoHome?: () => void;
  readonly onNextOrbit?: () => void;
  readonly onPrevOrbit?: () => void;
  readonly onOpenSite?: (target: string) => {
    readonly label: string;
    readonly href?: string;
    readonly appId?: string;
    readonly appMode?: 'desktop' | 'web';
  } | null;
  readonly onOpenApp?: (target: string) => readonly GlanceActionPill[] | null;
  readonly onPinSite?: (target: string) => string | null;
  readonly onCreateWatch?: (spec: string) => string | null;
  readonly onRefresh?: () => void;
  readonly onOpenBrief?: () => void;
  readonly onOpenTune?: () => void;
  readonly onOpenInterests?: () => void;
  readonly onOpenSatellites?: () => void;
  readonly onOpenScenarios?: () => void;
  readonly onOpenSaved?: () => void;
  readonly onOpenMarkets?: () => void;
  readonly onOpenSearch?: (query?: string) => void;
  readonly onOpenCityPicker?: () => void;
  readonly onOpenAlerts?: () => void;
  readonly onOpenNewWatch?: () => void;
  readonly onOpenBoard?: () => void;
  readonly onOpenAccount?: () => void;
  readonly onSaveCurrent?: () => string | null;
  readonly onMuteOrbit?: (target: string) => string | null;
  readonly onSetCity?: (city: string) => string | null;
  readonly onSetVoice?: (enabled: boolean) => void;
  readonly onSetVolume?: (volume: number) => void;
  readonly onSyncGoogleCalendar?: () => void;
  readonly onCheckGmailInbox?: () => void;
  readonly onStartLiveVoice?: () => void;
  readonly onCreateNotebookPage?: (title: string, body: string) => void;
  readonly onSwitchHubTab?: (screen: HubSurfaceScreen) => boolean;
  readonly onSwitchView?: (
    view: 'chat' | 'tools' | 'memory' | 'threads',
    toolsTab?: 'overview' | 'tasks' | 'agenda',
  ) => void;
}

export interface GlanceActionExecutionResult {
  readonly nextStore: GlancePersistedStore;
  readonly proposals: readonly GlanceActionProposal[];
  readonly undoEntries: readonly GlanceUndoEntry[];
  readonly actionPills: readonly GlanceActionPill[];
  readonly blockedCount: number;
  readonly summaries: readonly string[];
}

/**
 * Parse natural short timer durations such as "10m tea", "45s stretch", "1h 15m deep work",
 * or clock times like "at 3:30pm call Mom".
 */
export function parseTimerTarget(
  raw: string | undefined,
  nowMs = Date.now(),
): { readonly durationSec: number; readonly label: string } | null {
  if (!raw || !raw.trim()) return null;
  const text = raw.trim();

  // Clock time syntax: "at 3pm stretch" / "at 15:30 standup"
  const clockMatch = /^at\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?:\s+(?:to\s+)?(.*))?$/i.exec(text);
  if (clockMatch?.[1]) {
    let h = Number(clockMatch[1]);
    const m = Number(clockMatch[2] ?? 0);
    const ap = (clockMatch[3] ?? '').toLowerCase();
    if (ap === 'pm' && h < 12) h += 12;
    if (ap === 'am' && h === 12) h = 0;
    if (h >= 0 && h < 24 && m >= 0 && m < 60) {
      const target = new Date(nowMs);
      target.setHours(h, m, 0, 0);
      if (target.getTime() <= nowMs) target.setDate(target.getDate() + 1);
      const diffSec = Math.round((target.getTime() - nowMs) / 1000);
      if (diffSec >= 5 && diffSec <= 86_400) {
        return {
          durationSec: diffSec,
          label: (clockMatch[4] ?? '').trim().slice(0, 80) || 'Reminder',
        };
      }
    }
  }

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
  if (type === 'open_app') {
    return {
      id: makeGlanceId('prop'),
      actionType: 'open_app',
      ...(target ? { target } : {}),
      summary: `Launch app "${target ?? ''}"`,
      reason: 'Confirm before invoking a local application protocol handler.',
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

function executeSingleAction(
  store: GlancePersistedStore,
  action: GlanceActionPayload,
  handlers: GlanceActionHandlers,
  now: number,
  allowDirectSensitive: boolean,
): {
  nextStore: GlancePersistedStore;
  undo?: GlanceUndoEntry;
  pill?: GlanceActionPill;
  pills?: readonly GlanceActionPill[];
  summary?: string;
} {
  const type = action.type.trim().toLowerCase();
  const target = action.target?.trim();
  const parts = splitPipe(target);

  if (type === 'toggle_privacy' && allowDirectSensitive) {
    handlers.onTogglePrivacy?.();
    return {
      nextStore: store,
      pill: { label: 'Privacy Curtain toggled' },
      summary: 'Toggled Privacy Curtain',
    };
  }

  if (type === 'switch_scenario') {
    const sc = target?.toLowerCase();
    if (sc === 'personal' || sc === 'work' || sc === 'school' || sc === 'all') {
      handlers.onSwitchScenario(sc);
      const label = `${sc[0]!.toUpperCase()}${sc.slice(1)} scenario`;
      return { nextStore: store, pill: { label }, summary: `Switched scenario to ${sc}` };
    }
    return { nextStore: store };
  }

  if (type === 'set_preset' && target) {
    const preset = target.toLowerCase();
    if (preset === 'orient' || preset === 'focus' || preset === 'essential') {
      handlers.onSetPreset(preset);
      const label = `${preset[0]!.toUpperCase()}${preset.slice(1)} preset`;
      return { nextStore: store, pill: { label }, summary: `Applied ${preset} preset` };
    }
    return { nextStore: store };
  }

  if (type === 'set_appearance' && target) {
    const mode = target.toLowerCase();
    if (
      (mode === 'dark' || mode === 'light' || mode === 'mixed') &&
      mode !== handlers.currentAppearance
    ) {
      const prevMode = handlers.currentAppearance;
      handlers.onToggleAppearance();
      return {
        nextStore: store,
        undo: {
          id: makeGlanceId('undo'),
          actionType: 'set_appearance',
          summary: `Appearance changed`,
          undoKind: 'restore_appearance',
          previousValue: prevMode,
        },
        pill: { label: `${mode[0]!.toUpperCase()}${mode.slice(1)} mode` },
        summary: 'Updated appearance',
      };
    }
    return { nextStore: store };
  }

  if (type === 'toggle_ticker') {
    const mode =
      target?.toLowerCase() === 'on' ? 'on' : target?.toLowerCase() === 'off' ? 'off' : 'toggle';
    const prevTicker = handlers.currentTickerEnabled;
    handlers.onToggleTicker?.(mode);
    return {
      nextStore: store,
      ...(prevTicker !== undefined
        ? {
            undo: {
              id: makeGlanceId('undo'),
              actionType: 'toggle_ticker',
              summary: mode === 'off' ? 'Ticker hidden' : 'Ticker updated',
              undoKind: 'restore_ticker' as const,
              previousValue: prevTicker ? 'on' : 'off',
            },
          }
        : {}),
      pill: {
        label: mode === 'off' ? 'Ticker off' : mode === 'on' ? 'Ticker on' : 'Ticker toggled',
      },
      summary: 'Updated ticker',
    };
  }

  if (type === 'open_orbit' && target) {
    const opened = handlers.onOpenOrbit?.(target);
    return {
      nextStore: store,
      ...(opened ? { pill: { label: `Focused ${opened}` }, summary: `Focused ${opened}` } : {}),
    };
  }

  if (type === 'explore_current') {
    const res = handlers.onExploreCurrent?.();
    return {
      nextStore: store,
      ...(res ? { pill: res, summary: res.label } : {}),
    };
  }

  if (type === 'go_home') {
    handlers.onGoHome?.();
    return { nextStore: store, pill: { label: 'Overview' }, summary: 'Returned to Overview' };
  }

  if (type === 'next_orbit') {
    handlers.onNextOrbit?.();
    return { nextStore: store, pill: { label: 'Next orbit' }, summary: 'Next orbit' };
  }

  if (type === 'prev_orbit') {
    handlers.onPrevOrbit?.();
    return { nextStore: store, pill: { label: 'Previous orbit' }, summary: 'Previous orbit' };
  }

  if (type === 'set_app_pref' && target) {
    const appId = (parts[0] ?? '').toLowerCase();
    const mode =
      parts[1]?.toLowerCase() === 'web'
        ? 'web'
        : parts[1]?.toLowerCase() === 'desktop'
          ? 'desktop'
          : null;
    if (appId && mode) {
      return {
        nextStore: {
          ...store,
          prefs: {
            ...store.prefs,
            appLaunchPrefs: {
              ...store.prefs.appLaunchPrefs,
              [appId]: mode,
            },
          },
        },
        pill: { label: `Saved: ${appId} → ${mode === 'desktop' ? 'Desktop' : 'Web'}` },
        summary: `Saved ${appId} launch preference (${mode})`,
      };
    }
    return { nextStore: store };
  }

  if (type === 'open_app' && target && allowDirectSensitive) {
    const pills = handlers.onOpenApp?.(target);
    return {
      nextStore: store,
      ...(pills && pills.length > 0 ? { pills, summary: `Launched ${target}` } : {}),
    };
  }

  if (type === 'open_site' && target) {
    const res = handlers.onOpenSite?.(target);
    return {
      nextStore: store,
      ...(res ? { pill: res, summary: `Opened ${res.label}` } : {}),
    };
  }

  if (type === 'pin_site' && target) {
    const pinned = handlers.onPinSite?.(target);
    return {
      nextStore: store,
      ...(pinned ? { pill: { label: `Pinned ${pinned}` }, summary: `Pinned ${pinned}` } : {}),
    };
  }

  if (type === 'create_watch' && target) {
    const created = handlers.onCreateWatch?.(target);
    return {
      nextStore: store,
      ...(created
        ? { pill: { label: `Watch: ${created}` }, summary: `Created watch "${created}"` }
        : {}),
    };
  }

  if (type === 'refresh') {
    handlers.onRefresh?.();
    return {
      nextStore: store,
      pill: { label: 'Refreshed feeds' },
      summary: 'Refreshed live feeds',
    };
  }

  if (type === 'open_brief') {
    handlers.onOpenBrief?.();
    return { nextStore: store, pill: { label: 'Daily brief' }, summary: 'Opened Daily Brief' };
  }

  if (type === 'open_tune') {
    handlers.onOpenTune?.();
    return { nextStore: store, pill: { label: 'Tune board' }, summary: 'Opened Tune Board' };
  }

  if (type === 'open_interests') {
    handlers.onOpenInterests?.();
    return { nextStore: store, pill: { label: 'Interests catalog' }, summary: 'Opened Interests' };
  }

  if (type === 'open_satellites') {
    handlers.onOpenSatellites?.();
    return { nextStore: store, pill: { label: 'Satellites' }, summary: 'Opened Satellites' };
  }

  if (type === 'open_scenarios') {
    handlers.onOpenScenarios?.();
    return { nextStore: store, pill: { label: 'Scenarios' }, summary: 'Opened Scenarios' };
  }

  if (type === 'open_saved') {
    handlers.onOpenSaved?.();
    return { nextStore: store, pill: { label: 'Saved items' }, summary: 'Opened Saved' };
  }

  if (type === 'open_markets') {
    handlers.onOpenMarkets?.();
    return { nextStore: store, pill: { label: 'Markets' }, summary: 'Opened Markets' };
  }

  if (type === 'open_search') {
    handlers.onOpenSearch?.(target);
    return {
      nextStore: store,
      pill: { label: target ? `Search: ${target}` : 'Search board' },
      summary: target ? `Searched "${target}"` : 'Opened Search',
    };
  }

  if (type === 'open_city_picker') {
    handlers.onOpenCityPicker?.();
    return {
      nextStore: store,
      pill: { label: 'Location picker' },
      summary: 'Opened Location Picker',
    };
  }

  if (type === 'open_alerts') {
    handlers.onOpenAlerts?.();
    return { nextStore: store, pill: { label: 'Alerts' }, summary: 'Opened Alerts' };
  }

  if (type === 'open_new_watch') {
    handlers.onOpenNewWatch?.();
    return { nextStore: store, pill: { label: 'New watch' }, summary: 'Opened New Watch' };
  }

  if (type === 'open_board') {
    handlers.onOpenBoard?.();
    return { nextStore: store, pill: { label: 'Board view' }, summary: 'Switched to Board view' };
  }

  if (type === 'open_account') {
    handlers.onOpenAccount?.();
    return { nextStore: store, pill: { label: 'Account' }, summary: 'Opened Account' };
  }

  if (type === 'save_current') {
    const saved = handlers.onSaveCurrent?.();
    return {
      nextStore: store,
      ...(saved ? { pill: { label: saved }, summary: saved } : {}),
    };
  }

  if (type === 'mute_orbit' && target) {
    const muted = handlers.onMuteOrbit?.(target);
    return {
      nextStore: store,
      ...(muted ? { pill: { label: `Muted ${muted}` }, summary: `Muted ${muted}` } : {}),
    };
  }

  if (type === 'set_city' && target) {
    const updated = handlers.onSetCity?.(target);
    return {
      nextStore: store,
      ...(updated
        ? { pill: { label: `City: ${updated}` }, summary: `Set city to ${updated}` }
        : {}),
    };
  }

  if (type === 'set_voice') {
    const on = target?.toLowerCase() !== 'off';
    handlers.onSetVoice?.(on);
    return {
      nextStore: { ...store, prefs: { ...store.prefs, autoSpeak: on } },
      pill: { label: on ? 'Voice replies on' : 'Voice muted' },
      summary: on ? 'Voice replies on' : 'Voice replies muted',
    };
  }

  if (type === 'set_volume' && target) {
    const raw = target.trim().replace(/%$/, '');
    let nextVol = store.prefs.volume;
    if (raw.startsWith('+') || raw.startsWith('-')) {
      const delta = Number(raw);
      if (Number.isFinite(delta)) {
        nextVol = store.prefs.volume + (Math.abs(delta) > 1 ? delta / 100 : delta);
      }
    } else {
      const parsed = Number(raw);
      if (Number.isFinite(parsed)) {
        nextVol = parsed > 1 ? parsed / 100 : parsed;
      }
    }
    const clamped = Math.max(0, Math.min(1, Math.round(nextVol * 100) / 100));
    const pct = Math.round(clamped * 100);
    handlers.onSetVolume?.(clamped);
    return {
      nextStore: {
        ...store,
        prefs: {
          ...store.prefs,
          volume: clamped,
          ...(clamped > 0 && !store.prefs.autoSpeak ? { autoSpeak: true } : {}),
        },
      },
      pill: { label: `Volume ${pct}%` },
      summary: `Set Glance volume to ${pct}%`,
    };
  }

  if (type === 'sync_google_calendar') {
    handlers.onSyncGoogleCalendar?.();
    return {
      nextStore: store,
      pill: { label: 'Syncing Google Calendar' },
      summary: 'Synced Google Calendar',
    };
  }

  if (type === 'check_gmail_inbox') {
    handlers.onCheckGmailInbox?.();
    return { nextStore: store, pill: { label: 'Checked Gmail' }, summary: 'Checked Gmail inbox' };
  }

  if (type === 'add_task' && target) {
    const title = parts[0] || target;
    const dueRaw = parts[1] || '';
    const dueIso = dueRaw ? (parseDateTimeHint(dueRaw, 0, now) ?? dueRaw) : undefined;
    const rawPrio = (parts[2] ?? '').toLowerCase();
    const priority: GlanceTask['priority'] =
      rawPrio === 'high' ? 'high' : rawPrio === 'low' ? 'low' : 'normal';
    const tag = parts[3] || undefined;
    const rawRec = (parts[4] ?? '').toLowerCase();
    const recurrence: GlanceTaskRecurrence | undefined =
      rawRec === 'daily' || rawRec === 'weekdays' || rawRec === 'weekly' ? rawRec : undefined;
    const id = makeGlanceTaskId();
    return {
      nextStore: {
        ...store,
        tasks: [
          {
            id,
            text: title.slice(0, 180),
            priority,
            ...(dueIso ? { dueAt: dueIso.slice(0, 64) } : {}),
            ...(tag ? { tag: tag.slice(0, 32) } : {}),
            ...(recurrence ? { recurrence } : {}),
            done: false,
            createdAt: now,
          },
          ...store.tasks,
        ],
      },
      undo: {
        id: makeGlanceId('undo'),
        actionType: 'add_task',
        summary: `Added task: ${title.slice(0, 60)}`,
        undoKind: 'remove_task',
        refId: id,
      },
      summary: `Added task "${title}"`,
    };
  }

  if (type === 'complete_task' && target) {
    const needle = target.toLowerCase();
    const match = store.tasks.find((t) => !t.done && t.text.toLowerCase().includes(needle));
    if (match) {
      return {
        nextStore: {
          ...store,
          tasks: store.tasks.map((t) => (t.id === match.id ? { ...t, done: true } : t)),
        },
        undo: {
          id: makeGlanceId('undo'),
          actionType: 'complete_task',
          summary: `Completed task: ${match.text.slice(0, 60)}`,
          undoKind: 'uncomplete_task',
          refId: match.id,
        },
        summary: `Completed task "${match.text}"`,
      };
    }
    return { nextStore: store };
  }

  if (type === 'switch_hub_tab' && target) {
    const raw = target.toLowerCase();
    const screen: HubSurfaceScreen | null =
      raw === 'command' ||
      raw === 'mail' ||
      raw === 'calendar' ||
      raw === 'tasks' ||
      raw === 'notebook' ||
      raw === 'workspace'
        ? raw
        : null;
    if (screen) {
      handlers.onSwitchHubTab?.(screen);
      const label = `Hub · ${screen[0]!.toUpperCase()}${screen.slice(1)}`;
      return {
        nextStore: store,
        pill: { label, hubTab: screen },
        summary: `Opened ${label}`,
      };
    }
    return { nextStore: store };
  }

  if (type === 'create_notebook_page' && target) {
    const rawTitle =
      parts.length >= 2 ? (parts[0] ?? 'Glance Note') : target.split('\n')[0] || 'Glance Note';
    const title = rawTitle.trim().slice(0, 120);
    const body = (parts.length >= 2 ? parts.slice(1).join(' | ') : target).trim();
    handlers.onCreateNotebookPage?.(title, body);
    return {
      nextStore: store,
      pill: { label: `Notebook: ${title.slice(0, 32)}`, hubTab: 'notebook' },
      summary: `Created Notebook page "${title}"`,
    };
  }

  if (type === 'add_note' && target) {
    const id = makeGlanceId('note');
    if (handlers.onCreateNotebookPage) {
      const colonIdx = target.indexOf(':');
      const title =
        colonIdx > 0 && colonIdx < 60
          ? target.slice(0, colonIdx).trim()
          : target.slice(0, 48).trim();
      const body = colonIdx > 0 && colonIdx < 60 ? target.slice(colonIdx + 1).trim() : target;
      handlers.onCreateNotebookPage(title || 'Quick Note', body || target);
    }
    return {
      nextStore: {
        ...store,
        notes: [
          { id, text: target.slice(0, 400), done: false, createdAt: now },
          ...store.notes,
        ].slice(0, 60),
      },
      undo: {
        id: makeGlanceId('undo'),
        actionType: 'add_note',
        summary: `Saved note: ${target.slice(0, 60)}`,
        undoKind: 'remove_note',
        refId: id,
      },
      ...(handlers.onCreateNotebookPage
        ? { pill: { label: 'Open in Notebook', hubTab: 'notebook' as const } }
        : {}),
      summary: 'Saved note',
    };
  }

  if (type === 'set_timer' && target) {
    const parsed = parseTimerTarget(target, now);
    if (parsed) {
      const id = makeGlanceId('tmr');
      return {
        nextStore: {
          ...store,
          timers: [
            {
              id,
              label: parsed.label,
              durationSec: parsed.durationSec,
              endsAt: now + parsed.durationSec * 1000,
              createdAt: now,
            },
            ...store.timers,
          ].slice(0, 12),
        },
        undo: {
          id: makeGlanceId('undo'),
          actionType: 'set_timer',
          summary: `Started timer: ${parsed.label}`,
          undoKind: 'remove_timer',
          refId: id,
        },
        summary: `Started timer "${parsed.label}"`,
      };
    }
    return { nextStore: store };
  }

  if (type === 'cancel_timer') {
    const needle = (target ?? '').toLowerCase();
    const remaining = needle
      ? store.timers.filter((tm) => !tm.label.toLowerCase().includes(needle))
      : [];
    if (remaining.length !== store.timers.length) {
      return {
        nextStore: { ...store, timers: remaining },
        pill: { label: 'Timer cancelled' },
        summary: 'Cancelled timer',
      };
    }
    return { nextStore: store };
  }

  if (type === 'add_agenda_event' && target) {
    const title = parts[0] || target;
    const whenRaw = parts[1] || 'in 1 hour';
    const durMin = Math.max(15, Math.min(480, Number(parts[2]) || 60));
    const location = parts[3] || undefined;
    const startIso = parseDateTimeHint(whenRaw, 60, now) ?? undefined;
    const endIso = startIso
      ? new Date(Date.parse(startIso) + durMin * 60_000).toISOString()
      : undefined;
    const id = makeGlanceId('ag');
    return {
      nextStore: {
        ...store,
        agenda: [
          {
            id,
            title: title.slice(0, 140),
            when: startIso ? formatShortDateTime(startIso, now) : whenRaw.slice(0, 64),
            ...(startIso ? { start: startIso } : {}),
            ...(endIso ? { end: endIso } : {}),
            ...(location ? { location: location.slice(0, 140) } : {}),
            source: 'local' as const,
          },
          ...store.agenda,
        ].slice(0, 120),
      },
      undo: {
        id: makeGlanceId('undo'),
        actionType: 'add_agenda_event',
        summary: `Added to agenda: ${title.slice(0, 60)}`,
        undoKind: 'remove_agenda',
        refId: id,
      },
      summary: `Added local agenda item "${title}"`,
    };
  }

  if (type === 'add_waiting_on' && target) {
    const person = parts[0] || 'Contact';
    const item = parts[1] || target;
    const dueAt = parts[2] || undefined;
    const id = makeGlanceId('wait');
    return {
      nextStore: {
        ...store,
        waitingOn: [
          {
            id,
            person: person.slice(0, 80),
            item: item.slice(0, 200),
            ...(dueAt ? { dueAt: dueAt.slice(0, 64) } : {}),
            status: 'open' as const,
            createdAt: now,
          },
          ...store.waitingOn,
        ].slice(0, 60),
      },
      undo: {
        id: makeGlanceId('undo'),
        actionType: 'add_waiting_on',
        summary: `Tracking Waiting-On: ${person} — ${item.slice(0, 48)}`,
        undoKind: 'remove_waiting_on',
        refId: id,
      },
      summary: `Added Waiting-On (${person})`,
    };
  }

  // Direct user-initiated execution of actions that are confirm-gated for LLM calls
  if (allowDirectSensitive) {
    const prop: GlanceActionProposal = {
      id: 'direct',
      actionType: type,
      ...(target ? { target } : {}),
      summary: '',
      reason: '',
      status: 'pending',
    };
    const res = executeApprovedProposal(store, prop, handlers, now);
    return {
      nextStore: res.nextStore,
      pill: { label: res.feedback.replace(/\.$/, '') },
      summary: res.feedback,
    };
  }

  return { nextStore: store };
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
  const actionPills: GlanceActionPill[] = [];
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
    const res = executeSingleAction(nextStore, action, handlers, now, false);
    nextStore = res.nextStore;
    if (res.undo) undoEntries.push(res.undo);
    if (res.pill) actionPills.push(res.pill);
    if (res.pills) actionPills.push(...res.pills);
    if (res.summary) summaries.push(res.summary);
  }

  return { nextStore, proposals, undoEntries, actionPills, blockedCount, summaries };
}

/**
 * Applies explicit local-brain actions parsed directly from the user's own typed/spoken input.
 * Never invoked for LLM outputs (which always go through `applyModelActions`).
 */
export function applyDirectUserActions(
  store: GlancePersistedStore,
  actions: readonly GlanceActionPayload[],
  handlers: GlanceActionHandlers,
  now = Date.now(),
): GlanceActionExecutionResult {
  let nextStore = store;
  const undoEntries: GlanceUndoEntry[] = [];
  const actionPills: GlanceActionPill[] = [];
  const summaries: string[] = [];

  for (const action of actions.slice(0, 10)) {
    const res = executeSingleAction(nextStore, action, handlers, now, true);
    nextStore = res.nextStore;
    if (res.undo) undoEntries.push(res.undo);
    if (res.pill) actionPills.push(res.pill);
    if (res.pills) actionPills.push(...res.pills);
    if (res.summary) summaries.push(res.summary);
  }

  return {
    nextStore,
    proposals: [],
    undoEntries,
    actionPills,
    blockedCount: 0,
    summaries,
  };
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
          {
            id: makeGlanceId('fact'),
            category,
            text: text.slice(0, 240),
            createdAt: now,
            updatedAt: now,
          },
          ...store.facts,
        ].slice(0, 60),
      },
      feedback: `Saved ${category} fact.`,
    };
  }

  if (type === 'forget_fact' && target) {
    const needle = target.toLowerCase();
    const removed = store.facts.filter((f) => f.text.toLowerCase().includes(needle));
    const filtered = store.facts.filter((f) => !f.text.toLowerCase().includes(needle));
    const tombstones = { ...store.tombstones };
    for (const f of removed) tombstones[f.id] = now;
    return {
      nextStore: { ...store, facts: filtered, tombstones },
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
          w.id === match.id ? { ...w, status: 'resolved' as const, updatedAt: now } : w,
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
    const removed = store.waitingOn[idx];
    const nextList = [...store.waitingOn.slice(0, idx), ...store.waitingOn.slice(idx + 1)];
    return {
      nextStore: {
        ...store,
        waitingOn: nextList,
        tombstones: removed ? { ...store.tombstones, [removed.id]: now } : store.tombstones,
      },
      feedback: 'Removed Waiting-On item.',
    };
  }

  if (type === 'open_app' && target) {
    const pills = handlers.onOpenApp?.(target);
    return {
      nextStore: store,
      feedback:
        pills && pills.length > 0
          ? `Launched ${target}.`
          : `App "${target}" is not in the allowlist.`,
    };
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
  if (entry.undoKind === 'restore_ticker' && entry.previousValue) {
    handlers.onToggleTicker?.(entry.previousValue === 'on' ? 'on' : 'off');
    return { nextStore: store, feedback: 'Restored ticker.' };
  }
  return { nextStore: store, feedback: 'Nothing to undo.' };
}
