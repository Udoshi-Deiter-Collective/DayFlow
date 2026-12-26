import type { Message } from './api';

const RARE_CHANCE = 0.05;
const FRESH_MS = 60_000;

async function play(): Promise<void> {
  const rare = Math.random() < RARE_CHANCE;
  const audio = new Audio(rare ? '/sounds/dayflow-alert.mp3' : '/sounds/message.mp3');
  await audio.play();
}

/** One listener per signed-in store. Only live deliveries come here, never history pages. */
export function createMessageSound() {
  const recent = new Set<string>();
  return (message: Message, me: string | undefined): void => {
    if (!me || message.senderId === me || message.kind === 'call') return;
    if (Date.now() - Date.parse(message.at) > FRESH_MS || typeof Audio === 'undefined') return;
    const key = `df-chat-sound:${me}:${message.roomId}:${message.id}`;
    if (recent.has(key)) return;
    recent.add(key);
    if (recent.size > 256) {
      const oldest = recent.values().next().value;
      if (oldest !== undefined) recent.delete(oldest);
    }

    // Let a tab the recipient has interacted with try first. A blocked play never queues a
    // noise for the next click. Keep the lock during playback to cover concurrent tab delivery.
    const notify = async (): Promise<void> => {
      if (document.hidden) await new Promise((resolve) => setTimeout(resolve, 150));
      if (!navigator.locks) return play();
      await navigator.locks.request(key, { ifAvailable: true }, async (lock) => {
        if (!lock) return;
        await play();
        await new Promise((resolve) => setTimeout(resolve, 2500));
      });
    };
    // Browser autoplay policy and audio device errors must never interrupt message delivery.
    void notify().catch(() => undefined);
  };
}
