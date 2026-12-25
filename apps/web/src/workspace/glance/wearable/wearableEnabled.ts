import { workspaceStorage } from '../../state/storage';

export const WEARABLE_SETTINGS_KEY = 'df_glance_wearable_settings_v1';

/** Whether Voice & glasses is on, without loading its panel. */
export const isWearableEnabled = (accountScope: string): boolean => {
  try {
    const raw = workspaceStorage.getItem(WEARABLE_SETTINGS_KEY, { accountId: accountScope });
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return (
      typeof parsed === 'object' &&
      parsed !== null &&
      (parsed as { readonly enabled?: unknown }).enabled === true
    );
  } catch {
    return false;
  }
};
