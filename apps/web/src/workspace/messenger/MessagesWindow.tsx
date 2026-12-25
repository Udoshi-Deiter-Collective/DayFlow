import type { JSX, ReactNode } from 'react';
import { Dialog } from '../ui/Dialog';
import './messagesWindow.css';

/**
 * The chats in a window over the view that is open. Minimized, it goes back to its button in the
 * top bar, which gets the focus. A click beside it does nothing, because leaving a chat gives up a
 * recording and a file that was chosen.
 */
export const MessagesWindow = ({
  onMinimize,
  children,
}: {
  readonly onMinimize: () => void;
  readonly children: ReactNode;
}): JSX.Element => (
  <Dialog
    open
    onClose={onMinimize}
    closeAs="minimize"
    closeOnBackdrop={false}
    title="Messenger"
    className="df-msg-window"
  >
    {children}
  </Dialog>
);
