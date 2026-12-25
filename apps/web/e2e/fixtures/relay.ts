import { generateKeyPairSync, randomBytes } from 'node:crypto';
import type { Page, Route } from '@playwright/test';
import { WEB_URL } from './slot.js';

/**
 * The real relay on a free local port, with its data in memory. Playwright hands it the browser's sync
 * requests, so what is tested is the code that runs in production, without a database.
 */

// Loaded from its build by path: an app may not import a service as a module.
const RELAY = new URL('../../../../services/relay/dist/index.js', import.meta.url).href;

/** Starts the key under which the relay remembers a recent sign-in. */
const RECENT_SIGN_IN = 'recent_sign_in:';

interface RelayModule {
  loadConfig(env: Record<string, string>): unknown;
  createMemoryRepository(): unknown;
  createMemoryChallengeStore(): {
    setJson(key: string, value: unknown, ttlSeconds: number): Promise<void>;
  };
  createMemoryMailer(): { readonly sent: readonly { readonly code?: string }[] };
  buildServer(options: object): Promise<{
    listen(options: { readonly host: string; readonly port: number }): Promise<string>;
    close(): Promise<void>;
  }>;
}

export interface TestRelay {
  /** Sign a page in as a new, approved device of the account. Call before opening the app. */
  signIn(page: Page): Promise<void>;
  /** The newest code sent by email. */
  readonly lastCode: () => string;
  /** Every byte any page has sent to sync. */
  readonly sent: () => Buffer;
  /** Cut or restore the connection of all pages. */
  setOnline(online: boolean): void;
  /** The relay does what the next request to this path asks, but the page gets another answer. */
  replaceNextAnswer(path: string, answer: (route: Route) => Promise<void>): void;
  close(): Promise<void>;
}

export interface TestRelayOptions {
  /** Passkeys need a host name, so their tests use `ORIGIN` of `account.ts`. */
  readonly origin?: string;
  /** Pass the account and sign-in routes on too, with a sign-in that is no longer recent. */
  readonly account?: boolean;
}

export const startRelay = async (
  email: string,
  { origin: webOrigin = WEB_URL, account = false }: TestRelayOptions = {},
): Promise<TestRelay> => {
  const relay = (await import(RELAY)) as RelayModule;
  const { privateKey } = generateKeyPairSync('ed25519');
  const key = (): string => randomBytes(32).toString('base64');
  const mailer = relay.createMemoryMailer();
  const challenges = relay.createMemoryChallengeStore();
  const setJson = challenges.setJson.bind(challenges);
  if (account) {
    challenges.setJson = async (key, value, ttl) => {
      if (!key.startsWith(RECENT_SIGN_IN)) await setJson(key, value, ttl);
    };
  }
  const app = await relay.buildServer({
    config: relay.loadConfig({
      DAYFLOW_PUBLIC_URL: 'http://127.0.0.1:8787',
      DAYFLOW_WEB_ORIGIN: webOrigin,
      DAYFLOW_ALLOW_ORIGINS: webOrigin,
      LOG_LEVEL: 'silent',
      DATABASE_URL: 'postgres://nobody:unused@127.0.0.1:1/none',
      REDIS_URL: 'redis://127.0.0.1:1',
      SMTP_URL: 'smtp://127.0.0.1:1',
      SMTP_FROM: 'DayFlow <no-reply@dayflow.local>',
      DAYFLOW_MASTER_KEY: key(),
      DAYFLOW_TOKEN_HMAC_KEY: key(),
      DAYFLOW_JWT_PRIVATE_KEY: Buffer.from(
        privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      ).toString('base64'),
    }),
    checkDb: async () => true,
    checkRedis: async () => true,
    repo: relay.createMemoryRepository(),
    challenges,
    mailer,
  });
  const origin = await app.listen({ host: '127.0.0.1', port: 0 });
  const post = async (url: string, payload: object, token?: string) =>
    (await (
      await fetch(origin + url, {
        method: 'POST',
        body: JSON.stringify(payload),
        headers: {
          'content-type': 'application/json',
          ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
        },
      })
    ).json()) as Record<string, unknown>;

  let firstToken: string | null = null;
  let online = true;
  let replaced: { readonly path: string; answer(route: Route): Promise<void> } | null = null;
  const sent: Buffer[] = [];

  return {
    signIn: async (page) => {
      const { challengeId } = await post('/v1/auth/email/start', { email });
      const code = mailer.sent.flatMap((m) => m.code ?? []).at(-1);
      const session = await post('/v1/auth/email/verify', { challengeId, code });
      const token = String(session['accessToken']);
      if (firstToken !== null) {
        const { id: deviceId } = session['device'] as { readonly id: string };
        const { verificationCode } = session;
        await post('/v1/devices/approve', { deviceId, verificationCode }, firstToken);
      }
      firstToken ??= token;
      await page.route('**/v1/**', async (route) => {
        const request = route.request();
        const { pathname, search } = new URL(request.url());
        const json = (status: number, body: unknown): Promise<void> =>
          route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
        if (!online) return route.abort('internetdisconnected');
        if (pathname.endsWith('/auth/refresh')) {
          const { account: owner, device } = session;
          return json(200, {
            accessToken: token,
            account: owner,
            device,
            deviceStatus: 'approved',
          });
        }
        if (pathname.endsWith('/auth/providers')) return json(200, { email: true });
        const passOn = account ? /^\/v1\/(sync|auth|account|devices)\b/ : /^\/v1\/sync\//;
        if (!passOn.test(pathname)) return json(503, { error: 'unavailable' });
        const body = request.postDataBuffer();
        if (body !== null) sent.push(body);
        const { authorization = '', 'content-type': type } = request.headers();
        const reply = await fetch(origin + pathname + search, {
          method: request.method(),
          headers: { authorization, ...(type === undefined ? {} : { 'content-type': type }) },
          ...(body === null ? {} : { body: new Uint8Array(body) }),
        });
        if (replaced?.path === pathname) {
          const { answer } = replaced;
          replaced = null;
          return answer(route);
        }
        return route.fulfill({
          status: reply.status,
          contentType: reply.headers.get('content-type') ?? 'application/json',
          body: Buffer.from(await reply.arrayBuffer()),
        });
      });
    },
    lastCode: () => mailer.sent.flatMap((m) => m.code ?? []).at(-1) ?? '',
    sent: () => Buffer.concat(sent),
    setOnline: (next) => {
      online = next;
    },
    replaceNextAnswer: (path, answer) => {
      replaced = { path, answer };
    },
    close: () => app.close(),
  };
};
