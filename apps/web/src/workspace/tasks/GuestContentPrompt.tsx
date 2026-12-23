import { type JSX, useEffect, useState } from 'react';
import { contentClient } from '../../content-host/content-client';
import type { ScopeAdopted } from '../../content-host/content-protocol';
import { livePages } from '../notebook/notebookModel';
import { usePages } from '../notebook/pagesStore';
import { GUEST_SCOPE } from '../state/accountScope';
import { flushOpenText } from '../state/openText';
import { showToast } from '../ui/Toast';
import { contentCount } from './contentCount';
import { useTasks } from './tasksStore';

const DECLINED_KEY = 'guest-tasks-declined';

/**
 * After sign-in, offer to move tasks and pages saved on this device as a guest. It always asks: on a shared
 * device they may belong to somebody else.
 */
export function GuestContentPrompt({ scope }: { readonly scope: string }): JSX.Element | null {
  return scope === GUEST_SCOPE ? null : <Prompt scope={scope} />;
}

function Prompt({ scope }: { readonly scope: string }): JSX.Element | null {
  const { tasks } = useTasks(GUEST_SCOPE);
  /** How many guest items there were when the user said no; more than that asks again. */
  const [declined, setDeclined] = useState<number | null>(null);
  const [opId, setOpId] = useState(() => crypto.randomUUID());
  const { pages } = usePages(GUEST_SCOPE);
  const live = livePages(pages);
  const count = tasks.length + live.length;

  useEffect(() => {
    let mounted = true;
    contentClient()
      .request<string | null>('meta-read', { scope, key: DECLINED_KEY })
      .then(
        (value) => mounted && setDeclined(Number(value ?? 0)),
        () => {
          // Unknown answer: do not ask, rather than nag someone who already said no.
        },
      );
    return () => {
      mounted = false;
    };
  }, [scope]);

  if (declined === null || count <= declined) return null;

  const move = async (): Promise<void> => {
    try {
      // The last words typed as a guest may still be on their way to storage.
      await flushOpenText();
      const done = await contentClient().request<ScopeAdopted>('scope-adopt', {
        opId,
        from: GUEST_SCOPE,
        to: scope,
      });
      setOpId(crypto.randomUUID()); // Later guest content is a new move.
      showToast(`Moved ${contentCount(done.moved, done.pages)} to your account`);
    } catch {
      showToast('Nothing was moved. Try again.');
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
        {contentCount(tasks.length, live.length)} {count === 1 ? 'was' : 'were'} saved on this
        device before you signed in. Move {count === 1 ? 'it' : 'them'} to your account?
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
