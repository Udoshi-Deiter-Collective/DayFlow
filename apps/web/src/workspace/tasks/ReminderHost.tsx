import { type JSX, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { contentClient } from '../../content-host/content-client';
import { reminderAtMs } from '../../content-host/task-dates';
import type { TaskRecord } from '../../content-host/task-types';
import { MaskedText } from '../privacy/MaskedText';
import { Icon } from '../ui/Icon';
import { alertPermission } from './notificationPermission';
import {
  type AlertKind,
  createReminderLoop,
  notificationText,
  type ReminderAlert,
  type ReminderItem,
  type ReminderLoop,
} from './reminders';
import { createTaskActions } from './taskActions';
import { focusTask } from './taskFocus';
import { isOpen, SNOOZES, taskDueLabel } from './taskModel';
import { tasksStoreFor, useTasks } from './tasksStore';
import './reminders.css';

export interface ReminderHostProps {
  readonly scope: string;
  readonly masked: boolean;
  /** Bring the Hub on screen; the task itself is requested through `focusTask`. */
  readonly onOpenHub: () => void;
}

interface Shown extends ReminderItem {
  readonly kind: AlertKind;
}

const IDLE_FALLBACK_MS = 2_000;
/** A hidden tab lets a visible one claim first, so the alert appears where the user is looking. */
const HIDDEN_TAB_DELAY_MS = 2_000;
const MAX_LISTED = 5;
const TAB_ID = crypto.randomUUID();

/** Mounted once for the whole workspace, so reminders reach every page and not only the Hub. */
export function ReminderHost(props: ReminderHostProps): JSX.Element | null {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    const start = (): void => setIdle(true);
    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(start, { timeout: IDLE_FALLBACK_MS });
      return () => cancelIdleCallback(id);
    }
    const id = setTimeout(start, IDLE_FALLBACK_MS);
    return () => clearTimeout(id);
  }, []);
  return idle ? <Reminders key={props.scope} {...props} /> : null;
}

const claim = async (scope: string, taskId: string, fireAt: number): Promise<boolean> => {
  if (document.hidden) await new Promise((resolve) => setTimeout(resolve, HIDDEN_TAB_DELAY_MS));
  return contentClient().request<boolean>('reminder-claim', {
    // The same id on every retry, so a claim whose answer was lost is granted again, not refused.
    opId: `${TAB_ID}:${taskId}:${fireAt}`,
    scope,
    taskId,
    fireAt,
  });
};

const notify = (title: string, tag: string, onClick: () => void): void => {
  if (alertPermission() !== 'granted' || document.hasFocus()) return;
  try {
    const n = new Notification(title, { tag });
    n.onclick = () => {
      window.focus();
      onClick();
      n.close();
    };
  } catch {
    // Some mobile browsers only allow notifications from a service worker. The in-app alert shows.
  }
};

function Reminders({ scope, masked, onOpenHub }: ReminderHostProps): JSX.Element {
  const { status, tasks } = useTasks(scope);
  const actions = useMemo(() => createTaskActions(tasksStoreFor(scope)), [scope]);
  const [shown, setShown] = useState<readonly Shown[]>([]);
  const loop = useRef<ReminderLoop | null>(null);

  const open = useCallback(
    (id: string): void => {
      onOpenHub();
      focusTask(id);
    },
    [onOpenHub],
  );
  const onAlert = ({ kind, items }: ReminderAlert): void => {
    setShown((prev) => [...prev, ...items.map((item) => ({ ...item, kind }))]);
    const about = tasks.filter((t) => items.some((i) => i.taskId === t.id));
    const [first] = items;
    if (first === undefined || about.length === 0) return;
    notify(notificationText(kind, about, masked), `${first.taskId}@${first.fireAt}`, () => {
      if (items.length === 1) open(first.taskId);
    });
  };
  const latestAlert = useRef(onAlert);
  latestAlert.current = onAlert;

  useEffect(() => {
    const created = createReminderLoop({
      now: () => Date.now(),
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
      claim: (taskId, fireAt) => claim(scope, taskId, fireAt),
      alert: (a) => latestAlert.current(a),
    });
    loop.current = created;
    const onVisible = (): void => {
      if (!document.hidden) created.check();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      created.dispose();
    };
  }, [scope]);

  useEffect(() => {
    if (status === 'ready') loop.current?.update(tasks);
  }, [status, tasks]);

  // An alert lasts while its reminder does: completing, snoozing or moving the task anywhere, in
  // this tab or another, clears it.
  const current = shown.flatMap((item) => {
    const task = tasks.find((t) => t.id === item.taskId);
    return task !== undefined && isOpen(task) && reminderAtMs(task) === item.fireAt
      ? [{ ...item, task }]
      : [];
  });
  const due = current.filter((i) => i.kind === 'due');
  const missed = current.filter((i) => i.kind === 'missed');
  const dismiss = (gone: (item: Shown) => boolean): void =>
    setShown((prev) => prev.filter((item) => !gone(item)));

  const title = (task: TaskRecord): JSX.Element => <MaskedText text={task.title} masked={masked} />;

  return (
    <section className="df-reminders" aria-label="Reminders" aria-live="assertive">
      {due.map(({ task, fireAt }) => (
        <article key={`${task.id}@${fireAt}`} className="df-reminder">
          <div className="df-reminder__head">
            <Icon name="bell" size={16} />
            <div>
              <strong>{title(task)}</strong>
              {/* As of when it fired: a task is not "overdue" the moment its reminder appears. */}
              <span>{taskDueLabel(task, fireAt)?.text ?? 'Reminder'}</span>
            </div>
            <button
              type="button"
              className="df-ws-icon-btn"
              aria-label="Dismiss reminder"
              onClick={() => dismiss((i) => i.taskId === task.id && i.fireAt === fireAt)}
            >
              <Icon name="x" size={14} />
            </button>
          </div>
          <div className="df-reminder__actions">
            <button
              type="button"
              className="df-bento-cta"
              onClick={() => void actions.complete(task)}
            >
              Complete
            </button>
            {SNOOZES.slice(0, 2).map(({ label, until }) => (
              <button
                key={label}
                type="button"
                className="df-bento-pill-btn"
                onClick={() => void actions.snooze(task, until(Date.now()))}
              >
                {label}
              </button>
            ))}
            <button type="button" className="df-bento-pill-btn" onClick={() => open(task.id)}>
              Open
            </button>
          </div>
        </article>
      ))}
      {missed.length > 0 ? (
        <article className="df-reminder">
          <div className="df-reminder__head">
            <Icon name="bell" size={16} />
            <div>
              <strong>
                {notificationText(
                  'missed',
                  missed.map((i) => i.task),
                  masked,
                )}
              </strong>
            </div>
            <button
              type="button"
              className="df-ws-icon-btn"
              aria-label="Dismiss missed reminders"
              onClick={() => dismiss((i) => i.kind === 'missed')}
            >
              <Icon name="x" size={14} />
            </button>
          </div>
          <ul className="df-reminder__list">
            {missed.slice(0, MAX_LISTED).map(({ task }) => (
              <li key={task.id}>
                <button type="button" onClick={() => open(task.id)}>
                  {title(task)}
                </button>
              </li>
            ))}
          </ul>
          {missed.length > MAX_LISTED ? (
            <p>And {missed.length - MAX_LISTED} more in Tasks.</p>
          ) : null}
        </article>
      ) : null}
    </section>
  );
}
