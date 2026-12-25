import type { PersonTrust } from '@dayflow/messenger';
import type { AppConversations, AppTrust } from './clientHolder';
import { createObservable } from './observable';

/**
 * Stands in for what the package cannot do before plan 04-03. The package's own functions take their
 * place as soon as it has them. Nothing here pretends to have worked.
 */
const refuse = async (): Promise<never> => {
  throw new Error('Not built yet');
};

export function notYet(): Pick<
  AppConversations,
  | 'nothingToAnswer'
  | 'createGroup'
  | 'invite'
  | 'removeFromGroup'
  | 'leave'
  | 'hide'
  | 'names'
  | 'rememberNames'
  | 'draft'
  | 'setDraft'
> {
  const drafts = new Map<string, string>();
  return {
    nothingToAnswer: refuse,
    createGroup: refuse,
    invite: refuse,
    removeFromGroup: refuse,
    leave: refuse,
    hide: refuse,
    names: createObservable<Readonly<Record<string, string>>>({}),
    rememberNames: async () => undefined,
    // In memory only: until the package can encrypt them, nothing is written to the disk.
    draft: async (roomId) => drafts.get(roomId) ?? '',
    setDraft: async (roomId, text) => {
      drafts.set(roomId, text);
    },
  };
}

export const noTrust: AppTrust = {
  person: (userId) =>
    createObservable<PersonTrust>({
      userId,
      confirmed: false,
      changedAfterConfirmed: false,
      changedAt: null,
      hasUnconfirmedDevice: false,
    }),
  sendWithoutChecking: refuse,
};
