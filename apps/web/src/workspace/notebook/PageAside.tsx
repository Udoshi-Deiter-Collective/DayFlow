import { type JSX, useEffect, useState } from 'react';
import { bodyLinks, bodyToJson } from '../../content-host/page-body';
import { focusTask } from '../tasks/taskFocus';
import { useTasks } from '../tasks/tasksStore';
import type { BodySession } from './bodySession';
import { pageLabel } from './notebookModel';
import { useBodyState } from './pageSessions';
import { useBacklinks } from './useBacklinks';

export interface PageAsideProps {
  readonly scope: string;
  readonly pageId: string;
  readonly session: BodySession;
  readonly onOpen: (id: string) => void;
}

const PAUSE_MS = 400;

/** Pages that link here, and the tasks on this page. Hidden while there are neither. */
export function PageAside({ scope, pageId, session, onOpen }: PageAsideProps): JSX.Element | null {
  const linkedFrom = useBacklinks(scope, 'page', pageId);
  const { tasks } = useTasks(scope);
  const { save } = useBodyState(session);
  const loading = save === 'loading' || save === 'load-failed';
  const { doc } = session;
  const [taskIds, setTaskIds] = useState<readonly string[]>([]);
  useEffect(() => {
    if (loading) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = (): void => {
      const links = bodyLinks(bodyToJson(doc));
      setTaskIds(links.filter((l) => l.kind === 'task').map((l) => l.id));
    };
    const soon = (): void => {
      clearTimeout(timer);
      timer = setTimeout(read, PAUSE_MS);
    };
    read();
    doc.on('update', soon);
    return () => {
      clearTimeout(timer);
      doc.off('update', soon);
    };
  }, [doc, loading]);
  const onPage = tasks.filter((t) => taskIds.includes(t.id));
  if (linkedFrom.length === 0 && onPage.length === 0) return null;
  return (
    <aside className="df-notebook__aside" aria-label="Links">
      {linkedFrom.length > 0 ? (
        <section aria-label="Linked from">
          <h3>Linked from</h3>
          <ul>
            {linkedFrom.map((p) => (
              <li key={p.id}>
                <button type="button" className="df-tasks__link" onClick={() => onOpen(p.id)}>
                  {pageLabel(p)}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {onPage.length > 0 ? (
        <section aria-label="Tasks on this page">
          <h3>Tasks on this page</h3>
          <ul>
            {onPage.map((t) => (
              <li key={t.id}>
                <button type="button" className="df-tasks__link" onClick={() => focusTask(t.id)}>
                  {t.title}
                </button>
                <span className="df-tasks__hint">{t.doneAt === null ? 'Open' : 'Done'}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </aside>
  );
}
