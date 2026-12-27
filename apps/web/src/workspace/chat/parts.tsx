/** Small pieces that several parts of the messenger draw. */

import { type CSSProperties, type JSX, useEffect, useState } from 'react';
import type { LinkPreview } from './api';
import { chatApi } from './api';
import { clock, initials } from './names';

const avatarTones = [
  'var(--df-cat-1)',
  'var(--df-cat-2)',
  'var(--df-cat-3)',
  'var(--df-cat-4)',
  'var(--df-cat-5)',
  'var(--df-cat-6)',
  'var(--df-cat-7)',
  'var(--df-cat-8)',
] as const;

export function Avatar({
  name,
  online,
}: {
  readonly name: string;
  readonly online?: boolean;
}): JSX.Element {
  const tone =
    Array.from(name).reduce((sum, char) => sum + char.charCodeAt(0), 0) % avatarTones.length;
  return (
    // Drawn by the style, so the letters are not words of the button around them.
    <span
      className="df-chat-avatar"
      aria-hidden="true"
      data-initials={initials(name)}
      style={{ '--avatar-tone': avatarTones[tone] } as CSSProperties}
    >
      {online ? <span className="df-chat-avatar__dot" /> : null}
    </span>
  );
}

/** How long since `from`, counting. */
export function Timer({ from }: { readonly from: number | null }): JSX.Element {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);
  return (
    <span className="df-chat-timer">
      {clock(from === null ? 0 : Math.max(0, Math.floor((now - from) / 1000)))}
    </span>
  );
}

const asked = new Map<string, Promise<LinkPreview | null>>();
const ask = (url: string): Promise<LinkPreview | null> => {
  let answer = asked.get(url);
  if (!answer) {
    answer = chatApi.preview(url).then(
      (r) => r.preview,
      () => {
        asked.delete(url);
        return null;
      },
    );
    asked.set(url, answer);
  }
  return answer;
};

export function useLinkPreview(url: string | null): LinkPreview | null {
  const [preview, setPreview] = useState<LinkPreview | null>(null);
  useEffect(() => {
    setPreview(null);
    if (!url) return;
    let isWanted = true;
    void ask(url).then((found) => {
      if (isWanted) setPreview(found);
    });
    return () => {
      isWanted = false;
    };
  }, [url]);
  return preview;
}

export const host = (url: string): string => {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
};
