import type { OutgoingContent, TimelineItem } from '@dayflow/messenger';
import { type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import type { AppConversations } from '../clientHolder';
import { createDraftKeeper } from './draftKeeper';

/**
 * The writing field of one chat. A text leaves the field only once the package has taken it, and an
 * edit never touches the unsent text.
 */
export function useComposer(
  conversations: AppConversations,
  roomId: string,
  field: RefObject<HTMLTextAreaElement | null>,
) {
  const keeper = useMemo(() => createDraftKeeper(conversations, roomId), [conversations, roomId]);
  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState<TimelineItem | null>(null);
  const [edit, setEdit] = useState<{ readonly target: string; readonly text: string } | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);
  const hasTyped = useRef(false);

  useEffect(() => {
    let isCurrent = true;
    void keeper.load().then((draft) => {
      if (isCurrent && !hasTyped.current) setText(draft);
    });
    const flush = (): void => void keeper.flush();
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', flush);
    return () => {
      isCurrent = false;
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', flush);
      flush();
    };
  }, [keeper]);

  const focusField = (): void => {
    // After a menu or a dialog has given the focus back.
    setTimeout(() => field.current?.focus(), 0);
  };
  const type = (next: string): void => {
    setHasFailed(false);
    if (edit !== null) {
      setEdit({ ...edit, text: next });
      return;
    }
    hasTyped.current = true;
    setText(next);
    keeper.set(next);
  };
  const cancel = (): void => {
    if (edit !== null) setEdit(null);
    else setReplyTo(null);
    setHasFailed(false);
    focusField();
  };
  /** Null: there is nothing to send. */
  const content = (): OutgoingContent | null => {
    const written = (edit?.text ?? text).trim();
    if (written === '') return null;
    if (edit !== null) return { kind: 'edit', target: edit.target, text: written };
    const answered = replyTo?.eventId ?? null;
    return { kind: 'text', text: written, ...(answered === null ? {} : { replyTo: answered }) };
  };
  const send = async (outgoing: OutgoingContent): Promise<void> => {
    setIsBusy(true);
    setHasFailed(false);
    try {
      await conversations.send(roomId, outgoing);
      if (outgoing.kind === 'edit') setEdit(null);
      else {
        setText('');
        setReplyTo(null);
        keeper.set('');
        await keeper.flush();
      }
    } catch {
      setHasFailed(true);
    }
    setIsBusy(false);
    focusField();
  };
  /** A file went out with the text. */
  const clear = async (): Promise<void> => {
    setText('');
    setReplyTo(null);
    keeper.set('');
    await keeper.flush();
    focusField();
  };
  return {
    clear,
    text: edit?.text ?? text,
    ...{ replyTo, isEditing: edit !== null, isBusy, hasFailed },
    ...{ type, cancel, content, send },
    reply: (item: TimelineItem): void => {
      setEdit(null);
      setReplyTo(item);
      focusField();
    },
    edit: (target: string, current: string): void => {
      setEdit({ target, text: current });
      focusField();
    },
  };
}
