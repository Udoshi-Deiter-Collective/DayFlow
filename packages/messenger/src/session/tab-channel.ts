/** Tabs of one browser, so that a sign-out in one reaches the messenger in another. */
const NAME = 'dayflow-messenger';

const letGoOf = (data: unknown): unknown =>
  typeof data === 'object' && data !== null && 'letGo' in data ? data.letGo : undefined;

/** Asks the tab that owns the messenger of this account to stop. It deletes nothing. */
export function askToLetGo(scope: string): void {
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(NAME);
  channel.postMessage({ letGo: scope });
  channel.close();
}

/** Answers with a function that stops listening. */
export function onLetGo(scope: string, letGo: () => void): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => undefined;
  const channel = new BroadcastChannel(NAME);
  channel.onmessage = ({ data }) => {
    if (letGoOf(data) === scope) letGo();
  };
  return () => channel.close();
}
