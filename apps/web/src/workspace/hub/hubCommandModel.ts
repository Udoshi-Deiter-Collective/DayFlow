import { dueAtMs, toLocalDate } from '../../content-host/task-dates';
import type { TaskRecord } from '../../content-host/task-types';
import type { CustomScenarioService, ScenarioId } from '../scenarios/scenariosStore';
import { isOpen, taskDueLabel } from '../tasks/taskModel';
import type {
  HubAssignment,
  HubCalendarEvent,
  HubEmailItem,
  HubGithubItem,
  HubSlackMention,
  HubTeamsChat,
} from './hubApi';
import { filterHubShortcuts, HUB_APP_SHORTCUTS, type HubAppShortcut } from './hubData';
import {
  addLocalDays,
  classifyEmail,
  formatRelativeEmailTime,
  isSameLocalDay,
  parseEventBounds,
  parseSender,
  startOfLocalDay,
} from './hubStudioUtils';

export type CommandQueueFilter = 'all' | 'mail' | 'mentions' | 'work';
export type CommandQueueGroupId = 'due_soon' | 'waiting' | 'later';

export interface HubHiddenEntry {
  readonly untilMs: number;
  readonly fingerprint: string;
}

export type HubHiddenMap = Readonly<Record<string, HubHiddenEntry>>;

const HIDDEN_STORAGE_KEY = 'df_hub_hidden_v1';
const DUE_SOON_WINDOW_MS = 24 * 3_600_000;
const OVERDUE_GRACE_MS = 2 * 3_600_000;
const MAX_WAITING_EMAILS = 8;
const MAX_LATER_ITEMS = 6;
const MIN_OPEN_GAP_MIN = 45;

export function loadHubHiddenMap(nowMs = Date.now()): HubHiddenMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(HIDDEN_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const clean: Record<string, HubHiddenEntry> = {};
    for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (!val || typeof val !== 'object') continue;
      const rec = val as Record<string, unknown>;
      const untilMs = typeof rec['untilMs'] === 'number' ? rec['untilMs'] : 0;
      const fingerprint = typeof rec['fingerprint'] === 'string' ? rec['fingerprint'] : '';
      if (untilMs > nowMs && fingerprint) {
        clean[key] = { untilMs, fingerprint };
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function saveHubHiddenMap(map: HubHiddenMap): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(HIDDEN_STORAGE_KEY, JSON.stringify(map));
  } catch {
    /* ignore storage quota failures */
  }
}

/** Computes next local midnight so local hides naturally expire tomorrow morning. */
export function nextLocalMidnightMs(nowMs = Date.now()): number {
  return addLocalDays(startOfLocalDay(new Date(nowMs)), 1).getTime();
}

/**
 * Returns true while an item's local hide is active AND its content fingerprint has not changed.
 * A changed due date, new commit/update timestamp, or updated message breaks the hide.
 */
export function isItemHidden(
  entry: HubHiddenEntry | undefined,
  fingerprint: string,
  nowMs = Date.now(),
): boolean {
  if (!entry) return false;
  if (nowMs >= entry.untilMs) return false;
  return entry.fingerprint === fingerprint;
}

export type CommandQueueItem =
  | {
      readonly id: string;
      readonly kind: 'email';
      readonly group: CommandQueueGroupId;
      readonly sourceLabel: string;
      readonly bucketLabel: string;
      readonly title: string;
      readonly subtitle: string;
      readonly preview: string;
      readonly timeLabel: string;
      readonly unread: boolean;
      readonly sortKey: number;
      readonly fingerprint: string;
      readonly email: HubEmailItem;
    }
  | {
      readonly id: string;
      readonly kind: 'assignment';
      readonly group: CommandQueueGroupId;
      readonly sourceLabel: string;
      readonly title: string;
      readonly subtitle: string;
      readonly preview: string;
      readonly timeLabel: string;
      readonly urgent: boolean;
      readonly sortKey: number;
      readonly fingerprint: string;
      readonly assignment: HubAssignment;
    }
  | {
      readonly id: string;
      readonly kind: 'github';
      readonly group: CommandQueueGroupId;
      readonly sourceLabel: string;
      readonly title: string;
      readonly subtitle: string;
      readonly preview: string;
      readonly timeLabel: string;
      readonly urgent: boolean;
      readonly sortKey: number;
      readonly fingerprint: string;
      readonly github: HubGithubItem;
    }
  | {
      readonly id: string;
      readonly kind: 'slack';
      readonly group: CommandQueueGroupId;
      readonly sourceLabel: string;
      readonly title: string;
      readonly subtitle: string;
      readonly preview: string;
      readonly timeLabel: string;
      readonly urgent: boolean;
      readonly sortKey: number;
      readonly fingerprint: string;
      readonly slack: HubSlackMention;
    }
  | {
      readonly id: string;
      readonly kind: 'teams';
      readonly group: CommandQueueGroupId;
      readonly sourceLabel: string;
      readonly title: string;
      readonly subtitle: string;
      readonly preview: string;
      readonly timeLabel: string;
      readonly urgent: boolean;
      readonly sortKey: number;
      readonly fingerprint: string;
      readonly teams: HubTeamsChat;
    }
  | {
      readonly id: string;
      readonly kind: 'task';
      readonly group: CommandQueueGroupId;
      readonly sourceLabel: string;
      readonly title: string;
      readonly subtitle: string;
      readonly preview: string;
      readonly timeLabel: string;
      readonly urgent: boolean;
      readonly sortKey: number;
      readonly fingerprint: string;
      readonly task: TaskRecord;
    };

export interface CommandQueueGroup {
  readonly id: CommandQueueGroupId;
  readonly label: string;
  readonly items: readonly CommandQueueItem[];
}

export interface CommandQueueResult {
  readonly groups: readonly CommandQueueGroup[];
  readonly totalVisible: number;
  readonly overflowMailCount: number;
  readonly hiddenCount: number;
  readonly counts: {
    readonly all: number;
    readonly mail: number;
    readonly mentions: number;
    readonly work: number;
  };
}

export interface BuildCommandQueueInput {
  readonly emails: readonly HubEmailItem[];
  readonly assignments: readonly HubAssignment[];
  readonly githubItems: readonly HubGithubItem[];
  readonly slackMentions: readonly HubSlackMention[];
  readonly teamsChats: readonly HubTeamsChat[];
  readonly tasks?: readonly TaskRecord[];
  readonly hiddenMap: HubHiddenMap;
  readonly showHidden?: boolean;
  readonly archivedEmailIds?: ReadonlySet<string>;
  readonly filter: CommandQueueFilter;
  readonly nowMs?: number;
}

const GROUP_LABELS: Readonly<Record<CommandQueueGroupId, string>> = {
  due_soon: 'Due within 24h',
  waiting: 'Waiting on you',
  later: 'Later & inbox',
};

function formatDueCountdown(dueIso: string, nowMs: number): string {
  if (!dueIso) return 'No due date';
  const dueMs = Date.parse(dueIso);
  if (!Number.isFinite(dueMs)) return dueIso;
  const diffMin = Math.round((dueMs - nowMs) / 60_000);
  if (diffMin < 0) {
    const overdueMin = Math.abs(diffMin);
    return overdueMin < 60 ? `Overdue ${overdueMin}m` : `Overdue ${Math.round(overdueMin / 60)}h`;
  }
  if (diffMin < 60) return `Due in ${diffMin}m`;
  const hrs = Math.round(diffMin / 60);
  if (hrs <= 24) return `Due in ${hrs}h`;
  return new Date(dueMs).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function emailCanonicalId(msg: HubEmailItem): string {
  return msg.source === 'imap'
    ? `email:imap:${msg.accountId ?? ''}:${msg.id}`
    : `email:${msg.source}:${msg.id}`;
}

const isWork = (item: CommandQueueItem): boolean =>
  item.kind === 'assignment' || item.kind === 'github' || item.kind === 'task';

function matchesFilter(item: CommandQueueItem, filter: CommandQueueFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'mail') return item.kind === 'email';
  if (filter === 'mentions') return item.kind === 'slack' || item.kind === 'teams';
  return isWork(item);
}

/**
 * Builds an explainable, salience-grouped cross-suite Action Queue where unread mail floods
 * cannot bury due-today assignments, PR review requests, or direct mentions.
 */
export function buildCommandQueue(input: BuildCommandQueueInput): CommandQueueResult {
  const nowMs = input.nowMs ?? Date.now();
  const archived = input.archivedEmailIds ?? new Set<string>();
  const showHidden = input.showHidden ?? false;

  const allItems: CommandQueueItem[] = [];
  let hiddenCount = 0;

  for (const a of input.assignments) {
    const id = `assignment:${a.source}:${a.id}`;
    const fingerprint = `${a.dueAt}|${a.title}`;
    if (isItemHidden(input.hiddenMap[id], fingerprint, nowMs)) {
      hiddenCount += 1;
      if (!showHidden) continue;
    }
    const dueMs = a.dueAt ? Date.parse(a.dueAt) : Number.POSITIVE_INFINITY;
    const isDueSoon =
      Number.isFinite(dueMs) &&
      dueMs - nowMs <= DUE_SOON_WINDOW_MS &&
      dueMs - nowMs >= -OVERDUE_GRACE_MS;
    const sourceLabel = a.source === 'canvas' ? 'Canvas' : 'Classroom';
    allItems.push({
      id,
      kind: 'assignment',
      group: isDueSoon ? 'due_soon' : 'later',
      sourceLabel,
      title: a.title,
      subtitle: a.courseName,
      preview: a.dueAt
        ? `${sourceLabel} assignment · ${formatDueCountdown(a.dueAt, nowMs)}`
        : `${sourceLabel} assignment`,
      timeLabel: formatDueCountdown(a.dueAt, nowMs),
      urgent: isDueSoon,
      sortKey: Number.isFinite(dueMs) ? dueMs : Number.MAX_SAFE_INTEGER,
      fingerprint,
      assignment: a,
    });
  }

  for (const gh of input.githubItems) {
    const id = `github:${gh.id}`;
    const fingerprint = `${gh.updatedAt}|${gh.title}`;
    if (isItemHidden(input.hiddenMap[id], fingerprint, nowMs)) {
      hiddenCount += 1;
      if (!showHidden) continue;
    }
    const updatedMs = Date.parse(gh.updatedAt) || nowMs;
    const isReview = gh.kind === 'review';
    allItems.push({
      id,
      kind: 'github',
      group: isReview || gh.kind === 'assigned' ? 'waiting' : 'later',
      sourceLabel: isReview ? 'PR review' : 'GitHub',
      title: gh.number ? `#${gh.number} ${gh.title}` : gh.title,
      subtitle: gh.repo,
      preview: isReview
        ? `Pull request review requested in ${gh.repo}`
        : `Assigned issue in ${gh.repo}`,
      timeLabel: formatRelativeEmailTime(gh.updatedAt, nowMs),
      urgent: isReview,
      sortKey: (isReview ? 0 : 1_000_000_000) - updatedMs,
      fingerprint,
      github: gh,
    });
  }

  for (const m of input.slackMentions) {
    const id = `slack:${m.id}`;
    const fingerprint = `${m.timestamp}|${m.text}`;
    if (isItemHidden(input.hiddenMap[id], fingerprint, nowMs)) {
      hiddenCount += 1;
      if (!showHidden) continue;
    }
    const tsMs = Number.isFinite(Number(m.timestamp))
      ? Number(m.timestamp) * 1000
      : Date.parse(m.timestamp) || nowMs;
    allItems.push({
      id,
      kind: 'slack',
      group: 'waiting',
      sourceLabel: 'Slack',
      title: `${m.sender} in ${m.channel}`,
      subtitle: m.channel,
      preview: m.text,
      timeLabel: formatRelativeEmailTime(new Date(tsMs).toISOString(), nowMs),
      urgent: true,
      sortKey: 100_000_000 - tsMs,
      fingerprint,
      slack: m,
    });
  }

  for (const chat of input.teamsChats) {
    const id = `teams:${chat.id}`;
    const fingerprint = `${chat.updatedAt}|${chat.preview}`;
    if (isItemHidden(input.hiddenMap[id], fingerprint, nowMs)) {
      hiddenCount += 1;
      if (!showHidden) continue;
    }
    const tsMs = Date.parse(chat.updatedAt) || nowMs;
    allItems.push({
      id,
      kind: 'teams',
      group: 'waiting',
      sourceLabel: 'Teams',
      title: chat.title,
      subtitle: chat.sender || 'Microsoft Teams',
      preview: chat.preview || 'New message in Microsoft Teams',
      timeLabel: formatRelativeEmailTime(chat.updatedAt, nowMs),
      urgent: true,
      sortKey: 150_000_000 - tsMs,
      fingerprint,
      teams: chat,
    });
  }

  // The user's own tasks. Unlike an assignment, an overdue one stays until it is dealt with.
  for (const task of input.tasks ?? []) {
    if (!isOpen(task) || task.due === null) continue;
    if (task.snoozedUntil !== null && task.snoozedUntil > nowMs) continue;
    const dueMs = dueAtMs(task.due, '23:59');
    if (dueMs - nowMs > DUE_SOON_WINDOW_MS) continue;
    allItems.push({
      id: `task:${task.id}`,
      kind: 'task',
      group: 'due_soon',
      sourceLabel: 'Task',
      title: task.title,
      subtitle: task.list,
      preview: task.notes.slice(0, 220),
      timeLabel: taskDueLabel(task, nowMs)?.text ?? '',
      urgent: true,
      sortKey: dueMs,
      fingerprint: String(task.updatedAt),
      task,
    });
  }

  const emailItems: Extract<CommandQueueItem, { kind: 'email' }>[] = [];
  for (const msg of input.emails) {
    const id = emailCanonicalId(msg);
    if (archived.has(id)) continue;
    const sender = parseSender(msg.from);
    const bucket = classifyEmail(msg);
    const tsMs = Date.parse(msg.date) || 0;
    const isActionable =
      bucket === 'action' ||
      bucket === 'meetings' ||
      (bucket === 'priority' && Boolean(msg.unread));
    const sourceLabel =
      msg.source === 'outlook'
        ? 'Outlook'
        : msg.source === 'imap'
          ? (msg.accountLabel ?? 'IMAP')
          : 'Gmail';
    emailItems.push({
      id,
      kind: 'email',
      group: isActionable ? 'waiting' : 'later',
      sourceLabel,
      bucketLabel: bucket,
      title: msg.subject || '(No subject)',
      subtitle: sender.name,
      preview: msg.snippet,
      timeLabel: formatRelativeEmailTime(msg.date, nowMs),
      unread: Boolean(msg.unread),
      sortKey: (bucket === 'action' ? 200_000_000 : 300_000_000) - tsMs,
      fingerprint: `${msg.date}|${msg.subject}`,
      email: msg,
    });
  }

  const combined = [...allItems, ...emailItems];
  const counts = {
    all: combined.length,
    mail: emailItems.length,
    mentions: combined.filter((i) => i.kind === 'slack' || i.kind === 'teams').length,
    work: combined.filter(isWork).length,
  };

  const filtered = combined.filter((item) => matchesFilter(item, input.filter));

  const dueSoon = filtered
    .filter((i) => i.group === 'due_soon')
    .sort((a, b) => a.sortKey - b.sortKey);

  const waitingRaw = filtered
    .filter((i) => i.group === 'waiting')
    .sort((a, b) => a.sortKey - b.sortKey);

  // When viewing 'all', cap waiting emails so an inbox flood doesn't drown PRs/mentions/deadlines.
  let overflowMailCount = 0;
  let waiting: CommandQueueItem[] = waitingRaw;
  if (input.filter === 'all') {
    const nonMail = waitingRaw.filter((i) => i.kind !== 'email');
    const mail = waitingRaw.filter((i) => i.kind === 'email');
    const keptMail = mail.slice(0, MAX_WAITING_EMAILS);
    overflowMailCount += Math.max(0, mail.length - keptMail.length);
    waiting = [...nonMail, ...keptMail];
  }

  const laterRaw = filtered
    .filter((i) => i.group === 'later')
    .sort((a, b) => a.sortKey - b.sortKey);
  const laterCap = input.filter === 'mail' ? 14 : MAX_LATER_ITEMS;
  const later = laterRaw.slice(0, laterCap);
  overflowMailCount += laterRaw.slice(laterCap).filter((i) => i.kind === 'email').length;

  const groups: CommandQueueGroup[] = [];
  if (dueSoon.length > 0) {
    groups.push({ id: 'due_soon', label: GROUP_LABELS.due_soon, items: dueSoon });
  }
  if (waiting.length > 0) {
    groups.push({ id: 'waiting', label: GROUP_LABELS.waiting, items: waiting });
  }
  if (later.length > 0) {
    groups.push({ id: 'later', label: GROUP_LABELS.later, items: later });
  }

  const totalVisible = groups.reduce((acc, g) => acc + g.items.length, 0);
  return { groups, totalVisible, overflowMailCount, hiddenCount, counts };
}

/* ── Chronological Today Agenda with Honest Open-Gap Rows ───────────────── */

export type TodayAgendaRow =
  | {
      readonly kind: 'event';
      readonly id: string;
      readonly event: HubCalendarEvent;
      readonly startMs: number;
      readonly endMs: number;
      readonly timeLabel: string;
      readonly durationLabel: string;
      readonly isLive: boolean;
      readonly isPast: boolean;
    }
  | {
      readonly kind: 'task';
      readonly id: string;
      readonly task: TaskRecord;
      readonly startMs: number;
      readonly timeLabel: string;
    }
  | {
      readonly kind: 'now';
      readonly id: 'now-line';
      readonly nowMs: number;
      readonly timeLabel: string;
    }
  | {
      readonly kind: 'gap';
      readonly id: string;
      readonly startMs: number;
      readonly endMs: number;
      readonly durationMin: number;
      readonly durationLabel: string;
      readonly rangeLabel: string;
    };

export interface TodayAgendaResult {
  readonly allDayEvents: readonly HubCalendarEvent[];
  readonly rows: readonly TodayAgendaRow[];
  readonly eventCount: number;
  readonly isToday: boolean;
}

function formatShortTime(ms: number): string {
  return new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

export function formatDurationCompact(minutes: number): string {
  const clean = Math.max(1, Math.round(minutes));
  if (clean < 60) return `${clean}m`;
  const hrs = Math.floor(clean / 60);
  const rem = clean % 60;
  return rem > 0 ? `${hrs}h ${rem}m` : `${hrs}h`;
}

function isDeclinedOrCancelled(ev: HubCalendarEvent): boolean {
  const status = ev.status?.toLowerCase();
  if (status === 'cancelled' || status === 'declined') return true;
  if (ev.attendees?.some((a) => a.self && a.status.toLowerCase() === 'declined')) return true;
  return false;
}

/**
 * Builds a chronological agenda for `selectedDay`, excluding declined/cancelled events,
 * separating all-day banners from timed blocks, inserting a live "Now" indicator on today,
 * and surfacing honest open-gap rows (>= 45 min) between merged busy intervals.
 */
export function buildTodayAgenda(input: {
  readonly events: readonly HubCalendarEvent[];
  /** Tasks with a time show at that time. They take no time up, so they never close a gap. */
  readonly tasks?: readonly TaskRecord[];
  readonly selectedDay: Date;
  readonly nowMs?: number;
  readonly dayStartHour?: number;
  readonly dayEndHour?: number;
}): TodayAgendaResult {
  const nowMs = input.nowMs ?? Date.now();
  const dayStart = startOfLocalDay(input.selectedDay);
  const isToday = isSameLocalDay(dayStart, new Date(nowMs));
  const dayStartHour = input.dayStartHour ?? 8;
  const dayEndHour = input.dayEndHour ?? 18;

  const allDayEvents: HubCalendarEvent[] = [];
  const timed: Array<{ event: HubCalendarEvent; startMs: number; endMs: number }> = [];

  for (const ev of input.events) {
    if (isDeclinedOrCancelled(ev)) continue;
    const bounds = parseEventBounds(ev);
    if (!bounds || !isSameLocalDay(bounds.startDate, dayStart)) continue;
    if (ev.allDay) {
      allDayEvents.push(ev);
      continue;
    }
    const startMs = bounds.startDate.getTime();
    const endMs = Math.max(bounds.endDate.getTime(), startMs + 15 * 60_000);
    timed.push({ event: ev, startMs, endMs });
  }

  timed.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);

  // Merge busy ranges so overlapping events never produce bogus gaps.
  const mergedBusy: Array<{ startMs: number; endMs: number }> = [];
  for (const item of timed) {
    const last = mergedBusy[mergedBusy.length - 1];
    if (last && item.startMs <= last.endMs) {
      last.endMs = Math.max(last.endMs, item.endMs);
    } else {
      mergedBusy.push({ startMs: item.startMs, endMs: item.endMs });
    }
  }

  // Compute open gaps within the daytime window (clamped forward to `now` when viewing today).
  const windowStart = new Date(
    dayStart.getFullYear(),
    dayStart.getMonth(),
    dayStart.getDate(),
    dayStartHour,
    0,
    0,
    0,
  ).getTime();
  const windowEnd = new Date(
    dayStart.getFullYear(),
    dayStart.getMonth(),
    dayStart.getDate(),
    dayEndHour,
    0,
    0,
    0,
  ).getTime();

  // Round up to next 15-minute boundary when clamping today's first open gap.
  const roundedNow = Math.ceil(nowMs / (15 * 60_000)) * (15 * 60_000);
  const gapFloor = isToday ? Math.max(windowStart, roundedNow) : windowStart;

  const gaps: Array<Extract<TodayAgendaRow, { kind: 'gap' }>> = [];
  if (gapFloor < windowEnd) {
    let cursor = gapFloor;
    for (const busy of mergedBusy) {
      if (busy.endMs <= cursor) continue;
      if (busy.startMs >= windowEnd) break;
      const gapEnd = Math.min(busy.startMs, windowEnd);
      const durationMin = Math.floor((gapEnd - cursor) / 60_000);
      if (durationMin >= MIN_OPEN_GAP_MIN) {
        gaps.push({
          kind: 'gap',
          id: `gap-${cursor}-${gapEnd}`,
          startMs: cursor,
          endMs: gapEnd,
          durationMin,
          durationLabel: formatDurationCompact(durationMin),
          rangeLabel: `${formatShortTime(cursor)} – ${formatShortTime(gapEnd)}`,
        });
      }
      cursor = Math.max(cursor, busy.endMs);
    }
    if (windowEnd - cursor >= MIN_OPEN_GAP_MIN * 60_000) {
      const durationMin = Math.floor((windowEnd - cursor) / 60_000);
      gaps.push({
        kind: 'gap',
        id: `gap-${cursor}-${windowEnd}`,
        startMs: cursor,
        endMs: windowEnd,
        durationMin,
        durationLabel: formatDurationCompact(durationMin),
        rangeLabel: `${formatShortTime(cursor)} – ${formatShortTime(windowEnd)}`,
      });
    }
  }

  const dayKey = toLocalDate(dayStart);
  const taskRows = (input.tasks ?? []).flatMap((task) => {
    if (!isOpen(task) || task.due === null || task.due.time === null) return [];
    if (task.due.date !== dayKey) return [];
    const startMs = dueAtMs(task.due, task.due.time);
    return [
      {
        kind: 'task' as const,
        id: `task:${task.id}`,
        task,
        startMs,
        timeLabel: formatShortTime(startMs),
      },
    ];
  });

  // Interleave events, tasks, gaps, and (if today) the live "Now" marker chronologically.
  const order = { event: 0, task: 1, gap: 2 } as const;
  const timedRows: Array<Exclude<TodayAgendaRow, { kind: 'now' }>> = [
    ...timed.map(({ event, startMs, endMs }) => {
      const durationMin = Math.max(15, Math.round((endMs - startMs) / 60_000));
      return {
        kind: 'event' as const,
        id: `${event.source}:${event.id}:${event.start}`,
        event,
        startMs,
        endMs,
        timeLabel: formatShortTime(startMs),
        durationLabel: formatDurationCompact(durationMin),
        isLive: nowMs >= startMs && nowMs < endMs,
        isPast: isToday && endMs <= nowMs,
      };
    }),
    ...taskRows,
    ...gaps,
  ].sort((a, b) => a.startMs - b.startMs || order[a.kind] - order[b.kind]);

  const rows: TodayAgendaRow[] = [];
  let nowInserted = !isToday;
  for (const row of timedRows) {
    if (!nowInserted && row.startMs >= nowMs) {
      rows.push({ kind: 'now', id: 'now-line', nowMs, timeLabel: formatShortTime(nowMs) });
      nowInserted = true;
    }
    rows.push(row);
  }
  if (!nowInserted && timedRows.length > 0) {
    rows.push({ kind: 'now', id: 'now-line', nowMs, timeLabel: formatShortTime(nowMs) });
  }

  return {
    allDayEvents,
    rows,
    eventCount: allDayEvents.length + timed.length,
    isToday,
  };
}

/* ── Lean Hub Top-Bar App Launcher Model ────────────────────────────────── */

const QUICK_MEETING_IDS: ReadonlySet<string> = new Set(['zoom', 'gmeet', 'teams']);

export interface AppLauncherModel {
  readonly quickMeetings: readonly HubAppShortcut[];
  readonly pinnedApps: readonly HubAppShortcut[];
  readonly customPortals: readonly CustomScenarioService[];
  readonly otherScenarioMatches: number;
}

/**
 * Keeps the top-bar App Launcher popover crisp: quick meeting links + up to 8 scenario-pinned
 * apps (or live search matches) + an explicit count of matches outside the active scenario so
 * nothing ever looks deleted.
 */
export function buildAppLauncherModel(input: {
  readonly activeScenarios: readonly ScenarioId[];
  readonly customServices: readonly CustomScenarioService[];
  readonly query: string;
  readonly includeAllScenarios: boolean;
}): AppLauncherModel {
  const q = input.query.trim().toLowerCase();
  const scoped = input.includeAllScenarios
    ? HUB_APP_SHORTCUTS
    : filterHubShortcuts(input.activeScenarios);

  const quickMeetings = scoped.filter((s) => QUICK_MEETING_IDS.has(s.id));

  if (!q) {
    const pinnedApps = scoped.filter((s) => !QUICK_MEETING_IDS.has(s.id)).slice(0, 8);
    return {
      quickMeetings,
      pinnedApps,
      customPortals: input.customServices.slice(0, 4),
      otherScenarioMatches: 0,
    };
  }

  const matchesShortcut = (s: HubAppShortcut): boolean =>
    s.name.toLowerCase().includes(q) ||
    s.subtitle.toLowerCase().includes(q) ||
    s.category.toLowerCase().includes(q);

  const scopedMatches = scoped.filter(matchesShortcut);
  const allMatches = HUB_APP_SHORTCUTS.filter(matchesShortcut);
  const otherScenarioMatches = input.includeAllScenarios
    ? 0
    : Math.max(0, allMatches.length - scopedMatches.length);

  const customPortals = input.customServices.filter(
    (p) => p.name.toLowerCase().includes(q) || p.scenarioHint.toLowerCase().includes(q),
  );

  return {
    quickMeetings: [],
    pinnedApps: scopedMatches.slice(0, 10),
    customPortals,
    otherScenarioMatches,
  };
}
