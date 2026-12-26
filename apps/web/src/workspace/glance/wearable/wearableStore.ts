/**
 * Local-only account-scoped persistence for Glance → Voice & glasses settings, plus browser audio
 * route monitoring. Deliberately excluded from glanceSync.ts so device-specific audio route state,
 * capability kill switches, and local pairing state never bleed across devices.
 */

import { type StorageLike, workspaceStorage } from '../../state/storage';
import {
  DEFAULT_WEARABLE_SETTINGS,
  normalizeWearableSettings,
  type WearableAudioRoute,
  type WearableSettings,
} from './wearableContract';
import { WEARABLE_SETTINGS_KEY } from './wearableEnabled';

export function loadWearableSettings(
  accountScope: string,
  storage: StorageLike | null = null,
): WearableSettings {
  try {
    const raw = storage
      ? storage.getItem(`${WEARABLE_SETTINGS_KEY}:${accountScope}`)
      : workspaceStorage.getItem(WEARABLE_SETTINGS_KEY, { accountId: accountScope });
    if (!raw) return DEFAULT_WEARABLE_SETTINGS;
    return normalizeWearableSettings(JSON.parse(raw));
  } catch {
    return DEFAULT_WEARABLE_SETTINGS;
  }
}

export function saveWearableSettings(
  accountScope: string,
  settings: WearableSettings,
  storage: StorageLike | null = null,
): void {
  try {
    const serialized = JSON.stringify(settings);
    if (storage) {
      storage.setItem(`${WEARABLE_SETTINGS_KEY}:${accountScope}`, serialized);
    } else {
      workspaceStorage.setItem(WEARABLE_SETTINGS_KEY, serialized, { accountId: accountScope });
    }
  } catch {
    // Ignore storage failures in restricted contexts.
  }
}

export interface DetectedAudioRouteInfo {
  readonly route: WearableAudioRoute;
  readonly deviceLabel: string;
  readonly verifiable: boolean;
  readonly inputs?: readonly MediaDeviceInfo[];
}

/**
 * Classifies browser audio output devices honestly (§5):
 * Never claims a generic browser audio output is verified Meta glasses.
 */
export function classifyBrowserAudioDevices(
  devices: readonly (Pick<MediaDeviceInfo, 'kind' | 'label'> & { readonly deviceId?: string })[],
): DetectedAudioRouteInfo {
  // An input or a connected secondary output tells us nothing about where speech plays.
  const outputs = devices.filter((d) => d.kind === 'audiooutput' && d.deviceId === 'default');
  const labels = outputs.map((d) => d.label.trim()).filter(Boolean);
  if (labels.length === 0) {
    return {
      route: 'unverified',
      deviceLabel: 'Unverified browser audio',
      verifiable: false,
    };
  }
  // "Headset earpiece" is what Android calls the phone's own earpiece.
  const headsetMatch = labels.find(
    (l) =>
      !/earpiece/i.test(l) &&
      /\b(airpods|headset|headphone|earbud|bluetooth|ray[ -]?ban|meta|rw4[0-9]+|jabra|bose|sony|beats|hands-free)\b/i.test(
        l,
      ),
  );
  if (headsetMatch) {
    // Even if a label says "Ray-Ban" or "Meta", browser Web Audio cannot cryptographically verify
    // a Meta SDK device session; classify honestly as `paired_headset` until native SDK confirms.
    return {
      route: 'paired_headset',
      deviceLabel: headsetMatch,
      verifiable: true,
    };
  }
  return {
    route: 'phone_speaker',
    deviceLabel: labels[0] ?? 'Phone speaker',
    verifiable: true,
  };
}

export async function probeBrowserAudioRoute(): Promise<DetectedAudioRouteInfo> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
    return { route: 'unverified', deviceLabel: 'Unverified browser audio', verifiable: false };
  }
  try {
    const list = await navigator.mediaDevices.enumerateDevices();
    return {
      ...classifyBrowserAudioDevices(list),
      inputs: list.filter(
        (d) =>
          d.kind === 'audioinput' &&
          d.label &&
          d.deviceId &&
          d.deviceId !== 'default' &&
          d.deviceId !== 'communications',
      ),
    };
  } catch {
    return { route: 'unverified', deviceLabel: 'Unverified browser audio', verifiable: false };
  }
}

/** Calls `onChange` at once when any audio device comes or goes, before it is known which. */
export function subscribeAudioRouteChanges(onChange: () => void): () => void {
  const devices = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
  if (!devices?.addEventListener) return () => {};
  devices.addEventListener('devicechange', onChange);
  return () => devices.removeEventListener('devicechange', onChange);
}

/** Browsers name audio devices only to pages that were allowed to use the microphone. */
export async function probeAfterPermission(): Promise<DetectedAudioRouteInfo> {
  const before = await probeBrowserAudioRoute();
  if (before.inputs?.length) return before;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const info = await probeBrowserAudioRoute();
    for (const track of stream.getTracks()) track.stop();
    return info;
  } catch {
    return before;
  }
}
