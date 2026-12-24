/** What a report may hold, and how it is stored: encrypted, exactly as it was sent (D-16, D-31). */

import { z } from 'zod';
import { decryptSecret, encryptSecret } from '../crypto/envelope.js';
import { localpartOf } from './identifiers.js';

export const REPORT_CATEGORIES = [
  'child_safety',
  'threat',
  'sexual',
  'harassment',
  'spam',
  'other',
] as const;
export type ReportCategory = (typeof REPORT_CATEGORIES)[number];

/** Counted from the day a report was closed. The database refuses less (D-46). */
export const REPORT_RETENTION_DAYS = 180;

const PURPOSE = 'messenger-report';
const MAX_MESSAGES = 50;
const MAX_REASON_LENGTH = 1000;
const MAX_TEXT_LENGTH = 8192;

/** Text only. A link to a file on our server would make a report a way to pass files on. */
const plainText = (maxLength: number) =>
  z
    .string()
    .min(1)
    .max(maxLength)
    .refine((text) => !/mxc:\/\//i.test(text));

const reportSchema = (serverName: string) => {
  const userId = z.string().refine((id) => localpartOf(id, serverName) !== null);
  return z.strictObject({
    reportedUserId: userId,
    category: z.enum(REPORT_CATEGORIES),
    reason: plainText(MAX_REASON_LENGTH),
    messages: z
      .array(
        z.strictObject({
          eventId: z.string().regex(/^\$[A-Za-z0-9_-]{43}$/),
          senderId: userId,
          sentAt: z.iso.datetime({ precision: 3 }),
          text: plainText(MAX_TEXT_LENGTH),
        }),
      )
      .min(1)
      .max(MAX_MESSAGES),
  });
};
export type Report = z.infer<ReturnType<typeof reportSchema>>;

/**
 * Null when the bytes are not a report. They must be what `JSON.stringify` writes, because they are
 * stored as they came: a duplicate key or a broken character would otherwise be kept unchecked.
 */
export function readReport(raw: Buffer, serverName: string): Report | null {
  let sent: unknown;
  try {
    sent = JSON.parse(raw.toString('utf8'));
  } catch {
    return null; // the error quotes the text
  }
  const report = reportSchema(serverName).safeParse(sent);
  return report.success && Buffer.from(JSON.stringify(sent)).equals(raw) ? report.data : null;
}

/** Bound to the ID, so that one report cannot be passed off as another. */
export const sealReport = (masterKey: Buffer, id: string, raw: Buffer): Buffer =>
  encryptSecret(masterKey, raw, id, PURPOSE);

export const openReport = (masterKey: Buffer, id: string, sealed: Buffer): Buffer =>
  decryptSecret(masterKey, sealed, id, PURPOSE);
