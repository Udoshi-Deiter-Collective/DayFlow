/**
 * Links into other messaging apps (DF-172: handoff only). No text, link or number goes into the
 * address: an invite link is a secret, and an address is seen by the other company's server. The
 * person pastes it themselves, inside their own app.
 */

export type HandoffApp = 'whatsapp' | 'messenger' | 'instagram' | 'imessage';

export interface Handoff {
  readonly app: HandoffApp;
  readonly label: string;
  readonly href: string;
}

const ALL: readonly Handoff[] = [
  { app: 'whatsapp', label: 'Message on WhatsApp', href: 'https://wa.me/' },
  { app: 'messenger', label: 'Message on Messenger', href: 'https://www.messenger.com/' },
  { app: 'instagram', label: 'Message on Instagram', href: 'https://ig.me/' },
  { app: 'imessage', label: 'Message with iMessage', href: 'sms:' },
];

/** iMessage exists on Apple devices only; elsewhere `sms:` would open something else or nothing. */
export const handoffs = (userAgent: string): readonly Handoff[] =>
  /iPhone|iPad|iPod|Macintosh/.test(userAgent) ? ALL : ALL.filter((h) => h.app !== 'imessage');
