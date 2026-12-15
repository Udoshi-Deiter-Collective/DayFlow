/**
 * @widgethub/store — SQLite schema, migrations, queries, and retention/GC.
 *
 * `signal` is the only source of truth; `metric_sample` and `baseline` are rebuildable caches
 * (a rebuild is byte-identical, SIG-01). The store depends on @widgethub/core for the Signal
 * envelope and derivation math; it never imports an app, and all transport (fetch/OPFS worker)
 * lives in the host, not here.
 *
 * This is the package entry point. The schema, migration runner (opfs-sahpool exportFile/importDb
 * backup + rollback, SIG-04), idempotent insert (SIG-02), rebuild, and retention/GC (SIG-05) land
 * in subsequent Phase-2 plans. Re-exporting the core envelope type here establishes the package's
 * boundary dependency on core and gives the exports map a buildable target.
 */

export type { Signal, SignalValue } from '@widgethub/core';
