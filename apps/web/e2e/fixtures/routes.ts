import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Page, Route } from '@playwright/test';

/**
 * 2026-06-15T12:00:00Z — the same fixed instant the gallery uses. Every Phase 5 spec anchors its
 * clock and its fixture timestamps here so relative ages ("15m ago") render identically run to run.
 */
export const FIXED_NOW_MS = 1_781_524_800_000;

const readText = (relative: string): string =>
  readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

// Connector fixtures are reused by path so the E2E layer and the connector unit tests agree on
// what a healthy upstream payload looks like.
const NEWS_GROUPS = readText('./news-groups.json');
const OPEN_METEO_OK = readText(
  '../../../../packages/connectors/src/open-meteo/__fixtures__/ok.json',
);
const HOLIDAYS_OK = readText('../../../../packages/connectors/src/holidays/__fixtures__/ok.json');
const RSS_OK = JSON.parse(
  readText('../../../../packages/connectors/src/rss/__fixtures__/ok.json'),
) as { readonly contentType: string; readonly body: string };

const wave = (from: number, to: number): readonly number[] =>
  Array.from({ length: 16 }, (_, i) => from + ((to - from) * i) / 15 + (i % 3));

const series = (
  ticker: string,
  name: string,
  value: string,
  change: string,
  pct: number,
  points: readonly number[],
) => ({
  ticker,
  name,
  value,
  change24h: change,
  change7d: change,
  change24hPct: pct,
  change7dPct: pct,
  points24h: points,
  points7d: points,
  source: 'Fixture',
});

/** The `/api/market/quotes` payload `apps/web/server.mjs` serves, with fixed prices. */
const MARKET_QUOTES = JSON.stringify({
  quotes: [
    { asset: 'BTC', price: 64_250, changePct: 1.36 },
    { asset: 'ETH', price: 3_248.6, changePct: 2.14 },
    { asset: 'SOL', price: 146.82, changePct: -0.82 },
  ],
  series: [
    series('ETH / USD', 'Ethereum', '$3,248.60', '+2.14%', 2.14, wave(3_180, 3_248.6)),
    series('SOL / USD', 'Solana', '$146.82', '-0.82%', -0.82, wave(148, 146.82)),
    series('US 2Y', 'Treasury yield', '4.12%', '+3 bp', 3, wave(4.09, 4.12)),
  ],
  source: 'Fixture',
  updatedAt: '2026-06-15T12:00:00.000Z',
});

export interface StubNetworkOptions {
  /** Replaces the default news-groups.json payload served at `/alpha/news`. */
  readonly news?: unknown;
  /** Serve `/alpha/news` as 503 to exercise the offline/stalled path. */
  readonly failNews?: boolean;
}

const json = (route: Route, status: number, body: string): Promise<void> =>
  route.fulfill({ status, contentType: 'application/json', body });

const isLoopback = (url: URL): boolean =>
  url.hostname === '127.0.0.1' || url.hostname === 'localhost';

/** Same-origin relay calls only — third-party hosts also have `/v1/` paths (Open-Meteo). */
const isRelayPath = (url: URL): boolean => url.pathname.startsWith('/v1/') && isLoopback(url);

/** Anything leaving the loopback preview server that no explicit stub below claims. */
const isThirdParty = (url: URL): boolean =>
  (url.protocol === 'http:' || url.protocol === 'https:') && !isLoopback(url);

/**
 * Fulfil every network dependency of the workspace locally. E2E must never reach a live
 * third-party endpoint (flake + privacy) and must never send auth or telemetry traffic to a real
 * relay: `/v1/**` answers 401 so the app settles deterministically into guest mode.
 *
 * Playwright runs matching handlers in REVERSE registration order, so the catch-all abort is
 * registered first and every explicit stub after it wins; an unknown third-party host added by a
 * later change fails closed instead of silently reaching the internet.
 */
export async function stubNetwork(page: Page, opts: StubNetworkOptions = {}): Promise<void> {
  await page.route(isThirdParty, (route) => route.abort('blockedbyclient'));
  await page.route(isRelayPath, (route) =>
    json(route, 401, JSON.stringify({ error: 'unauthenticated' })),
  );
  await page.route('**/alpha/news**', (route) => {
    if (opts.failNews) {
      return json(route, 503, JSON.stringify({ error: 'unavailable' }));
    }
    const body = opts.news === undefined ? NEWS_GROUPS : JSON.stringify(opts.news);
    return json(route, 200, body);
  });
  await page.route('**/api/market/quotes**', (route) => json(route, 200, MARKET_QUOTES));
  await page.route('https://api.open-meteo.com/**', (route) => json(route, 200, OPEN_METEO_OK));
  await page.route('https://air-quality-api.open-meteo.com/**', (route) =>
    json(route, 200, OPEN_METEO_OK),
  );
  await page.route('https://geocoding-api.open-meteo.com/**', (route) =>
    json(route, 200, JSON.stringify({ results: [] })),
  );
  await page.route('https://date.nager.at/**', (route) => json(route, 200, HOLIDAYS_OK));
  await page.route('https://www.nasa.gov/feed/**', (route) =>
    route.fulfill({ status: 200, contentType: RSS_OK.contentType, body: RSS_OK.body }),
  );
}
