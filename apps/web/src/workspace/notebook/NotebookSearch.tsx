import type { JSX } from 'react';
import type { PageRecord } from '../../content-host/page-types';
import { livePages, pageLabel } from './notebookModel';
import { snippetParts } from './snippet';
import { usePageSearch } from './usePageSearch';

export interface NotebookSearchProps {
  readonly scope: string;
  readonly pages: readonly PageRecord[];
  readonly query: string;
  readonly openId: string | null;
  readonly onOpen: (id: string) => void;
}

/** Search results, in place of the page tree. */
export function NotebookSearch(props: NotebookSearchProps): JSX.Element {
  const { scope, pages, query, openId, onOpen } = props;
  const { answered, hits, failed } = usePageSearch(scope, query);
  const live = new Map(livePages(pages).map((p) => [p.id, p]));
  const found = hits.flatMap((hit) => {
    const page = live.get(hit.id);
    return page === undefined ? [] : [{ page, parts: snippetParts(hit.snippet) }];
  });
  const status =
    answered === null
      ? 'Searching…'
      : failed
        ? 'The search did not finish. Try again.'
        : found.length === 0
          ? 'No page matches.'
          : `${found.length} ${found.length === 1 ? 'page' : 'pages'} found`;
  return (
    <div className="df-notebook__results">
      <p className="df-tasks__hint" role="status">
        {status}
      </p>
      <ul className="df-notebook__list" aria-label="Search results">
        {found.map(({ page, parts }) => (
          <li key={page.id}>
            <button
              type="button"
              className="df-notebook__row"
              {...(page.id === openId ? { 'aria-current': 'page' as const } : {})}
              onClick={() => onOpen(page.id)}
            >
              <span className="df-notebook__row-title">{pageLabel(page)}</span>
              <span className="df-tasks__hint">
                {parts.map(({ text, match }, i) =>
                  // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one snippet never reorder
                  match ? <mark key={i}>{text}</mark> : <span key={i}>{text}</span>,
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
