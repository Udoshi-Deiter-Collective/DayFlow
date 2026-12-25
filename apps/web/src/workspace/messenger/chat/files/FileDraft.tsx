import type { JSX } from 'react';
import { MaskedText } from '../../../privacy/MaskedText';
import { Icon } from '../../../ui/Icon';
import { draftNote, NOT_SENT, sizeText } from './fileText';
import type { FileDraft as Draft } from './useFileDraft';
import './files.css';

const STEPS = { locking: 'Locking', sending: 'Sending' } as const;

/** M3, "Before sending": the chosen file above the writing field. */
export function FileDraft({
  draft,
  masked,
}: {
  readonly draft: Draft;
  readonly masked: boolean;
}): JSX.Element | null {
  const { file, step, percent, hasFailed, problem } = draft;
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
        <Icon name="paperclip" size={16} />
        <span>
          <MaskedText text={file.name} masked={masked} /> · {sizeText(file.size)}
        </span>
        {step === null ? (
          <button type="button" className="df-auth-btn df-auth-btn--soft" onClick={draft.remove}>
            Remove
          </button>
        ) : null}
      </p>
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
