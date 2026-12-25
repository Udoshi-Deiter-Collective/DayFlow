import { eventually } from './relay-harness.js';
import { object, required, text } from './support.js';

const MAIL_URL = required('MESSENGER_IT_MAIL_URL');

async function read(path: string): Promise<Readonly<Record<string, unknown>>> {
  const response = await fetch(`${MAIL_URL}/api/v1/${path}`, {
    signal: AbortSignal.timeout(5_000),
  });
  return object(await response.json().catch(() => null));
}

/** The newest sign-in code sent to this address after `known`, the IDs of its earlier mails. */
export async function codeFor(email: string, known: ReadonlySet<string>): Promise<string> {
  let code: string | null = null;
  await eventually(
    async () => {
      for (const id of await mailsTo(email)) {
        if (known.has(id)) continue;
        code = /\b(\d{3}-\d{3})\b/.exec(text((await read(`message/${id}`))['Text']))?.[1] ?? null;
        if (code !== null) return true;
      }
      return false;
    },
    { timeoutMs: 20_000 },
  );
  if (code === null) throw new Error('No code in the mail');
  return code;
}

/** IDs, newest first. */
export async function mailsTo(email: string): Promise<readonly string[]> {
  const { messages } = await read(`search?query=${encodeURIComponent(`to:"${email}"`)}`);
  return Array.isArray(messages) ? messages.map((mail) => text(object(mail)['ID'])) : [];
}

export interface Mail {
  readonly subject: string;
  readonly text: string;
}

/** Every mail to this address, oldest first. */
export async function mailsFor(email: string): Promise<readonly Mail[]> {
  const ids = [...(await mailsTo(email))].reverse();
  const mails = await Promise.all(ids.map((id) => read(`message/${id}`)));
  return mails.map((mail) => ({ subject: text(mail['Subject']), text: text(mail['Text']) }));
}
