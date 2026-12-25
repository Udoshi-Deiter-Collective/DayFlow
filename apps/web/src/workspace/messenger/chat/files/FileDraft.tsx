import { type JSX, useEffect, useState } from 'react';
import { MaskedText } from '../../../privacy/MaskedText';
import { Icon } from '../../../ui/Icon';
import { draftNote, NOT_SENT, sizeText } from './fileText';
import type { FileDraft as Draft } from './useFileDraft';
import './files.css';

const STEPS = { locking: 'Locking', sending: 'Sending' } as const;

/** A voice note can be heard before it is sent. The address lives as long as the draft. */
function Listen({ file }: { readonly file: File }): JSX.Element | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const made = URL.createObjectURL(file);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [file]);
  return url === null ? null : (
    // biome-ignore lint/a11y/useMediaCaption: a voice note of a person has no captions.
    <audio className="df-file__sound" controls src={url} aria-label="Your voice note" />
  );
}

/** M3, "Before sending": the chosen file above the writing field. */
export function FileDraft({
  draft,
  masked,
}: {
  readonly draft: Draft;
  readonly masked: boolean;
}): JSX.Element | null {
  const { file, step, percent, hasFailed, problem } = draft;
  const isVoice = file?.type.startsWith('audio/') === true;
  if (file === null) {
    return problem === '' ? null : (
      <p role="alert" className="df-file__problem">
        <Icon name="triangle-alert" size={16} /> {problem}
      </p>
    );
  }
  return (
    <div className="df-file df-file--draft">
      <p className="df-file__name">
        <Icon name={isVoice ? 'mic' : 'paperclip'} size={16} />
        <span>
          <MaskedText text={file.name} masked={masked} /> · {sizeText(file.size)}
        </span>
        {step === null ? (
          <button type="button" className="df-auth-btn df-auth-btn--soft" onClick={draft.remove}>
            {isVoice ? 'Delete' : 'Remove'}
          </button>
        ) : null}
      </p>
      {isVoice && !masked ? <Listen file={file} /> : null}
      {step === null ? (
        <p className="df-file__note">{draftNote(Date.now())}</p>
      ) : (
        <div className="df-file__progress">
          <progress max={100} value={percent} aria-label={`${STEPS[step]} the file`} />
          {/* Only the step is announced, not every percent. */}
          <span role="status">{STEPS[step]}</span>
          <button type="button" className="df-auth-btn df-auth-btn--soft" onClick={draft.stop}>
            Stop
          </button>
        </div>
      )}
      {hasFailed ? (
        <p role="alert" className="df-file__problem">
          <Icon name="triangle-alert" size={16} /> {NOT_SENT}
        </p>
      ) : null}
    </div>
  );
}
