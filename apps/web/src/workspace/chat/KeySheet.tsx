/** The recovery key: making one to save, and entering it in another browser. Nobody has to. */

import { type JSX, useState } from 'react';
import { Dialog } from '../ui/Dialog';
import type { ChatState, ChatStore } from './store';

export function KeySheet({
  store,
  chat,
  onClose,
}: {
  readonly store: ChatStore;
  readonly chat: ChatState;
  readonly onClose: () => void;
}): JSX.Element {
  const [made, setMade] = useState('');
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState('');
  const [isBusy, setBusy] = useState(false);
  const [isStarting, setStarting] = useState(false);
  const canStartAgain = chat.keys === 'locked' || chat.keys === 'elsewhere';

  const run = (work: () => Promise<string>): void => {
    setBusy(true);
    setProblem('');
    work()
      .then(setProblem, () => setProblem('That did not work. Try again.'))
      .finally(() => setBusy(false));
  };
  const save = (): void =>
    run(async () => {
      setMade(await store.saveRecoveryKey());
      return '';
    });
  const unlock = (): void =>
    run(async () =>
      (await store.unlock(typed)) ? '' : 'That is not the recovery key. Check it and try again.',
    );

  const startAgain = (): void =>
    run(async () => {
      await store.startAgain();
      setStarting(false);
      return '';
    });

  if (isStarting && canStartAgain) {
    return (
      <Dialog open onClose={onClose} title="Start again" className="df-chat-sheet">
        <p>
          Earlier encrypted messages that this browser cannot read will be lost for good. New
          messages will be backed up again, and you can make a new recovery key.
        </p>
        <p>If another browser of yours still shows them, make a recovery key there instead.</p>
        {problem ? <p role="alert">{problem}</p> : null}
        <div className="df-chat-call__controls">
          <button
            type="button"
            className="df-chat-btn df-chat-btn--fill"
            disabled={isBusy}
            onClick={startAgain}
          >
            Lose them and start again
          </button>
          <button type="button" className="df-chat-btn" onClick={() => setStarting(false)}>
            Cancel
          </button>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog open onClose={onClose} title="Recovery key" className="df-chat-sheet">
      {made ? (
        <>
          <p>Save this key somewhere safe. It is shown only now, and replaces any earlier one.</p>
          <p>
            <code className="df-chat-key">{made}</code>
          </p>
        </>
      ) : chat.keys === 'locked' ? (
        <>
          <p>Enter your recovery key to read earlier encrypted messages in this browser.</p>
          <label className="df-chat-label">
            Recovery key
            <input
              value={typed}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setTyped(e.target.value)}
            />
          </label>
        </>
      ) : chat.keys === 'elsewhere' ? (
        <p>
          Earlier encrypted messages are held by another browser of yours. Approve this one from
          there, or make a recovery key there and enter it here.
        </p>
      ) : (
        <p>
          {chat.keys === 'saved'
            ? 'You have a recovery key. With it, another browser can read your encrypted messages.'
            : 'A recovery key lets another browser read your encrypted messages. Without one, signing out of this browser loses them.'}
        </p>
      )}
      {problem ? <p role="alert">{problem}</p> : null}
      <div className="df-chat-call__controls">
        {!made && chat.keys === 'locked' ? (
          <button
            type="button"
            className="df-chat-btn df-chat-btn--fill"
            disabled={isBusy || typed.trim() === ''}
            onClick={unlock}
          >
            Open messages
          </button>
        ) : null}
        {!made && (chat.keys === 'unsaved' || chat.keys === 'saved') ? (
          <button
            type="button"
            className="df-chat-btn df-chat-btn--fill"
            disabled={isBusy}
            onClick={save}
          >
            {chat.keys === 'saved' ? 'Make a new key' : 'Make a recovery key'}
          </button>
        ) : null}
        {!made && canStartAgain ? (
          <button
            type="button"
            className="df-chat-btn"
            disabled={isBusy}
            onClick={() =>
              run(async () => {
                await store.approve('ask');
                onClose();
                return '';
              })
            }
          >
            Approve from another browser
          </button>
        ) : null}
        {!made && canStartAgain ? (
          <button type="button" className="df-chat-btn" onClick={() => setStarting(true)}>
            {chat.keys === 'locked' ? 'I lost the key' : 'That browser is gone'}
          </button>
        ) : null}
        <button type="button" className="df-chat-btn" onClick={onClose}>
          {made ? 'I saved it' : 'Close'}
        </button>
      </div>
    </Dialog>
  );
}
