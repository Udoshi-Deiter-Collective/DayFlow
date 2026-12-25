import { type JSX, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { CloseGuard } from './MessengerDialog';
import type { RestoreSession } from './restoreSession';
import { Loading, StartAgainLater } from './screens/GeneralScreens';
import { EnterKey, LookForKey, Restored, Restoring } from './screens/RestoreScreens';

/** R1 to R3 and L1, on the session that outlives this dialog. */
export function RestoreView({
  session,
  onClose,
  onDone,
  onGuard,
}: {
  readonly session: RestoreSession;
  readonly onClose: () => void;
  /** Everything that can be brought back is here. */
  readonly onDone: () => void;
  readonly onGuard: (guard: CloseGuard | null) => void;
}): JSX.Element {
  const state = useSyncExternalStore(session.state.subscribe, session.state.getSnapshot);
  const [without, setWithout] = useState<'L1' | 'L2' | null>(null);

  const isShown = useRef(false);
  useEffect(() => {
    isShown.current = true;
    session.setShown(true);
    return () => {
      isShown.current = false;
      // Later, because React's strict mode mounts everything twice.
      queueMicrotask(() => {
        if (!isShown.current) session.setShown(false);
      });
    };
  }, [session]);

  const guard = useCallback(
    (hasText: boolean) => onGuard(hasText ? onClose : null),
    [onGuard, onClose],
  );
  const isTyping = state.screen === 'R1' && without === null;
  useEffect(() => {
    if (!isTyping) onGuard(null);
    return () => onGuard(null);
  }, [isTyping, onGuard]);

  if (state.screen === 'R1' && without === 'L1') {
    return (
      <LookForKey
        key="L1"
        onEnterKey={() => setWithout(null)}
        onNothingLeft={() => setWithout('L2')}
      />
    );
  }
  if (state.screen === 'R1' && without === 'L2') {
    return <StartAgainLater key="L2" noKeyWorks={false} onClose={onClose} />;
  }
  switch (state.screen) {
    case 'R1':
      return (
        <EnterKey
          key="R1"
          reason={session.reason}
          state={state}
          onSubmit={session.submit}
          onHasText={guard}
          onNoKey={() => setWithout('L1')}
        />
      );
    case 'R2':
      return <Restoring key="R2" state={state} onTryAgain={session.tryAgain} />;
    case 'R3':
      return <Restored key="R3" state={state} onDone={onDone} />;
    case 'left':
      return <Loading step={null} onClose={onClose} />;
  }
}
