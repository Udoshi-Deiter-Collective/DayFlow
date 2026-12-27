/** The Matrix transport, shared between tabs where there are keys to look after. */

import { unproven } from '../api';
import type { MessageTransport } from '../transport';
import { browserLocks, shareAcrossTabs } from './shared-tabs';
import { createIds } from './timeline';
import { createMatrixTransport, type MatrixListeners } from './transport';

export async function connectMatrixTransport(
  accountId: string,
  listeners: MatrixListeners,
  encryption: boolean,
): Promise<MessageTransport> {
  if (!encryption) return createMatrixTransport(accountId, listeners);
  // Without locks two tabs could write to one key store. Chat stays as it is on the relay.
  if (!navigator.locks) throw new Error('This browser cannot keep encryption keys');
  const name = `df-chat-${accountId}`;
  const ids = createIds();
  return shareAcrossTabs({
    name,
    locks: browserLocks(name),
    listeners,
    fromRelay: (m) => ({ ...unproven(m), id: ids.relay(m.id, Date.parse(m.at)) }),
    create: (tell) => createMatrixTransport(accountId, tell, { encryption }),
  });
}
