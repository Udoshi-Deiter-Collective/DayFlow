/**
 * useStoreHost — the React hook the inspector is built on. It lazily assembles the 02-04 store host
 * (dbClient + registry + scheduler) on mount, seeds the day-0 defaults idempotently (D-06), kicks a
 * refresh-on-open backfill (D-10), and exposes the action surface the panels call:
 * { streams, sources, loading, error, refresh, addSource, removeSource, pauseSource, resumeSource,
 *   fetchNow, rebuild, runGc, exportHistory, simulateMigrationFailure }.
 *
 * This is apps/web, NOT core — a real `Date.now()`-backed Clock and a crypto-backed Rng are allowed
 * HERE (the determinism rule binds `core`, which injects both as ports). The hook supplies them to
 * `createStoreHost`, so the host's ULID/jitter use real time/entropy in the browser while a replay
 * harness can still pass a fixed clock + seeded Rng to `createStoreHost` directly.
 *
 * Errors are surfaced into a visible `error` string and never swallowed (coding-style.md): a failed
 * action sets `error` and the inspector renders it, rather than a silent no-op.
 */

import type { Clock, Rng, Signal } from '@widgethub/core';
import type { RetentionResult, SignalHistoryExport } from '@widgethub/store';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type AddSourceResult,
  type AddSourceSpec,
  createStoreHost,
  type SourceRow,
  type StoreHost,
  seedDefaultSources,
} from '../store-host/index.js';
import { type RebuildVerdict, rebuildVerdict } from './verdict.js';

/** One row of the streams table (D-03) — an aggregate over all signals sharing a `streamKey`. */
export interface StreamSummary {
  readonly streamKey: string;
  readonly count: number;
  readonly latest: Signal;
  readonly connector: string;
}

/** The migration-rollback verdict surfaced to RebuildPanel (SIG-04 UAT). */
export interface MigrationVerdict {
  readonly versionBefore: number;
  readonly versionAfter: number;
  readonly rolledBack: boolean;
}

/** The hook surface the inspector panels consume. */
export interface StoreHostHook {
  readonly streams: StreamSummary[];
  readonly sources: SourceRow[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly nowMs: number;
  /** Route an action failure into the visible `error` state — panels call this from their catch (WR-07). */
  reportError(message: string): void;
  refresh(): Promise<void>;
  addSource(spec: AddSourceSpec): Promise<AddSourceResult>;
  removeSource(id: string): Promise<void>;
  pauseSource(id: string): Promise<void>;
  resumeSource(id: string): Promise<void>;
  /** Poll a single source now and return how many new signals were ingested (0 on not-modified). */
  fetchNow(sourceId: string): Promise<{ inserted: number; stalledReason?: string }>;
  /** Drop + rebuild derived tables twice and compare digests — the SIG-01 hash-match verdict. */
  rebuild(): Promise<RebuildVerdict>;
  runGc(): Promise<RetentionResult>;
  exportHistory(): Promise<SignalHistoryExport>;
  simulateMigrationFailure(): Promise<MigrationVerdict>;
}

/** Real browser clock — apps/web is allowed ambient time (the determinism rule binds core only). */
const browserClock: Clock = { now: () => Date.now() };

/** Crypto-backed entropy for ULID generation in the browser (real randomness, not a replay seed). */
const browserRng: Rng = {
  next: () => {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return (buf[0] ?? 0) / 0x1_0000_0000;
  },
};

/** Aggregate a flat signal list into per-stream summaries, sorted by streamKey (stable table order). */
const summariseStreams = (signals: readonly Signal[]): StreamSummary[] => {
  const byStream = new Map<string, { count: number; latest: Signal }>();
  for (const sig of signals) {
    const prev = byStream.get(sig.streamKey);
    if (prev === undefined) {
      byStream.set(sig.streamKey, { count: 1, latest: sig });
      continue;
    }
    const latest = sig.observedAt >= prev.latest.observedAt ? sig : prev.latest;
    byStream.set(sig.streamKey, { count: prev.count + 1, latest });
  }
  return [...byStream.entries()]
    .map(([streamKey, { count, latest }]) => ({
      streamKey,
      count,
      latest,
      connector: latest.provenance.connector,
    }))
    .sort((a, b) => (a.streamKey < b.streamKey ? -1 : a.streamKey > b.streamKey ? 1 : 0));
};

export const useStoreHost = (): StoreHostHook => {
  const hostRef = useRef<StoreHost | null>(null);
  const [streams, setStreams] = useState<StreamSummary[]>([]);
  const [sources, setSources] = useState<SourceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => browserClock.now());

  /** The panels' catch-handler sink: any action failure becomes the visible error (WR-07). */
  const reportError = useCallback((message: string): void => {
    setError(message);
  }, []);

  /** Re-read streams + sources from the live store. Any failure becomes a visible error. */
  const refresh = useCallback(async (): Promise<void> => {
    const host = hostRef.current;
    if (host === null) return;
    try {
      const [history, sourceRows] = await Promise.all([
        host.dbClient.exportHistory(),
        host.registry.listSources(),
      ]);
      setStreams(summariseStreams(history.signals));
      // Tombstoned defaults (status 'removed', WR-06) persist only as re-seed markers — never shown.
      setSources(sourceRows.filter((s) => s.status !== 'removed'));
      setNowMs(browserClock.now());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  // Mount: assemble the host, seed defaults (idempotent), backfill on open, then load the view.
  useEffect(() => {
    let cancelled = false;
    const host = createStoreHost({ clock: browserClock, rng: browserRng });
    hostRef.current = host;

    const init = async (): Promise<void> => {
      try {
        await seedDefaultSources(host.registry, browserClock.now());
        await host.scheduler.refreshOnOpen();
      } catch (err) {
        // A network-blocked default is an honest stall inside the scheduler, not a throw; a throw
        // here is a real init failure (e.g. the worker could not boot) and must be visible.
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!cancelled) {
          await refresh();
          if (!cancelled) setLoading(false);
        }
      }
    };
    void init();

    return () => {
      cancelled = true;
      host.scheduler.stop();
      host.dbClient.close();
      hostRef.current = null;
    };
  }, [refresh]);

  const addSource = useCallback(
    async (spec: AddSourceSpec): Promise<AddSourceResult> => {
      const host = hostRef.current;
      if (host === null) return { ok: false, reason: 'the store is still starting up' };
      const result = await host.registry.addSource(spec);
      if (result.ok) {
        // A freshly-added source should produce data without waiting for its cadence.
        try {
          await host.scheduler.pollSource(result.id);
        } catch {
          // A failed first poll is an honest stall recorded by the scheduler; refresh shows it.
        }
        await refresh();
      }
      return result;
    },
    [refresh],
  );

  // remove/pause/resume are invoked fire-and-forget from the source list (`void host.x(id)`), so
  // they must never produce an unhandled rejection: failures land in the visible error state (WR-07).
  const removeSource = useCallback(
    async (id: string): Promise<void> => {
      const host = hostRef.current;
      if (host === null) return;
      try {
        await host.registry.removeSource(id);
        await refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [refresh],
  );

  const pauseSource = useCallback(
    async (id: string): Promise<void> => {
      const host = hostRef.current;
      if (host === null) return;
      try {
        await host.registry.pauseSource(id);
        await refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [refresh],
  );

  const resumeSource = useCallback(
    async (id: string): Promise<void> => {
      const host = hostRef.current;
      if (host === null) return;
      try {
        await host.registry.resumeSource(id);
        await refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [refresh],
  );

  const fetchNow = useCallback(
    async (sourceId: string): Promise<{ inserted: number; stalledReason?: string }> => {
      const host = hostRef.current;
      if (host === null) return { inserted: 0 };
      // A user-initiated fetch forces the poll past the cadence gate (the breaker still applies).
      const outcome = await host.scheduler.pollSource(sourceId, { force: true });
      await refresh();
      if (outcome.result === 'ingested') return { inserted: outcome.inserted };
      if (outcome.result === 'stalled') return { inserted: 0, stalledReason: outcome.reason };
      return { inserted: 0 };
    },
    [refresh],
  );

  const rebuild = useCallback(async (): Promise<RebuildVerdict> => {
    const host = hostRef.current;
    if (host === null) return rebuildVerdict('', '');
    // Rebuild drops and rebuilds the derived tables, returning the digest of the rebuilt tables.
    // Running it twice yields equal digests iff the derivation is byte-deterministic (SIG-01). The
    // first call establishes the current derived bytes; the second reproduces them — a regression
    // makes the two digests differ, surfacing as MISMATCH.
    const { digest: before } = await host.dbClient.rebuild();
    const { digest: after } = await host.dbClient.rebuild();
    await refresh();
    return rebuildVerdict(before, after);
  }, [refresh]);

  const runGc = useCallback(async (): Promise<RetentionResult> => {
    const host = hostRef.current;
    if (host === null) return { deleted: 0, remaining: 0 };
    const result = await host.dbClient.runRetention();
    await refresh();
    return result;
  }, [refresh]);

  const exportHistory = useCallback(async (): Promise<SignalHistoryExport> => {
    const host = hostRef.current;
    if (host === null) return { formatVersion: 1, exportedAt: browserClock.now(), signals: [] };
    return host.dbClient.exportHistory();
  }, []);

  const simulateMigrationFailure = useCallback(async (): Promise<MigrationVerdict> => {
    const host = hostRef.current;
    if (host === null) return { versionBefore: 0, versionAfter: 0, rolledBack: false };
    const verdict = await host.dbClient.simulateMigrationFailure();
    // The DB survived a forced failure — re-read the view to prove the inspector still works.
    await refresh();
    return verdict;
  }, [refresh]);

  return useMemo(
    () => ({
      streams,
      sources,
      loading,
      error,
      nowMs,
      reportError,
      refresh,
      addSource,
      removeSource,
      pauseSource,
      resumeSource,
      fetchNow,
      rebuild,
      runGc,
      exportHistory,
      simulateMigrationFailure,
    }),
    [
      streams,
      sources,
      loading,
      error,
      nowMs,
      reportError,
      refresh,
      addSource,
      removeSource,
      pauseSource,
      resumeSource,
      fetchNow,
      rebuild,
      runGc,
      exportHistory,
      simulateMigrationFailure,
    ],
  );
};
