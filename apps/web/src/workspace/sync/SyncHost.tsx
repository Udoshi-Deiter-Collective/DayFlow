import { type JSX, Suspense, useEffect, useState } from 'react';
import { readAttachment } from '../../content-host/attachment-files';
import { contentClient } from '../../content-host/content-client';
import { lazyPart } from '../../version/lazyPart';
import { relayClient } from '../api/relayClient';
import { createSyncController, type SyncController } from './controller';
import { browserKeyStore } from './keyStore';
import { createVaultApi } from './remotePort';
import { closeSyncDialog, setSyncStatus, useSyncState } from './syncStatus';

const SyncDialog = lazyPart(() => import('./SyncDialog').then((m) => m.SyncDialog));

/** Mounted for the whole workspace while an account is signed in, so sync runs on every page. */
export function SyncHost({ scope }: { readonly scope: string }): JSX.Element | null {
  const { screen, status } = useSyncState();
  const [controller, setController] = useState<SyncController | null>(null);

  useEffect(() => {
    const next = createSyncController({
      scope,
      content: contentClient(),
      vaults: createVaultApi(relayClient),
      keys: browserKeyStore,
      readBytes: readAttachment,
      alone: async (work) =>
        navigator.locks === undefined
          ? work()
          : ((await navigator.locks.request(`dayflow-sync:${scope}`, work)) as Awaited<
              ReturnType<typeof work>
            >),
      visible: () => !document.hidden,
      now: () => Date.now(),
      onStatus: setSyncStatus,
    });
    setController(next);
    const look = (): void => void next.refresh();
    look();
    // Coming back catches up; leaving sends the last edits while the browser still lets us.
    document.addEventListener('visibilitychange', look);
    window.addEventListener('online', look);
    return () => {
      document.removeEventListener('visibilitychange', look);
      window.removeEventListener('online', look);
      next.dispose();
      setSyncStatus({ kind: 'unknown' });
      closeSyncDialog();
    };
  }, [scope]);

  if (screen === null || controller === null) return null;
  return (
    <Suspense fallback={null}>
      <SyncDialog
        key={screen}
        controller={controller}
        status={status}
        startReplacing={screen === 'replace'}
        onClose={closeSyncDialog}
      />
    </Suspense>
  );
}
