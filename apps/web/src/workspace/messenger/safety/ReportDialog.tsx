import type { TimelineItem } from '@dayflow/messenger';
import { type JSX, useCallback, useEffect, useId, useState } from 'react';
import '../../tune/tune.css';
import { ErrorLine, Field } from '../../ui/Field';
import { CurtainUp, FAILED, Failure, MessageDialog, type Person } from '../MessageDialog';
import { MessengerScreen } from '../MessengerScreen';
import { ReportPreview } from './ReportPreview';
import {
  CATEGORIES,
  cutText,
  keepSeen,
  LONGEST_REASON,
  MOST_MESSAGES,
  type ReportableMessage,
  type ReportCategory,
  type ReportProblem,
  reportable,
  writeReport,
} from './report';

/** As in `contactsApi.ts`. */
export type SentReport = 'sent' | 'too_large' | 'limit' | 'failed';

export interface ReportFormProps {
  readonly person: Person;
  readonly me: string;
  /** What the chat shows. More of it may arrive while this is open. */
  readonly items: readonly TimelineItem[];
  /** The message whose menu was opened: the only one that is ticked. */
  readonly openedEventId: string | null;
  readonly nameOf: (userId: string) => string;
  readonly isOffline: boolean;
  readonly masked: boolean;
  readonly onEarlier: () => Promise<'more' | 'all'>;
  /** Exactly these bytes. */
  readonly onSend: (bytes: Uint8Array) => Promise<SentReport>;
  /** Offered after sending. */
  readonly onBlock: (() => void) | null;
  readonly onClose: () => void;
}

const PROBLEMS: Readonly<Record<ReportProblem, string>> = {
  no_topic: 'Choose what it is about.',
  no_reason: 'Write what happened.',
  no_messages: 'Choose at least one message.',
  too_many: `Choose up to ${MOST_MESSAGES} messages.`,
};
const FEW = 10;
const clock = (at: number): string =>
  new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

export const ReportDialog = (props: ReportFormProps): JSX.Element => (
  <MessageDialog onClose={props.onClose} closeOnBackdrop={false}>
    <ReportForm {...props} />
  </MessageDialog>
);

/** M6, report. For a dialog that is open already, such as the one before a block. */
export function ReportForm(props: ReportFormProps): JSX.Element {
  const { person, me, items, openedEventId, nameOf, isOffline, masked } = props;
  const [messages, setMessages] = useState(() => reportable(items));
  useEffect(() => setMessages((seen) => keepSeen(seen, reportable(items))), [items]);
  const [category, setCategory] = useState<ReportCategory | null>(null);
  const [reason, setReason] = useState('');
  const [chosen, setChosen] = useState<ReadonlySet<string>>(
    () => new Set(messages.map((m) => m.eventId).filter((id) => id === openedEventId)),
  );
  const [problem, setProblem] = useState<ReportProblem | null>(null);
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [result, setResult] = useState<SentReport | 'sending' | null>(null);
  const nameOrYou = useCallback((id: string) => (id === me ? 'You' : nameOf(id)), [me, nameOf]);

  const look = (): void => {
    const picked = messages.filter(({ eventId }) => chosen.has(eventId));
    const written = writeReport({
      ...{ reportedUserId: person.userId, category, reason },
      messages: picked,
    });
    setProblem('problem' in written ? written.problem : null);
    if ('bytes' in written) setBytes(written.bytes);
  };
  const send = async (): Promise<void> => {
    if (bytes === null) return;
    setResult('sending');
    setResult(await props.onSend(bytes).catch(() => 'failed' as const));
  };

  if (result === 'sent') {
    return (
      <MessengerScreen
        key="sent"
        heading="Report sent"
        actions={[
          { label: 'Done', style: 'primary', onPress: props.onClose },
          ...(props.onBlock === null
            ? []
            : [
                {
                  label: masked ? 'Block this person' : `Block ${person.name}`,
                  onPress: props.onBlock,
                },
              ]),
        ]}
      >
        <p>A person at DayFlow will read it.</p>
      </MessengerScreen>
    );
  }
  // Under the curtain nobody could check what is sent. All choices stay.
  if (masked) return <CurtainUp heading="Report this person" onClose={props.onClose} />;
  if (bytes !== null) {
    const isSending = result === 'sending';
    return (
      <MessengerScreen
        key="look"
        heading="This goes to DayFlow (2 of 2)"
        status={isSending ? 'Sending…' : ''}
        actions={[
          {
            label: 'Send report',
            style: 'primary',
            isBusy: isSending,
            onPress: () => void send(),
          },
          {
            label: 'Back',
            isBusy: isSending,
            onPress: () => {
              setResult(null);
              setBytes(null);
            },
          },
        ]}
      >
        <p>DayFlow can read everything in this box. Nothing else from your chats is sent.</p>
        <ReportPreview bytes={bytes} nameOf={nameOrYou} />
        <p>
          Also sent: your account, and the internal numbers of these messages and of the people who
          wrote them. The names above are not sent.
        </p>
        <p>
          {person.name} isn’t told. DayFlow deletes the report 180 days after the case is closed,
          unless the law requires longer.
        </p>
        <p>
          If someone is in danger now, call your local emergency number. DayFlow can’t send help.
        </p>
        <Failure isShown={result !== null && !isSending}>
          {result === 'too_large'
            ? 'This report is too large. Choose fewer messages.'
            : result === 'limit'
              ? 'You’ve sent as many reports as one day allows. Try again tomorrow.'
              : isOffline
                ? 'You need a connection to send a report. Your choices stay here.'
                : FAILED}
        </Failure>
      </MessengerScreen>
    );
  }
  return (
    <MessengerScreen
      key="write"
      heading={`Report ${person.name} (1 of 2)`}
      isForm
      actions={[
        { label: 'Look at the report', style: 'primary', onPress: look },
        { label: 'Cancel', onPress: props.onClose },
      ]}
    >
      <fieldset className="df-tune-radios">
        <legend>What is it about?</legend>
        {(Object.keys(CATEGORIES) as ReportCategory[]).map((key) => (
          <label key={key} className="df-tune-radio">
            <input
              type="radio"
              name="df-msg-report-topic"
              checked={category === key}
              onChange={() => setCategory(key)}
            />
            <span className="df-tune-radio__label">{CATEGORIES[key]}</span>
          </label>
        ))}
      </fieldset>
      <Field
        label="What happened?"
        hint="Up to 1,000 characters. DayFlow can read this."
        multiline={3}
        autoComplete="off"
        value={reason}
        onChange={(text) => setReason(cutText(text, LONGEST_REASON))}
      />
      <ChooseMessages
        {...{ messages, chosen }}
        anchorId={openedEventId}
        nameOf={nameOrYou}
        onChange={setChosen}
        onEarlier={props.onEarlier}
      />
      <ErrorLine>{problem === null ? null : PROBLEMS[problem]}</ErrorLine>
    </MessengerScreen>
  );
}

function ChooseMessages({
  messages,
  chosen,
  anchorId,
  nameOf,
  onChange,
  onEarlier,
}: {
  readonly messages: readonly ReportableMessage[];
  readonly chosen: ReadonlySet<string>;
  readonly anchorId: string | null;
  readonly nameOf: (userId: string) => string;
  readonly onChange: (chosen: ReadonlySet<string>) => void;
  readonly onEarlier: ReportFormProps['onEarlier'];
}): JSX.Element {
  const id = useId();
  // Where the list begins at first. Later messages below it may arrive without moving it.
  const [anchor] = useState(anchorId ?? messages.at(-FEW)?.eventId ?? null);
  const [before, setBefore] = useState(anchorId === null ? 0 : 2);
  const [isAll, setIsAll] = useState(false);
  const [status, setStatus] = useState('');
  const start = Math.max(0, messages.findIndex((m) => m.eventId === anchor) - before);
  const showEarlier = async (): Promise<void> => {
    setBefore((n) => n + FEW);
    if (start > FEW || isAll) return;
    setStatus('Loading earlier messages…');
    const answer = await onEarlier().catch(() => null);
    setIsAll(answer === 'all');
    setStatus(answer === null ? FAILED : '');
  };
  const toggle = (eventId: string): void =>
    onChange(
      new Set(
        chosen.has(eventId)
          ? [...chosen].filter((other) => other !== eventId)
          : [...chosen, eventId],
      ),
    );
  return (
    <>
      <fieldset className="df-msg-choices">
        <legend>Which messages should DayFlow see?</legend>
        {messages.length === 0 ? (
          <p className="df-msg-small">There is no message here that can be sent.</p>
        ) : null}
        {messages.slice(start).map(({ eventId, senderId, sentAt, text }) => (
          <label key={eventId} className="df-msg-check">
            <input
              type="checkbox"
              checked={chosen.has(eventId)}
              onChange={() => toggle(eventId)}
              aria-labelledby={`${id}-${eventId}`}
            />
            <span id={`${id}-${eventId}`}>
              {nameOf(senderId)}, {clock(sentAt)}
              <span className="df-msg-check__text">{text}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <p role="status" className="df-msg__status">
        {status}
      </p>
      {isAll && start === 0 ? null : (
        <button
          type="button"
          className="df-auth-btn df-auth-btn--soft df-msg-more-names"
          aria-disabled={status.endsWith('…') || undefined}
          onClick={() => void showEarlier()}
        >
          Show earlier messages
        </button>
      )}
    </>
  );
}
