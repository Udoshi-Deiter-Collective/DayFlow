import type { RelayPort } from '../contract.js';
import { MessengerError } from '../errors.js';

/**
 * Who may upload a public identity at this moment (T-03-39). The SDK makes a new identity in several
 * places on its own; none of them gets past this unless a path of ours has opened the gate.
 */
export interface IdentityGate {
  /** A first identity. The caller holds a fresh answer that the server has none. */
  duringFirst<T>(use: () => Promise<T>): Promise<T>;
  /**
   * Starting again (D-03): the permission is tied to the new public key before the upload leaves.
   * `onAccepted` runs once, when the server has taken the new identity.
   */
  duringReset<T>(permissionId: string, onAccepted: () => void, use: () => Promise<T>): Promise<T>;
  /** Before the upload leaves. Rejects if it must not. */
  check(body: unknown): Promise<void>;
  /** The server answered this upload. */
  answered(isAccepted: boolean): void;
  /** The relay has not said yes in the reset that runs. Then no upload leaves any more (D-35). */
  isRefused(): boolean;
}

type Open =
  | { readonly kind: 'first' }
  | {
      readonly kind: 'reset';
      readonly permissionId: string;
      readonly onAccepted: () => void;
      /** The key that was tied, with the answer of the relay. */
      tied: { readonly masterKey: string; readonly answer: Promise<boolean> } | null;
      isRefused: boolean;
      isAccepted: boolean;
    };

/** The one public master key in the body of the upload, or null. */
export function masterKeyOf(body: unknown): string | null {
  if (typeof body !== 'string') return null;
  try {
    const parsed: unknown = JSON.parse(body);
    const master = (parsed as { master_key?: { keys?: unknown } } | null)?.master_key?.keys;
    const keys = typeof master === 'object' && master !== null ? Object.values(master) : [];
    const [key] = keys;
    return keys.length === 1 && typeof key === 'string' && key !== '' ? key : null;
  } catch {
    return null;
  }
}

export function createIdentityGate(relay: Pick<RelayPort, 'bindIdentityReset'>): IdentityGate {
  let open: Open | null = null;
  const during = async <T>(next: Open, use: () => Promise<T>): Promise<T> => {
    if (open !== null) throw new MessengerError('no_new_identity');
    open = next;
    try {
      return await use();
    } finally {
      open = null;
    }
  };
  /** Once more if the first try got no yes: its answer may have been lost, and the same key is accepted again. */
  const tie = async (permissionId: string, masterKey: string): Promise<boolean> => {
    const ask = (): Promise<boolean> =>
      relay.bindIdentityReset(permissionId, masterKey).catch(() => false);
    return (await ask()) || ask();
  };

  return {
    duringFirst: (use) => during({ kind: 'first' }, use),
    duringReset: (permissionId, onAccepted, use) =>
      during(
        {
          kind: 'reset',
          permissionId,
          onAccepted,
          tied: null,
          isRefused: false,
          isAccepted: false,
        },
        use,
      ),
    check: async (body) => {
      const now = open;
      if (now === null) throw new MessengerError('no_new_identity');
      if (now.kind === 'first') return;
      const masterKey = masterKeyOf(body);
      // Another key in the same reset would not be the one that was tied.
      if (masterKey === null || (now.tied !== null && now.tied.masterKey !== masterKey)) {
        now.isRefused = true;
      }
      if (now.isRefused || masterKey === null) throw new MessengerError('no_new_identity');
      now.tied ??= { masterKey, answer: tie(now.permissionId, masterKey) };
      if (await now.tied.answer) return;
      now.isRefused = true;
      throw new MessengerError('no_new_identity');
    },
    answered: (isAccepted) => {
      if (open?.kind !== 'reset' || !isAccepted || open.isAccepted) return;
      open.isAccepted = true;
      open.onAccepted();
    },
    isRefused: () => open?.kind === 'reset' && open.isRefused,
  };
}
