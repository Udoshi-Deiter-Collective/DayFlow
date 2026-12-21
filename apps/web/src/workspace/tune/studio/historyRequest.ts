/**
 * `tune:history-open` asks the Studio to bring the History card into view. The board and the Studio
 * are lazy, so the request waits here until the card mounts and takes it (one-shot). A module
 * singleton, like `quickTune`.
 */

type Listener = () => void;

let pending = false;
const listeners = new Set<Listener>();

export const historyRequest = {
  request(): void {
    pending = true;
    for (const fn of [...listeners]) fn();
  },
  /** True once per request: the first caller after `request()` takes it. */
  take(): boolean {
    const was = pending;
    pending = false;
    return was;
  },
  subscribe(fn: Listener): () => void {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
};
