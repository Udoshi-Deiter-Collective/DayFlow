import { type JSX, useState } from 'react';
import { handoffs } from './handoff';

/**
 * Copies `text` and opens the other app. If the app does not open or the copy fails, the text is
 * still on the screen above, and this says what to do.
 */
export function HandoffLinks({ text }: { readonly text: string }): JSX.Element {
  const [status, setStatus] = useState('');
  return (
    <fieldset className="df-contacts__ways">
      <legend>Send it with another app</legend>
      <ul className="df-handoff">
        {handoffs(navigator.userAgent).map(({ app, label, href }) => (
          <li key={app}>
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => {
                void navigator.clipboard.writeText(text).then(
                  () => setStatus('Link copied. Paste it into your message.'),
                  () => setStatus('Copying didn’t work. Select the link above and copy it.'),
                );
              }}
            >
              {label}
            </a>
          </li>
        ))}
      </ul>
      <p role="status" className="df-contacts__hint">
        {status || 'The link is copied for you. If nothing opens, paste it into any app.'}
      </p>
    </fieldset>
  );
}
