import { authApi } from '../api/authApi';
import { relayClient } from '../api/relayClient';
import type { CompareTarget } from './CompareView';
import type { AppTrust } from './clientHolder';
import { createDevicesSource, type DevicesSource, otherToCompareWith } from './devices';
import type { NewKeyNotice } from './screens/NewKeyScreen';
import type { OtherDevice } from './startAgainSession';

/** The place of devices, tied to the relay and to the account. */

/** What the dialog opens with, in place of what routing would show. */
export type MessengerStart =
  | { readonly at: 'D1' }
  | { readonly at: 'N1'; readonly notice: NewKeyNotice | null }
  | { readonly at: 'compare'; readonly target: CompareTarget };

export const devicesOf = (trust: AppTrust): DevicesSource =>
  createDevicesSource(relayClient, trust.ownDevices);

/** For L1 and R1: other devices to compare emoji with. Without an answer there are none. */
export const otherDevicesOf = (trust: AppTrust) => async (): Promise<readonly OtherDevice[]> =>
  otherToCompareWith((await devicesOf(trust).load()) ?? []);

/** Another device, after D3 has asked. It leaves DayFlow at once, not only messages. */
export const signOutOtherDevice = (relayDeviceId: string): Promise<void> =>
  authApi.revokeDevice(relayDeviceId);
