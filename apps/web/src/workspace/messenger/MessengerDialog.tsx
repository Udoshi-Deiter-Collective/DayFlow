import type { JSX } from 'react';
import { Dialog } from '../ui/Dialog';

export interface MessengerDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

/**
 * The topbar's way into DayFlow Messenger (ADR-0015). The chat client arrives in a later phase;
 * until then this says so plainly instead of showing controls that do nothing.
 */
export function MessengerDialog({ open, onClose }: MessengerDialogProps): JSX.Element {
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
