/**
 * A Web Push message with no body (RFC 8030 and VAPID, RFC 8292). It carries nothing at all: the
 * service worker of the device shows a fixed sentence. So there is nothing to encrypt, and the push
 * service of the browser maker learns only that something happened.
 */

import { createPublicKey, type KeyObject, sign } from 'node:crypto';

/** The push services of the browsers. The address comes from a browser, so no other is called. */
const PUSH_HOSTS: readonly RegExp[] = [
  /^fcm\.googleapis\.com$/,
  /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/,
  /^([a-z0-9-]+\.)*push\.apple\.com$/,
  /^([a-z0-9-]+\.)*notify\.windows\.com$/,
];

export function isPushEndpoint(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return (
    url.protocol === 'https:' &&
    url.port === '' &&
    url.username === '' &&
    url.password === '' &&
    PUSH_HOSTS.some((host) => host.test(url.hostname))
  );
}

/** The public key in the form the browser's `applicationServerKey` wants. */
export function vapidPublicKey(privateKey: KeyObject): string {
  const { x, y } = createPublicKey(privateKey).export({ format: 'jwk' });
  if (x === undefined || y === undefined) throw new Error('Not a P-256 key');
  return Buffer.concat([
    Buffer.from([4]),
    Buffer.from(x, 'base64url'),
    Buffer.from(y, 'base64url'),
  ]).toString('base64url');
}

const part = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url');

export type PushFetch = (
  url: string,
  init: { method: 'POST'; headers: Record<string, string>; redirect: 'error'; signal: AbortSignal },
) => Promise<{ readonly status: number }>;

/** `gone`: the subscription ended and is to be deleted. */
export type PushOutcome = 'sent' | 'gone' | 'failed';

export async function sendEmptyPush(input: {
  readonly endpoint: string;
  readonly privateKey: KeyObject;
  readonly subject: string;
  readonly now: number;
  readonly fetch: PushFetch;
}): Promise<PushOutcome> {
  const { endpoint, privateKey, subject, now } = input;
  if (!isPushEndpoint(endpoint)) return 'gone';
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({
    aud: new URL(endpoint).origin,
    exp: Math.floor(now / 1000) + 12 * 3600,
    sub: subject,
  })}`;
  const signature = sign('sha256', Buffer.from(unsigned), {
    key: privateKey,
    dsaEncoding: 'ieee-p1363',
  }).toString('base64url');
  try {
    const { status } = await input.fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `vapid t=${unsigned}.${signature}, k=${vapidPublicKey(privateKey)}`,
        // A day: later than that, the board says it better.
        TTL: '86400',
        Urgency: 'normal',
        'Content-Length': '0',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (status === 404 || status === 410) return 'gone';
    return status >= 200 && status < 300 ? 'sent' : 'failed';
  } catch {
    return 'failed';
  }
}
