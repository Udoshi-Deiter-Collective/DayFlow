import type { AppConversations } from '../clientHolder';

const WRITE_AFTER_MS = 300;

/** Keeps the unsent text of one chat, writing one after another so that the last one stays. */
export function createDraftKeeper(
  { draft, setDraft }: Pick<AppConversations, 'draft' | 'setDraft'>,
  roomId: string,
) {
  let unwritten: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let writing: Promise<void> = Promise.resolve();
  const flush = (): Promise<void> => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    const text = unwritten;
    unwritten = null;
    if (text !== null) {
      writing = writing.then(() => setDraft(roomId, text)).catch(() => undefined);
    }
    return writing;
  };
  return {
    load: (): Promise<string> => draft(roomId).catch(() => ''),
    set: (text: string): void => {
      unwritten = text;
      timer ??= setTimeout(() => void flush(), WRITE_AFTER_MS);
    },
    flush,
  };
}
