import type { OpenRequest } from './openRequest';

/** What Glance takes as a wish to open the messenger. Apart, so that only Glance loads it. */

const OPEN =
  /^(?:open|show)\s+(?:my\s+)?(?:messages|messenger|chats?)(?:\s+(?:with|from)\s+(.{1,60}?))?[.!?]?$/i;

/** Null: not such a command. It is answered here, so it never reaches an AI provider. */
export function matchOpenMessages(text: string): OpenRequest | null {
  const found = OPEN.exec(text.trim());
  return found === null ? null : { name: found[1]?.trim() ?? null };
}
