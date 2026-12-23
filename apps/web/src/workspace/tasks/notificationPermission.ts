/** Browser notification permission, asked for only when the user sets a reminder. */

export type AlertPermission = NotificationPermission | 'unsupported';

export const alertPermission = (): AlertPermission =>
  typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;

/** Ask once. A refusal is final until the user changes it in the browser. */
export const requestAlertPermission = async (): Promise<AlertPermission> => {
  if (alertPermission() !== 'default') return alertPermission();
  try {
    return await Notification.requestPermission();
  } catch {
    return alertPermission();
  }
};
