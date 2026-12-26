/**
 * A request from the board or from Glance to open the messenger, and maybe the chat with someone.
 * The name is matched on this device only, against names that this device already holds.
 */

import { createObservable } from './observable';

export interface OpenRequest {
  /** What the person typed. Null: just the messenger. */
  readonly name: string | null;
}

export const openRequest = createObservable<OpenRequest | null>(null);

const OPEN =
  /^(?:open|show)\s+(?:my\s+)?(?:messages|messenger|chats?)(?:\s+(?:with|from)\s+(.{1,60}?))?[.!?]?$/i;

/** Null: not such a command. It is answered here, so it never reaches an AI provider. */
export function matchOpenMessages(text: string): OpenRequest | null {
  const found = OPEN.exec(text.trim());
  return found === null ? null : { name: found[1]?.trim() ?? null };
}

/** The one chat whose title is that name or begins with it. Null: none, or more than one. */
export function chatNamed(
  chats: readonly { readonly roomId: string; readonly title: string }[],
  name: string,
): string | null {
  const wanted = name.toLocaleLowerCase();
  const titled = chats.map((c) => ({ ...c, title: c.title.toLocaleLowerCase() }));
  const exact = titled.filter((c) => c.title === wanted);
  const found = exact.length > 0 ? exact : titled.filter((c) => c.title.startsWith(wanted));
  return found.length === 1 ? (found[0]?.roomId ?? null) : null;
}
