import { type JSX, useMemo, useState } from 'react';
import { formatEventTime, type HubCalendarEvent } from '../hub/hubApi';
import type { GlanceHubSnapshot } from './glanceHubEngine';
import { findCalendarConflicts } from './glanceMeetingPrep';
import type {
  GlanceActionPill,
  GlanceActionProposal,
  GlanceAppChoice,
  GlanceCitation,
  GlanceDraft,
  GlanceExternalProposal,
  GlanceSourceBadge,
  GlanceUndoEntry,
} from './glanceStore';

export interface GlanceMessageExtrasProps {
  readonly messageId: string;
  readonly citations?: readonly GlanceCitation[];
  readonly drafts?: readonly GlanceDraft[];
  readonly actionPills?: readonly GlanceActionPill[];
  readonly appChoice?: GlanceAppChoice;
  readonly proposals?: readonly GlanceActionProposal[];
  readonly externalProposals?: readonly GlanceExternalProposal[];
  readonly undoEntries?: readonly GlanceUndoEntry[];
  readonly followUps?: readonly string[];
  readonly sources?: readonly GlanceSourceBadge[];
  readonly calendarEvents?: readonly HubCalendarEvent[];
  readonly hubSources?: GlanceHubSnapshot['sources'];
  readonly privacyCurtain: boolean;
  readonly onApproveProposal: (messageId: string, proposalId: string) => void;
  readonly onDismissProposal: (messageId: string, proposalId: string) => void;
  readonly onEditExternalProposal: (
    messageId: string,
    proposalId: string,
    version: number,
    payload: Record<string, unknown>,
  ) => Promise<boolean>;
  readonly onApproveExternalProposal: (
    messageId: string,
    proposalId: string,
    version: number,
  ) => Promise<void>;
  readonly onCancelExternalProposal: (messageId: string, proposalId: string) => Promise<void>;
  readonly onDirtyProposalChange?: (proposalId: string, dirty: boolean) => void;
  readonly onUndoEntry: (messageId: string, undoId: string) => void;
  readonly onSaveDraftNote?: (draft: GlanceDraft) => void;
  readonly onChooseAppMode?: (messageId: string, appId: string, mode: 'desktop' | 'web') => void;
  readonly onLaunchAppPill?: (appId: string, mode: 'desktop' | 'web') => void;
  readonly onOpenNotebookPage?: (pageId?: string) => void;
  readonly onSwitchHubTab?: (
    tab: 'command' | 'mail' | 'calendar' | 'tasks' | 'notebook' | 'workspace',
  ) => void;
  readonly onRunFollowUp: (prompt: string) => void;
}

function DraftCard({
  draft,
  onSaveNote,
}: {
  readonly draft: GlanceDraft;
  readonly onSaveNote?: ((draft: GlanceDraft) => void) | undefined;
}): JSX.Element {
  const [copied, setCopied] = useState(false);
  return (
    <div className="df-glance-inline-card">
      <div className="df-glance-inline-card__head">
        <span className="df-glance-badge">{draft.kind.toUpperCase()} DRAFT</span>
        <div className="df-glance-toolbar__group">
          <button
            type="button"
            className="df-glance-chip"
            onClick={() => {
              const full = draft.subject ? `${draft.subject}\n\n${draft.body}` : draft.body;
              void navigator.clipboard?.writeText(full).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1600);
              });
            }}
          >
            {copied ? 'Copied' : 'Copy draft'}
          </button>
          {onSaveNote ? (
            <button type="button" className="df-glance-chip" onClick={() => onSaveNote(draft)}>
              Save note
            </button>
          ) : null}
        </div>
      </div>
      {draft.subject ? (
        <strong className="df-glance-inline-card__title">{draft.subject}</strong>
      ) : null}
      <pre className="df-glance-inline-card__body">{draft.body}</pre>
    </div>
  );
}

function providerLabel(provider: GlanceExternalProposal['provider']): string {
  if (provider === 'google') return 'Google Workspace';
  if (provider === 'microsoft') return 'Microsoft 365';
  return 'IMAP / SMTP';
}

function statusBadgeText(status: GlanceExternalProposal['status']): string {
  switch (status) {
    case 'pending':
      return 'AWAITING APPROVAL';
    case 'executing':
      return 'DISPATCHING…';
    case 'succeeded':
      return 'EXECUTED';
    case 'failed':
      return 'FAILED';
    case 'unknown':
      return 'OUTCOME UNKNOWN';
    case 'cancelled':
      return 'CANCELLED';
  }
}

interface ExternalProposalCardProps {
  readonly messageId: string;
  readonly proposal: GlanceExternalProposal;
  readonly calendarEvents: readonly HubCalendarEvent[];
  readonly hubSources: GlanceHubSnapshot['sources'] | undefined;
  readonly privacyCurtain: boolean;
  readonly onEdit: (
    messageId: string,
    proposalId: string,
    version: number,
    payload: Record<string, unknown>,
  ) => Promise<boolean>;
  readonly onApprove: (messageId: string, proposalId: string, version: number) => Promise<void>;
  readonly onCancel: (messageId: string, proposalId: string) => Promise<void>;
  readonly onDirtyChange?: ((proposalId: string, dirty: boolean) => void) | undefined;
}

function ExternalProposalCard({
  messageId,
  proposal,
  calendarEvents,
  hubSources,
  privacyCurtain,
  onEdit,
  onApprove,
  onCancel,
  onDirtyChange,
}: ExternalProposalCardProps): JSX.Element {
  const p = proposal.payload;
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);

  // Editable email fields
  const [toVal, setToVal] = useState(String(p['to'] ?? ''));
  const [ccVal, setCcVal] = useState(String(p['cc'] ?? ''));
  const [subjectVal, setSubjectVal] = useState(String(p['subject'] ?? ''));
  const [textVal, setTextVal] = useState(String(p['text'] ?? ''));

  // Editable calendar fields
  const [summaryVal, setSummaryVal] = useState(String(p['summary'] ?? ''));
  const [startVal, setStartVal] = useState(String(p['start'] ?? ''));
  const [durationVal, setDurationVal] = useState(String(p['durationMinutes'] ?? 60));
  const [locationVal, setLocationVal] = useState(String(p['location'] ?? ''));

  const conflictCheck = useMemo(() => {
    if (proposal.kind !== 'calendar_write' || p['operation'] === 'delete') return null;
    const startStr = editing ? startVal : String(p['start'] ?? '');
    const durNum = editing ? Number(durationVal) || 60 : Number(p['durationMinutes']) || 60;
    return findCalendarConflicts({
      start: startStr || undefined,
      durationMinutes: durNum,
      events: calendarEvents,
      sources: hubSources,
      ignoreEventId: typeof p['eventId'] === 'string' ? p['eventId'] : undefined,
    });
  }, [calendarEvents, durationVal, editing, hubSources, p, proposal.kind, startVal]);

  const attendees = Array.isArray(p['attendees'])
    ? (p['attendees'] as unknown[]).filter((x): x is string => typeof x === 'string')
    : [];

  const toggleEdit = (next: boolean): void => {
    setEditing(next);
    onDirtyChange?.(proposal.id, next);
  };

  const handleSaveEdit = async (): Promise<void> => {
    setSaving(true);
    const updatedPayload =
      proposal.kind === 'send_email'
        ? {
            to: toVal.trim(),
            ...(ccVal.trim() ? { cc: ccVal.trim() } : {}),
            subject: subjectVal.trim(),
            text: textVal.trim(),
          }
        : {
            summary: summaryVal.trim(),
            ...(startVal.trim() ? { start: startVal.trim() } : {}),
            durationMinutes: Math.max(5, Math.min(1440, Number(durationVal) || 60)),
            ...(locationVal.trim() ? { location: locationVal.trim() } : {}),
          };
    const ok = await onEdit(messageId, proposal.id, proposal.version, updatedPayload);
    setSaving(false);
    if (ok) {
      toggleEdit(false);
    }
  };

  const actionVerb =
    proposal.kind === 'send_email'
      ? 'Approve & Send'
      : proposal.kind === 'triage_email'
        ? `Confirm ${String(p['operation'] ?? 'Triage')}`
        : p['operation'] === 'delete'
          ? 'Confirm Delete Event'
          : 'Approve & Book';

  return (
    <div className="df-glance-inline-card df-glance-inline-card--confirm">
      <div className="df-glance-inline-card__head">
        <span
          className={
            proposal.status === 'succeeded'
              ? 'df-glance-badge'
              : 'df-glance-badge df-glance-badge--warn'
          }
        >
          {statusBadgeText(proposal.status)} · {providerLabel(proposal.provider)} · v
          {proposal.version}
        </span>
        {proposal.status === 'pending' && proposal.kind !== 'triage_email' && !editing ? (
          <button type="button" className="df-glance-chip" onClick={() => toggleEdit(true)}>
            Edit
          </button>
        ) : null}
      </div>

      {proposal.kind === 'send_email' ? (
        editing ? (
          <div className="df-glance-prop-form">
            <input
              type="text"
              className="df-glance-input"
              aria-label="Recipient To"
              placeholder="To"
              value={toVal}
              onChange={(e) => setToVal(e.target.value)}
            />
            <input
              type="text"
              className="df-glance-input"
              aria-label="CC"
              placeholder="CC (optional)"
              value={ccVal}
              onChange={(e) => setCcVal(e.target.value)}
            />
            <input
              type="text"
              className="df-glance-input"
              aria-label="Email subject"
              placeholder="Subject"
              value={subjectVal}
              onChange={(e) => setSubjectVal(e.target.value)}
            />
            <textarea
              className="df-glance-textarea"
              aria-label="Email body"
              rows={4}
              value={textVal}
              onChange={(e) => setTextVal(e.target.value)}
            />
            <div className="df-glance-inline-card__actions">
              <button
                type="button"
                className="df-ws-action-btn df-ws-action-btn--primary"
                disabled={saving}
                onClick={() => void handleSaveEdit()}
              >
                {saving ? 'Saving…' : 'Save Revision'}
              </button>
              <button type="button" className="df-ws-action-btn" onClick={() => toggleEdit(false)}>
                Discard
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="df-glance-prop-meta">
              <div>
                <strong>To:</strong> {String(p['to'] ?? '')}
                {p['cc'] ? ` · CC: ${String(p['cc'])}` : ''}
              </div>
              <div>
                <strong>Subject:</strong> {String(p['subject'] ?? '')}
              </div>
            </div>
            <pre className="df-glance-inline-card__body">{String(p['text'] ?? '')}</pre>
          </>
        )
      ) : proposal.kind === 'triage_email' ? (
        <div className="df-glance-prop-meta">
          <div>
            <strong>Action:</strong> {String(p['operation'] ?? '')}
          </div>
          <div>
            <strong>Message:</strong> {String(p['subject'] ?? '(No subject)')}
          </div>
        </div>
      ) : editing ? (
        <div className="df-glance-prop-form">
          <input
            type="text"
            className="df-glance-input"
            aria-label="Event title"
            placeholder="Title"
            value={summaryVal}
            onChange={(e) => setSummaryVal(e.target.value)}
          />
          <input
            type="text"
            className="df-glance-input"
            aria-label="Event start ISO"
            placeholder="Start (ISO-8601)"
            value={startVal}
            onChange={(e) => setStartVal(e.target.value)}
          />
          <input
            type="number"
            className="df-glance-input"
            aria-label="Duration minutes"
            value={durationVal}
            onChange={(e) => setDurationVal(e.target.value)}
          />
          <input
            type="text"
            className="df-glance-input"
            aria-label="Event location"
            placeholder="Location (optional)"
            value={locationVal}
            onChange={(e) => setLocationVal(e.target.value)}
          />
          <div className="df-glance-inline-card__actions">
            <button
              type="button"
              className="df-ws-action-btn df-ws-action-btn--primary"
              disabled={saving}
              onClick={() => void handleSaveEdit()}
            >
              {saving ? 'Saving…' : 'Save Revision'}
            </button>
            <button type="button" className="df-ws-action-btn" onClick={() => toggleEdit(false)}>
              Discard
            </button>
          </div>
        </div>
      ) : (
        <div className="df-glance-prop-meta">
          <div>
            <strong>{String(p['operation'] ?? 'add').toUpperCase()}:</strong>{' '}
            {String(p['summary'] ?? '')}
          </div>
          {p['start'] ? (
            <div>
              <strong>When:</strong> {formatEventTime(String(p['start']), false)} (
              {String(p['durationMinutes'] ?? 60)} min)
            </div>
          ) : null}
          {p['location'] ? (
            <div>
              <strong>Location:</strong> {String(p['location'])}
            </div>
          ) : null}
          {attendees.length > 0 ? (
            <div className="df-glance-rail-warn">
              Will send outbound calendar invites to {attendees.length} attendee(s):{' '}
              {attendees.join(', ')}
            </div>
          ) : null}
        </div>
      )}

      {conflictCheck && conflictCheck.conflicts.length > 0 ? (
        <div className="df-glance-rail-warn" role="alert">
          <strong>Calendar conflict:</strong> Overlaps with{' '}
          {conflictCheck.conflicts
            .map((c) => `${c.title} (${formatEventTime(c.start, c.allDay)})`)
            .join(', ')}
        </div>
      ) : null}

      {conflictCheck && conflictCheck.unavailableCalendars.length > 0 ? (
        <p className="df-glance-inline-card__reason">
          Note: {conflictCheck.unavailableCalendars.join(', ')} could not be checked for conflicts.
        </p>
      ) : null}

      {proposal.resultSummary ? (
        <p className="df-glance-inline-card__reason">{proposal.resultSummary}</p>
      ) : null}

      {proposal.errorMessage ? (
        <div className="df-glance-rail-warn" role="status">
          {proposal.errorMessage}
        </div>
      ) : null}

      {proposal.status === 'pending' && !editing ? (
        <div className="df-glance-inline-card__actions">
          <button
            type="button"
            className="df-ws-action-btn df-ws-action-btn--primary"
            disabled={privacyCurtain}
            title={
              privacyCurtain
                ? 'Disable Privacy Curtain before executing external Hub writes'
                : 'Execute exact previewed payload via Relay'
            }
            onClick={() => void onApprove(messageId, proposal.id, proposal.version)}
          >
            {actionVerb}
          </button>
          <button
            type="button"
            className="df-ws-action-btn"
            onClick={() => void onCancel(messageId, proposal.id)}
          >
            Cancel
          </button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Interactive cards rendered beneath assistant messages:
 * - Source freshness/availability badges
 * - Relay-held versioned External Write Confirmation Cards (Send Email, Triage, Calendar)
 * - Confirm-before-execute local proposal cards (Approve / Dismiss)
 * - Identity-checked 1-click Undo pills
 * - Copyable draft cards
 * - HTTPS Citation pills with visible domain
 * - Dynamic follow-up chips
 */
export function GlanceMessageExtras({
  messageId,
  citations,
  drafts,
  actionPills,
  appChoice,
  proposals,
  externalProposals,
  undoEntries,
  followUps,
  sources,
  calendarEvents = [],
  hubSources,
  privacyCurtain,
  onApproveProposal,
  onDismissProposal,
  onEditExternalProposal,
  onApproveExternalProposal,
  onCancelExternalProposal,
  onDirtyProposalChange,
  onUndoEntry,
  onSaveDraftNote,
  onChooseAppMode,
  onLaunchAppPill,
  onOpenNotebookPage,
  onSwitchHubTab,
  onRunFollowUp,
}: GlanceMessageExtrasProps): JSX.Element | null {
  const hasAny =
    (sources && sources.length > 0) ||
    (externalProposals && externalProposals.length > 0) ||
    (proposals && proposals.length > 0) ||
    Boolean(appChoice) ||
    (actionPills && actionPills.length > 0) ||
    (undoEntries && undoEntries.length > 0) ||
    (drafts && drafts.length > 0) ||
    (citations && citations.length > 0) ||
    (followUps && followUps.length > 0);

  if (!hasAny) return null;

  return (
    <div className="df-glance-extras">
      {sources && sources.length > 0 ? (
        <section className="df-glance-sources" aria-label="Context sources">
          {sources.map((src) => (
            <span
              key={`${src.label}-${src.status}-${src.detail ?? ''}`}
              className={
                src.status === 'unavailable'
                  ? 'df-glance-source-pill df-glance-source-pill--warn'
                  : 'df-glance-source-pill'
              }
            >
              {src.label}
              {src.status === 'unavailable' ? ` · ${src.detail ?? 'unavailable'}` : ''}
            </span>
          ))}
        </section>
      ) : null}

      {externalProposals && externalProposals.length > 0
        ? externalProposals.map((ext) => (
            <ExternalProposalCard
              key={ext.id}
              messageId={messageId}
              proposal={ext}
              calendarEvents={calendarEvents}
              hubSources={hubSources}
              privacyCurtain={privacyCurtain}
              onEdit={onEditExternalProposal}
              onApprove={onApproveExternalProposal}
              onCancel={onCancelExternalProposal}
              onDirtyChange={onDirtyProposalChange}
            />
          ))
        : null}

      {proposals && proposals.length > 0
        ? proposals.map((prop) => (
            <div key={prop.id} className="df-glance-inline-card df-glance-inline-card--confirm">
              <div className="df-glance-inline-card__head">
                <span className="df-glance-badge df-glance-badge--warn">
                  {prop.status === 'pending'
                    ? 'CONFIRM ACTION'
                    : prop.status === 'approved'
                      ? 'APPROVED'
                      : 'DISMISSED'}
                </span>
              </div>
              <strong className="df-glance-inline-card__title">{prop.summary}</strong>
              <p className="df-glance-inline-card__reason">{prop.reason}</p>
              {prop.status === 'pending' ? (
                <div className="df-glance-inline-card__actions">
                  <button
                    type="button"
                    className="df-ws-action-btn df-ws-action-btn--primary"
                    onClick={() => onApproveProposal(messageId, prop.id)}
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    className="df-ws-action-btn"
                    onClick={() => onDismissProposal(messageId, prop.id)}
                  >
                    Dismiss
                  </button>
                </div>
              ) : null}
            </div>
          ))
        : null}

      {undoEntries && undoEntries.length > 0 ? (
        <div className="df-glance-undo-row">
          {undoEntries.map((entry) => (
            <div key={entry.id} className="df-glance-undo-pill">
              <span>{entry.undone ? `Undid: ${entry.summary}` : entry.summary}</span>
              {!entry.undone ? (
                <button
                  type="button"
                  className="df-glance-chip"
                  onClick={() => onUndoEntry(messageId, entry.id)}
                >
                  Undo
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      {appChoice ? (
        <div className="df-glance-inline-card">
          <div className="df-glance-inline-card__head">
            <span className="df-glance-badge">
              {appChoice.chosen
                ? `SAVED · ${appChoice.chosen.toUpperCase()}`
                : 'CHOOSE LAUNCH MODE'}
            </span>
          </div>
          <strong className="df-glance-inline-card__title">Open {appChoice.appName}</strong>
          <p className="df-glance-inline-card__reason">
            {appChoice.chosen
              ? `Saved ${appChoice.chosen === 'desktop' ? 'Desktop' : 'Web'} as your default for ${appChoice.appName}. Change anytime in Memory → App Launch Preferences.`
              : `Pick Desktop (${appChoice.desktopUri}) or Web (${new URL(appChoice.webUrl).hostname}). Glance will remember your choice.`}
          </p>
          <div className="df-glance-inline-card__actions">
            <button
              type="button"
              className={
                appChoice.chosen === 'desktop' || !appChoice.chosen
                  ? 'df-ws-action-btn df-ws-action-btn--primary'
                  : 'df-ws-action-btn'
              }
              onClick={() => onChooseAppMode?.(messageId, appChoice.appId, 'desktop')}
            >
              {appChoice.chosen === 'desktop' ? 'Open Desktop' : 'Desktop & Remember'}
            </button>
            <button
              type="button"
              className={
                appChoice.chosen === 'web'
                  ? 'df-ws-action-btn df-ws-action-btn--primary'
                  : 'df-ws-action-btn'
              }
              onClick={() => onChooseAppMode?.(messageId, appChoice.appId, 'web')}
            >
              {appChoice.chosen === 'web' ? 'Open Web' : 'Web & Remember'}
            </button>
          </div>
        </div>
      ) : null}

      {actionPills && actionPills.length > 0 ? (
        <div className="df-glance-undo-row">
          {actionPills.map((pill) =>
            pill.appId && onLaunchAppPill ? (
              <button
                key={`${pill.label}-${pill.appId}-${pill.appMode ?? ''}`}
                type="button"
                className="df-glance-chip"
                onClick={() => onLaunchAppPill(pill.appId!, pill.appMode ?? 'desktop')}
              >
                {pill.label} ↗
              </button>
            ) : pill.pageId && onOpenNotebookPage ? (
              <button
                key={`${pill.label}-${pill.pageId}`}
                type="button"
                className="df-glance-chip"
                onClick={() => onOpenNotebookPage(pill.pageId)}
              >
                {pill.label} →
              </button>
            ) : pill.hubTab && onSwitchHubTab ? (
              <button
                key={`${pill.label}-${pill.hubTab}`}
                type="button"
                className="df-glance-chip"
                onClick={() => onSwitchHubTab(pill.hubTab!)}
              >
                {pill.label} →
              </button>
            ) : pill.href ? (
              <a
                key={`${pill.label}-${pill.href}`}
                href={pill.href}
                target="_blank"
                rel="noopener noreferrer"
                className="df-glance-citation-pill"
              >
                <span>{pill.label}</span>
                <small>↗</small>
              </a>
            ) : (
              <span key={pill.label} className="df-glance-source-pill">
                ✓ {pill.label}
              </span>
            ),
          )}
        </div>
      ) : null}

      {drafts && drafts.length > 0
        ? drafts.map((draft) => (
            <DraftCard
              key={`${draft.kind}-${draft.subject}-${draft.body.slice(0, 32)}`}
              draft={draft}
              onSaveNote={onSaveDraftNote}
            />
          ))
        : null}

      {citations && citations.length > 0 ? (
        <section className="df-glance-citations" aria-label="Web citations">
          {citations.map((cit) => (
            <a
              key={cit.url}
              href={cit.url}
              target="_blank"
              rel="noopener noreferrer"
              className="df-glance-citation-pill"
              title={`${cit.title} (${cit.domain})`}
            >
              <span>{cit.title}</span>
              <small>{cit.domain}</small>
            </a>
          ))}
        </section>
      ) : null}

      {followUps && followUps.length > 0 ? (
        <section className="df-glance-followups" aria-label="Suggested follow-ups">
          {followUps.map((prompt) => (
            <button
              key={prompt}
              type="button"
              className="df-glance-chip"
              onClick={() => onRunFollowUp(prompt)}
            >
              {prompt}
            </button>
          ))}
        </section>
      ) : null}
    </div>
  );
}
