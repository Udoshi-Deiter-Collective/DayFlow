import { type JSX, useState } from 'react';
import { showToast } from '../../ui/Toast';
import type {
  WearableItemLink,
  WearablePhoneProposal,
  WearableTurnResult,
} from './wearableContract';

export interface GlanceWearableResultProps {
  readonly result: WearableTurnResult;
  readonly busy: boolean;
  readonly open: boolean;
  readonly onOption: (id: string, label: string) => void;
  readonly onSay: (text: string) => void;
  readonly onOpenItem: (link: WearableItemLink) => void;
  /** Resolves to whether everything was saved. */
  readonly onSave: (proposal: WearablePhoneProposal, chosen: ReadonlySet<string>) => Promise<void>;
  readonly onDismiss: (proposalId: string) => void;
}

/** The last answer, what it leaves to choose, and what it wants confirmed. */
export function GlanceWearableResult({
  result,
  busy,
  open,
  onOption,
  onSay,
  onOpenItem,
  onSave,
  onDismiss,
}: GlanceWearableResultProps): JSX.Element {
  const { phoneCard: card, clarification } = result;
  const link = card?.itemLink;
  const proposal = card?.proposal;
  const savable =
    open && (proposal?.taskPayload !== undefined || proposal?.candidateTasks !== undefined);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = (id: string): void =>
    setChosen((prev) => new Set(prev.has(id) ? [...prev].filter((x) => x !== id) : [...prev, id]));

  return (
    <section className="df-glance-card df-wearable__result" aria-label="Last answer">
      <div className="df-glance-row">
        <strong>Answer</strong>
        <span className="df-glance-badge">
          {result.redactedForPublic ? 'Spoken without names' : 'Private'}
        </span>
      </div>
      <p className="df-wearable__spoken" role="status">
        {result.spoken}
      </p>

      {clarification !== undefined ? (
        <fieldset className="df-glance-chips" aria-label="Choose one">
          {clarification.options.map((option) => (
            <button
              key={option.id}
              type="button"
              className="df-glance-chip df-glance-chip--accent"
              disabled={busy}
              onClick={() => onOption(option.id, option.label)}
            >
              {option.label}
            </button>
          ))}
          <button
            type="button"
            className="df-glance-chip"
            disabled={busy}
            onClick={() => onSay('Cancel')}
          >
            Cancel
          </button>
        </fieldset>
      ) : null}

      {card !== undefined ? (
        <div className="df-wearable__phone-card">
          <div className="df-glance-row">
            <strong>{card.title}</strong>
            <span className="df-bento-muted">{card.provenance}</span>
          </div>
          {card.displayCard ? (
            <ul className="df-wearable__display-card" aria-label="Next things">
              {card.displayCard.map((item) => (
                <li
                  key={`${item.timeLabel}-${item.shortLabel}`}
                  className="df-wearable__display-row"
                >
                  <span className="df-wearable__display-time">{item.timeLabel}</span>
                  <span className="df-wearable__display-label">{item.shortLabel}</span>
                </li>
              ))}
            </ul>
          ) : (
            <ul className="df-wearable__lines">
              {card.lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}

          {link !== undefined || result.undoRef !== undefined ? (
            <div className="df-glance-toolbar__group">
              {link !== undefined ? (
                <button
                  type="button"
                  className="df-glance-chip df-glance-chip--link"
                  onClick={() => onOpenItem(link)}
                >
                  Open in DayFlow
                </button>
              ) : null}
              {result.undoRef !== undefined ? (
                <button
                  type="button"
                  className="df-glance-chip"
                  disabled={busy}
                  onClick={() => onSay('Undo')}
                >
                  Undo
                </button>
              ) : null}
            </div>
          ) : null}

          {savable && proposal !== undefined ? (
            <div className="df-wearable__proposal">
              {proposal.candidateTasks ? (
                <fieldset
                  className="df-wearable__candidates"
                  aria-label="Which of these are yours?"
                >
                  {proposal.candidateTasks.map((c) => (
                    <label key={c.id} className="df-wearable__check-row">
                      <input
                        type="checkbox"
                        checked={chosen.has(c.id)}
                        onChange={() => toggle(c.id)}
                      />
                      <span>{c.text}</span>
                    </label>
                  ))}
                </fieldset>
              ) : null}
              <div className="df-glance-toolbar__group">
                <button
                  type="button"
                  className="df-ws-action-btn df-ws-action-btn--primary"
                  onClick={() => void onSave(proposal, chosen)}
                >
                  {proposal.candidateTasks ? 'Save the chosen tasks' : 'Save this task'}
                </button>
                <button
                  type="button"
                  className="df-glance-chip"
                  onClick={() => onDismiss(proposal.id)}
                >
                  Dismiss
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/** Texts that only the person can use: they stay here until they are dismissed. */
export function GlanceWearableDrafts({
  drafts,
  onDismiss,
}: {
  readonly drafts: readonly WearablePhoneProposal[];
  readonly onDismiss: (id: string) => void;
}): JSX.Element | null {
  if (drafts.length === 0) return null;
  const copy = async (text: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      showToast('Copied.');
    } catch {
      showToast('It could not be copied. Select the text and copy it yourself.');
    }
  };
  return (
    <section className="df-glance-card" aria-label="Drafts to copy">
      <h3>Drafts to copy</h3>
      <p className="df-bento-muted">Nothing here was sent or added to a calendar.</p>
      {drafts.map((draft) => (
        <div key={draft.id} className="df-wearable__proposal">
          <textarea
            className="df-glance-input"
            readOnly
            rows={4}
            aria-label={draft.title}
            value={draft.content}
          />
          {draft.recipients !== undefined && draft.recipients.length > 0 ? (
            <p className="df-bento-muted">For: {draft.recipients.join(', ')}</p>
          ) : null}
          <div className="df-glance-toolbar__group">
            <button
              type="button"
              className="df-ws-action-btn df-ws-action-btn--primary"
              aria-label={`Copy: ${draft.title}`}
              onClick={() => void copy(draft.content)}
            >
              Copy
            </button>
            <button
              type="button"
              className="df-glance-chip"
              aria-label={`Dismiss: ${draft.title}`}
              onClick={() => onDismiss(draft.id)}
            >
              Dismiss
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}
