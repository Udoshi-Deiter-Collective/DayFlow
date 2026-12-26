/**
 * Saving one's own copy of the chats. The server cannot read them (end-to-end encryption), so only
 * a device with the keys can make this export.
 */

import type { MessengerConversations, TimelineItem } from '@dayflow/messenger';
import { downloadFile, fileNameFrom } from '../state/contentFiles';

export interface SavedChats {
  readonly text: string;
  readonly files: readonly { readonly path: string; readonly content: Blob }[];
  /** Files and messages that this device could not open. */
  readonly missing: number;
}

export const collectChats = async (
  conversations: MessengerConversations,
  titleFor: (roomId: string) => string,
  nameFor: (userId: string) => string,
  signal: AbortSignal,
): Promise<SavedChats> => {
  const chats: unknown[] = [];
  const files: { path: string; content: Blob }[] = [];
  let missing = 0;

  const save = async (roomId: string, item: TimelineItem): Promise<unknown> => {
    const { body } = item;
    const base = { from: nameFor(item.senderId), sentAt: new Date(item.sentAt).toISOString() };
    if (body.kind === 'text') return { ...base, text: body.text };
    if (body.kind === 'waiting_for_key' || body.kind === 'unreadable') missing += 1;
    if (body.kind !== 'file') return { ...base, kind: body.kind };
    const path = `files/${files.length + 1}-${fileNameFrom(body.name)}`;
    const content =
      item.eventId === null
        ? null
        : await conversations
            .openFile(roomId, item.eventId, () => undefined, signal)
            .catch(() => null);
    if (content === null) {
      missing += 1;
      return { ...base, text: body.text, fileName: body.name };
    }
    files.push({ path, content });
    return { ...base, text: body.text, fileName: body.name, savedAs: path };
  };

  for (const { roomId } of conversations.list.getSnapshot()) {
    signal.throwIfAborted();
    while ((await conversations.showEarlier(roomId)) === 'more') signal.throwIfAborted();
    const messages: unknown[] = [];
    // One at a time, so that a long history does not load all its files at once.
    for (const item of conversations.timeline(roomId).getSnapshot()) {
      messages.push(await save(roomId, item));
    }
    chats.push({ chat: titleFor(roomId), messages });
  }
  return {
    text: JSON.stringify({ savedAt: new Date().toISOString(), chats }, null, 2),
    files,
    missing,
  };
};

/** One ZIP file with the messages and every file that could be opened. */
export const downloadChats = async (saved: SavedChats): Promise<void> => {
  const { zipFiles } = await import('../state/zip');
  const zip = await zipFiles([
    { path: 'messages.json', content: new Blob([saved.text]) },
    ...saved.files,
  ]);
  downloadFile('dayflow-messages.zip', 'application/zip', zip);
};
