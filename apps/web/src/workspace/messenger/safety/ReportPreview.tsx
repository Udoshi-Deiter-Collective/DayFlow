import { type JSX, useMemo } from 'react';
import { readPreview } from './report';

const dayAndTime = (iso: string): string =>
  new Date(iso).toLocaleString(undefined, {
    ...({ day: 'numeric', month: 'long', year: 'numeric' } as const),
    ...({ hour: '2-digit', minute: '2-digit' } as const),
  });

/** Knows only the bytes that are sent, and the names for the accounts in them. */
export function ReportPreview({
  bytes,
  nameOf,
}: {
  readonly bytes: Uint8Array;
  readonly nameOf: (userId: string) => string;
}): JSX.Element {
  const { about, topic, reason, messages } = useMemo(
    () => readPreview(bytes, nameOf),
    [bytes, nameOf],
  );
  return (
    <section className="df-msg-preview" aria-label="What is sent">
      <dl>
        <dt>About</dt>
        <dd>{about}</dd>
        <dt>Topic</dt>
        <dd>{topic}</dd>
        <dt>What happened</dt>
        <dd>{reason}</dd>
      </dl>
      <p>{messages.length === 1 ? '1 message' : `${messages.length} messages`}</p>
      <ul className="df-msg-rows">
        {messages.map(({ id, sender, sentAt, text, isShortened }) => (
          <li key={id}>
            <p className="df-msg-small">
              {sender} · <time dateTime={sentAt}>{dayAndTime(sentAt)}</time>
            </p>
            <p className="df-msg-preview__text">{text}</p>
            {isShortened ? (
              <p className="df-msg-small">Shortened. Only this part is sent.</p>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
