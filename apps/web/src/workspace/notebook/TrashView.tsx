import { type JSX, useEffect, useRef } from 'react';
import type { PageRecord } from '../../content-host/page-types';
import { MaskedText } from '../privacy/MaskedText';
import { Icon } from '../ui/Icon';
import { pageLabel, trashedPages } from './notebookModel';

export interface TrashViewProps {
  readonly pages: readonly PageRecord[];
  readonly masked: boolean;
  readonly onRestore: (page: PageRecord) => void;
  readonly onClose: () => void;
}

/** Pages in the trash. They stay there until restored; nothing is deleted for good. */
export function TrashView({ pages, masked, onRestore, onClose }: TrashViewProps): JSX.Element {
  const trashed = trashedPages(pages);
  const back = useRef<HTMLButtonElement | null>(null);
  // The button that opened this view is gone, and keyboard focus with it.
  useEffect(() => back.current?.focus(), []);
  return (
    <section className="df-notebook__trash" aria-label="Trash">
      <button ref={back} type="button" className="df-bento-pill-btn" onClick={onClose}>
        <Icon name="arrow-left" size={16} />
        <span>Back to pages</span>
      </button>
      <h2 className="df-bento-title">Trash</h2>
      {trashed.length === 0 ? <p className="df-tasks__empty">The trash is empty.</p> : null}
      <ul className="df-notebook__list">
        {trashed.map(({ page, inside }) => {
          const name = masked ? 'hidden page' : pageLabel(page);
          return (
            <li key={page.id} className="df-notebook__trash-row">
              <span className="df-notebook__row-title">
                <MaskedText text={pageLabel(page)} masked={masked} />
                {inside > 0 ? (
                  <span className="df-tasks__hint">
                    {` with ${inside} ${inside === 1 ? 'page' : 'pages'} inside`}
                  </span>
                ) : null}
              </span>
              <button
                type="button"
                className="df-bento-pill-btn"
                aria-label={`Restore ${name}`}
                onClick={() => onRestore(page)}
              >
                Restore
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
