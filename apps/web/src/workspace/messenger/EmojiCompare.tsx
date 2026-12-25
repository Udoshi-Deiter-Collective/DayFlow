import type { JSX } from 'react';

export interface ComparedEmoji {
  readonly symbol: string;
  readonly name: string;
}

/**
 * The seven pictures of a comparison, in reading order. The names are what has to match, so a
 * reader hears them as a numbered list and never the pictures, which differ between systems.
 */
export const EmojiCompare = ({
  emoji,
}: {
  readonly emoji: readonly ComparedEmoji[];
}): JSX.Element => (
  <ol className="df-msg-emoji" aria-label="The 7 pictures, in order">
    {emoji.map(({ symbol, name }, index) => (
      // The same picture can come twice, so the place is part of the key.
      // biome-ignore lint/suspicious/noArrayIndexKey: the order is the content
      <li key={`${index}-${name}`}>
        <span className="df-msg-emoji__picture" aria-hidden="true">
          {symbol}
        </span>
        <span>{name}</span>
      </li>
    ))}
  </ol>
);
