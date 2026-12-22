import { describe, expect, it } from 'vitest';
import { type RelayApiError, RelayClient } from './relayClient';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('RelayClient', () => {
  it('attaches Bearer token, JSON body, and parses response', async () => {
    const seen: Array<{ url: string; auth: string | null; body: string | undefined }> = [];
    const client = new RelayClient({
      getAccessToken: () => 'tok-initial',
      fetchImpl: async (input, init) => {
        const headers = new Headers(init?.headers);
        seen.push({
          url: String(input),
          auth: headers.get('Authorization'),
          body: typeof init?.body === 'string' ? init.body : undefined,
        });
        return jsonResponse({ ok: true, id: '123' });
      },
    });

    const data = await client.post<{ ok: boolean; id: string }>('/v1/preferences', {
      theme: 'lumen-dark',
    });

    expect(data).toEqual({ ok: true, id: '123' });
    expect(seen).toEqual([
      {
        url: '/v1/preferences',
        auth: 'Bearer tok-initial',
        body: '{"theme":"lumen-dark"}',
      },
    ]);
  });

  it('deduplicates concurrent 401 refreshes into a single refresh call and retries', async () => {
    let token = 'expired-tok';
    let refreshCalls = 0;

    const client = new RelayClient({
      getAccessToken: () => token,
      onRefreshToken: async () => {
        refreshCalls += 1;
        await new Promise((r) => setTimeout(r, 15));
        token = 'fresh-tok';
        return token;
      },
      fetchImpl: async (_input, init) => {
        const auth = new Headers(init?.headers).get('Authorization');
        if (auth === 'Bearer fresh-tok') {
          return jsonResponse({ ok: true });
        }
        return jsonResponse({ error: 'unauthorized' }, 401);
      },
    });

    const [a, b, c] = await Promise.all([
      client.get<{ ok: boolean }>('/v1/account'),
      client.get<{ ok: boolean }>('/v1/devices'),
      client.get<{ ok: boolean }>('/v1/preferences'),
    ]);

    expect(refreshCalls).toBe(1);
    expect(a.ok && b.ok && c.ok).toBe(true);
  });

  it('throws typed RelayApiError and triggers onUnauthorized when refresh fails', async () => {
    let unauthCalled = 0;
    const client = new RelayClient({
      getAccessToken: () => 'bad',
      onRefreshToken: async () => null,
      onUnauthorized: () => {
        unauthCalled += 1;
      },
      fetchImpl: async () =>
        jsonResponse({ code: 'AUTH_EXPIRED', message: 'Session expired' }, 401),
    });

    await expect(client.get('/v1/account')).rejects.toMatchObject({
      name: 'RelayApiError',
      status: 401,
      code: 'AUTH_EXPIRED',
      message: 'Session expired',
    } satisfies Partial<RelayApiError>);
    expect(unauthCalled).toBe(1);
  });

  it('extracts nested Relay error payloads cleanly', async () => {
    const client = new RelayClient({
      fetchImpl: async () =>
        jsonResponse(
          { error: { code: 'GOOGLE_OAUTH_NOT_CONFIGURED', message: 'Not configured' } },
          503,
        ),
    });

    await expect(client.post('/v1/integrations/google/start', {})).rejects.toMatchObject({
      status: 503,
      code: 'GOOGLE_OAUTH_NOT_CONFIGURED',
      message: 'Not configured',
    } satisfies Partial<RelayApiError>);
  });
});
