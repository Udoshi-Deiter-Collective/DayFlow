import { type JSX, useEffect, useRef, useState } from 'react';
import type { PageRecord } from '../../content-host/page-types';
import { exportContent } from '../state/contentFiles';
import { SyncButton } from '../sync/SyncButton';
import { Icon } from '../ui/Icon';
import { showToast } from '../ui/Toast';
import { NotebookSearch } from './NotebookSearch';
import { livePages } from './notebookModel';
import { PageButtons } from './PageButtons';
import { PageTree } from './PageTree';
import { TrashView } from './TrashView';

export interface NotebookNavProps {
  readonly scope: string;
  readonly pages: readonly PageRecord[];
  readonly openId: string | null;
  readonly loading: boolean;
  readonly masked: boolean;
  readonly onOpen: (id: string) => void;
  readonly onAdd: (parentId: string | null) => void;
  readonly onMove: (id: string, targetId: string, position: 'before' | 'after' | 'on') => void;
  readonly onRestore: (page: PageRecord) => void;
}

const MAX_QUERY = 200;

/** The left side of the Notebook: search, pinned pages, tags, the page tree and the trash. */
export function NotebookNav(props: NotebookNavProps): JSX.Element {
  const { scope, pages, openId, loading, masked, onOpen, onAdd, onMove, onRestore } = props;
  const [query, setQuery] = useState('');
  const [chosenTag, setChosenTag] = useState<string | null>(null);
  const [showTrash, setShowTrash] = useState(false);

  const trashButton = useRef<HTMLButtonElement | null>(null);
  const wasTrash = useRef(false);
  useEffect(() => {
    if (wasTrash.current && !showTrash) trashButton.current?.focus();
    wasTrash.current = showTrash;
  }, [showTrash]);

  if (showTrash) {
    return (
      <TrashView
        scope={scope}
        pages={pages}
        masked={masked}
        onRestore={onRestore}
        onClose={() => setShowTrash(false)}
      />
    );
  }

  const live = livePages(pages);
  const pinned = live.filter((p) => p.pinned).sort((a, b) => a.title.localeCompare(b.title));
  const tags = [...new Set(live.flatMap((p) => p.tags))].sort((a, b) => a.localeCompare(b));
  // Search words and tags are page content, so the Privacy Curtain hides both.
  const searching = !masked && query.trim() !== '';
  const tag = !masked && chosenTag !== null && tags.includes(chosenTag) ? chosenTag : null;
  const list = { openId, masked, onOpen };

  const exportAll = (): void => {
    exportContent(scope).catch(() => showToast('The export did not finish. Try again.'));
  };

  return (
    <>
      <button
        type="button"
        className="df-bento-cta df-notebook__new"
        disabled={loading}
        onClick={() => onAdd(null)}
      >
        <Icon name="plus" size={16} />
        <span>New page</span>
      </button>
      {live.length > 0 && !masked ? (
        <input
          type="search"
          className="df-tasks__input"
          aria-label="Search pages"
          placeholder="Search pages"
          maxLength={MAX_QUERY}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      ) : null}
      {searching ? (
        <NotebookSearch
          scope={scope}
          pages={pages}
          query={query.trim()}
          openId={openId}
          onOpen={onOpen}
        />
      ) : (
        <>
          {pinned.length > 0 ? (
            <section aria-label="Pinned">
              <h3 className="df-notebook__nav-head">Pinned</h3>
              <PageButtons label="Pinned pages" pages={pinned} {...list} />
            </section>
          ) : null}
          {tags.length > 0 && !masked ? (
            <fieldset className="df-notebook__tags" aria-label="Show pages tagged">
              {tags.map((t) => (
                <button
                  key={t}
                  type="button"
                  className="df-cat-chip"
                  aria-pressed={t === tag}
                  onClick={() => setChosenTag(t === tag ? null : t)}
                >
                  #{t}
                </button>
              ))}
            </fieldset>
          ) : null}
          {tag !== null ? (
            <PageButtons
              label={`Pages tagged ${tag}`}
              pages={live.filter((p) => p.tags.includes(tag))}
              {...list}
            />
          ) : live.length > 0 ? (
            <PageTree pages={pages} onAddInside={onAdd} onMove={onMove} {...list} />
          ) : (
            <p className="df-tasks__empty">
              {loading ? 'Loading pages…' : 'No pages yet. Add one to start writing.'}
            </p>
          )}
        </>
      )}
      <div className="df-notebook__nav-foot">
        {pages.length > 0 ? (
          <>
            <button
              ref={trashButton}
              type="button"
              className="df-bento-pill-btn"
              onClick={() => setShowTrash(true)}
            >
              <Icon name="trash-2" size={14} />
              <span>Trash</span>
            </button>
            <button type="button" className="df-bento-pill-btn" onClick={exportAll}>
              <Icon name="download" size={14} />
              <span>Export all</span>
            </button>
          </>
        ) : null}
        <SyncButton />
      </div>
    </>
  );
}
