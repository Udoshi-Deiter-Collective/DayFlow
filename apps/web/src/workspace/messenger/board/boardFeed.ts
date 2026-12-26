/**
 * Keeps "People waiting on you" true while the chats are open in this tab. It never opens the
 * messenger's client itself: only the messenger's own gates may decide who gets one (D-25). So it
 * takes the client once that was found ready, and says nothing before.
 */

import type { PromotedHubSignal } from '../../hub/hubSalience';
import { readyMessenger } from '../messengerHost';
import { createObservable } from '../observable';
import { record, type Sample, stateOf, waitingSignal } from './waiting';

/** Missed calls that were not seen yet, over all chats. */
export const missedCalls = createObservable(0);

const LOOK_EVERY_MS = 60_000;
const historyKey = (scope: string): string => `dayflow-messenger-waiting:${scope}`;

function readHistory(scope: string): readonly Sample[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(historyKey(scope)) ?? '[]');
    return Array.isArray(value)
      ? value.filter((s): s is Sample => Number.isFinite(s?.h) && Number.isFinite(s?.n))
      : [];
  } catch {
    return [];
  }
}

export function startBoardFeed(
  scope: string,
  show: (signals: readonly PromotedHubSignal[]) => void,
): () => void {
  let detach: () => void = () => undefined;
  let attached: unknown = null;
  const attach = (): void => {
    const ready = readyMessenger.getSnapshot();
    const client = ready?.scope === scope ? ready.client : null;
    if (client === attached) return;
    detach();
    detach = () => undefined;
    attached = client;
    if (client === null) {
      show([]);
      return;
    }
    const { list } = client.conversations;
    const look = (): void => {
      const now = Date.now();
      missedCalls.set(list.getSnapshot().reduce((sum, chat) => sum + (chat.missedCalls ?? 0), 0));
      const state = stateOf(list.getSnapshot(), missedCalls.getSnapshot(), now);
      if (state === null) return;
      const history = record(readHistory(scope), state.waiting, now);
      localStorage.setItem(historyKey(scope), JSON.stringify(history));
      const signal = waitingSignal(state, history, now);
      show(signal === null ? [] : [signal]);
    };
    const off = [list.subscribe(look)];
    const timer = window.setInterval(look, LOOK_EVERY_MS);
    detach = () => {
      missedCalls.set(0);
      window.clearInterval(timer);
      for (const stop of off) stop();
    };
    // Before the first sync the list is empty, which says nothing about who waits.
    if (list.getSnapshot().length > 0) look();
  };
  const unsubscribe = readyMessenger.subscribe(attach);
  attach();
  return () => {
    unsubscribe();
    detach();
  };
}
