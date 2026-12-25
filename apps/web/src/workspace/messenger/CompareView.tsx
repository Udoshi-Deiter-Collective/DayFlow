import { type JSX, type ReactNode, useState, useSyncExternalStore } from 'react';
import type { AppComparing } from './clientHolder';
import {
  CompareConfirmed,
  CompareDifferent,
  CompareEmoji,
  CompareEnded,
  CompareIncoming,
  CompareIntro,
  CompareWaiting,
} from './screens/CompareScreens';

/** With whom. `matrixDeviceId` for a device of one's own, `userId` for a contact. */
export type CompareTarget =
  | { readonly kind: 'device'; readonly matrixDeviceId: string; readonly name: string }
  | { readonly kind: 'person'; readonly userId: string; readonly name: string }
  /** The other side asked. Who it is, the comparison itself says. */
  | { readonly kind: 'incoming'; readonly nameOf: (userId: string) => string | null };

export type CompareEnd = 'confirmed' | 'not_confirmed';

const quietly = (work: Promise<unknown>): void => {
  // The package shows what became of it in `comparison`.
  work.catch(() => undefined);
};

/**
 * E1 to E5 on the package's one comparison. What is shown follows its state alone, so both sides
 * see the same step, and a comparison that ended elsewhere ends here too.
 */
export function CompareView({
  trust,
  target,
  notice,
  masked,
  onEnd,
}: {
  readonly trust: AppComparing;
  /** The Privacy Curtain: no contact is named. A device of one's own is. */
  readonly masked: boolean;
  readonly target: CompareTarget;
  /** C2, above E1. */
  readonly notice?: ReactNode;
  readonly onEnd: (end: CompareEnd) => void;
}): JSX.Element {
  const comparison = useSyncExternalStore(trust.comparison.subscribe, trust.comparison.getSnapshot);
  const [isStarting, setIsStarting] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);
  const isOwnDevice =
    target.kind === 'device' || (target.kind === 'incoming' && comparison?.withDeviceId != null);
  const person = (name: string | null): string =>
    masked || name === null ? (masked ? 'this person' : 'Someone') : name;
  const other =
    target.kind === 'device'
      ? target.name
      : target.kind === 'person'
        ? person(target.name)
        : comparison === null || comparison.withDeviceId !== null
          ? 'Your other device'
          : person(target.nameOf(comparison.withUserId));
  const who = { other, isOwnDevice };

  const start = (): void => {
    if (target.kind === 'incoming' || isStarting) return;
    setIsStarting(true);
    setHasFailed(false);
    const asked =
      target.kind === 'device'
        ? trust.compareWithDevice(target.matrixDeviceId)
        : trust.compareWithPerson(target.userId);
    asked.catch(() => setHasFailed(true)).finally(() => setIsStarting(false));
  };
  /** Takes a shown result away, so that the next comparison begins clean. */
  const leave = (end: CompareEnd): void => {
    quietly(trust.stop());
    onEnd(end);
  };
  const again = (): void => {
    void trust
      .stop()
      .catch(() => undefined)
      .then(start);
  };

  if (comparison === null) {
    // A request that is gone was taken back on the other side.
    if (target.kind === 'incoming') {
      return (
        <CompareEnded key="ended" onAgain={undefined} onClose={() => onEnd('not_confirmed')} />
      );
    }
    return (
      <CompareIntro
        key="E1"
        {...who}
        notice={notice}
        hasFailed={hasFailed}
        isStarting={isStarting}
        onStart={start}
        onNotNow={() => onEnd('not_confirmed')}
      />
    );
  }
  switch (comparison.kind) {
    case 'starting':
    case 'waiting':
      return <CompareWaiting key="E2" {...who} onStop={() => leave('not_confirmed')} />;
    case 'incoming':
      return (
        <CompareIncoming
          key="incoming"
          {...who}
          onCompare={() => quietly(trust.accept())}
          onNotNow={() => leave('not_confirmed')}
        />
      );
    case 'compare':
      return (
        <CompareEmoji
          key="E3"
          emoji={comparison.emoji}
          iAgreed={comparison.iAgreed}
          onSame={() => quietly(trust.same())}
          onDifferent={() => quietly(trust.different())}
          onStop={() => leave('not_confirmed')}
        />
      );
    case 'confirmed':
      return <CompareConfirmed key="E4" {...who} onDone={() => leave('confirmed')} />;
    case 'different':
      return (
        <CompareDifferent
          key="E5"
          {...who}
          onAgain={target.kind === 'incoming' ? undefined : again}
          onClose={() => leave('not_confirmed')}
        />
      );
    case 'ended':
      return (
        <CompareEnded
          key="ended"
          onAgain={target.kind === 'incoming' ? undefined : again}
          onClose={() => leave('not_confirmed')}
        />
      );
  }
}
