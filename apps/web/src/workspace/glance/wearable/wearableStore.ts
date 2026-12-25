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

const WEARABLE_SETTINGS_KEY = 'df_glance_wearable_settings_v1';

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
}

/**
 * Classifies browser audio output devices honestly (§5):
 * Never claims a generic browser audio output is verified Meta glasses.
 */
export function classifyBrowserAudioDevices(
  devices: readonly Pick<MediaDeviceInfo, 'kind' | 'label'>[],
): DetectedAudioRouteInfo {
  const outputs = devices.filter((d) => d.kind === 'audiooutput' || d.kind === 'audioinput');
  const labels = outputs.map((d) => d.label.trim()).filter(Boolean);
  if (labels.length === 0) {
    return {
      route: 'unverified',
      deviceLabel: 'Unverified browser audio',
      verifiable: false,
    };
  }
  const headsetMatch = labels.find((l) =>
    /\b(airpods|headset|headphone|earbud|bluetooth|ray-ban|meta|jabra|bose|sony|beats|hands-free)\b/i.test(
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
    return classifyBrowserAudioDevices(list);
  } catch {
    return { route: 'unverified', deviceLabel: 'Unverified browser audio', verifiable: false };
  }
}

/**
 * Subscribes to browser audio route changes (`devicechange`) and invokes `onChange` so active
 * private speech is cancelled immediately before audio leaks to a loudspeaker (§4 & §5).
 */
export function subscribeAudioRouteChanges(
  onChange: (info: DetectedAudioRouteInfo) => void,
): () => void {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.addEventListener) {
    return () => {};
  }
  const handler = (): void => {
    void probeBrowserAudioRoute().then(onChange);
  };
  navigator.mediaDevices.addEventListener('devicechange', handler);
  return () => {
    navigator.mediaDevices.removeEventListener('devicechange', handler);
  };
}
