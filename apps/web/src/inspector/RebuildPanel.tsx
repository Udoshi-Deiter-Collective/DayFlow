/**
 * RebuildPanel (SIG-01 / D-04, SIG-04) — the two human-checkable integrity proofs of Phase 2.
 *
 * 1. Drop & rebuild derived tables → a VISIBLE hash-match verdict. The hook drops and rebuilds the
 *    derived tables twice and compares the returned digests; MATCH means the derivation reproduced
 *    byte-identical bytes (SIG-01). This makes the byte-identity guarantee a UAT artifact, not only a
 *    passing unit test (D-04). MATCH uses the --wh-status-good token, MISMATCH the --wh-status-critical
 *    token, and both digests are shown so a mismatch is diagnosable by eye.
 *
 * 2. Simulate migration failure → a clean-rollback verdict (ROADMAP success criterion 5, SIG-04).
 *    The worker runs a deliberately-throwing migration against the LIVE opfs VFS; the store's
 *    migrate() takes its pre-migration backup, the migration throws, and importDb() restores the
 *    exact pre-migration bytes. The panel renders versionBefore/versionAfter (UNCHANGED on a clean
 *    rollback) and confirms the inspector is still usable afterwards — the DB survived the forced
 *    failure. This is a dev-only affordance for hand-demonstrating success criterion 5 in UAT.
 */

import type { JSX } from 'react';
import { useState } from 'react';
import type { MigrationVerdict, StoreHostHook } from './useStoreHost.js';
import type { RebuildVerdict } from './verdict.js';

export interface RebuildPanelProps {
  readonly host: StoreHostHook;
}

export function RebuildPanel({ host }: RebuildPanelProps): JSX.Element {
  const [verdict, setVerdict] = useState<RebuildVerdict | null>(null);
  const [migration, setMigration] = useState<MigrationVerdict | null>(null);
  const [busy, setBusy] = useState(false);

  const onRebuild = async (): Promise<void> => {
    setBusy(true);
    try {
      setVerdict(await host.rebuild());
    } catch (err) {
      // Invoked as `void onRebuild()` — without this catch a worker error would be an unhandled
      // rejection and the UI would show nothing (WR-07). Route it into the visible error state.
      host.reportError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const onSimulate = async (): Promise<void> => {
    setBusy(true);
    try {
      setMigration(await host.simulateMigrationFailure());
    } catch (err) {
      host.reportError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const migrationClean =
    migration?.rolledBack === true && migration.versionAfter === migration.versionBefore;

  return (
    <section className="inspector-section" aria-labelledby="inspector-rebuild-heading">
      <h2 id="inspector-rebuild-heading">Integrity</h2>

      <button
        type="button"
        className="inspector-btn"
        onClick={() => void onRebuild()}
        disabled={busy}
        data-testid="rebuild-btn"
      >
        Drop &amp; rebuild derived tables
      </button>

      {verdict !== null && (
        <>
          <p
            className={`inspector-verdict ${verdict.match ? 'inspector-verdict--good' : 'inspector-verdict--critical'}`}
            role="status"
            data-testid="rebuild-verdict"
          >
            <span className="inspector-verdict__dot" aria-hidden="true" />
            {verdict.match
              ? 'MATCH — derived tables rebuilt byte-identically (SIG-01)'
              : 'MISMATCH — the rebuild did not reproduce the same bytes'}
          </p>
          <code className="inspector-digests" data-testid="rebuild-digests">
            before: {verdict.before || '(empty store)'}
            {'\n'}
            after:&nbsp; {verdict.after || '(empty store)'}
          </code>
        </>
      )}

      <hr className="inspector-rule" />

      <button
        type="button"
        className="inspector-btn"
        onClick={() => void onSimulate()}
        disabled={busy}
        data-testid="simulate-migration-btn"
      >
        Simulate migration failure (rollback test)
      </button>
      <p className="inspector-note">
        Forces a throwing migration against the live store, then proves the pre-migration backup
        rolled it back cleanly (SIG-04, success criterion 5). Dev-only affordance.
      </p>

      {migration !== null && (
        <p
          className={`inspector-verdict ${migrationClean ? 'inspector-verdict--good' : 'inspector-verdict--critical'}`}
          role="status"
          data-testid="migration-verdict"
        >
          <span className="inspector-verdict__dot" aria-hidden="true" />
          {migrationClean
            ? `Rolled back cleanly — DB at user_version ${migration.versionAfter}, inspector intact`
            : `Rollback FAILED — user_version changed ${migration.versionBefore} → ${migration.versionAfter}`}
        </p>
      )}
    </section>
  );
}
