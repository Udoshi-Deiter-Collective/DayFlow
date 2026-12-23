import { argon2id } from 'hash-wasm';
import { describe, expect, it } from 'vitest';
import { fromBase64, randomBytes, toBase64, toHex, utf8 } from './bytes.js';
import {
  DamagedError,
  nameTag,
  open,
  openChange,
  openFile,
  openKeys,
  seal,
  sealChange,
  sealFile,
} from './envelope.js';
import {
  createVault,
  KDF,
  newRecoveryCode,
  readRecoveryCode,
  unlockVault,
  WrongSecretError,
} from './vault.js';

const PASS = 'correct horse battery';
const VAULT = '6f1c1d1e-0000-4000-8000-000000000001';
const flip = (data: Uint8Array, at: number): Uint8Array =>
  data.map((b, i) => (i === at ? b ^ 1 : b));

describe('encryption', () => {
  it('computes Argon2id as the reference implementation does', async () => {
    const hash = await argon2id({
      password: 'password',
      salt: utf8('somesalt'),
      memorySize: 65_536,
      iterations: 2,
      parallelism: 1,
      hashLength: 32,
      outputType: 'hex',
    });
    expect(hash).toBe('09316115d5cf24ed5a15a31a3ba326e5cf32edc24702987c02b6566f61913cf7');
  });

  it('opens what it sealed, and never seals the same way twice', () => {
    const key = randomBytes(32);
    const [a, b] = [seal(key, 'c', utf8('hello')), seal(key, 'c', utf8('hello'))];
    expect(toHex(a)).not.toBe(toHex(b));
    expect(open(key, 'c', a)).toEqual(utf8('hello'));
  });

  it('refuses any altered byte, a cut, another context and another key', () => {
    const key = randomBytes(32);
    const data = seal(key, 'c', utf8('hello'));
    for (let at = 0; at < data.length; at += 1) {
      expect(() => open(key, 'c', flip(data, at))).toThrow(DamagedError);
    }
    for (const n of [0, 10, 40, data.length - 1]) {
      expect(() => open(key, 'c', data.subarray(0, n))).toThrow(DamagedError);
    }
    expect(() => open(key, 'd', data)).toThrow(DamagedError);
    expect(() => open(randomBytes(32), 'c', data)).toThrow(DamagedError);
  });

  it('ties a change to its document and vault, and shows neither id nor text', async () => {
    const secret = randomBytes(32);
    const [keys, other] = [
      await openKeys(VAULT, secret),
      await openKeys(crypto.randomUUID(), secret),
    ];
    const sealed = await sealChange(keys, 'page:secret-id', utf8('private words'));
    expect(openChange(keys, sealed)).toEqual({
      docId: 'page:secret-id',
      update: utf8('private words'),
    });
    const doc = await nameTag(keys, 'doc', 'tasks');
    expect(() => openChange(keys, { ...sealed, doc })).toThrow(DamagedError);
    expect(() => openChange(other, sealed)).toThrow(DamagedError);
    const seen = sealed.doc + String.fromCharCode(...sealed.data);
    expect(seen).not.toMatch(/secret-id|private/);
    // The same id gets the same name in one vault, and different ones as a file or elsewhere.
    expect(await nameTag(keys, 'doc', 'x')).toBe(await nameTag(keys, 'doc', 'x'));
    expect(await nameTag(keys, 'doc', 'x')).not.toBe(await nameTag(keys, 'file', 'x'));
    expect(await nameTag(keys, 'doc', 'x')).not.toBe(await nameTag(other, 'doc', 'x'));
  });

  it('carries a file with its name and type', async () => {
    const keys = await openKeys(VAULT, randomBytes(32));
    const bytes = randomBytes(5000);
    const { tag, data } = await sealFile(
      keys,
      'f1',
      { name: 'Röntgen 1.png', type: 'image/png' },
      bytes,
    );
    expect(openFile(keys, tag, data)).toEqual({ name: 'Röntgen 1.png', type: 'image/png', bytes });
    expect(() => openFile(keys, 'f'.repeat(64), data)).toThrow(DamagedError);
  });

  it('writes and reads base 64 of any length', () => {
    for (const n of [0, 1, 2, 3, 100_001]) {
      const bytes = Uint8Array.from({ length: n }, (_, i) => i * 7);
      expect(fromBase64(toBase64(bytes))).toEqual(bytes);
    }
  });
});

describe('vault', () => {
  it('opens with the passphrase or the recovery code, and nothing else', async () => {
    const code = newRecoveryCode();
    const { record, vault } = await createVault(PASS, code);
    expect(record.kdf).toBe(KDF);
    expect(await unlockVault(record, PASS)).toEqual(vault);
    expect(await unlockVault(record, ` ${code.toLowerCase().replaceAll('-', ' ')} `)).toEqual(
      vault,
    );
    await expect(unlockVault(record, `${PASS}!`)).rejects.toThrow(WrongSecretError);
    await expect(unlockVault(record, newRecoveryCode())).rejects.toThrow(WrongSecretError);
    expect(JSON.stringify(record)).not.toContain(toBase64(vault.secret));
  });

  it('accepts the same passphrase typed on another keyboard', async () => {
    const { record, vault } = await createVault('cafe\u0301 au lait tous', newRecoveryCode());
    expect(await unlockVault(record, 'caf\u00e9 au lait tous')).toEqual(vault);
  });

  it('refuses short passphrases, weaker key settings and a lock moved to another vault', async () => {
    await expect(createVault('too short', newRecoveryCode())).rejects.toThrow(RangeError);
    const { record } = await createVault(PASS, newRecoveryCode());
    await expect(unlockVault({ ...record, kdf: 'argon2id-m8-t1-p1' }, PASS)).rejects.toThrow(
      DamagedError,
    );
    await expect(unlockVault({ ...record, id: VAULT }, PASS)).rejects.toThrow(WrongSecretError);
  });

  it('makes codes that survive being copied by hand', () => {
    const code = newRecoveryCode();
    expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{5}-){5}[0-9A-HJKMNP-TV-Z]{5}$/);
    expect(newRecoveryCode()).not.toBe(code);
    expect(readRecoveryCode('oil'.repeat(10))).toBe('011'.repeat(10));
    expect(readRecoveryCode('oil')).toBeNull();
    expect(readRecoveryCode('U'.repeat(30))).toBeNull();
  });
});
