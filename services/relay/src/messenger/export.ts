/**
 * The messenger's part of a data export (DF-173). Messages and files are not in it: the server holds
 * only what it cannot read. The person saves those from the app, on a device that has the keys.
 */

import type { LifecycleStore } from './lifecycle-store.js';
import { openReport } from './reports.js';

const MESSAGES_NOTE =
  'Messages and files are end-to-end encrypted: the server cannot read them. Save them in the ' +
  'message settings (“Save my messages and files”), on a device that has your keys.';

export type MessengerExport = (accountId: string) => Promise<object | null>;

export function createMessengerExport({
  store,
  masterKey,
}: {
  readonly store: Pick<LifecycleStore, 'exportData'>;
  readonly masterKey: Buffer;
}): MessengerExport {
  return async (accountId) => {
    const data = await store.exportData(accountId);
    const hasNothing = data.matrixName === null && data.reports.length === 0;
    if (hasNothing) return null;
    return {
      note: MESSAGES_NOTE,
      ...data,
      // Left out when empty: someone who was reported must find no trace of it here.
      reports:
        data.reports.length === 0
          ? undefined
          : data.reports.map(({ sealed, ...report }) => {
              try {
                const content: unknown = JSON.parse(
                  openReport(masterKey, report.id, sealed).toString('utf8'),
                );
                return { ...report, content };
              } catch {
                // A changed master key. The export must still arrive, and say what is missing.
                return { ...report, content: null };
              }
            }),
    };
  };
}
