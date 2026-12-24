import { type JSX, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { setGlanceHubSurface } from '../glance/glanceSurfaceContext';
import { useStorageNotice } from '../state/StorageNotice';
import { GuestContentPrompt } from '../tasks/GuestContentPrompt';
import { tasksStoreFor, useTasks } from '../tasks/tasksStore';
import { NotebookNav } from './NotebookNav';
import { livePages, newPage, planMove } from './notebookModel';
import { PageEditor, type PageFocusTarget } from './PageEditor';
import { createPageActions } from './pageActions';
import { createPageHost } from './pageHost';
import { pagesStoreFor, usePages } from './pagesStore';
import '../tasks/tasks.css';
import './notebook.css';

export interface HubNotebookTabProps {
  readonly scope: string;
  readonly masked: boolean;
  /** Open this page on arrival (from a link elsewhere in the Hub). */
  readonly initialPageId: string | null;
  /** Called once shown, so the same page is not opened again on a later visit. Keep it stable. */
  readonly onArrived: () => void;
}

/** Below this width the tree and the page are separate steps. */
const ONE_PANE = '(max-width: 899px)';

export function HubNotebookTab({
  scope,
  masked,
  initialPageId,
  onArrived,
}: HubNotebookTabProps): JSX.Element {
  const { status, pages } = usePages(scope);
  useTasks(scope); // Keeps the task list loaded for the menus and linked tasks.
  const store = pagesStoreFor(scope);
  const actions = useMemo(() => createPageActions(store), [store]);
  const storage = useStorageNotice(scope);
  const [chosenId, setChosenId] = useState<string | null>(initialPageId);
  const [focus, setFocus] = useState<{ readonly id: string; readonly at: PageFocusTarget } | null>(
    null,
  );
  const treeRef = useRef<HTMLDivElement | null>(null);
  const live = livePages(pages);

  useEffect(onArrived, [onArrived]);

  const chosen = live.find((p) => p.id === chosenId);
  // With room for both panes, show the page edited last until the user picks one.
  const [latest] = [...live].sort((a, b) => b.updatedAt - a.updatedAt);
  const [fallbackId, setFallbackId] = useState<string | null>(null);
  if (fallbackId === null && latest !== undefined) setFallbackId(latest.id);
  const opened = chosen ?? live.find((p) => p.id === fallbackId) ?? latest;

  useEffect(() => {
    setGlanceHubSurface({
      activeNotebookPage:
        !masked && opened
          ? {
              id: opened.id,
              title: opened.title.trim() || 'Untitled',
              ...(opened.tags.length > 0 ? { tags: opened.tags } : {}),
            }
          : null,
    });
  }, [masked, opened]);

  useEffect(
    () => () => {
      setGlanceHubSurface({ activeNotebookPage: null });
    },
    [],
  );

  const open = (id: string): void => {
    setChosenId(id);
    // Not the title: that would raise a phone's keyboard over the page.
    setFocus(window.matchMedia(ONE_PANE).matches ? { id, at: 'back' } : null);
  };
  const add = async (parentId: string | null): Promise<void> => {
    const page = newPage({ parentId }, pages, crypto.randomUUID(), Date.now());
    if (!(await actions.create(page))) return;
    setChosenId(page.id);
    setFocus({ id: page.id, at: 'title' });
    void storage.check();
  };
  const focusTree = (): void => {
    requestAnimationFrame(() => {
      const pane = treeRef.current;
      const list = pane?.querySelector<HTMLElement>('[role="treegrid"]');
      (list ?? pane?.querySelector<HTMLElement>('button'))?.focus();
    });
  };
  // The page text keeps this for as long as it is open, so it must not change with every render.
  const latestOpen = useRef(open);
  latestOpen.current = open;
  const context = useMemo(
    () =>
      createPageHost({
        scope,
        pages: store,
        tasks: tasksStoreFor(scope),
        openPage: (id) => latestOpen.current(id),
      }),
    [scope, store],
  );
  const clearFocus = useCallback(() => setFocus(null), []);
  const back = (): void => {
    setFocus(null);
    setFallbackId(chosenId);
    setChosenId(null);
    focusTree();
  };
  const move = (id: string, targetId: string, position: 'before' | 'after' | 'on'): void => {
    for (const change of planMove(pages, id, targetId, position)) {
      void (change.id === id ? actions.move : actions.patch)(change.id, change.patch);
    }
  };

  // With pages on screen, keep them: unsaved text may still be there to copy.
  if (status === 'unavailable' && pages.length === 0) {
    return (
      <section className="df-notebook" aria-label="Notebook">
        <div className="df-bento-card df-tasks__notice" role="alert">
          <h2 className="df-bento-title">Pages cannot be saved in this browser</h2>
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

  return (
    <section
      className={chosen ? 'df-notebook df-notebook--page-open' : 'df-notebook'}
      aria-label="Notebook"
      aria-busy={status === 'loading'}
    >
      <div ref={treeRef} className="df-bento-card df-notebook__nav">
        <GuestContentPrompt scope={scope} />
        {status === 'unavailable' ? (
          <div className="df-tasks__notice" role="alert">
            <p>
              DayFlow lost its storage, so nothing new is being saved. Copy any page marked “Not
              saved”, then reload.
            </p>
          </div>
        ) : null}
        {storage.notice}
        <NotebookNav
          scope={scope}
          pages={pages}
          openId={opened?.id ?? null}
          loading={status === 'loading'}
          masked={masked}
          onOpen={open}
          onAdd={(parentId) => void add(parentId)}
          onMove={move}
          onRestore={(page) => {
            void actions.untrash(page).then((ok) => {
              if (ok) focusTree();
            });
          }}
        />
      </div>
      {opened === undefined ? null : masked ? (
        <div className="df-bento-card df-notebook__page">
          <p className="df-tasks__empty">Pages are hidden while the Privacy Curtain is drawn.</p>
        </div>
      ) : (
        <PageEditor
          key={opened.id}
          context={context}
          page={opened}
          pages={pages}
          actions={actions}
          focus={focus?.id === opened.id ? focus.at : null}
          onFocused={clearFocus}
          onOpen={open}
          onTrash={() => {
            void actions.trash(opened);
            setFocus(null);
            setChosenId(null);
            setFallbackId(null);
            focusTree();
          }}
          onBack={back}
        />
      )}
    </section>
  );
}
