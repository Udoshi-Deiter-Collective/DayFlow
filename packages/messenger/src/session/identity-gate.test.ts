import { describe, expect, it, vi } from 'vitest';
import { createIdentityGate, masterKeyOf } from './identity-gate.js';

const body = (key: string): string =>
  JSON.stringify({ master_key: { keys: { [`ed25519:${key}`]: key } }, self_signing_key: {} });

describe('masterKeyOf', () => {
  it('reads the one public key', () => {
    expect(masterKeyOf(body('M'))).toBe('M');
  });
  it.each([
    ['no text', new Uint8Array(2)],
    ['no JSON', '{'],
    ['null', 'null'],
    ['no master key', '{}'],
    ['two keys', JSON.stringify({ master_key: { keys: { a: 'A', b: 'B' } } })],
    ['a key that is no text', JSON.stringify({ master_key: { keys: { a: 1 } } })],
    ['an empty key', JSON.stringify({ master_key: { keys: { a: '' } } })],
  ])('%s: null', (_name, value) => {
    expect(masterKeyOf(value)).toBeNull();
  });
});

describe('the gate', () => {
  const relay = (...answers: readonly (boolean | Error)[]) => {
    const bindIdentityReset = vi.fn(async (): Promise<boolean> => {
      const answer = answers[Math.min(bindIdentityReset.mock.calls.length, answers.length) - 1];
      if (answer instanceof Error) throw answer;
      return answer ?? false;
    });
    return { bindIdentityReset };
  };

  it('lets no upload through while no path runs', async () => {
    const gate = createIdentityGate(relay(true));
    await expect(gate.check(body('M'))).rejects.toThrow('no_new_identity');
    expect(gate.isRefused()).toBe(false);
  });

  it('lets a first identity through without asking the relay', async () => {
    const port = relay(true);
    const gate = createIdentityGate(port);
    await gate.duringFirst(() => gate.check(body('M')));
    expect(port.bindIdentityReset).not.toHaveBeenCalled();
    await expect(gate.check(body('M'))).rejects.toThrow('no_new_identity');
  });

  it('ties the permission to the key before the upload, and only once for the same body', async () => {
    const port = relay(true);
    const gate = createIdentityGate(port);
    const accepted = vi.fn();
    await gate.duringReset('p1', accepted, async () => {
      await gate.check(body('M'));
      await gate.check(body('M'));
      expect(accepted).not.toHaveBeenCalled();
      gate.answered(false);
      gate.answered(true);
      gate.answered(true);
    });
    expect(port.bindIdentityReset.mock.calls).toEqual([['p1', 'M']]);
    expect(accepted).toHaveBeenCalledTimes(1);
  });

  it('ties the same key again if the first answer was lost', async () => {
    const port = relay(new Error('offline'), true);
    const gate = createIdentityGate(port);
    await gate.duringReset(
      'p1',
      () => undefined,
      () => gate.check(body('M')),
    );
    expect(port.bindIdentityReset.mock.calls).toEqual([
      ['p1', 'M'],
      ['p1', 'M'],
    ]);
  });

  it('refuses for good in this reset when the relay does not say yes', async () => {
    const port = relay(false, false, true);
    const gate = createIdentityGate(port);
    await gate.duringReset(
      'p1',
      () => undefined,
      async () => {
        await expect(gate.check(body('M'))).rejects.toThrow('no_new_identity');
        expect(gate.isRefused()).toBe(true);
        await expect(gate.check(body('M'))).rejects.toThrow('no_new_identity');
      },
    );
    expect(port.bindIdentityReset).toHaveBeenCalledTimes(2);
    expect(gate.isRefused()).toBe(false);
  });

  it.each([
    ['another key', body('N')],
    ['a body without a key', '{}'],
  ])('refuses %s in the same reset', async (_name, second) => {
    const port = relay(true);
    const gate = createIdentityGate(port);
    await gate.duringReset(
      'p1',
      () => undefined,
      async () => {
        await gate.check(body('M'));
        await expect(gate.check(second)).rejects.toThrow('no_new_identity');
        await expect(gate.check(body('M'))).rejects.toThrow('no_new_identity');
      },
    );
    expect(port.bindIdentityReset).toHaveBeenCalledTimes(1);
  });

  it('runs one path at a time', async () => {
    const gate = createIdentityGate(relay(true));
    await gate.duringFirst(async () => {
      await expect(
        gate.duringReset(
          'p1',
          () => undefined,
          async () => 1,
        ),
      ).rejects.toThrow('no_new_identity');
    });
  });

  it('closes when the path fails', async () => {
    const gate = createIdentityGate(relay(true));
    await expect(
      gate.duringFirst(async () => {
        throw new Error('stopped');
      }),
    ).rejects.toThrow('stopped');
    await expect(gate.check(body('M'))).rejects.toThrow('no_new_identity');
    gate.answered(true);
  });
});
