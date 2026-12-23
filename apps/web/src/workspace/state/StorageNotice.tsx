import { type JSX, useState } from 'react';
import { contentClient } from '../../content-host/content-client';

const NOTICE_SEEN_KEY = 'storage-notice-seen';

/** Ask the browser not to clear this site's data; false when it declines. */
const keepStorage = async (): Promise<boolean> => {
  if (!navigator.storage?.persist) return true;
  return (await navigator.storage.persisted()) || navigator.storage.persist();
};

export interface StorageNotice {
  /** Call after something was saved. */
  readonly check: () => Promise<void>;
  readonly notice: JSX.Element | null;
}

/** Tells the user, once, when the browser may clear what they save here. */
export const useStorageNotice = (scope: string): StorageNotice => {
  const [mayBeCleared, setMayBeCleared] = useState(false);
  const check = async (): Promise<void> => {
    if (await keepStorage().catch(() => false)) return;
    const seen = contentClient().request<string | null>('meta-read', {
      scope,
      key: NOTICE_SEEN_KEY,
    });
    setMayBeCleared((await seen.catch(() => null)) === null);
  };
  const dismiss = (): void => {
    setMayBeCleared(false);
    void contentClient()
      .request('meta-write', { scope, key: NOTICE_SEEN_KEY, value: '1' })
      .catch(() => {
        // It may show once more later.
      });
  };
  const notice = mayBeCleared ? (
    <div className="df-tasks__notice" role="status">
      <p>
        Your browser may clear saved tasks and pages if the device runs low on space. Export a copy
        to be safe.
      </p>
      <button type="button" className="df-bento-pill-btn" onClick={dismiss}>
        Got it
      </button>
    </div>
  ) : null;
  return { check, notice };
};
