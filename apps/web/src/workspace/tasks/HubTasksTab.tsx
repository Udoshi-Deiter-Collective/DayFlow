import { type JSX, type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { GridList, useDragAndDrop } from 'react-aria-components';
import { contentClient } from '../../content-host/content-client';
import type { ContentExport } from '../../content-host/content-protocol';
import { toLocalDate } from '../../content-host/task-dates';
import type { TaskRecord } from '../../content-host/task-types';
import { Icon } from '../ui/Icon';
import { showToast } from '../ui/Toast';
import { GuestTasksPrompt } from './GuestTasksPrompt';
import { QuickAddForm } from './QuickAddForm';
import { TaskEditor } from './TaskEditor';
import { TaskRow } from './TaskRow';
import { createTaskActions } from './taskActions';
import { consumeTaskFocus } from './taskFocus';
import { planReorder, searchTasks, selectTasks, type TaskView } from './taskModel';
import { tasksStoreFor, useTasks } from './tasksStore';
import './tasks.css';

export interface HubTasksTabProps {
  readonly scope: string;
  readonly masked: boolean;
  /** Open this task's details on arrival (from the Command tab or a reminder). */
  readonly initialTaskId: string | null;
}

const VIEWS: readonly (readonly [TaskView, string])[] = [
  ['today', 'Today'],
  ['upcoming', 'Upcoming'],
  ['all', 'All'],
  ['done', 'Done'],
];
const EMPTY: Readonly<Record<TaskView, string>> = {
  today: 'Nothing is due today.',
  upcoming: 'No tasks have a later date.',
  all: 'No open tasks. Add one above.',
  done: 'Completed tasks will show here.',
};
/** Done grows forever; the rest stays searchable. */
const MAX_DONE = 200;
const NOTICE_SEEN_KEY = 'storage-notice-seen';
const DRAG_TYPE = 'application/x-dayflow-task';

/** Ask the browser not to clear this site's data; false when it declines. */
const keepStorage = async (): Promise<boolean> => {
  if (!navigator.storage?.persist) return true;
  return (await navigator.storage.persisted()) || navigator.storage.persist();
};

const download = (data: ContentExport): void => {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = `dayflow-tasks-${toLocalDate(new Date(data.exportedAt))}.json`;
  link.click();
  URL.revokeObjectURL(url);
};

export function HubTasksTab({ scope, masked, initialTaskId }: HubTasksTabProps): JSX.Element {
  const { status, tasks } = useTasks(scope);
  const store = tasksStoreFor(scope);
  const actions = useMemo(() => createTaskActions(store), [store]);
  const [view, setView] = useState<TaskView>(initialTaskId === null ? 'today' : 'all');
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<string | null>(initialTaskId);
  const [mayBeCleared, setMayBeCleared] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(consumeTaskFocus, []);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const today = toLocalDate(new Date(nowMs));
  const inView = useMemo(() => selectTasks(tasks, view, today), [tasks, today, view]);
  const found = searchTasks(inView, query);
  const shown = view === 'done' ? found.slice(0, MAX_DONE) : found;
  const visible = new Set(shown.map((t) => t.id));
  const reorderable = view === 'all' && query.trim() === '';
  const opened = masked ? undefined : tasks.find((t) => t.id === openId);

  const add = async (task: TaskRecord, opId: string): Promise<void> => {
    await store.run({ op: 'create', task }, opId);
    if (await keepStorage().catch(() => false)) return;
    const seen = contentClient().request<string | null>('meta-read', {
      scope,
      key: NOTICE_SEEN_KEY,
    });
    setMayBeCleared((await seen.catch(() => null)) === null);
  };
  const dismissNotice = (): void => {
    setMayBeCleared(false);
    void contentClient()
      .request('meta-write', { scope, key: NOTICE_SEEN_KEY, value: '1' })
      .catch(() => {
        // It may show once more on a later add.
      });
  };

  const closeEditor = (): void => {
    const id = openId;
    setOpenId(null);
    // Back to the row it was opened from, or the list when that row is no longer in view.
    requestAnimationFrame(() => {
      const list = listRef.current;
      const row =
        id === null ? null : list?.querySelector<HTMLElement>(`[data-key="${CSS.escape(id)}"]`);
      (row ?? list?.querySelector<HTMLElement>('[role="grid"]'))?.focus();
    });
  };

  const { dragAndDropHooks } = useDragAndDrop({
    getItems: (keys) => [...keys].map((key) => ({ [DRAG_TYPE]: String(key) })),
    onReorder: ({ keys, target }) => {
      const [moved] = keys;
      if (moved === undefined || target.dropPosition === 'on') return;
      const changes = planReorder(tasks, String(moved), String(target.key), target.dropPosition);
      for (const { id, rank } of changes) void actions.patch(id, { rank });
    },
  });

  const exportAll = async (): Promise<void> => {
    try {
      download(await contentClient().request<ContentExport>('content-export', { scope }));
    } catch {
      showToast('The export did not finish. Try again.');
    }
  };

  if (status === 'unavailable') {
    return (
      <section className="df-tasks" aria-label="Tasks">
        <div className="df-bento-card df-tasks__notice" role="alert">
          <h2 className="df-bento-title">Tasks cannot be saved in this browser</h2>
          <p>
            DayFlow could not open its storage here. Private windows and blocked site data are the
            usual causes. Allow site data for DayFlow, then reload.
          </p>
          <button type="button" className="df-bento-cta" onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      </section>
    );
  }

  const onEditorKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') closeEditor();
  };

  return (
    <section
      className={opened ? 'df-tasks df-tasks--editing' : 'df-tasks'}
      aria-label="Tasks"
      aria-busy={status === 'loading'}
    >
      <div className="df-bento-card df-tasks__pane">
        <GuestTasksPrompt scope={scope} />
        {mayBeCleared ? (
          <div className="df-tasks__notice" role="status">
            <p>
              Your browser may clear saved tasks if the device runs low on space. Export a copy to
              be safe.
            </p>
            <button type="button" className="df-bento-pill-btn" onClick={dismissNotice}>
              Got it
            </button>
          </div>
        ) : null}

        <QuickAddForm
          tasks={tasks}
          nowMs={nowMs}
          defaultDate={view === 'today' ? today : null}
          onAdd={add}
        />

        <div className="df-tasks__bar">
          <fieldset className="df-tasks__views" aria-label="Task view">
            {VIEWS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                className="df-cat-chip"
                aria-pressed={view === key}
                onClick={() => setView(key)}
              >
                {label}
                {key === 'today' ? ` (${selectTasks(tasks, 'today', today).length})` : ''}
              </button>
            ))}
          </fieldset>
          <input
            type="search"
            className="df-tasks__input df-tasks__search"
            aria-label="Search this view"
            placeholder="Search this view"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button type="button" className="df-bento-pill-btn" onClick={() => void exportAll()}>
            <Icon name="download" size={14} />
            <span>Export</span>
          </button>
        </div>

        <div ref={listRef}>
          <GridList
            key={view}
            aria-label={`${VIEWS.find(([key]) => key === view)?.[1] ?? ''} tasks`}
            className="df-tasks__list"
            items={shown}
            dependencies={[masked, nowMs, reorderable, actions]}
            {...(reorderable ? { dragAndDropHooks } : {})}
            {...(masked ? {} : { onAction: (key) => setOpenId(String(key)) })}
            renderEmptyState={() => (
              <p className="df-tasks__empty">
                {status === 'loading'
                  ? 'Loading tasks…'
                  : query.trim() === ''
                    ? EMPTY[view]
                    : 'No task in this view matches your search.'}
              </p>
            )}
          >
            {(task) => (
              <TaskRow
                task={task}
                nowMs={nowMs}
                masked={masked}
                indented={view === 'all' && task.parentId !== null && visible.has(task.parentId)}
                reorderable={reorderable}
                onToggle={(t) => void (t.doneAt === null ? actions.complete(t) : actions.reopen(t))}
              />
            )}
          </GridList>
          {found.length > shown.length ? (
            <p className="df-tasks__hint">
              Showing the latest {MAX_DONE} of {found.length}. Export includes them all.
            </p>
          ) : null}
        </div>
      </div>

      {opened ? (
        // biome-ignore lint/a11y/noStaticElementInteractions: Escape closes the panel from any field inside it
        <div className="df-tasks__side" onKeyDown={onEditorKey}>
          <TaskEditor
            key={opened.id}
            scope={scope}
            task={opened}
            tasks={tasks}
            actions={actions}
            onOpen={setOpenId}
            onClose={closeEditor}
          />
        </div>
      ) : null}
    </section>
  );
}
