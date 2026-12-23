import { type JSX, useEffect, useState } from 'react';
import { type UnusedFiles as Found, fileSizeText } from '../../content-host/attachment-types';
import { contentClient } from '../../content-host/content-client';
import { flushOpenText } from '../state/openText';
import { showToast } from '../ui/Toast';

const filesText = ({ count, bytes }: Found): string =>
  `${count} ${count === 1 ? 'file' : 'files'} (${fileSizeText(bytes)})`;

/** Files no page uses any more. Deleting them is the user's choice, and is asked twice. */
export function UnusedFiles({ scope }: { readonly scope: string }): JSX.Element | null {
  const [found, setFound] = useState<Found | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);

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

  if (found === null || found.count === 0) return null;

  const remove = async (): Promise<void> => {
    setBusy(true);
    try {
      // A page may have a file back through Undo that is not saved yet.
      await flushOpenText();
      const gone = await contentClient().request<Found>('attachments-delete-unused', { scope });
      showToast(`Deleted ${filesText(gone)}`);
      setFound(null);
    } catch {
      showToast('The files were not deleted. Try again.');
      setBusy(false);
      setAsking(false);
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
              // biome-ignore lint/a11y/noAutofocus: the button just pressed was replaced by this one
              autoFocus
              onClick={() => setAsking(false)}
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
          <button type="button" className="df-bento-pill-btn" onClick={() => setAsking(true)}>
            Delete unused files
          </button>
        )}
      </div>
    </div>
  );
}
