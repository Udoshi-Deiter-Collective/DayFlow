import { type FormEvent, type JSX, useId, useRef, useState } from 'react';
import { TASK_LIMITS } from '../../content-host/task-guards';
import type { TaskRecord } from '../../content-host/task-types';
import { Icon } from '../ui/Icon';
import { parseQuickAdd, type QuickAddResult } from './quickAdd';
import { newTask, taskDueLabel } from './taskModel';

export interface QuickAddFormProps {
  readonly tasks: readonly TaskRecord[];
  readonly nowMs: number;
  /** Used when the text names no date, so a task added in Today stays in Today. */
  readonly defaultDate: string | null;
  /** Rejects when the task was not saved. The same `opId` is reused for a retry. */
  readonly onAdd: (task: TaskRecord, opId: string) => Promise<void>;
}

const REPEAT_WORDS = {
  none: '',
  daily: 'every day',
  weekday: 'every weekday',
  weekly: 'every week',
  monthly: 'every month',
} as const;

const describe = (r: QuickAddResult, nowMs: number): string =>
  [
    taskDueLabel(r, nowMs)?.text ?? '',
    REPEAT_WORDS[r.repeat],
    r.priority === 'normal' ? '' : `${r.priority} priority`,
    ...r.tags.map((t) => `#${t}`),
  ]
    .filter((s) => s !== '')
    .join(' · ');

export function QuickAddForm({ tasks, nowMs, defaultDate, onAdd }: QuickAddFormProps): JSX.Element {
  const id = useId();
  const [text, setText] = useState('');
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const input = useRef<HTMLInputElement | null>(null);
  /** The attempt a failed save left behind; pressing Retry sends exactly this one again. */
  const attempt = useRef<{ text: string; task: TaskRecord; opId: string } | null>(null);

  const parse = (now: Date): QuickAddResult => {
    const parsed = parseQuickAdd(text, now);
    if (parsed.due !== null || defaultDate === null) return parsed;
    return { ...parsed, due: { date: defaultDate, time: null } };
  };
  const preview = text.trim() === '' ? null : parse(new Date(nowMs));

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (saving || text.trim() === '') return;
    // The button disables while saving, which would drop keyboard focus to the page.
    input.current?.focus();
    if (attempt.current?.text !== text) {
      const now = new Date();
      const task = newTask(parse(now), tasks, crypto.randomUUID(), now.getTime());
      attempt.current = { text, task, opId: crypto.randomUUID() };
    }
    const { task, opId } = attempt.current;
    setSaving(true);
    try {
      await onAdd(task, opId);
      attempt.current = null;
      setText('');
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="df-tasks__quick-add" onSubmit={(e) => void submit(e)}>
      <div className="df-tasks__quick-row">
        <input
          ref={input}
          className="df-tasks__input"
          aria-label="Add a task"
          aria-describedby={`${id}-help`}
          placeholder="Call the lab friday 3pm !high #work"
          maxLength={TASK_LIMITS.title}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit" className="df-bento-cta" disabled={saving || text.trim() === ''}>
          <Icon name="plus" size={14} />
          <span>{failed ? 'Retry' : 'Add task'}</span>
        </button>
      </div>
      <p id={`${id}-help`} className="df-tasks__hint">
        {preview === null ? (
          'Type a date, “every week”, !high or #tag and it will be picked up.'
        ) : (
          <>
            <strong>{preview.title}</strong> {describe(preview, nowMs)}
          </>
        )}
      </p>
      {failed ? (
        <p className="df-tasks__error" role="alert">
          The task was not saved. Your text is still here, so you can try again.
        </p>
      ) : null}
    </form>
  );
}
