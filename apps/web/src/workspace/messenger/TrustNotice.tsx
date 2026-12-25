import { type JSX, useState } from 'react';
import { MaskedText } from '../privacy/MaskedText';
import { Icon } from '../ui/Icon';

export type TrustCase =
  | { readonly kind: 'unconfirmed_device' }
  | { readonly kind: 'unprotected' }
  /** Never compared, and set up again since. */
  | { readonly kind: 'changed'; readonly at: number };

/** C2: what a person should know about a contact or a message. It never hints at a block (D-18). */
export function TrustNotice({
  notice,
  name,
  masked,
}: {
  readonly notice: TrustCase;
  readonly name: string;
  readonly masked: boolean;
}): JSX.Element {
  const [isExplained, setIsExplained] = useState(false);
  const who = <MaskedText text={name} masked={masked} />;
  return (
    <div className="df-msg-notice">
      <Icon name={notice.kind === 'unprotected' ? 'triangle-alert' : 'key-round'} size={16} />
      {notice.kind === 'unprotected' ? (
        <p>
          Something arrived here without protection, so DayFlow doesn’t show it as a message. Don’t
          rely on it.
        </p>
      ) : notice.kind === 'changed' ? (
        <p>
          {who}’s messages were set up again on{' '}
          {new Date(notice.at).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}.
        </p>
      ) : (
        <div>
          <p>{who} has a device that isn’t confirmed. It can’t read your messages.</p>
          <button
            type="button"
            className="df-msg-link"
            aria-expanded={isExplained}
            onClick={() => setIsExplained(!isExplained)}
          >
            What does this mean?
          </button>
          {isExplained ? (
            <p>
              {who} can confirm it by entering their recovery key on that device. You don’t need to
              do anything.
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}
