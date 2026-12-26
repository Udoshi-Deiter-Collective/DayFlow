/** Alerts for messages on this device (DF-168): the relay's settings and the browser's push. */

import { relayClient } from '../../api/relayClient';
import { field } from '../messengerApi';

export interface PushSettings {
  readonly vapidPublicKey: string;
  readonly gatewayUrl: string;
  readonly raisedRooms: readonly string[];
}

export interface Quiet {
  readonly quietStart: number;
  readonly quietEnd: number;
}

interface Push {
  register(pushkey: string, gatewayUrl: string): Promise<void>;
  remove(pushkey: string): Promise<void>;
}

const URL_BASE = '/v1/messenger/push';
const KEY = 'dayflow-messenger-pushkey';

/** Null: alerts are not offered here, or no answer. */
export async function loadSettings(): Promise<PushSettings | null> {
  const answer = await relayClient.request<unknown>(URL_BASE).catch(() => null);
  const vapid = field(answer, 'vapidPublicKey');
  const gateway = field(answer, 'gatewayUrl');
  const rooms = field(answer, 'raisedRooms');
  return typeof vapid === 'string' && typeof gateway === 'string' && Array.isArray(rooms)
    ? {
        vapidPublicKey: vapid,
        gatewayUrl: gateway,
        raisedRooms: rooms.filter((r): r is string => typeof r === 'string'),
      }
    : null;
}

export async function setRaised(roomId: string, raised: boolean): Promise<void> {
  await relayClient.request(`${URL_BASE}/rooms`, { method: 'PUT', body: { roomId, raised } });
}

export type Support = 'ready' | 'needs_home_screen' | 'blocked' | 'unsupported';

/** iPhone and iPad offer Web Push only to a site that was added to the Home Screen. */
export function supportOf(env: {
  readonly userAgent: string;
  readonly touchPoints: number;
  readonly isStandalone: boolean;
  readonly hasPush: boolean;
  readonly permission: NotificationPermission | null;
}): Support {
  const isApple =
    /iPad|iPhone|iPod/.test(env.userAgent) ||
    (/Macintosh/.test(env.userAgent) && env.touchPoints > 1);
  if (isApple && !env.isStandalone) return 'needs_home_screen';
  if (!env.hasPush || env.permission === null) return 'unsupported';
  return env.permission === 'denied' ? 'blocked' : 'ready';
}

export const currentSupport = (): Support =>
  supportOf({
    userAgent: navigator.userAgent,
    touchPoints: navigator.maxTouchPoints,
    isStandalone: window.matchMedia('(display-mode: standalone)').matches,
    hasPush: 'serviceWorker' in navigator && 'PushManager' in window,
    permission: typeof Notification === 'undefined' ? null : Notification.permission,
  });

/** For "Add to Home Screen". Added only where alerts are offered. */
export function addManifest(): void {
  if (document.querySelector('link[rel="manifest"]') !== null) return;
  const link = document.createElement('link');
  link.rel = 'manifest';
  link.href = '/messenger.webmanifest';
  document.head.append(link);
}

export const isOnHere = (): boolean => localStorage.getItem(KEY) !== null;

const bytes = (base64url: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(base64url.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

/** Asks for the permission, so call it from a press. Also saves changed quiet hours. */
export async function turnOn(push: Push, settings: PushSettings, quiet: Quiet): Promise<boolean> {
  if ((await Notification.requestPermission()) !== 'granted') return false;
  await navigator.serviceWorker.register('/push-sw.js');
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: bytes(settings.vapidPublicKey),
  });
  const answer = await relayClient.request<unknown>(URL_BASE, {
    method: 'POST',
    body: {
      endpoint: subscription.endpoint,
      ...quiet,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
  });
  const pushkey = field(answer, 'pushkey');
  if (typeof pushkey !== 'string') return false;
  const before = localStorage.getItem(KEY);
  await push.register(pushkey, settings.gatewayUrl);
  localStorage.setItem(KEY, pushkey);
  // The relay keeps one per device, so the earlier one is dead.
  if (before !== null) await push.remove(before).catch(() => undefined);
  return true;
}

export async function turnOff(push: Push): Promise<void> {
  const pushkey = localStorage.getItem(KEY);
  await relayClient.request(URL_BASE, { method: 'DELETE' });
  if (pushkey !== null) await push.remove(pushkey);
  const registration = await navigator.serviceWorker.getRegistration('/push-sw.js');
  await (await registration?.pushManager.getSubscription())?.unsubscribe();
  localStorage.removeItem(KEY);
}
