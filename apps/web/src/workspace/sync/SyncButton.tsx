import type { JSX } from 'react';
import { Icon } from '../ui/Icon';
import { openSyncDialog, type SyncStatus, useSyncState } from './syncStatus';

const labelOf = (status: SyncStatus): string => {
  switch (status.kind) {
    case 'locked':
      return 'Unlock sync';
    case 'on':
      if (status.problem === 'offline') return 'Sync paused';
      if (status.problem !== null) return 'Sync problem';
      return status.syncedAt === null ? 'Syncing…' : 'Synced';
    default:
      return 'Sync';
  }
};

/** Shows how sync stands and opens its settings. Absent until sync can be used. */
export function SyncButton(): JSX.Element | null {
  const { status } = useSyncState();
  if (status.kind === 'unknown') return null;
  return (
    <button type="button" className="df-bento-pill-btn" onClick={() => openSyncDialog()}>
      <Icon name="refresh-cw" size={14} />
      <span>{labelOf(status)}</span>
    </button>
  );
}
