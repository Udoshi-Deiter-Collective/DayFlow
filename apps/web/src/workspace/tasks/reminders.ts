/**
 * Decides when reminders fire. Pure apart from the injected clock, timer and claim, and unaware of
 * how an alert looks. The claim is a database write, so of all open tabs exactly one alerts.
 */

import { reminderAtMs } from '../../content-host/task-dates';
import type { TaskRecord } from '../../content-host/task-types';
import { isOpen } from './taskModel';

/** Later than this and the user was away: it goes in the summary, not in an alert of its own. */
const MISSED_AFTER_MS = 5 * 60_000;
/** Browsers fire at once when setTimeout is given more than about 24.8 days. */
const MAX_WAIT_MS = 24 * 3_600_000;
const RETRY_MS = 15_000;

export type AlertKind = 'due' | 'missed';

export interface ReminderItem {
  readonly taskId: string;
  readonly fireAt: number;
}

export interface ReminderAlert {
  readonly kind: AlertKind;
  readonly items: readonly ReminderItem[];
}

export interface ReminderDeps {
  readonly now: () => number;
  readonly setTimer: (fn: () => void, ms: number) => unknown;
  readonly clearTimer: (handle: unknown) => void;
  /** True for the one caller that may show this reminder. Rejects when there was no answer. */
  readonly claim: (taskId: string, fireAt: number) => Promise<boolean>;
  readonly alert: (alert: ReminderAlert) => void;
}

export interface ReminderLoop {
  update(tasks: readonly TaskRecord[]): void;
  /** Call when the tab becomes visible: browsers throttle timers in background tabs. */
  check(): void;
  dispose(): void;
}

const keyOf = (item: ReminderItem): string => `${item.taskId}@${item.fireAt}`;

const pendingItems = (tasks: readonly TaskRecord[]): readonly ReminderItem[] =>
  tasks.flatMap((task) => {
    const fireAt = reminderAtMs(task);
    // A reminder whose time had passed when the task was last changed has nothing left to announce.
    if (fireAt === null || !isOpen(task) || fireAt <= task.updatedAt) return [];
    return [{ taskId: task.id, fireAt }];
  });

export const createReminderLoop = (deps: ReminderDeps): ReminderLoop => {
  /** Reminders this tab has claimed, lost to another tab, or is asking for now. */
  const handled = new Set<string>();
  let items: readonly ReminderItem[] = [];
  let timer: unknown = null;
  let disposed = false;

  const arm = (ms: number): void => {
    if (timer !== null) deps.clearTimer(timer);
    timer = deps.setTimer(
      () => {
        timer = null;
        check();
      },
      Math.min(ms, MAX_WAIT_MS),
    );
  };

  const claimAll = async (due: readonly ReminderItem[], now: number): Promise<void> => {
    const granted = await Promise.all(
      due.map(async (item) => {
        try {
          return await deps.claim(item.taskId, item.fireAt);
        } catch {
          handled.delete(keyOf(item));
          return false;
        }
      }),
    );
    if (disposed) return;
    const mine = due.filter((_, i) => granted[i]);
    const isMissed = (item: ReminderItem): boolean => now - item.fireAt > MISSED_AFTER_MS;
    const groups: readonly ReminderAlert[] = [
      { kind: 'due', items: mine.filter((i) => !isMissed(i)) },
      { kind: 'missed', items: mine.filter(isMissed) },
    ];
    for (const group of groups) if (group.items.length > 0) deps.alert(group);
    if (due.some((item) => !handled.has(keyOf(item)))) arm(RETRY_MS);
  };

  const check = (): void => {
    if (disposed) return;
    const now = deps.now();
    const waiting = items.filter((item) => !handled.has(keyOf(item)));
    const due = waiting.filter((item) => item.fireAt <= now);
    const next = waiting.find((item) => item.fireAt > now);
    if (next !== undefined) arm(next.fireAt - now);
    if (due.length === 0) return;
    for (const item of due) handled.add(keyOf(item));
    void claimAll(due, now);
  };

  return {
    update: (tasks) => {
      items = [...pendingItems(tasks)].sort((a, b) => a.fireAt - b.fireAt);
      check();
    },
    check,
    dispose: () => {
      disposed = true;
      if (timer !== null) deps.clearTimer(timer);
      timer = null;
    },
  };
};

/** What the browser notification says. It can stay on a lock screen, so privacy mode names nothing. */
export const notificationText = (
  kind: AlertKind,
  tasks: readonly Pick<TaskRecord, 'title'>[],
  masked: boolean,
): string => {
  const [first] = tasks;
  const many = tasks.length !== 1;
  if (kind === 'missed') {
    return `${tasks.length} ${many ? 'reminders' : 'reminder'} came up while you were away`;
  }
  if (many) return `${tasks.length} reminders are due`;
  return masked || first === undefined ? 'A reminder is due' : first.title;
};
