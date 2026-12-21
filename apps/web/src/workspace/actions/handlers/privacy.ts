import type { PrivacyActionId } from '@dayflow/ui';
import { useBoard } from '../../state/boardStore';
import type { ActionHandler } from '../types';

/** The Privacy Curtain (TUNE-04, `P`). 05-25 owns redaction; this only toggles it. */
export function usePrivacyHandlers(): Record<PrivacyActionId, ActionHandler> {
  const { togglePrivacy } = useBoard();
  return {
    'privacy:curtain': () => togglePrivacy(),
  };
}
