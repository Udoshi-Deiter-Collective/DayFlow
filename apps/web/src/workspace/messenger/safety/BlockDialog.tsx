import { type JSX, useEffect, useRef, useState } from 'react';
import { ChatNames, FAILED, Failure, MessageDialog, nameFor, useAttempt } from '../MessageDialog';
import { MessengerScreen } from '../MessengerScreen';
import { ReportForm, type ReportFormProps } from './ReportDialog';
import { blockLabel, type SharedChat } from './sharedChats';

export interface BlockDialogProps {
  readonly name: string;
  /** Chats that both have joined. Null while this device does not know them yet. */
  readonly chats: readonly SharedChat[] | null;
  readonly isOffline: boolean;
  readonly masked: boolean;
  /** For "Report first". Null: there is no message to report. */
  readonly report: Omit<ReportFormProps, 'onBlock' | 'onClose' | 'masked' | 'isOffline'> | null;
  /** False: the relay did not say yes. */
  readonly onBlock: () => Promise<boolean>;
  /** Takes these chats off the list at once (D-03). */
  readonly onHide: (roomIds: readonly string[]) => Promise<unknown>;
  readonly onClose: () => void;
}

/** M6, block. It says what follows before anyone presses, and offers the report first (T-04-22). */
export function BlockDialog(props: BlockDialogProps): JSX.Element {
  const { name, chats, isOffline, masked, report, onClose } = props;
  const [view, setView] = useState<'question' | 'report' | 'done'>('question');
  const [hasLeft, setHasLeft] = useState(false);
  const { isWorking, hasFailed, attempt } = useAttempt();
  // The list may arrive or change while the relay answers.
  const latest = useRef(chats);
  useEffect(() => {
    latest.current = chats;
  }, [chats]);

  const block = async (): Promise<void> => {
    if (!(await attempt(props.onBlock))) return;
    const shared = latest.current;
    setHasLeft(shared === null || shared.length > 0);
    setView('done');
    // Also if this dialog was closed meanwhile. Without it they go a few seconds later.
    if (shared !== null && shared.length > 0) {
      await props.onHide(shared.map(({ roomId }) => roomId)).catch(() => undefined);
    }
  };
  const who = nameFor(name, masked);
  const Who = masked ? 'This person' : name;
  const hasChats = chats !== null && chats.length > 0;
  const mayHaveChats = chats === null || hasChats;
  return (
    <MessageDialog onClose={onClose} closeOnBackdrop={view !== 'report'}>
      {view === 'report' && report !== null ? (
        <ReportForm
          key="report"
          {...report}
          {...{ masked, isOffline }}
          onBlock={() => setView('question')}
          onClose={() => setView('question')}
        />
      ) : view === 'done' ? (
        <MessengerScreen
          key="done"
          heading={`${Who} is blocked`}
          actions={[{ label: 'Done', style: 'primary', onPress: onClose }]}
        >
          {hasLeft ? <p>Leaving the shared chats usually takes a few seconds.</p> : null}
        </MessengerScreen>
      ) : (
        <MessengerScreen
          key="question"
          heading={`Block ${who}?`}
          status={isWorking ? 'Blocking…' : ''}
          actions={[
            { label: 'Cancel', style: 'primary', isBusy: isWorking, onPress: onClose },
            ...(report === null
              ? []
              : [
                  {
                    label: 'Report first',
                    isBusy: isWorking,
                    onPress: () => setView('report'),
                  },
                ]),
            {
              label: blockLabel(chats),
              style: 'danger',
              isBusy: isWorking,
              onPress: () => void block(),
            },
          ]}
        >
          <ul>
            <li>{Who} can’t write to you or invite you any more.</li>
            <li>
              {Who} isn’t told.{mayHaveChats ? ` ${Who} can see that you left.` : null}
            </li>
            {hasChats ? (
              <li>
                You leave every chat and group you share:
                <ChatNames chats={chats} masked={masked} />
              </li>
            ) : chats === null ? (
              <li>You also leave any other chat or group you share.</li>
            ) : null}
            <li>Open invitations to groups with {who} are declined too.</li>
            {mayHaveChats ? (
              <li>If you unblock {who} later, you don’t come back into these groups.</li>
            ) : null}
          </ul>
          {mayHaveChats ? (
            <p>
              These chats disappear from your list. What you wrote stays with the others, and you
              can’t delete it after this. If you want to report messages, do that first.
            </p>
          ) : null}
          <Failure isShown={hasFailed}>
            {isOffline ? 'You need a connection to block someone.' : FAILED}
          </Failure>
        </MessengerScreen>
      )}
    </MessageDialog>
  );
}
