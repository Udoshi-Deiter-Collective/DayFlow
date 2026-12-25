/** Everything about the key as text, without React, so that it can be tested alone. */

export const KEY_FILE_NAME = 'dayflow-message-recovery-key.txt';

export const keyGroups = (key: string): readonly string[] =>
  key.replace(/\s+/g, '').match(/.{1,4}/g) ?? [];

/** Capital and small letters matter, and a screen reader does not say which is which. */
export const spelled = (group: string): string =>
  [...group]
    .map((c) => {
      if (/[A-Z]/.test(c)) return `capital ${c}`;
      return /[a-z]/.test(c) ? `small ${c}` : c;
    })
    .join(', ');

export const keyFile = (key: string): string => `DayFlow message recovery key

${key}

This key opens your DayFlow messages on a new device.
Keep it private. DayFlow will never ask you for it.
Without this key and without a device that has your
messages, nobody can get them back.
`;
