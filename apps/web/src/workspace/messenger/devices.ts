import type { RelayClient } from '../api/relayClient';
import type { OwnDeviceTrust } from './clientHolder';
import { asking, field } from './messengerApi';
import type { OtherDevice } from './startAgainSession';

/**
 * The person's own devices that have messages: the relay's list, joined with what the package
 * knows of each by its Matrix device ID. No React. A device that one side does not know is never
 * hidden and never counts as confirmed (T-03-67).
 */

/** A device as the relay lists it (`GET /v1/messenger/devices`). */
export interface RelayDevice {
  readonly deviceId: string;
  readonly label: string;
  readonly matrixDeviceId: string;
  readonly isThisDevice: boolean;
  readonly lastSeenAt: number | null;
}

/** `unknown`: the package could not say, so neither word is shown and nothing can be checked. */
export type DeviceTrust = 'confirmed' | 'not_confirmed' | 'unknown';

export interface MessagingDevice {
  /** For lists. */
  readonly id: string;
  readonly name: string;
  readonly isThisDevice: boolean;
  readonly lastUsedAt: number | null;
  readonly matrixDeviceId: string;
  readonly trust: DeviceTrust;
  /**
   * The identity that the server names signed it. Enough to offer a comparison with it from a
   * browser without the keys, and never to call it confirmed.
   */
  readonly signed: boolean;
  /** Null: the relay does not know it, so it can't be signed out from here. */
  readonly relayDeviceId: string | null;
}

export const UNKNOWN_DEVICE = 'Unknown device';

const time = (value: unknown): number | null => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const parsed = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isNaN(parsed) ? null : parsed;
};

/** Null: it does not look as agreed. Devices without messages are no part of this list. */
export function readDevices(body: unknown): readonly RelayDevice[] | null {
  const listed = field(body, 'devices');
  if (!Array.isArray(listed)) return null;
  return listed.flatMap((entry: unknown): RelayDevice[] => {
    const [deviceId, label, matrixDeviceId] = ['deviceId', 'label', 'matrixDeviceId'].map((name) =>
      field(entry, name),
    );
    if (typeof deviceId !== 'string' || typeof matrixDeviceId !== 'string') return [];
    return [
      {
        deviceId,
        label: typeof label === 'string' && label.trim() !== '' ? label : UNKNOWN_DEVICE,
        matrixDeviceId,
        isThisDevice: field(entry, 'isThisDevice') === true,
        lastSeenAt: time(field(entry, 'lastSeenAt')),
      },
    ];
  });
}

/**
 * `trusted`: null without a fresh answer, undefined if the package can't say at all. This device
 * first, then the newest use.
 */
export function joinDevices(
  relay: readonly RelayDevice[],
  trusted: readonly OwnDeviceTrust[] | null | undefined,
): readonly MessagingDevice[] {
  const byId = new Map((trusted ?? []).map((device) => [device.matrixDeviceId, device]));
  const trustOf = (matrixDeviceId: string): DeviceTrust => {
    if (trusted === null || trusted === undefined) return 'unknown';
    // Only the relay knows it: it has no keys yet.
    return byId.get(matrixDeviceId)?.confirmed === true ? 'confirmed' : 'not_confirmed';
  };
  const listed = relay.map(
    (device): MessagingDevice => ({
      id: device.deviceId,
      name: device.label,
      isThisDevice: device.isThisDevice,
      lastUsedAt: device.lastSeenAt,
      matrixDeviceId: device.matrixDeviceId,
      trust: trustOf(device.matrixDeviceId),
      signed: byId.get(device.matrixDeviceId)?.signed === true,
      relayDeviceId: device.deviceId,
    }),
  );
  const known = new Set(relay.map((device) => device.matrixDeviceId));
  // Only the package knows it. It may be a hidden reader, so it is shown, and never as confirmed.
  const strangers = (trusted ?? [])
    .filter((device) => !known.has(device.matrixDeviceId))
    .map(
      (device): MessagingDevice => ({
        id: `matrix:${device.matrixDeviceId}`,
        name: UNKNOWN_DEVICE,
        isThisDevice: false,
        lastUsedAt: null,
        matrixDeviceId: device.matrixDeviceId,
        trust: 'not_confirmed',
        signed: device.signed,
        relayDeviceId: null,
      }),
    );
  return [...listed, ...strangers].sort(
    (a, b) =>
      Number(b.isThisDevice) - Number(a.isThisDevice) || (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0),
  );
}

/**
 * For L1 and R1: other devices that emoji can be compared with, the newest use first. A browser
 * without the keys can confirm nothing, so it asks for the signature of the identity that the
 * server names, and only of devices that the relay knows as well. The comparison itself decides.
 */
export const otherToCompareWith = (devices: readonly MessagingDevice[]): readonly OtherDevice[] =>
  devices
    .filter((device) => !device.isThisDevice && device.signed && device.relayDeviceId !== null)
    .map(({ id, name, lastUsedAt, matrixDeviceId }) => ({ id, name, lastUsedAt, matrixDeviceId }));

/**
 * Routing row 12: can another device hand over the keys? Unknown without a fresh answer of both
 * the relay and the package, so that neither L1 nor I1 opens on a guess.
 */
export const hasDeviceToAsk = (devices: readonly MessagingDevice[] | null): boolean | 'unknown' => {
  if (devices === null || devices.some((device) => device.trust === 'unknown')) return 'unknown';
  return otherToCompareWith(devices).length > 0;
};

export interface DevicesSource {
  /** Null: the relay did not answer as agreed. */
  load(): Promise<readonly MessagingDevice[] | null>;
}

export function createDevicesSource(
  client: RelayClient,
  ownDevices: (() => Promise<readonly OwnDeviceTrust[] | null>) | undefined,
): DevicesSource {
  const ask = asking(client);
  return {
    load: async () => {
      const [answer, trusted] = await Promise.all([
        ask('/v1/messenger/devices'),
        ownDevices?.().catch(() => null),
      ]);
      const relay = answer?.status === 200 ? readDevices(answer.body) : null;
      return relay === null ? null : joinDevices(relay, trusted);
    },
  };
}
