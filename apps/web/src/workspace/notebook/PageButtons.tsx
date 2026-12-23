import type { JSX } from 'react';
import type { PageRecord } from '../../content-host/page-types';
import { MaskedText } from '../privacy/MaskedText';
import { pageLabel } from './notebookModel';

export interface PageButtonsProps {
  readonly label: string;
  readonly pages: readonly PageRecord[];
  readonly openId: string | null;
  readonly masked: boolean;
  readonly onOpen: (id: string) => void;
}

/** A flat list of pages, for pinned pages and for the pages with a tag. */
export function PageButtons(props: PageButtonsProps): JSX.Element {
  const { label, pages, openId, masked, onOpen } = props;
  return (
    <ul className="df-notebook__list" aria-label={label}>
      {pages.map((page) => (
        <li key={page.id}>
          <button
            type="button"
            className="df-notebook__row"
            {...(page.id === openId ? { 'aria-current': 'page' as const } : {})}
            onClick={() => onOpen(page.id)}
          >
            <span className="df-notebook__row-title">
              <MaskedText text={pageLabel(page)} masked={masked} />
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
