import { describe, expect, it, vi } from 'vitest';
import { fetchConditional } from './transport.js';

// A tiny Response factory. The default jsdom/node Response has a real `body` ReadableStream, which
// the transport's capped reader consumes; we build one from a string so the byte-cap path is real.
const makeResponse = (
  status: number,
  body: string,
  headers: Record<string, string> = {},
): Response => new Response(status === 304 || status === 429 ? null : body, { status, headers });

describe('transport fetchConditional (conditional requests + caps, CONN-01)', () => {
  it('200 → ok with body + etag + last-modified', async () => {
    const fetchFn = vi.fn(async () =>
      makeResponse(200, '<rss>hello</rss>', {
        etag: '"abc"',
        'last-modified': 'Wed, 10 Dec 2026 00:00:00 GMT',
      }),
    ) as unknown as typeof fetch;
    const result = await fetchConditional('https://example.com/feed', { fetchFn });
    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      expect(result.body).toBe('<rss>hello</rss>');
      expect(result.etag).toBe('"abc"');
      expect(result.lastModified).toBe('Wed, 10 Dec 2026 00:00:00 GMT');
    }
  });

  it('sends If-None-Match when an etag is supplied', async () => {
    const fetchFn = vi.fn(async (_url: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      expect(headers.get('If-None-Match')).toBe('"prev"');
      return makeResponse(304, '');
    }) as unknown as typeof fetch;
    const result = await fetchConditional('https://example.com/feed', { fetchFn, etag: '"prev"' });
    expect(result.status).toBe('not-modified');
  });

  it('sends If-Modified-Since when lastModified is supplied', async () => {
    const seen: string[] = [];
    const fetchFn = vi.fn(async (_url: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const ims = headers.get('If-Modified-Since');
      if (ims !== null) seen.push(ims);
      return makeResponse(304, '');
    }) as unknown as typeof fetch;
    await fetchConditional('https://example.com/feed', {
      fetchFn,
      lastModified: 'Wed, 10 Dec 2026 00:00:00 GMT',
    });
    expect(seen).toContain('Wed, 10 Dec 2026 00:00:00 GMT');
  });

  it('304 → not-modified', async () => {
    const fetchFn = vi.fn(async () => makeResponse(304, '')) as unknown as typeof fetch;
    const result = await fetchConditional('https://example.com/feed', { fetchFn });
    expect(result.status).toBe('not-modified');
  });

  it('429 → rate-limited', async () => {
    const fetchFn = vi.fn(async () => makeResponse(429, '')) as unknown as typeof fetch;
    const result = await fetchConditional('https://example.com/feed', { fetchFn });
    expect(result.status).toBe('rate-limited');
  });

  it('thrown fetch (CORS/network) → blocked with the D-08 plain reason, no proxy', async () => {
    const fetchFn = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    const result = await fetchConditional('https://example.com/feed', { fetchFn });
    expect(result.status).toBe('blocked');
    if (result.status === 'blocked') {
      expect(result.reason).toMatch(/doesn't allow browser access/);
    }
  });

  it('oversized body → error too-large (response cap, T-02-19)', async () => {
    const big = 'x'.repeat(5000);
    const fetchFn = vi.fn(async () => makeResponse(200, big)) as unknown as typeof fetch;
    const result = await fetchConditional('https://example.com/feed', { fetchFn, maxBytes: 1000 });
    expect(result.status).toBe('error');
    if (result.status === 'error') {
      expect(result.code).toBe('too-large');
    }
  });

  it('timeout (AbortError) → error timeout', async () => {
    const fetchFn = vi.fn(async (_url: string, init?: RequestInit) => {
      // Simulate a never-resolving fetch that the AbortController eventually kills.
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    }) as unknown as typeof fetch;
    const result = await fetchConditional('https://example.com/feed', { fetchFn, timeoutMs: 10 });
    expect(result.status).toBe('error');
    if (result.status === 'error') {
      expect(result.code).toBe('timeout');
    }
  });

  it('non-2xx (500) → error http-500', async () => {
    const fetchFn = vi.fn(async () => makeResponse(500, 'boom')) as unknown as typeof fetch;
    const result = await fetchConditional('https://example.com/feed', { fetchFn });
    expect(result.status).toBe('error');
    if (result.status === 'error') {
      expect(result.code).toBe('http-500');
    }
  });
});
