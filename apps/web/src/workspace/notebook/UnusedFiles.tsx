import { type JSX, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { type UnusedFiles as Found, fileSizeText } from '../../content-host/attachment-types';
import { contentClient } from '../../content-host/content-client';
import { flushOpenText } from '../state/openText';
import { showToast } from '../ui/Toast';

const filesText = ({ ids, bytes }: Found): string =>
  `${ids.length} ${ids.length === 1 ? 'file' : 'files'} (${fileSizeText(bytes)})`;

/** Files no page uses any more. Deleting them is the user's choice, and is asked twice. */
export interface UnusedFilesProps {
  readonly scope: string;
  /** Called when this has nothing left to show, so focus can go somewhere useful. */
  readonly onGone: () => void;
}

export function UnusedFiles({ scope, onGone }: UnusedFilesProps): JSX.Element | null {
  const [found, setFound] = useState<Found | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const askButton = useRef<HTMLButtonElement | null>(null);
  const keepButton = useRef<HTMLButtonElement | null>(null);
  /** Each button replaces the one just pressed, which takes keyboard focus with it. */
  const show = (next: boolean): void => {
    flushSync(() => {
      setBusy(false);
      setAsking(next);
    });
    (next ? keepButton : askButton).current?.focus();
  };

  useEffect(() => {
    let current = true;
    contentClient()
      .request<Found>('attachments-unused', { scope })
      .then(
        (next) => current && setFound(next),
        () => {
          // Nothing is offered when the answer is unknown.
        },
      );
    return () => {
      current = false;
    };
  }, [scope]);

  if (found === null || found.ids.length === 0) return null;

  /** Look again first: pages may have changed since this view opened. */
  const ask = async (): Promise<void> => {
    setBusy(true);
    try {
      await flushOpenText();
      const now = await contentClient().request<Found>('attachments-unused', { scope });
      setFound(now);
      if (now.ids.length === 0) onGone();
      else show(true);
    } catch {
      showToast('Unused files could not be checked. Try again.');
      show(false);
    }
  };

  const remove = async (): Promise<void> => {
    setBusy(true);
    try {
      // A page may have a file back through Undo that is not saved yet.
      await flushOpenText();
      const { ids } = found;
      const request = contentClient().request<Found>('attachments-delete-unused', { scope, ids });
      showToast(`Deleted ${filesText(await request)}`);
      setFound(null);
      onGone();
    } catch {
      showToast('The files were not deleted. Try again.');
      show(false);
    }
  };

  return (
    <div className="df-tasks__notice" role="status">
      <p>
        {asking
          ? `Delete ${filesText(found)} for good? This cannot be undone.`
          : `${filesText(found)} no longer on any page.`}
      </p>
      <div className="df-tasks__notice-actions">
        {asking ? (
          <>
            <button
              type="button"
              className="df-bento-pill-btn"
              disabled={busy}
              ref={keepButton}
              onClick={() => show(false)}
            >
              Keep them
            </button>
            <button
              type="button"
              className="df-bento-pill-btn df-cal-btn-danger"
              disabled={busy}
              onClick={() => void remove()}
            >
              Delete for good
            </button>
          </>
        ) : (
          <button
            ref={askButton}
            type="button"
            className="df-bento-pill-btn"
            disabled={busy}
            onClick={() => void ask()}
          >
            Delete unused files
          </button>
        )}
      </div>
    </div>
  );
}
