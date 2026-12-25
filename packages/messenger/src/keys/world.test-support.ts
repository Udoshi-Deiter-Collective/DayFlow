import { type MatrixClient, MatrixError } from 'matrix-js-sdk';
import type { CryptoApi } from 'matrix-js-sdk/lib/crypto-api/index.js';
import { vi } from 'vitest';
import type { BackupState } from '../contract.js';
import type { Unopenable } from '../local/local-state.js';
import type { ResultRecord } from '../local/records.js';
import { createObservable } from '../observable.js';
import { createIdentityGate } from '../session/identity-gate.js';
import type { NewKeyDeps } from './new-key.js';

/** A server and a device as far as the paths of the keys look at them. Tests change both freely. */
export interface World {
  /** What the server has. */
  identity: string | null;
  storage: { keyId: string; name: string; isWhole: boolean } | null;
  backup: { version: string; count: number } | null;
  /** What this device has. */
  held: string | null;
  isSigned: boolean;
  /** The version of the backup whose key is here. */
  backupKeyFor: string | null;
  roomKeys: number;
  isOnline: boolean;
  isRestoring: boolean;
  unopenable: Unopenable | null;
  record: ResultRecord | null;
}

export const ME = '@ann:test';
const NOT_FOUND = (): MatrixError => new MatrixError({ errcode: 'M_NOT_FOUND' }, 404);
const secret = (keyId: string) => ({
  encrypted: { [keyId]: { iv: 'i', ciphertext: 'c', mac: 'm' } },
});
const publicKey = (key: string) => ({ [ME]: { keys: { [`ed25519:${key}`]: key } } });

export const uploadBody = (master: string): string =>
  JSON.stringify({ master_key: { keys: { [`ed25519:${master}`]: master } } });

export function complete(): World {
  return {
    ...{ identity: 'M1', storage: { keyId: 'k1', name: 'dayflow:M1', isWhole: true } },
    ...{ backup: { version: '1', count: 4 }, held: 'M1', isSigned: true, backupKeyFor: '1' },
    ...{ roomKeys: 4, isOnline: true, isRestoring: false, unopenable: null, record: null },
  };
}

function answer(world: World, path: string): unknown {
  if (!world.isOnline) throw new Error('offline');
  if (path === '/keys/query') {
    const { identity } = world;
    return {
      device_keys: { [ME]: { D1: {} } },
      ...(identity === null
        ? {}
        : {
            master_keys: publicKey(identity),
            self_signing_keys: publicKey(`${identity}s`),
            user_signing_keys: publicKey(`${identity}u`),
          }),
    };
  }
  if (path === '/room_keys/version') {
    if (world.backup === null) throw NOT_FOUND();
    return world.backup;
  }
  const name = path.split('/account_data/')[1] ?? '';
  const { storage } = world;
  if (storage === null) throw NOT_FOUND();
  if (name === 'm.secret_storage.default_key') return { key: storage.keyId };
  if (name === `m.secret_storage.key.${storage.keyId}`) {
    return { algorithm: 'm.secret_storage.v1.aes-hmac-sha2', name: storage.name };
  }
  if (!storage.isWhole) throw NOT_FOUND();
  return secret(storage.keyId);
}

type Authenticate = (upload: () => Promise<void>) => Promise<void>;

export interface Fake {
  readonly world: World;
  readonly deps: NewKeyDeps;
  readonly backupState: ReturnType<typeof createObservable<BackupState>>;
  readonly bind: ReturnType<typeof vi.fn<(id: string, key: string) => Promise<boolean>>>;
  readonly bootstrap: ReturnType<typeof vi.fn<(options: { setupNewKeyBackup?: boolean }) => void>>;
  readonly sign: ReturnType<typeof vi.fn<() => void>>;
  /** The SDK was told that none of its message keys is in a backup. */
  readonly forget: ReturnType<typeof vi.fn<() => void>>;
  /** Runs before the SDK looks at the backup again: the moment between two looks of a path. */
  beforeLook: (nth: number) => void;
  /** What `resetEncryption` does. `authenticate` is ours, and gets the upload that the SDK sends. */
  reset: (authenticate: Authenticate) => Promise<void>;
  readonly stopping: AbortController;
  /**
   * The upload of a new public identity as the fetch function does it: through the gate, then
   * `server` answers, which throws for a refusal or a lost answer.
   */
  upload(master: string, server?: () => void): Promise<void>;
}

export function fake(world: World = complete()): Fake {
  const backupState = createObservable<BackupState>('complete');
  const bind = vi.fn(async (_id: string, _key: string): Promise<boolean> => true);
  const bootstrap = vi.fn((_options: { setupNewKeyBackup?: boolean }): void => undefined);
  const sign = vi.fn((): void => undefined);
  const forget = vi.fn((): void => undefined);
  const stopping = new AbortController();
  const gate = createIdentityGate({ bindIdentityReset: bind });
  let looks = 0;
  let versions = 1;

  const hooks: Pick<Fake, 'beforeLook' | 'reset'> = {
    beforeLook: () => undefined,
    reset: async () => undefined,
  };
  const upload: Fake['upload'] = async (master, server) => {
    await gate.check(uploadBody(master));
    try {
      server?.();
    } catch (error) {
      gate.answered(false);
      throw error;
    }
    world.identity = master;
    world.held = master;
    world.isSigned = true;
    gate.answered(true);
  };
  const matrix = {
    getSafeUserId: () => ME,
    getDeviceId: () => 'D1',
    http: { authedRequest: async (_method: string, path: string) => answer(world, path) },
  } as unknown as MatrixClient;
  const order = ['master_key', 'self_signing_key', 'user_signing_key'];
  const crypto = {
    userHasCrossSigningKeys: async () => true,
    getCrossSigningKeyId: async (type: string) =>
      world.held === null ? null : `${world.held}${['', 's', 'u'][order.indexOf(type)]}`,
    getCrossSigningStatus: async () => {
      const here = world.held !== null;
      return {
        privateKeysCachedLocally: { masterKey: here, selfSigningKey: here, userSigningKey: here },
      };
    },
    getDeviceVerificationStatus: async () => ({
      signedByOwner: world.isSigned,
      crossSigningVerified: world.isSigned,
    }),
    crossSignDevice: async () => {
      sign();
      if (!world.isOnline) throw new Error('offline');
      world.isSigned = true;
    },
    checkKeyBackupAndEnable: async () => {
      looks += 1;
      hooks.beforeLook(looks);
      if (!world.isOnline) throw new Error('offline');
    },
    isKeyBackupTrusted: async ({ version }: { version?: string }) => ({
      matchesDecryptionKey: world.backupKeyFor !== null && world.backupKeyFor === version,
    }),
    exportRoomKeys: async () => Array.from({ length: world.roomKeys }, () => ({})),
    bootstrapSecretStorage: async (options: {
      readonly setupNewKeyBackup?: boolean;
      readonly createSecretStorageKey?: () => Promise<{ keyInfo?: { name?: string } }>;
    }) => {
      bootstrap({ setupNewKeyBackup: options.setupNewKeyBackup === true });
      if (!world.isOnline) throw new Error('offline');
      const key = await options.createSecretStorageKey?.();
      versions += 1;
      world.storage = { keyId: `k${versions}`, name: key?.keyInfo?.name ?? '', isWhole: true };
      if (options.setupNewKeyBackup === true) {
        world.backup = { version: String(versions), count: 0 };
        world.backupKeyFor = String(versions);
      }
    },
    resetEncryption: (authenticate: Authenticate) => hooks.reset(authenticate),
    backupManager: { disableKeyBackup: async () => forget() },
  } as unknown as CryptoApi;

  return Object.assign(hooks, {
    ...{ world, backupState, bind, bootstrap, sign, forget, stopping, upload },
    deps: {
      ...{
        matrix,
        crypto,
        gate,
        backupState,
        scope: 'ann',
        now: () => 7,
        stopped: stopping.signal,
      },
      ring: {
        callbacks: {},
        opens: async () => true,
        during: (_bytes, use) => use(),
      },
      local: {
        record: async () => world.record,
        setRecord: async (_scope, record) => {
          world.record = record;
        },
        isRestoring: async () => world.isRestoring,
        unopenable: async () => world.unopenable,
      },
    } satisfies NewKeyDeps,
  });
}

export const KEY = new Uint8Array(32);
export const steps = (): {
  readonly seen: number[];
  readonly onStep: (step: 1 | 2 | 3) => void;
} => {
  const seen: number[] = [];
  return { seen, onStep: (step) => void seen.push(step) };
};
