import { useEffect, useRef, useState } from 'react';
import type { AppConversations } from '../../clientHolder';
import { isTooLarge, TOO_LARGE } from './fileText';

export type UploadStep = 'locking' | 'sending';

export interface FileDraftState {
  /** Chosen and not sent yet. It stays after a break, so that it need not be chosen again. */
  readonly file: File | null;
  readonly step: UploadStep | null;
  readonly percent: number;
  readonly hasFailed: boolean;
  /** Why a file was not taken. */
  readonly problem: string;
}

const NOTHING: FileDraftState = {
  ...{ file: null, step: null, percent: 0 },
  ...{ hasFailed: false, problem: '' },
};

/** The one file that goes with the next message of a chat. */
export function useFileDraft(conversations: Pick<AppConversations, 'sendFile'>, roomId: string) {
  const [state, setState] = useState(NOTHING);
  const stopper = useRef<AbortController | null>(null);
  const isUploading = state.step !== null;

  // Whoever leaves the chat stops the upload: nothing is sent behind their back.
  useEffect(() => () => stopper.current?.abort(), []);
  useEffect(() => {
    if (!isUploading) return;
    const ask = (event: BeforeUnloadEvent): void => event.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [isUploading]);

  return {
    ...state,
    isUploading,
    choose: (file: File): void => {
      if (stopper.current !== null) return;
      // Before anything of it is read.
      setState(isTooLarge(file) ? { ...NOTHING, problem: TOO_LARGE } : { ...NOTHING, file });
    },
    remove: (): void => {
      stopper.current?.abort();
      setState(NOTHING);
    },
    stop: (): void => stopper.current?.abort(),
    /** True: the message is written, and the draft is empty again. */
    send: async (text: string, replyTo: string | null): Promise<boolean> => {
      const { file } = state;
      if (file === null || stopper.current !== null) return false;
      const stop = new AbortController();
      stopper.current = stop;
      setState({ ...NOTHING, file, step: 'locking' });
      try {
        await conversations.sendFile(
          roomId,
          { file, name: file.name, text, ...(replyTo === null ? {} : { replyTo }) },
          (step, percent) =>
            setState((was) => (was.file === file ? { ...was, step, percent } : was)),
          stop.signal,
        );
        setState(NOTHING);
        return true;
      } catch (error) {
        const code = (error as { readonly code?: unknown } | null)?.code;
        // After a stop the file is still there, without a complaint.
        setState((was) =>
          was.file === file ? { ...NOTHING, file, hasFailed: code !== 'stopped' } : was,
        );
        return false;
      } finally {
        stopper.current = null;
      }
    },
  };
}
export type FileDraft = ReturnType<typeof useFileDraft>;
