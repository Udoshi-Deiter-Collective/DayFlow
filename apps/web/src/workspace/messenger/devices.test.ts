import { describe, expect, it } from 'vitest';
import {
  hasDeviceToAsk,
  joinDevices,
  otherToCompareWith,
  type RelayDevice,
  readDevices,
  UNKNOWN_DEVICE,
} from './devices';

const relay = (n: number, more: Partial<RelayDevice> = {}): RelayDevice => ({
  deviceId: `d${n}`,
  label: `Device ${n}`,
  matrixDeviceId: `M${n}`,
  isThisDevice: false,
  lastSeenAt: n,
  ...more,
});
const HERE = relay(1, { isThisDevice: true });

describe('joinDevices', () => {
  it('takes the name from the relay and the trust from the package', () => {
    const joined = joinDevices(
      [relay(2), HERE],
      [
        { matrixDeviceId: 'M1', confirmed: true, signed: true },
        { matrixDeviceId: 'M2', confirmed: false, signed: false },
      ],
    );
    expect(joined.map(({ name, trust, isThisDevice }) => [name, trust, isThisDevice])).toEqual([
      ['Device 1', 'confirmed', true],
      ['Device 2', 'not_confirmed', false],
    ]);
  });

  it('a device that only the relay knows has no keys yet, so it is not confirmed', () => {
    const [, other] = joinDevices(
      [HERE, relay(2)],
      [{ matrixDeviceId: 'M1', confirmed: true, signed: true }],
    );
    expect(other).toMatchObject({ name: 'Device 2', trust: 'not_confirmed', relayDeviceId: 'd2' });
  });

  it('a device that only the package knows is shown, without a name and never as confirmed', () => {
    const joined = joinDevices(
      [HERE],
      [
        { matrixDeviceId: 'M1', confirmed: true, signed: true },
        { matrixDeviceId: 'M9', confirmed: true, signed: true },
      ],
    );
    expect(joined[1]).toEqual({
      id: 'matrix:M9',
      name: UNKNOWN_DEVICE,
      isThisDevice: false,
      lastUsedAt: null,
      matrixDeviceId: 'M9',
      trust: 'not_confirmed',
      signed: true,
      relayDeviceId: null,
    });
  });

  it.each([[null], [undefined]])(
    'without an answer of the package nothing is called confirmed: %s',
    (trusted) => {
      const joined = joinDevices([HERE, relay(2)], trusted);
      expect(joined.map((device) => device.trust)).toEqual(['unknown', 'unknown']);
      expect(otherToCompareWith(joined)).toEqual([]);
    },
  );

  it('puts this device first, then the newest use', () => {
    const joined = joinDevices([relay(2), relay(5), HERE, relay(3, { lastSeenAt: null })], []);
    expect(joined.map((device) => device.id)).toEqual(['d1', 'd5', 'd2', 'd3']);
  });
});

describe('otherToCompareWith', () => {
  it('names the other devices that the identity signed, confirmed here or not', () => {
    // A browser without the keys confirms nothing, and yet it must be able to ask (L1, R1).
    const joined = joinDevices(
      [HERE, relay(2), relay(3), relay(4)],
      [
        { matrixDeviceId: 'M1', confirmed: false, signed: false },
        { matrixDeviceId: 'M2', confirmed: false, signed: true },
        { matrixDeviceId: 'M3', confirmed: false, signed: false },
        { matrixDeviceId: 'M4', confirmed: true, signed: true },
      ],
    );
    expect(joined.map((device) => device.trust)).toEqual([
      'not_confirmed',
      'confirmed',
      'not_confirmed',
      'not_confirmed',
    ]);
    expect(otherToCompareWith(joined)).toEqual([
      { id: 'd4', name: 'Device 4', lastUsedAt: 4, matrixDeviceId: 'M4' },
      { id: 'd2', name: 'Device 2', lastUsedAt: 2, matrixDeviceId: 'M2' },
    ]);
  });

  it('never names this device, nor one that the relay does not know', () => {
    const joined = joinDevices(
      [HERE],
      [
        { matrixDeviceId: 'M1', confirmed: true, signed: true },
        { matrixDeviceId: 'M9', confirmed: true, signed: true },
      ],
    );
    expect(otherToCompareWith(joined)).toEqual([]);
  });

  it('a device that only the relay knows has no keys to compare', () => {
    const joined = joinDevices(
      [HERE, relay(2)],
      [{ matrixDeviceId: 'M1', confirmed: true, signed: true }],
    );
    expect(otherToCompareWith(joined)).toEqual([]);
  });
});

describe('readDevices', () => {
  it('reads times as numbers or text, and leaves out a device without messages', () => {
    const body = {
      devices: [
        {
          deviceId: 'd1',
          label: 'Firefox',
          matrixDeviceId: 'M1',
          isThisDevice: true,
          lastSeenAt: 5,
        },
        {
          deviceId: 'd2',
          label: ' ',
          matrixDeviceId: 'M2',
          lastSeenAt: '2026-12-25T15:40:00.000Z',
        },
        { deviceId: 'd3', label: 'No messages', matrixDeviceId: null },
      ],
    };
    expect(readDevices(body)).toEqual([
      { deviceId: 'd1', label: 'Firefox', matrixDeviceId: 'M1', isThisDevice: true, lastSeenAt: 5 },
      {
        deviceId: 'd2',
        label: UNKNOWN_DEVICE,
        matrixDeviceId: 'M2',
        isThisDevice: false,
        lastSeenAt: Date.UTC(2026, 11, 25, 15, 40),
      },
    ]);
  });

  it.each([[null], [{}], [{ devices: 'none' }]])('%j does not look as agreed', (body) => {
    expect(readDevices(body)).toBeNull();
  });
});

describe('hasDeviceToAsk', () => {
  const SIGNED = { confirmed: false, signed: true };
  it.each([
    ['another device that the identity signed', [HERE, relay(2)], ['M1', 'M2'], true],
    ['this device alone', [HERE], ['M1'], false],
    ['another device that the identity did not sign', [HERE, relay(2)], ['M1'], false],
  ] as const)('%s', (_name, listed, signed, expected) => {
    const trusted = signed.map((matrixDeviceId) => ({ matrixDeviceId, ...SIGNED }));
    expect(hasDeviceToAsk(joinDevices(listed, trusted))).toBe(expected);
  });

  it.each([
    ['the relay did not answer', null],
    ['the package has no fresh answer', joinDevices([HERE, relay(2)], null)],
    ['the package can not say', joinDevices([HERE], undefined)],
  ] as const)('is unknown where %s, so that nothing begins anew on a guess', (_name, devices) => {
    expect(hasDeviceToAsk(devices)).toBe('unknown');
  });
});
