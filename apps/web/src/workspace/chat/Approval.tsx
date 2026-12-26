/** Approving another browser of one's own: it asks, this one compares pictures with it. */

import type { JSX } from 'react';
import { Dialog } from '../ui/Dialog';
import type { ChatStore } from './store';
import type { Approval, ApprovalStep } from './transport';

export function ApprovalSheet({
  store,
  approval,
}: {
  readonly store: ChatStore;
  readonly approval: Approval;
}): JSX.Element {
  const { stage, isMine } = approval;
  const step = (next: ApprovalStep) => (): void => {
    void store.approve(next).catch(() => undefined);
  };
  const isOver = stage === 'approved' || stage === 'failed';
  const close = isOver ? () => store.dismissApproval() : step('cancel');
  return (
    <Dialog open onClose={close} title="Approve a browser" className="df-chat-sheet">
      {stage === 'asked' ? (
        <p>
          Another browser signed in as you asks to read your encrypted messages. Continue only if
          you are using it yourself right now.
        </p>
      ) : stage === 'waiting' ? (
        <p>Open the messenger in your other browser and continue there.</p>
      ) : stage === 'compare' ? (
        <>
          <p>Do both browsers show these, in this order?</p>
          <ul className="df-chat-pictures">
            {approval.emojis?.map(([picture, name], i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a picture can come twice.
              <li key={`${i}-${name}`}>
                <span aria-hidden="true">{picture}</span>
                <span>{name}</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p>
          {stage === 'failed'
            ? 'The browser was not approved. Nothing was shared. You can try again.'
            : isMine
              ? 'This browser is approved. Earlier messages can be read here now.'
              : 'The other browser is approved.'}
        </p>
      )}
      <div className="df-chat-call__controls">
        {stage === 'asked' ? (
          <button type="button" className="df-chat-btn df-chat-btn--fill" onClick={step('accept')}>
            Continue
          </button>
        ) : null}
        {stage === 'compare' ? (
          <>
            <button type="button" className="df-chat-btn df-chat-btn--fill" onClick={step('match')}>
              They match
            </button>
            <button type="button" className="df-chat-btn" onClick={step('differ')}>
              They differ
            </button>
          </>
        ) : null}
        <button type="button" className="df-chat-btn" onClick={close}>
          {isOver ? 'Close' : 'Cancel'}
        </button>
      </div>
    </Dialog>
  );
}
