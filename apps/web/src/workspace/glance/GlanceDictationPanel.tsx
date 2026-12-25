import type { JSX } from 'react';
import type { SavedDictation } from './glanceDictation';
import type { DictationKind } from './glanceSurfaceContext';

export interface GlanceDictationPanelProps {
  readonly kind: DictationKind;
  readonly connecting: boolean;
  /** What is being said now, or what was said last. */
  readonly words: string;
  readonly saved: readonly SavedDictation[];
}

/** What Glance hears and what it has saved, while a task or a note is dictated. */
export function GlanceDictationPanel({
  kind,
  connecting,
  words,
  saved,
}: GlanceDictationPanelProps): JSX.Element {
  return (
    <section className="df-glance-dictation" aria-label={`Dictating a ${kind}`}>
      <p className="df-glance-dictation__words" data-empty={words === ''}>
        {words ||
          (connecting
            ? 'One moment, then speak…'
            : kind === 'task'
              ? 'Say what needs doing, and when.'
              : 'Say your note. Pause when you are done.')}
      </p>
      {saved.length > 0 ? (
        <ul className="df-glance-dictation__saved" aria-label="Saved">
          {saved.map((item) => (
            <li key={item.id}>
              <strong>{item.kind}</strong> {item.text}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
