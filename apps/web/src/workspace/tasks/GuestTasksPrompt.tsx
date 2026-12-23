import { type JSX, useEffect, useState } from 'react';
import { contentClient } from '../../content-host/content-client';
import { GUEST_SCOPE } from '../state/accountScope';
import { showToast } from '../ui/Toast';
import { useTasks } from './tasksStore';

const DECLINED_KEY = 'guest-tasks-declined';

/**
 * After sign-in, offer to move tasks saved on this device as a guest. It always asks: on a shared
 * device those tasks may belong to somebody else.
 */
export function GuestTasksPrompt({ scope }: { readonly scope: string }): JSX.Element | null {
  return scope === GUEST_SCOPE ? null : <Prompt scope={scope} />;
}

function Prompt({ scope }: { readonly scope: string }): JSX.Element | null {
  const { tasks } = useTasks(GUEST_SCOPE);
  /** How many guest tasks there were when the user said no; more than that asks again. */
  const [declined, setDeclined] = useState<number | null>(null);
  const [opId] = useState(() => crypto.randomUUID());
  const count = tasks.length;

  useEffect(() => {
    let live = true;
    contentClient()
      .request<string | null>('meta-read', { scope, key: DECLINED_KEY })
      .then(
        (value) => live && setDeclined(Number(value ?? 0)),
        () => {
          // Unknown answer: do not ask, rather than nag someone who already said no.
        },
      );
    return () => {
      live = false;
    };
  }, [scope]);

  if (declined === null || count <= declined) return null;

  const move = async (): Promise<void> => {
    try {
      const { moved } = await contentClient().request<{ moved: number }>('scope-adopt', {
        opId,
        from: GUEST_SCOPE,
        to: scope,
      });
      showToast(`Moved ${moved} ${moved === 1 ? 'task' : 'tasks'} to your account`);
    } catch {
      showToast('The tasks were not moved. Try again.');
    }
  };
  const decline = (): void => {
    setDeclined(count);
    void contentClient()
      .request('meta-write', { scope, key: DECLINED_KEY, value: String(count) })
      .catch(() => {
        // The choice still holds for this visit.
      });
  };

  return (
    <div className="df-tasks__notice" role="status">
      <p>
        {count === 1 ? '1 task was' : `${count} tasks were`} saved on this device before you signed
        in. Move {count === 1 ? 'it' : 'them'} to your account?
      </p>
      <div className="df-tasks__notice-actions">
        <button type="button" className="df-bento-cta" onClick={() => void move()}>
          Move to my account
        </button>
        <button type="button" className="df-bento-pill-btn" onClick={decline}>
          Not now
        </button>
      </div>
    </div>
  );
}
