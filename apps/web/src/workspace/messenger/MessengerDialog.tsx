import { type JSX, useEffect } from 'react';
import { Dialog } from '../ui/Dialog';
import { loadMessenger } from './loadMessenger';

export interface MessengerDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  /** Whether the relay offers the messenger. Nothing of it is downloaded before that. */
  readonly available: boolean;
}

/**
 * The topbar's way into DayFlow Messenger (ADR-0015). The chat client arrives in a later phase;
 * until then this says so plainly instead of showing controls that do nothing.
 */
export function MessengerDialog({ open, onClose, available }: MessengerDialogProps): JSX.Element {
  useEffect(() => {
    // The screens will report a failed download; until they exist there is nobody to tell.
    if (open && available) loadMessenger().catch(() => undefined);
  }, [open, available]);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="DayFlow Messenger"
      description="Private chat, calls and file sharing between DayFlow users."
    >
      <p>Messenger isn’t available yet. We’re still building it.</p>
      <p>When it’s ready, you’ll open your conversations here.</p>
    </Dialog>
  );
}
