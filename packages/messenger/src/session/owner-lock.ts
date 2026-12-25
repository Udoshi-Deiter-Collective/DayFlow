export type Ownership =
  | { readonly kind: 'owner'; release(): Promise<void> }
  | { readonly kind: 'other_tab'; readonly whenFree: Promise<void> }
  | { readonly kind: 'unsupported' };

export const ownerLock = (scope: string): string => `dayflow-messenger:${scope}`;

/**
 * One tab owns the client of an account (D-07). Two would damage the encryption store, so unlike the
 * board's leader there is no degraded owner without Web Locks. The browser frees the lock when the
 * tab closes or crashes.
 */
export async function takeOwnership(scope: string): Promise<Ownership> {
  const locks = globalThis.navigator?.locks;
  if (locks === undefined) return { kind: 'unsupported' };
  const name = ownerLock(scope);

  return new Promise((resolve, reject) => {
    const held = locks.request(name, { ifAvailable: true }, (lock) => {
      if (lock === null) {
        // Shared, so that several waiting tabs do not stand in each other's way.
        const whenFree = locks.request(name, { mode: 'shared' }, () => undefined);
        resolve({ kind: 'other_tab', whenFree });
        return undefined;
      }
      return new Promise<void>((free) => {
        const release = async (): Promise<void> => {
          free();
          await held;
        };
        resolve({ kind: 'owner', release });
      });
    });
    held.catch(reject);
  });
}
