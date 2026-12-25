import { type JSX, useState } from 'react';
import { downloadFile } from '../state/contentFiles';
import { Icon } from '../ui/Icon';
import { KEY_FILE_NAME, keyFile, keyGroups, spelled } from './recoveryKeyText';

export interface RecoveryKeyViewProps {
  /** With spaces between its groups. */
  readonly recoveryKey: string;
  /** The Privacy Curtain is on. The key is not in the page until the person asks for it. */
  readonly masked: boolean;
  readonly onStatus: (text: string) => void;
}

/** The recovery key in 12 groups, to read, copy, or save as a file. */
export function RecoveryKeyView({
  recoveryKey,
  masked,
  onStatus,
}: RecoveryKeyViewProps): JSX.Element {
  const [isAskedFor, setIsAskedFor] = useState(false);
  const download = (): void => {
    downloadFile(KEY_FILE_NAME, 'text/plain', keyFile(recoveryKey));
    onStatus(`Downloaded as ${KEY_FILE_NAME}. Move it to a safe place.`);
  };
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(recoveryKey);
      onStatus('Copied. Paste it into a safe place now.');
    } catch {
      onStatus('Copying didn’t work. Download the key or write it down.');
    }
  };
  return (
    <>
      <div className="df-msg__key">
        {masked && !isAskedFor ? (
          <button
            type="button"
            className="df-auth-btn df-auth-btn--soft"
            onClick={() => setIsAskedFor(true)}
          >
            <Icon name="eye" size={16} />
            Show the key
          </button>
        ) : (
          <ol aria-label="Your recovery key">
            {keyGroups(recoveryKey).map((group, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: two groups may be equal, and none moves
              <li key={index}>
                <span aria-hidden="true">{group}</span>
                <span className="df-visually-hidden">
                  Group {index + 1}: {spelled(group)}
                </span>
              </li>
            ))}
          </ol>
        )}
      </div>
      <div className="df-msg__actions">
        <button type="button" className="df-auth-btn df-auth-btn--soft" onClick={download}>
          <Icon name="download" size={16} />
          Download the key
        </button>
        <button type="button" className="df-auth-btn df-auth-btn--soft" onClick={() => void copy()}>
          <Icon name="copy" size={16} />
          Copy the key
        </button>
      </div>
    </>
  );
}
