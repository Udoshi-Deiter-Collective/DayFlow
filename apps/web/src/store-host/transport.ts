/**
 * Device-direct conditional-request fetch transport (CONN-01, threats T-02-19, T-02-23).
 *
 * This is the ONLY layer that touches the network. `core`, `store`, and `connectors` stay pure —
 * the host already fetched the bytes before any normalizer runs. There is NO relay and NO
 * server-side intermediary of any kind in this milestone (D-08): a CORS-blocked or otherwise
 * unreachable source fails HONESTLY to `blocked` with a plain-language reason the scheduler turns
 * into a `stalled` source. Routing the request through an intermediary would convert WidgetHub's
 * zero-custody posture into traffic brokering — a load-bearing refusal, not an unfinished feature.
 *
 * DoS mitigations live here (SECURITY.md response capping, T-02-19):
 *   - a 2 MB byte cap on the response body (streamed, so an oversized body is aborted mid-read, not
 *     buffered to completion);
 *   - a 15 s AbortController timeout (a slow-loris feed cannot hold the poll open forever);
 *   - conditional requests (If-None-Match / If-Modified-Since) so an unchanged feed costs one 304
 *     round-trip, not a full re-download.
 *
 * NOTE on request headers: the browser Fetch spec forbids scripts from setting `User-Agent` and
 * strips it silently; we set `Accept` (which IS allowed) and document that UA is the browser's.
 */

/** Options for a conditional fetch. */
export interface FetchConditionalOpts {
  /** Prior ETag — sent as `If-None-Match` so an unchanged feed returns 304. */
  readonly etag?: string;
  /** Prior Last-Modified — sent as `If-Modified-Since` so an unchanged feed returns 304. */
  readonly lastModified?: string;
  /** Abort the request after this many ms (default 15 000 — SECURITY.md timeout cap). */
  readonly timeoutMs?: number;
  /** Reject a body larger than this many bytes (default 2 000 000 — SECURITY.md response cap). */
  readonly maxBytes?: number;
  /** `Accept` header to advertise. Defaults to a feed-friendly set. */
  readonly accept?: string;
  /** Injected fetch (defaults to the global) so tests mock without touching `globalThis`. */
  readonly fetchFn?: typeof fetch;
}

/** The outcome of a conditional fetch. A discriminated union the scheduler switches on. */
export type FetchResult =
  | {
      readonly status: 'ok';
      readonly body: string;
      readonly etag?: string;
      readonly lastModified?: string;
    }
  | { readonly status: 'not-modified' }
  | { readonly status: 'blocked'; readonly reason: string }
  | { readonly status: 'rate-limited' }
  | { readonly status: 'error'; readonly code: string };

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_BYTES = 2_000_000;
const DEFAULT_ACCEPT =
  'application/rss+xml, application/atom+xml, application/feed+json, application/json, text/calendar, text/xml;q=0.9, */*;q=0.1';

// D-08 plain-language failure text. The user is never shown a CORS stack trace or a scheme error —
// they see why the feed will not load and that nothing is being proxied on their behalf.
const BLOCKED_REASON = "this feed's server doesn't allow browser access";

/**
 * Read a Response body as text with a hard byte cap. Streams the body so an oversized response is
 * aborted the moment it crosses the cap rather than buffered in full (T-02-19). Returns `null` when
 * the cap is exceeded.
 */
const readCapped = async (response: Response, maxBytes: number): Promise<string | null> => {
  const body = response.body;
  if (body === null) {
    // No stream (e.g. a mocked Response with only `.text()`); fall back to a length-checked read.
    const text = await response.text();
    return text.length > maxBytes ? null : text;
  }
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let out = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    out += decoder.decode(value, { stream: true });
  }
  out += decoder.decode();
  return out;
};

/**
 * Issue a conditional GET for a source. Honest failures only — never routed through an
 * intermediary server (D-08).
 *
 * - 200 → `{ status: 'ok', body, etag?, lastModified? }`
 * - 304 → `{ status: 'not-modified' }`
 * - 429 → `{ status: 'rate-limited' }` (the circuit breaker backs off)
 * - thrown fetch (CORS / DNS / offline) → `{ status: 'blocked', reason }` (D-08 plain language)
 * - over the byte cap → `{ status: 'error', code: 'too-large' }`
 * - timeout → `{ status: 'error', code: 'timeout' }`
 * - any other non-2xx → `{ status: 'error', code: 'http-<status>' }`
 */
export const fetchConditional = async (
  url: string,
  opts: FetchConditionalOpts = {},
): Promise<FetchResult> => {
  const doFetch = opts.fetchFn ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;

  const headers = new Headers({ Accept: opts.accept ?? DEFAULT_ACCEPT });
  if (opts.etag !== undefined) headers.set('If-None-Match', opts.etag);
  if (opts.lastModified !== undefined) headers.set('If-Modified-Since', opts.lastModified);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await doFetch(url, {
      method: 'GET',
      headers,
      redirect: 'follow',
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    // AbortController.abort() surfaces as an AbortError — that is a timeout, not a CORS block.
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { status: 'error', code: 'timeout' };
    }
    // A thrown fetch is a TypeError for CORS / network / DNS — the D-08 honest-failure path.
    return { status: 'blocked', reason: BLOCKED_REASON };
  }

  try {
    if (response.status === 304) return { status: 'not-modified' };
    if (response.status === 429) return { status: 'rate-limited' };
    if (!response.ok) return { status: 'error', code: `http-${response.status}` };

    const body = await readCapped(response, maxBytes);
    if (body === null) return { status: 'error', code: 'too-large' };

    const etag = response.headers.get('etag');
    const lastModified = response.headers.get('last-modified');
    return {
      status: 'ok',
      body,
      ...(etag !== null ? { etag } : {}),
      ...(lastModified !== null ? { lastModified } : {}),
    };
  } catch {
    // A body read that throws after headers arrived is still an honest transport failure.
    return { status: 'blocked', reason: BLOCKED_REASON };
  } finally {
    clearTimeout(timer);
  }
};
