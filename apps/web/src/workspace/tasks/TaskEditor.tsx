import { type FormEvent, type JSX, useEffect, useId, useRef, useState } from 'react';
import { reminderAtMs } from '../../content-host/task-dates';
import { isLocalDate, TASK_LIMITS } from '../../content-host/task-guards';
import type { TaskDue, TaskPriority, TaskRecord, TaskRepeat } from '../../content-host/task-types';
import { pageLabel } from '../notebook/notebookModel';
import { useBacklinks } from '../notebook/useBacklinks';
import { parseTags } from '../state/tagText';
import { Icon } from '../ui/Icon';
import { DraftInput } from './DraftInput';
import { alertPermission, requestAlertPermission } from './notificationPermission';
import type { TaskActions } from './taskActions';
import { DEFAULT_LIST, isOpen, newTask } from './taskModel';

export interface TaskEditorProps {
  readonly scope: string;
  readonly task: TaskRecord;
  readonly tasks: readonly TaskRecord[];
  readonly actions: TaskActions;
  readonly onOpen: (id: string) => void;
  /** Show a Notebook page. */
  readonly onOpenPage: (id: string) => void;
  readonly onClose: () => void;
}

const NO_REMINDER = 'none';
const REMINDERS: readonly (readonly [number, string])[] = [
  [0, 'When it is due'],
  [10, '10 minutes before'],
  [60, '1 hour before'],
  [1440, '1 day before'],
];
const REPEATS: readonly (readonly [TaskRepeat, string])[] = [
  ['none', 'Does not repeat'],
  ['daily', 'Every day'],
  ['weekday', 'Every weekday'],
  ['weekly', 'Every week'],
  ['monthly', 'Every month'],
];
const PRIORITIES: readonly (readonly [TaskPriority, string])[] = [
  ['high', 'High'],
  ['normal', 'Normal'],
  ['low', 'Low'],
];

function Choice<T extends string>({
  label,
  value,
  options,
  disabled = false,
  hint,
  onChange,
}: {
  readonly label: string;
  readonly value: T;
  readonly options: readonly (readonly [T, string])[];
  readonly disabled?: boolean;
  readonly hint?: string | undefined;
  readonly onChange: (value: T) => void;
}): JSX.Element {
  const id = useId();
  return (
    <div className="df-tasks__field">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        className="df-tasks__input"
        value={value}
        disabled={disabled}
        {...(hint ? { 'aria-describedby': `${id}-hint` } : {})}
        onChange={(e) => onChange(e.target.value as T)}
      >
        {options.map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
      {hint ? (
        <p id={`${id}-hint`} className="df-tasks__hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

const sameDue = (a: TaskDue | null, b: TaskDue | null): boolean =>
  a?.date === b?.date && a?.time === b?.time;

/**
 * The due date and time are saved as one value but edited in two fields. Saving takes a moment, so an
 * edit builds on what the user chose last rather than on `due`, which may not have caught up yet:
 * otherwise a time set straight after a date would put the old date back.
 */
const useLatestDue = (
  due: TaskDue | null,
  save: (due: TaskDue | null) => Promise<boolean>,
): { readonly get: () => TaskDue | null; readonly set: (next: TaskDue | null) => void } => {
  const chosen = useRef<{ readonly due: TaskDue | null; readonly saved: boolean } | null>(null);
  useEffect(() => {
    // Caught up, or changed elsewhere since: what is stored counts again.
    if (chosen.current?.saved || (chosen.current && sameDue(chosen.current.due, due))) {
      chosen.current = null;
    }
  }, [due]);
  return {
    get: () => (chosen.current === null ? due : chosen.current.due),
    set: (next) => {
      const mine = { due: next, saved: false };
      chosen.current = mine;
      void save(next).then((saved) => {
        if (chosen.current === mine) chosen.current = saved ? { ...mine, saved } : null;
      });
    },
  };
};

/** Edits save as you go; there is no Save button to forget. */
export function TaskEditor({
  scope,
  task,
  tasks,
  actions,
  onOpen,
  onOpenPage,
  onClose,
}: TaskEditorProps): JSX.Element {
  const [permission, setPermission] = useState(alertPermission);
  const [subtask, setSubtask] = useState('');
  const subtaskInput = useRef<HTMLInputElement | null>(null);
  const { id, due } = task;
  const save = (patch: Parameters<TaskActions['patch']>[1]): null => {
    void actions.patch(id, patch);
    return null;
  };

  const latestDue = useLatestDue(due, (next) =>
    actions.patch(
      id,
      next === null ? { due: null, remindBeforeMin: null, repeat: 'none' } : { due: next },
    ),
  );
  const saveDate = (date: string): string | null => {
    if (date !== '' && !isLocalDate(date)) return 'Enter a full date';
    latestDue.set(date === '' ? null : { date, time: latestDue.get()?.time ?? null });
    return null;
  };
  const saveTime = (time: string): null => {
    const current = latestDue.get();
    if (current !== null) latestDue.set({ date: current.date, time: time === '' ? null : time });
    return null;
  };
  const saveTags = (text: string): string | null => {
    const tags = parseTags(text);
    if (typeof tags === 'string') return tags;
    return save({ tags });
  };
  const saveReminder = (choice: string): void => {
    if (choice === NO_REMINDER) {
      save({ remindBeforeMin: null, snoozedUntil: null });
      return;
    }
    save({ remindBeforeMin: Number(choice), snoozedUntil: null });
    void requestAlertPermission().then(setPermission);
  };

  const reminder = task.remindBeforeMin;
  const fireAt = reminderAtMs(task);
  const reminders: (readonly [string, string])[] = [
    [NO_REMINDER, 'No reminder'],
    ...REMINDERS.map(([min, text]) => [String(min), text] as const),
  ];
  if (reminder !== null && !REMINDERS.some(([min]) => min === reminder)) {
    reminders.push([String(reminder), `${reminder} minutes before`]);
  }
  const reminderHint =
    due === null
      ? 'Set a due date first'
      : task.snoozedUntil !== null && task.snoozedUntil > Date.now()
        ? `Snoozed until ${new Date(task.snoozedUntil).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`
        : fireAt !== null && fireAt <= task.updatedAt
          ? 'That time has already passed, so this reminder will not show'
          : reminder !== null && permission !== 'granted'
            ? 'Browser notifications are off. Reminders still show inside DayFlow while it is open.'
            : due.time === null && reminder !== null
              ? 'Tasks without a time count from 9:00 AM'
              : undefined;

  const onPages = useBacklinks(scope, 'task', id);
  const subtasks = tasks.filter((t) => t.parentId === id && t.deletedAt === null);
  const addSubtask = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const title = subtask.trim();
    if (title === '') return;
    // The Add button disables once the field empties, which would drop keyboard focus to the page.
    subtaskInput.current?.focus();
    const child = newTask(
      { title, parentId: id, list: task.list },
      subtasks,
      crypto.randomUUID(),
      Date.now(),
    );
    if (await actions.perform({ op: 'create', task: child })) setSubtask('');
  };

  return (
    <aside className="df-bento-card df-tasks__editor" aria-label="Task details">
      <div className="df-tasks__editor-head">
        <h2 className="df-bento-title">Task details</h2>
        <button
          type="button"
          className="df-ws-icon-btn"
          aria-label="Close details"
          onClick={onClose}
        >
          <Icon name="x" size={16} />
        </button>
      </div>

      <DraftInput
        label="Title"
        value={task.title}
        saveOn="idle"
        maxLength={TASK_LIMITS.title}
        autoFocus
        onCommit={(title) => (title.trim() === '' ? 'A task needs a title' : save({ title }))}
      />
      <div className="df-tasks__pair">
        <DraftInput
          label="Due date"
          type="date"
          value={due?.date ?? ''}
          saveOn="change"
          onCommit={saveDate}
        />
        {due !== null ? (
          <DraftInput
            label="Time"
            type="time"
            value={due.time ?? ''}
            saveOn="change"
            onCommit={saveTime}
          />
        ) : null}
      </div>
      <div className="df-tasks__pair">
        <Choice
          label="Reminder"
          value={reminder === null ? NO_REMINDER : String(reminder)}
          options={reminders}
          disabled={due === null}
          hint={reminderHint}
          onChange={saveReminder}
        />
        <Choice
          label="Repeat"
          value={task.repeat}
          options={REPEATS}
          disabled={due === null}
          onChange={(repeat) => save({ repeat })}
        />
      </div>
      <div className="df-tasks__pair">
        <Choice
          label="Priority"
          value={task.priority}
          options={PRIORITIES}
          onChange={(priority) => save({ priority })}
        />
        <DraftInput
          label="List"
          value={task.list}
          saveOn="blur"
          maxLength={TASK_LIMITS.list}
          suggestions={[...new Set(tasks.map((t) => t.list))]}
          onCommit={(list) => save({ list: list.trim() || DEFAULT_LIST })}
        />
      </div>
      <DraftInput
        label="Tags, separated by commas"
        value={task.tags.join(', ')}
        saveOn="blur"
        onCommit={saveTags}
      />
      <DraftInput
        label="Notes"
        type="textarea"
        value={task.notes}
        saveOn="idle"
        maxLength={TASK_LIMITS.notes}
        onCommit={(notes) => save({ notes })}
      />

      {task.parentId === null ? (
        <section className="df-tasks__subtasks" aria-label="Subtasks">
          <h3>Subtasks</h3>
          {subtasks.length > 0 ? (
            <ul>
              {subtasks.map((t) => (
                <li key={t.id}>
                  <button type="button" className="df-tasks__link" onClick={() => onOpen(t.id)}>
                    {t.title}
                  </button>
                  <span className="df-tasks__hint">{isOpen(t) ? 'Open' : 'Done'}</span>
                </li>
              ))}
            </ul>
          ) : null}
          <form className="df-tasks__subtask-form" onSubmit={(e) => void addSubtask(e)}>
            <input
              ref={subtaskInput}
              className="df-tasks__input"
              aria-label="New subtask"
              placeholder="Add a subtask"
              maxLength={TASK_LIMITS.title}
              value={subtask}
              onChange={(e) => setSubtask(e.target.value)}
            />
            <button type="submit" className="df-bento-pill-btn" disabled={subtask.trim() === ''}>
              Add
            </button>
          </form>
        </section>
      ) : null}

      {onPages.length > 0 ? (
        <section className="df-tasks__subtasks" aria-label="On pages">
          <h3>On pages</h3>
          <ul>
            {onPages.map((page) => (
              <li key={page.id}>
                <button
                  type="button"
                  className="df-tasks__link"
                  onClick={() => onOpenPage(page.id)}
                >
                  {pageLabel(page)}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <button
        type="button"
        className="df-bento-pill-btn df-tasks__delete"
        onClick={() => {
          void actions.remove(task).then((ok) => {
            if (ok) onClose();
          });
        }}
      >
        <Icon name="trash-2" size={14} />
        <span>Delete task</span>
      </button>
    </aside>
  );
}
