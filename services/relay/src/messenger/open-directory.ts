/**
 * The open directory: every active account may use Matrix at once and may reach every other, as in
 * DayFlow chat. There is no profile, age group or contact request.
 *
 * It answers the two questions that the session broker and the policy ask, so that the rules
 * themselves stay as they are: rooms of two hold two, groups have their limit, and blocks still hold.
 */

import type { Pool } from 'pg';
import type { MemoryRelayStore } from '../db/repository.js';
import { newMatrixIdentifiers } from './identifiers.js';
import type { MemoryMessengerState } from './memory-store.js';
import type { PolicyFacts } from './policy.js';
import type { SafetyStore } from './safety-store.js';

export interface DirectoryEntry {
  readonly accountId: string;
  readonly localpart: string;
}

export interface OpenDirectory {
  /**
   * Every active account with its Matrix name. A name is given out here to whoever has none, so that
   * someone can be invited before they have signed in to Matrix.
   */
  members(): Promise<readonly DirectoryEntry[]>;
  /** Which of these names belong to an account that is neither suspended nor leaving. */
  activeAmong(localparts: readonly string[]): Promise<ReadonlySet<string>>;
}

export function createPostgresOpenDirectory(pool: Pool): OpenDirectory {
  return {
    members: async () =>
      (
        await pool.query<DirectoryEntry>(
          'SELECT account_id AS "accountId", localpart FROM messenger_open_directory()',
        )
      ).rows,
    activeAmong: async (localparts) =>
      new Set(
        (
          await pool.query<{ localpart: string }>('SELECT messenger_open_active($1) AS localpart', [
            [...localparts],
          ])
        ).rows.map(({ localpart }) => localpart),
      ),
  };
}

export function createMemoryOpenDirectory({
  relay,
  state,
}: {
  readonly relay: MemoryRelayStore;
  readonly state: MemoryMessengerState;
}): OpenDirectory {
  const active = (): readonly DirectoryEntry[] =>
    [...relay.accounts.values()]
      .filter((a) => a.suspendedAt === null && a.deletionScheduledFor === null)
      .map((a) => {
        const localpart = state.localparts.get(a.id) ?? newMatrixIdentifiers().localpart;
        state.localparts.set(a.id, localpart);
        return { accountId: a.id, localpart };
      });
  return {
    members: async () => active(),
    activeAmong: async (localparts) =>
      new Set(
        active()
          .map(({ localpart }) => localpart)
          .filter((localpart) => localparts.includes(localpart)),
      ),
  };
}

/**
 * The facts for the policy. Everyone active counts as an adult contact of everyone else, so that
 * the pair rules allow it. Nothing of this is stored: no age group is recorded for anyone.
 */
export function openPolicyFacts(
  safety: Pick<SafetyStore, 'policyFacts'>,
  directory: OpenDirectory,
): Pick<SafetyStore, 'policyFacts'> {
  return {
    policyFacts: async (localparts): Promise<PolicyFacts> => {
      const [stored, active] = await Promise.all([
        safety.policyFacts(localparts),
        directory.activeAmong(localparts),
      ]);
      const deleted = new Set(stored.deleted);
      const known = localparts.filter((name) => !deleted.has(name));
      return {
        people: known.map((localpart) => ({
          localpart,
          band: '18+',
          isActive: active.has(localpart),
        })),
        contacts: known.flatMap((a, i) =>
          known.slice(i + 1).map((b) => ({ a, b, method: 'link' as const })),
        ),
        blocks: stored.blocks,
        leaving: stored.leaving,
        deleted: stored.deleted,
      };
    },
  };
}
