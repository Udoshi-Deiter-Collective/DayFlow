import { describe, expect, it, vi } from 'vitest';
import { createKeyRing, createKeys, type KeyClient } from './keys';

interface World {
  identity?: boolean;
  holdsIdentity?: boolean;
  backup?: boolean;
  holdsBackupKey?: boolean;
  saved?: boolean;
  /** The saved key carries no signing identity. */
  noIdentitySaved?: boolean;
}

function world(start: World = {}) {
  const w = { ...start };
  const crypto = {
    userHasCrossSigningKeys: vi.fn(async () => !!w.identity),
    getCrossSigningStatus: vi.fn(async () => ({
      privateKeysCachedLocally: {
        masterKey: !!w.holdsIdentity,
        selfSigningKey: !!w.holdsIdentity,
        userSigningKey: !!w.holdsIdentity,
      },
    })),
    bootstrapCrossSigning: vi.fn(async () => {
      w.identity = true;
      w.holdsIdentity = true;
    }),
    getKeyBackupInfo: vi.fn(async () => (w.backup ? { version: '1' } : null)),
    resetKeyBackup: vi.fn(async () => {
      w.backup = true;
      w.holdsBackupKey = true;
    }),
    checkKeyBackupAndEnable: vi.fn(async () => null),
    getActiveSessionBackupVersion: vi.fn(async () => (w.holdsBackupKey ? '1' : null)),
    getSessionBackupPrivateKey: vi.fn(async () => (w.holdsBackupKey ? new Uint8Array(32) : null)),
    loadSessionBackupPrivateKeyFromSecretStorage: vi.fn(async () => {
      w.holdsBackupKey = true;
    }),
    restoreKeyBackup: vi.fn(async () => ({ total: 1, imported: 1 })),
    createRecoveryKeyFromPassphrase: vi.fn(async () => ({
      privateKey: new Uint8Array(32).fill(7),
      encodedPrivateKey: 'EsTc 1111',
    })),
    bootstrapSecretStorage: vi.fn(async () => {
      w.saved = true;
    }),
  };
  const client = {
    getUserId: () => '@me:x',
    getCrypto: () => crypto,
    secretStorage: {
      hasKey: async () => !!w.saved,
      getKey: async () => (w.saved ? ['id', {}] : null),
      checkKey: async (bytes: Uint8Array) => bytes[0] === 7,
      isStored: async () => (w.noIdentitySaved ? null : { id: {} }),
      setDefaultKeyId: async () => {
        w.saved = false;
      },
    },
  } as unknown as KeyClient;
  const decode = (text: string) => {
    if (text === 'junk') throw new Error('not a key');
    return new Uint8Array(32).fill(text === 'right' ? 7 : 1);
  };
  return { keys: createKeys(client, decode), crypto };
}

const READY = { identity: true, holdsIdentity: true, backup: true, holdsBackupKey: true };

describe('the keys of a browser', () => {
  it('are set up and backed up by the first one, with nothing to do', async () => {
    const { keys, crypto } = world();
    await keys.prepare();
    expect(crypto.bootstrapCrossSigning).toHaveBeenCalledOnce();
    expect(crypto.resetKeyBackup).toHaveBeenCalledOnce();
    await expect(keys.status()).resolves.toBe('unsaved');
  });

  it('never replace an identity or a backup that the server has', async () => {
    const { keys, crypto } = world({ identity: true, backup: true });
    await keys.prepare();
    expect(crypto.bootstrapCrossSigning).not.toHaveBeenCalled();
    expect(crypto.resetKeyBackup).not.toHaveBeenCalled();
    await expect(keys.status()).resolves.toBe('elsewhere');
  });

  it('finish a backup that the first setup did not get to', async () => {
    const { keys, crypto } = world({ identity: true, holdsIdentity: true });
    await keys.prepare();
    expect(crypto.resetKeyBackup).toHaveBeenCalledOnce();
  });

  it('give out a recovery key only where the keys are', async () => {
    await expect(world(READY).keys.saveRecoveryKey()).resolves.toBe('EsTc 1111');
    const other = world({ identity: true, backup: true, saved: true });
    await expect(other.keys.saveRecoveryKey()).rejects.toThrow();
    expect(other.crypto.bootstrapSecretStorage).not.toHaveBeenCalled();
  });

  it('open the earlier messages with the right recovery key only', async () => {
    const { keys, crypto } = world({ identity: true, backup: true, saved: true });
    await expect(keys.status()).resolves.toBe('locked');
    await expect(keys.unlock('junk')).resolves.toBe(false);
    await expect(keys.unlock('wrong')).resolves.toBe(false);
    expect(crypto.restoreKeyBackup).not.toHaveBeenCalled();
    await expect(keys.unlock('right')).resolves.toBe(true);
    expect(crypto.restoreKeyBackup).toHaveBeenCalledOnce();
  });

  it('start again with a new backup, leaving the identity as it is', async () => {
    const { keys, crypto } = world({ identity: true, backup: true, saved: true });
    await keys.startAgain();
    expect(crypto.resetKeyBackup).toHaveBeenCalledOnce();
    expect(crypto.bootstrapCrossSigning).not.toHaveBeenCalled();
    await expect(keys.status()).resolves.toBe('unsaved');
    await expect(keys.saveRecoveryKey()).resolves.toBe('EsTc 1111');
  });

  it('are opened by a key that brings no identity, without trying to make one', async () => {
    const { keys, crypto } = world({
      identity: true,
      backup: true,
      saved: true,
      noIdentitySaved: true,
    });
    await expect(keys.unlock('right')).resolves.toBe(true);
    expect(crypto.bootstrapCrossSigning).not.toHaveBeenCalled();
    expect(crypto.restoreKeyBackup).toHaveBeenCalledOnce();
  });
});

it('selects the verified key when the desktop has rotated recovery keys', async () => {
  const ring = createKeyRing();
  const key = new Uint8Array(32);
  const get = ring.callbacks.getSecretStorageKey;
  if (!get) throw new Error('missing callback');
  const offered = (...ids: string[]) =>
    get(
      {
        keys: Object.fromEntries(
          ids.map((id) => [
            id,
            {
              name: id,
              iv: '',
              mac: '',
              passphrase: {
                algorithm: 'm.pbkdf2' as const,
                iterations: 100000,
                salt: 'fixture',
                bits: 256,
              },
              algorithm: 'm.secret_storage.v1.aes-hmac-sha2',
            },
          ]),
        ),
      },
      'm.megolm_backup.v1',
    );
  await ring.during(
    key,
    async () => {
      expect(await offered('old', 'current')).toEqual(['current', key]);
      expect(await offered('old')).toBeNull();
    },
    'current',
  );
  expect(await offered('current')).toBeNull();
});
