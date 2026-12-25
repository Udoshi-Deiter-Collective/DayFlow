import { type JSX, useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import type { CloseGuard } from './MessengerDialog';
import type { RestoreSession } from './restoreSession';
import { Loading } from './screens/GeneralScreens';
import { EnterKey, Restored, Restoring } from './screens/RestoreScreens';

/** R1 to R3, on the session that outlives this dialog. */
export function RestoreView({
  session,
  onClose,
  onDone,
  onDevices,
  onNoKey,
  onGuard,
}: {
  readonly session: RestoreSession;
  readonly onClose: () => void;
  /** Everything that can be brought back is here. */
  readonly onDone: () => void;
  /** "Devices and recovery key" on R3. Missing where that place can't open. */
  readonly onDevices?: (() => void) | undefined;
  /** "I don't have my key": L1 takes over. */
  readonly onNoKey: () => void;
  readonly onGuard: (guard: CloseGuard | null) => void;
}): JSX.Element {
  const state = useSyncExternalStore(session.state.subscribe, session.state.getSnapshot);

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
  const isTyping = state.screen === 'R1';
  useEffect(() => {
    if (!isTyping) onGuard(null);
    return () => onGuard(null);
  }, [isTyping, onGuard]);

  switch (state.screen) {
    case 'R1':
      return (
        <EnterKey
          key="R1"
          reason={session.reason}
          state={state}
          onSubmit={session.submit}
          onHasText={guard}
          onNoKey={onNoKey}
        />
      );
    case 'R2':
      return <Restoring key="R2" state={state} onTryAgain={session.tryAgain} />;
    case 'R3':
      return <Restored key="R3" state={state} onDone={onDone} onDevices={onDevices} />;
    case 'left':
      return <Loading step={null} onClose={onClose} />;
  }
}
