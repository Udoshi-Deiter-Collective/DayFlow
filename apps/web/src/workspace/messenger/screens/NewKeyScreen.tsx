import type { NewKeyConditions, NewKeyObstacle } from '@dayflow/messenger';
import { type JSX, useId } from 'react';
import { MessengerScreen } from '../MessengerScreen';

/**
 * N1: why a new key is needed. The package says which way is open; this screen only shows its
 * answer. No button is the main one, because only the person knows the answer.
 */

/** What helps against an obstacle: the recovery key, or the rest of a restore. */
export type ObstacleHelp = 'key' | 'restore';

interface Obstacle {
  readonly text: string;
  readonly help: ObstacleHelp | null;
}
/** `backup_appeared` is no obstacle of the question: with it, the question is asked. */
const OBSTACLES: Readonly<Record<NewKeyObstacle, Obstacle | null>> = {
  unconfirmed: { text: 'Confirm this device first.', help: 'key' },
  keys_missing: { text: 'This device can’t change your recovery key yet.', help: 'key' },
  offline: { text: 'You can do this when DayFlow can reach the server.', help: null },
  not_restored: { text: 'This device doesn’t have all your messages yet.', help: 'restore' },
  backup_unfinished: { text: 'Wait until your backup is done.', help: null },
  backup_appeared: null,
};
export const obstacleOf = (obstacle: NewKeyObstacle | null): Obstacle | null =>
  obstacle === null ? null : OBSTACLES[obstacle];

export interface HelpHandlers {
  /** R1. Missing where this screen can't lead there. */
  readonly onEnterKey?: (() => void) | undefined;
  /** L1 as from routing row 12, in place of the key where none works. */
  readonly onOtherDevice?: (() => void) | undefined;
  /** R2. */
  readonly onContinueRestore?: (() => void) | undefined;
}

/** The reason why a way is closed, and the button that belongs to it. */
export function ObstacleNote({
  id,
  obstacle,
  onEnterKey,
  onOtherDevice,
  onContinueRestore,
}: HelpHandlers & { readonly id: string; readonly obstacle: Obstacle }): JSX.Element {
  const [label, onPress] =
    obstacle.help === 'restore'
      ? (['Continue getting messages back', onContinueRestore] as const)
      : obstacle.help === 'key'
        ? onOtherDevice !== undefined
          ? (['Use another device', onOtherDevice] as const)
          : (['Enter my recovery key', onEnterKey] as const)
        : ([null, undefined] as const);
  return (
    <>
      <p id={id}>{obstacle.text}</p>
      {label === null || onPress === undefined ? null : (
        <p>
          <button type="button" className="df-auth-btn df-auth-btn--soft" onClick={onPress}>
            {label}
          </button>
        </p>
      )}
    </>
  );
}

export type NewKeyNotice = 'nothing_changed' | 'backup_kept';
const NOTICES: Readonly<Record<NewKeyNotice, string>> = {
  nothing_changed: 'Nothing was changed. Throw away the new key you just saved.',
  backup_kept:
    'We don’t know if your new key works. Your backup was kept. Throw away the new key you just saved.',
};

function Answer({
  label,
  whyNot,
  onPress,
}: {
  readonly label: string;
  /** The ID of the reason, where this answer is closed. */
  readonly whyNot: string | undefined;
  readonly onPress: () => void;
}): JSX.Element {
  // It stays focusable, so that a reader hears why it can't be used.
  return (
    <button
      type="button"
      className="df-auth-btn df-auth-btn--soft"
      aria-disabled={whyNot !== undefined || undefined}
      aria-describedby={whyNot}
      onClick={whyNot === undefined ? onPress : undefined}
    >
      {label}
    </button>
  );
}

export function WhyNewKey({
  conditions,
  notice,
  onLost,
  onSeen,
  onBack,
  ...help
}: HelpHandlers & {
  readonly conditions: NewKeyConditions;
  /** A path that the last check stopped. */
  readonly notice: NewKeyNotice | null;
  readonly onLost: () => void;
  readonly onSeen: () => void;
  readonly onBack: () => void;
}): JSX.Element {
  const [lostId, seenId] = [useId(), useId()];
  const lost = obstacleOf(conditions.lost);
  // If the first way is closed, so is the second, for the same reason.
  const seen = lost === null ? obstacleOf(conditions.seen) : null;
  return (
    <MessengerScreen
      heading="Why do you need a new key?"
      actions={[{ label: 'Go back', onPress: onBack }]}
    >
      {notice === null ? null : <p>{NOTICES[notice]}</p>}
      <div className="df-msg-answer">
        <Answer
          label="I lost my key"
          whyNot={lost === null ? undefined : lostId}
          onPress={onLost}
        />
        <p>Your backed-up messages stay as they are.</p>
        {lost === null ? null : <ObstacleNote id={lostId} obstacle={lost} {...help} />}
      </div>
      <div className="df-msg-answer">
        <Answer
          label="Someone may have seen my key"
          whyNot={lost !== null ? lostId : seen !== null ? seenId : undefined}
          onPress={onSeen}
        />
        <p>
          Your backup is replaced by a new one from this device. Until the new one is done, this
          device has the only full copy. Keep it on, and keep DayFlow Messenger open.
        </p>
        {seen === null ? null : <ObstacleNote id={seenId} obstacle={seen} {...help} />}
      </div>
    </MessengerScreen>
  );
}
