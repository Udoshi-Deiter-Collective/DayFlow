import { useCallback, useEffect, useState } from 'react';

export interface LiveSpotTicker {
  readonly asset: string;
  readonly price: number;
  readonly changePct: number;
}

export interface LiveMarketSeries {
  readonly ticker: string;
  readonly name: string;
  readonly value: string;
  readonly change24h: string;
  readonly change7d: string;
  readonly change24hPct: number;
  readonly change7dPct: number;
  readonly points24h: readonly number[];
  readonly points7d: readonly number[];
  readonly source: string;
}

export interface LiveMarketSnapshot {
  readonly status: 'loading' | 'live' | 'unavailable';
  readonly quotes: readonly LiveSpotTicker[];
  readonly series: readonly LiveMarketSeries[];
  readonly updatedAt: string | null;
}

const INITIAL_SNAPSHOT: LiveMarketSnapshot = {
  status: 'loading',
  quotes: [],
  series: [],
  updatedAt: null,
};

let currentSnapshot: LiveMarketSnapshot = INITIAL_SNAPSHOT;
let lastFetchedAt = 0;
let inFlight: Promise<LiveMarketSnapshot> | null = null;
const listeners = new Set<(snap: LiveMarketSnapshot) => void>();

function publish(next: LiveMarketSnapshot): void {
  currentSnapshot = next;
  for (const fn of listeners) fn(next);
}

export function formatSpotPrice(price: number): string {
  return price.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: price >= 100 ? 0 : 2,
  });
}

export function formatSpotDelta(pct: number): string {
  const sign = pct >= 0 ? '+' : '';
  return `${sign}${pct.toFixed(2)}%`;
}

export async function fetchLiveMarketSnapshot(force = false): Promise<LiveMarketSnapshot> {
  const now = Date.now();
  if (!force && currentSnapshot.status === 'live' && now - lastFetchedAt < 45_000) {
    return currentSnapshot;
  }
  if (inFlight) return inFlight;

  inFlight = (async (): Promise<LiveMarketSnapshot> => {
    try {
      const resp = await fetch('/api/market/quotes', {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(7_000),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = (await resp.json()) as {
        quotes?: LiveSpotTicker[];
        series?: LiveMarketSeries[];
        updatedAt?: string;
      };
      const quotes = Array.isArray(json.quotes)
        ? json.quotes.filter(
            (q) =>
              q &&
              typeof q.asset === 'string' &&
              typeof q.price === 'number' &&
              Number.isFinite(q.price) &&
              typeof q.changePct === 'number' &&
              Number.isFinite(q.changePct),
          )
        : [];
      const series = Array.isArray(json.series)
        ? json.series.filter(
            (s) =>
              s &&
              typeof s.ticker === 'string' &&
              typeof s.value === 'string' &&
              Array.isArray(s.points24h),
          )
        : [];

      if (quotes.length > 0 || series.length > 0) {
        lastFetchedAt = Date.now();
        const next: LiveMarketSnapshot = {
          status: 'live',
          quotes,
          series,
          updatedAt: typeof json.updatedAt === 'string' ? json.updatedAt : new Date().toISOString(),
        };
        publish(next);
        return next;
      }
      const unavailable: LiveMarketSnapshot =
        currentSnapshot.status === 'live'
          ? currentSnapshot
          : { status: 'unavailable', quotes: [], series: [], updatedAt: null };
      publish(unavailable);
      return unavailable;
    } catch {
      const unavailable: LiveMarketSnapshot =
        currentSnapshot.status === 'live'
          ? currentSnapshot
          : { status: 'unavailable', quotes: [], series: [], updatedAt: null };
      publish(unavailable);
      return unavailable;
    } finally {
      inFlight = null;
    }
  })();

  return inFlight;
}

export function useLiveMarketQuotes(): {
  readonly snapshot: LiveMarketSnapshot;
  readonly refresh: () => void;
} {
  const [snapshot, setSnapshot] = useState<LiveMarketSnapshot>(currentSnapshot);

  useEffect(() => {
    listeners.add(setSnapshot);
    void fetchLiveMarketSnapshot(false);
    const timer = window.setInterval(() => {
      void fetchLiveMarketSnapshot(true);
    }, 120_000);
    return () => {
      listeners.delete(setSnapshot);
      window.clearInterval(timer);
    };
  }, []);

  const refresh = useCallback(() => {
    void fetchLiveMarketSnapshot(true);
  }, []);

  return { snapshot, refresh };
}
