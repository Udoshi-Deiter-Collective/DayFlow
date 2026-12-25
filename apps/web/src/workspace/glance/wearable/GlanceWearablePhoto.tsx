import { type JSX, useEffect, useRef, useState } from 'react';
import { showToast } from '../../ui/Toast';
import type { WearableAttachmentRef } from './wearableContract';
import { stripPhotoExifInBrowser, TemporaryPhotoBufferPool } from './wearablePhoto';

/** A photo, and the text on it as the person types it. Nothing reads the photo itself. */
export function GlanceWearablePhoto({
  busy,
  onSay,
}: {
  readonly busy: boolean;
  readonly onSay: (text: string, attachment: WearableAttachmentRef) => void;
}): JSX.Element {
  const [consent, setConsent] = useState(false);
  const [photo, setPhoto] = useState<Omit<
    WearableAttachmentRef,
    'extractedText' | 'consentConfirmed'
  > | null>(null);
  const [text, setText] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);
  const poolRef = useRef(new TemporaryPhotoBufferPool());

  useEffect(() => {
    const pool = poolRef.current;
    return () => {
      pool.clearAll();
    };
  }, []);

  const choose = async (file: File | undefined): Promise<void> => {
    if (file === undefined) return;
    const stripped = await stripPhotoExifInBrowser(file, poolRef.current);
    if (!stripped.ok) {
      showToast(stripped.error);
      return;
    }
    setPhoto({
      id: `photo-${crypto.randomUUID()}`,
      mimeType: stripped.blob.type || file.type,
      byteLength: stripped.blob.size,
      width: stripped.width,
      height: stripped.height,
      exifStripped: stripped.exifStripped,
      sourceKind: 'picker',
    });
  };
  const discard = (): void => {
    poolRef.current.clearAll();
    if (fileRef.current !== null) fileRef.current.value = '';
    setPhoto(null);
    setText('');
  };
  const say = (command: string): void => {
    if (photo !== null) {
      onSay(command, { ...photo, extractedText: text.trim(), consentConfirmed: consent });
    }
  };
  const ready = photo !== null && consent && text.trim() !== '' && !busy;

  return (
    <section className="df-glance-card" aria-label="Photo to draft">
      <div className="df-glance-row">
        <h3>Photo to draft</h3>
        {photo !== null ? (
          <button type="button" className="df-glance-chip" onClick={discard}>
            Discard photo
          </button>
        ) : null}
      </div>
      <p className="df-bento-muted">
        The photo stays on this device and is not kept. Glance cannot read it: type or paste the
        text on it below.
      </p>
      <label className="df-wearable__check-row">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
        <span>I may take a photo of this.</span>
      </label>
      <input
        ref={fileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        aria-label="Choose a photo"
        className="df-wearable__file"
        onChange={(e) => void choose(e.target.files?.[0])}
      />
      <textarea
        className="df-glance-input"
        rows={3}
        aria-label="Text on the photo"
        placeholder="Type or paste the text on the photo"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="df-glance-toolbar__group">
        {(
          [
            ['Draft an event', 'Save this event.'],
            ['Find action items', 'Pull out my action items.'],
            ['Read next step', 'Read the next step.'],
          ] as const
        ).map(([label, command]) => (
          <button
            key={label}
            type="button"
            className="df-glance-chip"
            disabled={!ready}
            onClick={() => say(command)}
          >
            {label}
          </button>
        ))}
      </div>
    </section>
  );
}
