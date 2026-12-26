/** A notification when DayFlow is closed. The push says nothing about who or what. */

import { chatApi } from './api';

export const canAlert = (): boolean =>
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

const bytes = (base64url: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(base64url.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export async function turnOnAlerts(pushKey: string): Promise<boolean> {
  if (!canAlert() || (await Notification.requestPermission()) !== 'granted') return false;
  await navigator.serviceWorker.register('/push-sw.js');
  const registration = await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  subscription ??= await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: bytes(pushKey),
  });
  await chatApi.savePush(subscription.endpoint);
  return true;
}

/** At sign-out: the next person here must not get these. The relay drops a dead address. */
export async function turnOffAlerts(): Promise<void> {
  if (!canAlert()) return;
  const registration = await navigator.serviceWorker.getRegistration('/push-sw.js');
  await (await registration?.pushManager.getSubscription())?.unsubscribe();
}
