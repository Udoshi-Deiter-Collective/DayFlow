import { EditorContent, useEditor } from '@tiptap/react';
import { type JSX, useEffect, useMemo, useRef, useState } from 'react';
import { bodyFileList, bodyToJson } from '../../content-host/page-body';
import { PAGE_TITLE_MAX, type PageRecord } from '../../content-host/page-types';
import { downloadWithFiles, fileNameFrom } from '../state/contentFiles';
import { parseTags } from '../state/tagText';
import { DraftInput } from '../tasks/DraftInput';
import { Icon } from '../ui/Icon';
import { showToast } from '../ui/Toast';
import type { BodySession, SaveState } from './bodySession';
import { EditorToolbar } from './editor/EditorToolbar';
import { pageExtensions } from './editor/extensions';
import { createMenuStore } from './editor/menuStore';
import type { NotebookContext } from './editor/notebookContext';
import { SuggestionMenu } from './editor/SuggestionMenu';
import { pageLabel, pathTo } from './notebookModel';
import { PageAside } from './PageAside';
import type { PageActions } from './pageActions';
import type { PageHost } from './pageHost';
import { useBodySession, useBodyState } from './pageSessions';

/** What to focus when a page opens; null leaves focus where it is. */
export type PageFocusTarget = 'title' | 'back' | null;

export interface PageEditorProps {
  /** Everything the page text needs from the Notebook; stable while this page is open. */
  readonly context: PageHost;
  readonly page: PageRecord;
  readonly pages: readonly PageRecord[];
  readonly actions: PageActions;
  readonly focus: PageFocusTarget;
  /** Called once `focus` is done, so it cannot happen again when the page is drawn anew. */
  readonly onFocused: () => void;
  readonly onOpen: (id: string) => void;
  readonly onTrash: () => void;
  readonly onBack: () => void;
}

export function PageEditor(props: PageEditorProps): JSX.Element {
  const { context, page, pages, actions, focus, onFocused, onOpen, onTrash, onBack } = props;
  const { scope } = context;
  const session = useBodySession(scope, page.id);
  const ctx = useMemo(
    (): NotebookContext => ({
      ...context,
      pageId: page.id,
      createPage: (title) => context.createPage(title, page.id),
    }),
    [context, page.id],
  );
  const backButton = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (focus === null) return;
    if (focus === 'back') backButton.current?.focus();
    onFocused();
  }, [focus, onFocused]);
  const path = pathTo(pages, page.id);
  return (
    <article className="df-bento-card df-notebook__page" aria-label="Page">
      <div className="df-notebook__page-head">
        <button
          ref={backButton}
          type="button"
          className="df-bento-pill-btn df-notebook__back"
          onClick={onBack}
        >
          <Icon name="arrow-left" size={16} />
          <span>All pages</span>
        </button>
        {path.length > 0 ? (
          <nav aria-label="Pages above this one" className="df-notebook__path">
            {path.map((p) => (
              <button
                key={p.id}
                type="button"
                className="df-tasks__link"
                onClick={() => onOpen(p.id)}
              >
                {pageLabel(p)}
              </button>
            ))}
          </nav>
        ) : null}
        <div className="df-notebook__page-actions">
          {session === null ? null : <SaveStatus session={session} />}
          <button
            type="button"
            className="df-bento-pill-btn"
            aria-pressed={page.pinned}
            onClick={() => void actions.patch(page.id, { pinned: !page.pinned })}
          >
            {page.pinned ? 'Unpin' : 'Pin'}
          </button>
          {session === null ? null : (
            <button
              type="button"
              className="df-bento-pill-btn"
              onClick={() => void exportPage(page, session, ctx)}
            >
              Export page
            </button>
          )}
          <button type="button" className="df-bento-pill-btn" onClick={onTrash}>
            Move to trash
          </button>
        </div>
      </div>
      <div className="df-notebook__title">
        <DraftInput
          label="Page title"
          value={page.title}
          saveOn="idle"
          maxLength={PAGE_TITLE_MAX}
          autoFocus={focus === 'title'}
          onCommit={(title) => {
            void actions.patch(page.id, { title });
            return null;
          }}
        />
      </div>
      <DraftInput
        label="Tags, separated by commas"
        value={page.tags.join(', ')}
        saveOn="blur"
        onCommit={(value) => {
          const tags = parseTags(value);
          if (typeof tags === 'string') return tags;
          void actions.patch(page.id, { tags });
          return null;
        }}
      />
      {session === null ? null : (
        <>
          <PageBody session={session} ctx={ctx} />
          <PageAside scope={scope} pageId={page.id} session={session} onOpen={onOpen} />
        </>
      )}
    </article>
  );
}

/** The page as it is on screen, saved or not. */
const exportPage = async (
  page: PageRecord,
  session: BodySession,
  ctx: NotebookContext,
): Promise<void> => {
  try {
    if (!session.isLoaded()) throw new Error('the page has not loaded');
    const { pageMarkdown } = await import('./pageMarkdown');
    const { title } = page;
    const body = bodyToJson(session.doc);
    const text = pageMarkdown({ title, body, pages: ctx.pages(), tasks: ctx.tasks() });
    const name = fileNameFrom(title);
    const main = { path: `${name}.md`, type: 'text/markdown', text };
    await downloadWithFiles(name, main, bodyFileList(body));
  } catch {
    showToast('The page was not exported. Try again.');
  }
};

const SAVE_TEXT: Readonly<Record<SaveState, string>> = {
  loading: 'Loading',
  'load-failed': 'Not loaded',
  saved: 'Saved',
  saving: 'Saving',
  failed: 'Not saved',
  unavailable: 'Not saved',
};

function SaveStatus({ session }: { readonly session: BodySession }): JSX.Element {
  const { save } = useBodyState(session);
  const bad = save === 'failed' || save === 'unavailable' || save === 'load-failed';
  return (
    <div className={bad ? 'df-notebook__save df-notebook__save--bad' : 'df-notebook__save'}>
      <span {...(bad ? { role: 'alert' } : {})}>{SAVE_TEXT[save]}</span>
      {bad ? (
        <button type="button" className="df-bento-pill-btn" onClick={() => void session.flush()}>
          Retry
        </button>
      ) : null}
    </div>
  );
}

interface BodyProps {
  readonly session: BodySession;
  readonly ctx: NotebookContext;
}

function PageBody({ session, ctx }: BodyProps): JSX.Element {
  const { save, readOnly } = useBodyState(session);
  if (save === 'loading') return <p className="df-tasks__hint">Loading page…</p>;
  if (save === 'load-failed') {
    return <p className="df-tasks__hint">This page did not load. Your text is still stored.</p>;
  }
  return <LoadedBody key={String(readOnly)} session={session} ctx={ctx} readOnly={readOnly} />;
}

/** Mounted only once the stored text is in the document, so it never edits a page still loading. */
function LoadedBody({
  session,
  ctx,
  readOnly,
}: BodyProps & { readonly readOnly: boolean }): JSX.Element {
  const [menu] = useState(createMenuStore);
  const [doc] = useState(() => session.doc);
  const editor = useEditor({
    extensions: pageExtensions(doc, ctx, menu),
    editable: !readOnly,
    injectCSS: false,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: {
        class: 'df-notebook__text',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': 'Page text',
        ...(readOnly ? { 'aria-readonly': 'true' } : {}),
      },
    },
  });
  return (
    <>
      {readOnly ? (
        <p className="df-tasks__notice" role="status">
          This page was edited in a newer version of DayFlow. Reload to edit it here.
        </p>
      ) : (
        <EditorToolbar editor={editor} ctx={ctx} />
      )}
      <EditorContent editor={editor} />
      <SuggestionMenu editor={editor} store={menu} />
    </>
  );
}
