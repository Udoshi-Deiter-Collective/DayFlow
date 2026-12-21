/**
 * Card data for React (05-19 grid tiles; the 05-21 spread reuses it).
 *
 * The store is owned by the live engine on the leader tab, and only the leader may open it, so the
 * card reads come from the engine port (`LiveBoardEnginePort.cardReads()`), published through a
 * `CardDataProvider` at the engine's mount site. A follower tab, a booting store or the stub engine
 * publishes null: samples still render (they read nothing) and measured Watches show their static
 * placeholder.
 *
 * Results are cached per (Watch, engine version, lens) in a module-level LRU capped at 64 entries
 * (T-05-19-02), and each Watch keeps showing its previous data while a newer version loads.
 */

import type { HorizonLens } from '@dayflow/core';
import {
  createContext,
  createElement,
  type JSX,
  type ReactNode,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react';
import { type BoardEnginePort, isLivePort } from '../state/boardEnginePort';
import type { WatchCardData } from './cardBinding';
import { type CardReads, createCardDataCache, loadCardData, SAMPLE_NOTE } from './cardDataLoader';
import { bindingFor, isHubSignalId } from './watchBindings';

const CardReadsContext = createContext<CardReads | null>(null);

const noSubscribe = (): (() => void) => () => {};
const zeroVersion = (): number => 0;

/** Publish the engine's card reads to the board below it; re-reads on every port revision. */
export function CardDataProvider({
  port,
  children,
}: {
  readonly port: BoardEnginePort;
  readonly children: ReactNode;
}): JSX.Element {
  const live = isLivePort(port) ? port : null;
  useSyncExternalStore(
    live ? (fn) => live.subscribe(fn) : noSubscribe,
    live ? () => live.getVersion() : zeroVersion,
    zeroVersion,
  );
  const reads = live?.cardReads() ?? null;
  return createElement(CardReadsContext.Provider, { value: reads }, children);
}

export type CardDataStatus = 'loading' | 'ready' | 'unavailable' | 'error';

export interface CardDataState {
  readonly data: WatchCardData | null;
  readonly status: CardDataStatus;
}

export interface CardDataRequest {
  readonly watchId: string;
  readonly name: string;
  /** The engine snapshot version; a new version refreshes the data. */
  readonly version: number;
  /** The instant the data is read for (the snapshot's computedAt). */
  readonly now: number;
  readonly lens: HorizonLens;
}

const results = createCardDataCache<Promise<WatchCardData>>();
const lastByWatch = createCardDataCache<WatchCardData>();

const keyFor = (r: CardDataRequest): string => `${r.watchId}|${r.version}|${r.lens}`;

/** Samples read nothing, so they render without a store (and in a follower tab). */
const sampleData = (r: CardDataRequest): WatchCardData | null => {
  const binding = bindingFor(r.watchId);
  return binding.kind === 'sample' && !isHubSignalId(r.watchId)
    ? { kind: 'sample', label: r.name, note: SAMPLE_NOTE }
    : null;
};

const load = (reads: CardReads, r: CardDataRequest): Promise<WatchCardData> => {
  const key = keyFor(r);
  const hit = results.get(key);
  if (hit !== undefined) return hit;
  const pending = loadCardData(
    reads,
    { id: r.watchId, name: r.name },
    {
      now: r.now,
      lens: r.lens,
    },
  ).catch((err: unknown) => {
    // A failed read is retried on the next version instead of being cached.
    results.delete(key);
    throw err;
  });
  results.set(key, pending);
  return pending;
};

/** Card data with its load status, for surfaces that show a placeholder or an error. */
export function useCardDataState(request: CardDataRequest): CardDataState {
  const reads = useContext(CardReadsContext);
  const sample = sampleData(request);
  const key = keyFor(request);
  const [loaded, setLoaded] = useState<{ key: string; data: WatchCardData } | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` encodes the request fields read here
  useEffect(() => {
    if (sample !== null || reads === null) return;
    let cancelled = false;
    load(reads, request).then(
      (data) => {
        lastByWatch.set(request.watchId, data);
        if (!cancelled) setLoaded({ key, data });
      },
      () => {
        if (!cancelled) setFailedKey(key);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [reads, key, sample === null]);

  if (sample !== null) return { data: sample, status: 'ready' };
  const data =
    loaded?.key === key ? loaded.data : (lastByWatch.get(request.watchId) ?? loaded?.data ?? null);
  if (data !== null) return { data, status: 'ready' };
  if (failedKey === key) return { data: null, status: 'error' };
  return { data: null, status: reads === null ? 'unavailable' : 'loading' };
}

/** The Watch's card data, or null while it loads or when this tab cannot read the store. */
export function useCardData(request: CardDataRequest): WatchCardData | null {
  return useCardDataState(request).data;
}
