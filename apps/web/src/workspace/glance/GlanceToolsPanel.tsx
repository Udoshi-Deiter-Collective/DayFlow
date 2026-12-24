import { type JSX, useState } from 'react';
import { Icon } from '../ui/Icon';
import { showToast } from '../ui/Toast';
import {
  downloadIcsEvents,
  formatShortDateTime,
  parseDateTimeHint,
  parseIcsEvents,
} from './glanceIcs';
import type {
  GlanceAgendaItem,
  GlanceNote,
  GlanceRoutine,
  GlanceTask,
  GlanceTaskRecurrence,
  GlanceTimer,
  GlanceWaitingOnItem,
} from './glanceStore';
import { makeGlanceId } from './glanceStore';
import { makeGlanceTaskId } from './glanceTasks';

export type GlanceToolsSubTab = 'overview' | 'tasks' | 'agenda';
type TaskFilter = 'open' | 'high' | 'done' | 'all';

const MAX_DONE_SHOWN = 10;

function formatRemainingSec(endsAt: number, now: number): string {
  const rem = Math.max(0, Math.ceil((endsAt - now) / 1000));
  const h = Math.floor(rem / 3600);
  const m = Math.floor((rem % 3600) / 60);
  const s = rem % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export interface GlanceToolsPanelProps {
  readonly subTab: GlanceToolsSubTab;
  readonly onChangeSubTab: (tab: GlanceToolsSubTab) => void;
  readonly privacyCurtain: boolean;
  readonly tasksStatus: string;
  readonly tasks: readonly GlanceTask[];
  readonly waitingOn: readonly GlanceWaitingOnItem[];
  readonly timers: readonly GlanceTimer[];
  readonly notes: readonly GlanceNote[];
  readonly routines: readonly GlanceRoutine[];
  readonly agenda: readonly GlanceAgendaItem[];
  readonly googleCalendarConnected: boolean;
  readonly nowTick: number;
  readonly onAddTask: (task: GlanceTask) => void;
  readonly onToggleTask: (taskId: string) => void;
  readonly onDeleteTask: (taskId: string) => void;
  readonly onAddWaitingOn: (item: GlanceWaitingOnItem) => void;
  readonly onToggleWaitingOn: (waitId: string) => void;
  readonly onDeleteWaitingOn: (waitId: string) => void;
  readonly onCancelTimer: (timerId: string) => void;
  readonly onAddNote: (note: GlanceNote) => void;
  readonly onToggleNote: (noteId: string) => void;
  readonly onDeleteNote: (noteId: string) => void;
  readonly onRunRoutine: (routine: GlanceRoutine) => void;
  readonly onDeleteRoutine: (routineId: string) => void;
  readonly onAddAgenda: (item: GlanceAgendaItem) => void;
  readonly onImportAgenda: (items: readonly GlanceAgendaItem[]) => void;
  readonly onDeleteAgenda: (id: string) => void;
  readonly onSyncGoogleCalendar: () => void;
}

export function GlanceToolsPanel({
  subTab,
  onChangeSubTab,
  privacyCurtain,
  tasksStatus,
  tasks,
  waitingOn,
  timers,
  notes,
  routines,
  agenda,
  googleCalendarConnected,
  nowTick,
  onAddTask,
  onToggleTask,
  onDeleteTask,
  onAddWaitingOn,
  onToggleWaitingOn,
  onDeleteWaitingOn,
  onCancelTimer,
  onAddNote,
  onToggleNote,
  onDeleteNote,
  onRunRoutine,
  onDeleteRoutine,
  onAddAgenda,
  onImportAgenda,
  onDeleteAgenda,
  onSyncGoogleCalendar,
}: GlanceToolsPanelProps): JSX.Element {
  const [taskFilter, setTaskFilter] = useState<TaskFilter>('open');
  const [newTaskText, setNewTaskText] = useState('');
  const [newTaskDue, setNewTaskDue] = useState('');
  const [newTaskPriority, setNewTaskPriority] = useState<GlanceTask['priority']>('normal');
  const [newTaskRecurrence, setNewTaskRecurrence] = useState<GlanceTaskRecurrence>('none');
  const [newWaitPerson, setNewWaitPerson] = useState('');
  const [newWaitItem, setNewWaitItem] = useState('');
  const [newNoteText, setNewNoteText] = useState('');
  const [newEventTitle, setNewEventTitle] = useState('');
  const [newEventWhen, setNewEventWhen] = useState('');
  const [newEventDuration, setNewEventDuration] = useState('60');

  const openTasks = tasks.filter((t) => !t.done);
  const finished = tasks.filter((t) => t.done).slice(0, MAX_DONE_SHOWN);
  const overviewTasks = [...openTasks, ...finished];
  const openWaitCount = waitingOn.filter((w) => w.status === 'open').length;

  const filteredTasks = tasks.filter((t) => {
    if (taskFilter === 'open') return !t.done;
    if (taskFilter === 'high') return !t.done && t.priority === 'high';
    if (taskFilter === 'done') return t.done;
    return true;
  });

  const submitQuickTask = (withExtras: boolean): void => {
    if (!newTaskText.trim()) return;
    const dueIso =
      withExtras && newTaskDue.trim()
        ? (parseDateTimeHint(newTaskDue.trim(), 0, nowTick) ?? newTaskDue.trim())
        : undefined;
    onAddTask({
      id: makeGlanceTaskId(),
      text: newTaskText.trim(),
      priority: withExtras ? newTaskPriority : 'normal',
      ...(dueIso ? { dueAt: dueIso } : {}),
      ...(withExtras && newTaskRecurrence !== 'none' ? { recurrence: newTaskRecurrence } : {}),
      done: false,
      createdAt: Date.now(),
    });
    setNewTaskText('');
    if (withExtras) {
      setNewTaskDue('');
      setNewTaskPriority('normal');
      setNewTaskRecurrence('none');
    }
  };

  return (
    <div className="df-glance-body">
      <div className="df-glance-subtabs" role="tablist" aria-label="Tools sections">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'overview'}
          onClick={() => onChangeSubTab('overview')}
        >
          Overview
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'tasks'}
          onClick={() => onChangeSubTab('tasks')}
        >
          Tasks ({openTasks.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'agenda'}
          onClick={() => onChangeSubTab('agenda')}
        >
          Agenda ({agenda.length})
        </button>
      </div>

      {subTab === 'tasks' ? (
        <section className="df-glance-card">
          <div className="df-glance-row">
            <h3>Tasks ({openTasks.length} open)</h3>
            <fieldset className="df-glance-seg" aria-label="Filter tasks">
              {(
                [
                  ['open', 'Open'],
                  ['high', 'High'],
                  ['done', 'Done'],
                  ['all', 'All'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={taskFilter === key}
                  onClick={() => setTaskFilter(key)}
                >
                  {label}
                </button>
              ))}
            </fieldset>
          </div>

          <form
            className="df-glance-prop-form"
            onSubmit={(ev) => {
              ev.preventDefault();
              submitQuickTask(true);
            }}
          >
            <input
              type="text"
              className="df-glance-input"
              aria-label="New task"
              placeholder="Add a task…"
              value={newTaskText}
              onChange={(e) => setNewTaskText(e.target.value)}
            />
            <div className="df-glance-form-row">
              <input
                type="text"
                className="df-glance-input"
                aria-label="Due time"
                placeholder="Due (e.g. tomorrow 9am)"
                value={newTaskDue}
                onChange={(e) => setNewTaskDue(e.target.value)}
              />
              <select
                aria-label="Task priority"
                className="df-glance-select"
                value={newTaskPriority}
                onChange={(e) => setNewTaskPriority(e.target.value as GlanceTask['priority'])}
              >
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="low">Low</option>
              </select>
              <select
                aria-label="Task recurrence"
                className="df-glance-select"
                value={newTaskRecurrence}
                onChange={(e) => setNewTaskRecurrence(e.target.value as GlanceTaskRecurrence)}
              >
                <option value="none">Once</option>
                <option value="daily">Daily</option>
                <option value="weekdays">Weekdays</option>
                <option value="weekly">Weekly</option>
              </select>
              <button type="submit" className="df-ws-action-btn">
                Add
              </button>
            </div>
          </form>

          <p className="df-bento-muted">
            {tasksStatus === 'unavailable'
              ? 'Tasks cannot be read right now. Reload to try again.'
              : privacyCurtain
                ? 'Tasks are hidden while the Privacy Curtain is on.'
                : 'Shared with Hub Tasks. The assistant and sync only read tasks added in Glance.'}
          </p>

          {(privacyCurtain ? [] : filteredTasks).map((task) => {
            const overdue =
              !task.done &&
              Boolean(task.dueAt) &&
              Number.isFinite(Date.parse(task.dueAt!)) &&
              Date.parse(task.dueAt!) < nowTick;
            return (
              <div
                key={task.id}
                className={overdue ? 'df-glance-row df-glance-row--overdue' : 'df-glance-row'}
              >
                <button
                  type="button"
                  className={
                    task.done ? 'df-glance-row--done df-glance-toast__btn' : 'df-glance-toast__btn'
                  }
                  onClick={() => onToggleTask(task.id)}
                >
                  <span>
                    {task.done ? '✓ ' : '○ '}
                    {task.text}
                  </span>
                  <div className="df-bento-muted">
                    <span className={`df-glance-prio df-glance-prio--${task.priority}`}>
                      {task.priority}
                    </span>
                    {task.dueAt ? ` · ${formatShortDateTime(task.dueAt, nowTick)}` : ''}
                    {task.recurrence && task.recurrence !== 'none' ? ` · ↻ ${task.recurrence}` : ''}
                    {task.tag ? ` · #${task.tag}` : ''}
                  </div>
                </button>
                <button
                  type="button"
                  className="df-ws-icon-btn"
                  aria-label={`Delete task ${task.text}`}
                  onClick={() => onDeleteTask(task.id)}
                >
                  <Icon name="trash-2" size={13} />
                </button>
              </div>
            );
          })}
          {!privacyCurtain && filteredTasks.length === 0 ? (
            <p className="df-bento-muted">No tasks match this filter.</p>
          ) : null}
        </section>
      ) : subTab === 'agenda' ? (
        <section className="df-glance-card">
          <div className="df-glance-row">
            <h3>Daily Agenda ({agenda.length})</h3>
            <div className="df-glance-toolbar__group">
              <label className="df-glance-chip df-glance-file-label">
                Import .ics
                <input
                  type="file"
                  accept=".ics,text/calendar"
                  hidden
                  onChange={(ev) => {
                    const file = ev.target.files?.[0];
                    if (!file) return;
                    void file.text().then((txt) => {
                      const imported = parseIcsEvents(txt);
                      if (imported.length > 0) {
                        onImportAgenda(imported);
                        showToast(`Imported ${imported.length} event(s)`);
                      } else {
                        showToast('No valid events found in .ics file.');
                      }
                    });
                    ev.target.value = '';
                  }}
                />
              </label>
              <button
                type="button"
                className="df-glance-chip"
                disabled={agenda.length === 0}
                onClick={() => {
                  downloadIcsEvents(agenda);
                  showToast('Exported dayflow-agenda.ics');
                }}
              >
                Export .ics
              </button>
              {googleCalendarConnected ? (
                <button type="button" className="df-glance-chip" onClick={onSyncGoogleCalendar}>
                  Sync Google
                </button>
              ) : null}
            </div>
          </div>

          <form
            className="df-glance-prop-form"
            onSubmit={(ev) => {
              ev.preventDefault();
              if (!newEventTitle.trim()) return;
              const startIso = parseDateTimeHint(newEventWhen.trim() || 'in 1 hour', 60, nowTick);
              const durMin = Math.max(15, Math.min(480, Number(newEventDuration) || 60));
              const endIso = startIso
                ? new Date(Date.parse(startIso) + durMin * 60_000).toISOString()
                : undefined;
              onAddAgenda({
                id: makeGlanceId('ag'),
                title: newEventTitle.trim().slice(0, 140),
                when: startIso
                  ? formatShortDateTime(startIso, nowTick)
                  : newEventWhen.trim() || 'Today',
                ...(startIso ? { start: startIso } : {}),
                ...(endIso ? { end: endIso } : {}),
                source: 'local',
              });
              setNewEventTitle('');
              setNewEventWhen('');
              setNewEventDuration('60');
            }}
          >
            <input
              type="text"
              className="df-glance-input"
              aria-label="Event title"
              placeholder="Schedule event or focus block…"
              value={newEventTitle}
              onChange={(e) => setNewEventTitle(e.target.value)}
            />
            <div className="df-glance-form-row">
              <input
                type="text"
                className="df-glance-input"
                aria-label="Event time"
                placeholder="When (e.g. tomorrow 2pm)"
                value={newEventWhen}
                onChange={(e) => setNewEventWhen(e.target.value)}
              />
              <input
                type="number"
                className="df-glance-input df-glance-input--num"
                aria-label="Duration minutes"
                min={15}
                max={480}
                step={15}
                value={newEventDuration}
                onChange={(e) => setNewEventDuration(e.target.value)}
              />
              <button type="submit" className="df-ws-action-btn">
                Schedule
              </button>
            </div>
          </form>

          {privacyCurtain ? (
            <p className="df-bento-muted">
              Agenda items are hidden while the Privacy Curtain is on.
            </p>
          ) : agenda.length === 0 ? (
            <p className="df-bento-muted">
              No scheduled items yet. Schedule one above, import an `.ics` file, or try `/next`.
            </p>
          ) : (
            agenda.map((item) => (
              <div key={item.id} className="df-glance-row">
                <div>
                  <strong>{item.title}</strong>
                  <div className="df-bento-muted">
                    {item.start ? formatShortDateTime(item.start, nowTick) : item.when}
                    {item.location ? ` · ${item.location}` : ''} · {item.source}
                  </div>
                </div>
                <div className="df-glance-toolbar__group">
                  {item.url ? (
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="df-ws-icon-btn"
                      aria-label={`Open ${item.title}`}
                    >
                      <Icon name="arrow-up-right" size={13} />
                    </a>
                  ) : null}
                  <button
                    type="button"
                    className="df-ws-icon-btn"
                    aria-label={`Delete agenda item ${item.title}`}
                    onClick={() => onDeleteAgenda(item.id)}
                  >
                    <Icon name="trash-2" size={13} />
                  </button>
                </div>
              </div>
            ))
          )}
        </section>
      ) : (
        <>
          {timers.length > 0 ? (
            <section className="df-glance-card">
              <h3>Active Timers ({timers.length})</h3>
              {timers.map((tm) => (
                <div key={tm.id} className="df-glance-row">
                  <div>
                    <strong>{tm.label}</strong>
                    <div className="df-bento-muted">
                      {tm.endsAt <= nowTick ? 'Done!' : formatRemainingSec(tm.endsAt, nowTick)}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="df-ws-icon-btn"
                    aria-label={`Cancel timer ${tm.label}`}
                    onClick={() => onCancelTimer(tm.id)}
                  >
                    <Icon name="x" size={13} />
                  </button>
                </div>
              ))}
            </section>
          ) : null}

          <section className="df-glance-card">
            <div className="df-glance-row">
              <h3>Tasks ({openTasks.length} open)</h3>
              <button
                type="button"
                className="df-glance-chip"
                onClick={() => onChangeSubTab('tasks')}
              >
                Filters & due
              </button>
            </div>
            <form
              className="df-glance-row"
              onSubmit={(ev) => {
                ev.preventDefault();
                submitQuickTask(false);
              }}
            >
              <input
                type="text"
                className="df-glance-input"
                aria-label="New task"
                placeholder="Add a task…"
                value={newTaskText}
                onChange={(e) => setNewTaskText(e.target.value)}
              />
              <button type="submit" className="df-ws-action-btn">
                Add
              </button>
            </form>
            <p className="df-bento-muted">
              {tasksStatus === 'unavailable'
                ? 'Tasks cannot be read right now. Reload to try again.'
                : privacyCurtain
                  ? 'Tasks are hidden while the Privacy Curtain is on.'
                  : 'The same list as Hub Tasks. The assistant and sync only use tasks added here.'}
            </p>
            {(privacyCurtain ? [] : overviewTasks).map((task) => (
              <div key={task.id} className="df-glance-row">
                <button
                  type="button"
                  className={
                    task.done ? 'df-glance-row--done df-glance-toast__btn' : 'df-glance-toast__btn'
                  }
                  onClick={() => onToggleTask(task.id)}
                >
                  {task.done ? '✓ ' : '○ '}
                  {task.text}
                  {task.priority === 'high' ? ' · High' : ''}
                  {task.dueAt ? ` · ${formatShortDateTime(task.dueAt, nowTick)}` : ''}
                </button>
                <button
                  type="button"
                  className="df-ws-icon-btn"
                  aria-label={`Delete task ${task.text}`}
                  onClick={() => onDeleteTask(task.id)}
                >
                  <Icon name="x" size={13} />
                </button>
              </div>
            ))}
          </section>

          <section className="df-glance-card">
            <h3>Waiting On ({openWaitCount} open)</h3>
            <form
              className="df-glance-row"
              onSubmit={(ev) => {
                ev.preventDefault();
                if (!newWaitPerson.trim() || !newWaitItem.trim()) return;
                onAddWaitingOn({
                  id: makeGlanceId('wait'),
                  person: newWaitPerson.trim().slice(0, 80),
                  item: newWaitItem.trim().slice(0, 200),
                  status: 'open',
                  createdAt: Date.now(),
                });
                setNewWaitPerson('');
                setNewWaitItem('');
              }}
            >
              <input
                type="text"
                className="df-glance-input"
                aria-label="Waiting on person"
                placeholder="Who…"
                value={newWaitPerson}
                onChange={(e) => setNewWaitPerson(e.target.value)}
              />
              <input
                type="text"
                className="df-glance-input"
                aria-label="Waiting on item"
                placeholder="What…"
                value={newWaitItem}
                onChange={(e) => setNewWaitItem(e.target.value)}
              />
              <button type="submit" className="df-ws-action-btn">
                Track
              </button>
            </form>
            {waitingOn.map((w) => (
              <div key={w.id} className="df-glance-row">
                <button
                  type="button"
                  className={
                    w.status === 'resolved'
                      ? 'df-glance-row--done df-glance-toast__btn'
                      : 'df-glance-toast__btn'
                  }
                  onClick={() => onToggleWaitingOn(w.id)}
                >
                  {w.status === 'resolved' ? '✓ ' : '⏳ '}
                  <strong>{w.person}:</strong> {w.item}
                </button>
                <button
                  type="button"
                  className="df-ws-icon-btn"
                  aria-label={`Delete waiting on ${w.person}`}
                  onClick={() => onDeleteWaitingOn(w.id)}
                >
                  <Icon name="x" size={13} />
                </button>
              </div>
            ))}
          </section>

          <section className="df-glance-card">
            <h3>Routines</h3>
            {routines.map((routine) => (
              <div key={routine.id} className="df-glance-row">
                <div>
                  <strong>{routine.name}</strong>
                  <div className="df-bento-muted">{routine.summary}</div>
                </div>
                <div className="df-glance-toolbar__group">
                  <button
                    type="button"
                    className="df-ws-action-btn"
                    onClick={() => onRunRoutine(routine)}
                  >
                    Run
                  </button>
                  <button
                    type="button"
                    className="df-ws-icon-btn"
                    aria-label={`Delete routine ${routine.name}`}
                    onClick={() => onDeleteRoutine(routine.id)}
                  >
                    <Icon name="trash-2" size={13} />
                  </button>
                </div>
              </div>
            ))}
            <p className="df-bento-muted">
              Create via chat: <code>create routine Morning: work, focus</code>
            </p>
          </section>

          <section className="df-glance-card">
            <h3>Quick Notes ({notes.filter((n) => !n.done).length})</h3>
            <form
              className="df-glance-row"
              onSubmit={(ev) => {
                ev.preventDefault();
                if (!newNoteText.trim()) return;
                onAddNote({
                  id: makeGlanceId('note'),
                  text: newNoteText.trim().slice(0, 400),
                  done: false,
                  createdAt: Date.now(),
                });
                setNewNoteText('');
              }}
            >
              <input
                type="text"
                className="df-glance-input"
                aria-label="New quick note"
                placeholder="Add a quick note…"
                value={newNoteText}
                onChange={(e) => setNewNoteText(e.target.value)}
              />
              <button type="submit" className="df-ws-action-btn">
                Add
              </button>
            </form>
            {notes.length === 0 ? (
              <p className="df-bento-muted">
                No quick notes yet. Say &quot;remember to…&quot; or add one above.
              </p>
            ) : (
              notes.map((n) => (
                <div key={n.id} className="df-glance-row">
                  <button
                    type="button"
                    className={
                      n.done ? 'df-glance-row--done df-glance-toast__btn' : 'df-glance-toast__btn'
                    }
                    onClick={() => onToggleNote(n.id)}
                  >
                    {n.done ? '✓ ' : '○ '}
                    {n.text}
                  </button>
                  <button
                    type="button"
                    className="df-ws-icon-btn"
                    aria-label={`Delete note ${n.text}`}
                    onClick={() => onDeleteNote(n.id)}
                  >
                    <Icon name="trash-2" size={13} />
                  </button>
                </div>
              ))
            )}
          </section>
        </>
      )}
    </div>
  );
}
