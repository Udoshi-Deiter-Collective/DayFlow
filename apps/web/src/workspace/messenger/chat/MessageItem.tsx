import type { Reaction, TimelineItem } from '@dayflow/messenger';
import { type JSX, type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { MaskedText } from '../../privacy/MaskedText';
import { Icon } from '../../ui/Icon';
import { ActionMenu, type MenuEntry } from '../ActionMenu';
import { TrustNotice } from '../TrustNotice';
import { clockTime, isLine, type Placed, reactionName } from './chatModel';
import { FileMessage } from './files/FileMessage';
import type { OpenFile } from './files/useOpenedFile';

const SENDING_AFTER_MS = 1000;

/** An edit that failed leaves the message as it was. */
export const discardLabel = ({ eventId }: TimelineItem): string =>
  eventId === null ? 'Delete' : 'Discard the change';

export interface MessageItemProps {
  readonly placed: Placed;
  readonly isGroup: boolean;
  readonly nameOf: (userId: string) => string;
  readonly me: string;
  readonly masked: boolean;
  /** The one tab stop of the list. Only its controls can be reached with Tab. */
  readonly isCurrent: boolean;
  /** Under the last of my messages that was read. */
  readonly showsRead: boolean;
  readonly entries: readonly MenuEntry[];
  readonly canReact: boolean;
  readonly onReact: (reaction: Reaction) => void;
  readonly onTryAgain: () => void;
  readonly onDiscard: () => void;
  readonly onQuote: (eventId: string) => void;
  /** Gets the file of this message. */
  readonly onOpenFile: OpenFile;
}

/** "Sending…" would only flicker for most messages. */
function useIsSlow(isSending: boolean): boolean {
  const [isSlow, setIsSlow] = useState(false);
  useEffect(() => {
    if (!isSending) return setIsSlow(false);
    const timer = setTimeout(() => setIsSlow(true), SENDING_AFTER_MS);
    return () => clearTimeout(timer);
  }, [isSending]);
  return isSlow;
}

/** Texts and names are only ever children of an element, never markup. Addresses stay plain text. */
export function MessageItem(props: MessageItemProps): JSX.Element {
  const { placed, isGroup, nameOf, me, masked, isCurrent, showsRead, entries } = props;
  const { item, startsRun, endsMinute } = placed;
  const { body, delivery, isMine, replyTo } = item;
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [isWhy, setIsWhy] = useState(false);
  const [isNames, setIsNames] = useState(false);
  const isSlow = useIsSlow(delivery === 'encrypting' || delivery === 'sending');
  const tab = isCurrent ? 0 : -1;
  const name = (userId: string): JSX.Element =>
    userId === me ? <>You</> : <MaskedText text={nameOf(userId)} masked={masked} />;

  if (isLine(item)) return <Line item={item} name={name} isCurrent={isCurrent} masked={masked} />;

  const time = clockTime(item.sentAt);
  const whose = isMine ? 'your' : masked ? 'this' : `${nameOf(item.senderId)}’s`;
  const states = [
    ...(delivery === 'waiting' ? ['Waiting to be sent'] : []),
    ...(isSlow ? ['Sending…'] : []),
    ...(item.isEdited ? ['Edited'] : []),
    ...(showsRead && !isGroup ? ['Read'] : []),
  ];
  const isOnItsWay = isMine && item.eventId === null && delivery !== 'not_sent';
  const showsTime = endsMinute || states.length > 0 || (showsRead && isGroup);
  const words = [...(showsTime && !(isOnItsWay && states.length > 0) ? [time] : []), ...states];
  /** Enter on the message opens its menu. */
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Enter' || event.target !== box.current) return;
    event.preventDefault();
    box.current?.querySelector<HTMLButtonElement>('.df-msg-more')?.click();
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for form fields.
    <div
      ref={box}
      role="group"
      className={isMine ? 'df-chat__message df-chat__message--mine' : 'df-chat__message'}
      data-roving={item.key}
      tabIndex={tab}
      aria-labelledby={`${id}-who ${id}-body ${id}-meta`}
      onKeyDown={onKeyDown}
    >
      <span
        id={`${id}-who`}
        className={isGroup && startsRun && !isMine ? 'df-chat__sender' : 'df-visually-hidden'}
      >
        {name(item.senderId)}
      </span>
      <div className="df-chat__line">
        {body.kind === 'unprotected' ? (
          <div id={`${id}-body`}>
            <TrustNotice
              notice={{ kind: 'unprotected' }}
              name={nameOf(item.senderId)}
              masked={masked}
            />
          </div>
        ) : (
          <div id={`${id}-body`} className="df-chat__bubble">
            {replyTo === null ? null : (
              <button
                type="button"
                className="df-chat__quote"
                tabIndex={tab}
                onClick={() => props.onQuote(replyTo.eventId)}
              >
                {(replyTo.text ?? replyTo.fileName) === undefined ? (
                  'The earlier message isn’t available'
                ) : (
                  <>
                    {replyTo.senderId === null ? null : <>{name(replyTo.senderId)}: </>}
                    <MaskedText text={replyTo.fileName ?? replyTo.text ?? ''} masked={masked} />
                  </>
                )}
              </button>
            )}
            {body.kind === 'text' ? (
              <span className="df-chat__text">
                <MaskedText text={body.text} masked={masked} />
              </span>
            ) : body.kind === 'file' ? (
              <FileMessage
                body={body}
                open={item.eventId === null ? null : props.onOpenFile}
                sender={nameOf(item.senderId)}
                isMine={isMine}
                masked={masked}
                tabIndex={tab}
              />
            ) : body.kind === 'deleted' ? (
              <span className="df-chat__gone">{name(item.senderId)} deleted this message.</span>
            ) : body.kind === 'unsupported' ? (
              <span>This message can’t be shown in this version of DayFlow.</span>
            ) : (
              <span>
                This message can’t be opened on this device.{' '}
                <button
                  type="button"
                  className="df-msg-link"
                  tabIndex={tab}
                  aria-expanded={isWhy}
                  onClick={() => setIsWhy(!isWhy)}
                >
                  Why?
                </button>
                {isWhy ? (
                  <span className="df-chat__why">
                    It may have been sent while you were signed out everywhere, or this device
                    doesn’t have the key yet. Some messages open later by themselves. If not, ask{' '}
                    {isMine ? 'the others' : name(item.senderId)} to send it again.
                  </span>
                ) : null}
              </span>
            )}
          </div>
        )}
        <ActionMenu
          name={`Actions for ${whose} message, ${time}`}
          title={
            <>
              {name(item.senderId)}, {time}
            </>
          }
          entries={entries}
          tabIndex={-1}
          returnTo={() => box.current}
        />
      </div>
      <div id={`${id}-meta`} className="df-chat__meta">
        {words.length > 0 ? <span>{words.join(' · ')}</span> : null}
        {!showsTime ? <span className="df-visually-hidden">{time}</span> : null}
        {showsRead && isGroup ? (
          <button
            type="button"
            className="df-msg-link"
            tabIndex={tab}
            aria-expanded={isNames}
            onClick={() => setIsNames(!isNames)}
          >
            Read by {item.readBy.length}
          </button>
        ) : null}
        {delivery === 'not_sent' ? (
          <span className="df-chat__failed">
            <span>
              <Icon name="triangle-alert" size={16} /> Not sent. Try again later.
            </span>
            <button
              type="button"
              className="df-auth-btn df-auth-btn--soft"
              tabIndex={tab}
              onClick={props.onTryAgain}
            >
              Try again
            </button>
            <button
              type="button"
              className="df-auth-btn df-auth-btn--soft"
              tabIndex={tab}
              onClick={props.onDiscard}
            >
              {discardLabel(item)}
            </button>
          </span>
        ) : null}
      </div>
      {isNames ? (
        <ul className="df-chat__readers">
          {item.readBy.map((userId) => (
            <li key={userId}>{name(userId)}</li>
          ))}
        </ul>
      ) : null}
      {item.reactions.length === 0 ? null : (
        <div className="df-chat__reactions">
          {item.reactions.map(({ reaction, userIds }) => {
            const isMineToo = userIds.includes(me);
            const label = reactionName(reaction, userIds.length, isMineToo);
            return (
              <button
                key={reaction}
                type="button"
                className="df-chat__reaction"
                tabIndex={tab}
                aria-label={label}
                aria-pressed={isMineToo}
                aria-disabled={!props.canReact || undefined}
                onClick={() => (props.canReact ? props.onReact(reaction) : undefined)}
              >
                {label.split(',')[0]} {userIds.length}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Someone joined, left or changed the name of the group. Never a reason. */
function Line({
  item: { key, body, senderId, sentAt },
  name,
  isCurrent,
  masked,
}: {
  readonly item: TimelineItem;
  readonly name: (userId: string) => JSX.Element;
  readonly isCurrent: boolean;
  readonly masked: boolean;
}): JSX.Element {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for form fields.
    <div role="group" className="df-chat__event" data-roving={key} tabIndex={isCurrent ? 0 : -1}>
      {body.kind === 'missed_call' ? (
        <>
          Missed {body.video ? 'video' : 'voice'} call from {name(senderId)}, {clockTime(sentAt)}.
        </>
      ) : null}
      {body.kind === 'joined' ? <>{name(body.userId)} joined.</> : null}
      {body.kind === 'left' ? <>{name(body.userId)} left.</> : null}
      {body.kind === 'renamed' ? (
        <>
          {name(senderId)} changed the name to <MaskedText text={body.name} masked={masked} />.
        </>
      ) : null}
    </div>
  );
}
