import { EditorContent, useEditor } from '@tiptap/react';
import type { JSX } from 'react';
import type { PageRecord } from '../../content-host/page-types';
import { DraftInput } from '../tasks/DraftInput';
import { Icon } from '../ui/Icon';
import type { BodySession, SaveState } from './bodySession';
import { EditorToolbar } from './editor/EditorToolbar';
import { baseExtensions } from './editor/extensions';
import { pageLabel, pathTo } from './notebookModel';
import type { PageActions } from './pageActions';
import { useBodySession, useBodyState } from './pageSessions';

export interface PageEditorProps {
  readonly scope: string;
  readonly page: PageRecord;
  readonly pages: readonly PageRecord[];
  readonly actions: PageActions;
  readonly focusTitle: boolean;
  readonly onOpen: (id: string) => void;
  readonly onTrash: () => void;
  readonly onBack: () => void;
}

export function PageEditor(props: PageEditorProps): JSX.Element {
  const { scope, page, pages, actions, focusTitle, onOpen, onTrash, onBack } = props;
  const session = useBodySession(scope, page.id);
  const path = pathTo(pages, page.id);
  return (
    <article className="df-bento-card df-notebook__page" aria-label="Page">
      <div className="df-notebook__page-head">
        <button type="button" className="df-bento-pill-btn df-notebook__back" onClick={onBack}>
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
          maxLength={300}
          autoFocus={focusTitle}
          onCommit={(title) => {
            void actions.patch(page.id, { title });
            return null;
          }}
        />
      </div>
      {session === null ? null : <PageBody session={session} />}
    </article>
  );
}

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

function PageBody({ session }: { readonly session: BodySession }): JSX.Element {
  const { save, readOnly } = useBodyState(session);
  if (save === 'loading') return <p className="df-tasks__hint">Loading page…</p>;
  if (save === 'load-failed') {
    return <p className="df-tasks__hint">This page did not load. Your text is still stored.</p>;
  }
  return <LoadedBody key={String(readOnly)} session={session} readOnly={readOnly} />;
}

/** Mounted only once the stored text is in the document, so it never edits a page still loading. */
function LoadedBody({
  session,
  readOnly,
}: {
  readonly session: BodySession;
  readonly readOnly: boolean;
}): JSX.Element {
  const editor = useEditor({
    extensions: baseExtensions(session.doc),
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
        <EditorToolbar editor={editor} />
      )}
      <EditorContent editor={editor} />
    </>
  );
}
