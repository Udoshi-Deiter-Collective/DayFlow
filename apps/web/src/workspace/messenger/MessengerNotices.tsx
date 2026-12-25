import { type JSX, useMemo, useState } from 'react';
import { relayClient } from '../api/relayClient';
import {
  createNoticeApi,
  isMineSaid,
  type Note,
  type NoticeApi,
  readNote,
  sayMine,
} from './notices';
import { StartedAgainNotice } from './StartedAgainNotice';
import { WaitNotice } from './WaitNotice';

const relay = createNoticeApi(relayClient);

/** What was answered or put off since DayFlow was opened. A reload shows it again. */
const putOff = new Set<string>();

export interface MessengerNoticesProps {
  /** What the sign-in said, as it came. */
  readonly note: unknown;
  readonly onOpenMessenger: () => void;
  readonly onOpenAccount: () => void;
  readonly api?: NoticeApi;
  readonly storage?: Pick<Storage, 'getItem' | 'setItem'>;
}

/**
 * Above the board on an approved device: the notice that messages were started again elsewhere,
 * or that someone waits to do so. The mark comes first, and never both at once.
 */
export function MessengerNotices({
  note,
  onOpenMessenger,
  onOpenAccount,
  api = relay,
  storage = localStorage,
}: MessengerNoticesProps): JSX.Element | null {
  const said = useMemo(() => readNote(note), [note]);
  /** A mark that the relay named after there was nothing left to stop. */
  const [found, setFound] = useState<Note | null>(null);
  const [, setChanges] = useState(0);
  const shown = found ?? said;
  if (shown === null || putOff.has(shown.id)) return null;

  const hide = (id: string): void => {
    putOff.add(id);
    setChanges((n) => n + 1);
  };

  if (shown.kind === 'mark') {
    return (
      <StartedAgainNotice at={shown.at} onCheck={onOpenMessenger} onLater={() => hide(shown.id)} />
    );
  }
  if (isMineSaid(storage, shown.id)) return null;
  return (
    <WaitNotice
      key={shown.id}
      endsAt={shown.endsAt}
      isReady={shown.isReady}
      onStop={async () => {
        const stopped = await api.stopWait(shown.id);
        if (stopped.kind === 'nothing') {
          // If messages were started again meanwhile, that notice follows this one.
          const mark = await api.mark().catch(() => null);
          if (mark !== null && mark !== 'unknown' && mark.mustAnswer) {
            setFound({ kind: 'mark', id: mark.id, at: mark.at });
          }
        }
        return stopped;
      }}
      onMine={() => {
        sayMine(storage, shown.id);
        hide(shown.id);
      }}
      onPress={(button) => {
        if (button === 'account') return onOpenAccount();
        hide(shown.id);
        if (button === 'messenger') onOpenMessenger();
      }}
    />
  );
}
