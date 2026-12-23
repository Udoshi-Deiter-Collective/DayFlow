import { z } from 'zod';
import { newUlid } from '../crypto/ulid.js';

export const PROPOSAL_TTL_MS = 15 * 60_000;
const MAX_PROPOSALS_PER_ACCOUNT = 50;

export type ExternalProposalProvider = 'google' | 'microsoft' | 'imap';

export type ExternalProposalStatus =
  'pending' | 'executing' | 'succeeded' | 'failed' | 'unknown' | 'cancelled';

export const sendEmailPayloadSchema = z.object({
  to: z.string().trim().min(3).max(320),
  cc: z.string().trim().max(320).optional(),
  subject: z.string().trim().min(1).max(200),
  text: z.string().trim().min(1).max(6000),
  threadId: z.string().trim().max(200).optional(),
  inReplyTo: z.string().trim().max(200).optional(),
  imapAccountId: z.string().trim().max(120).optional(),
});

export type SendEmailProposalPayload = z.infer<typeof sendEmailPayloadSchema>;

export const triageEmailPayloadSchema = z.object({
  operation: z.enum(['archive', 'markRead', 'markUnread', 'star', 'unstar', 'trash']),
  messageId: z.string().trim().min(1).max(240),
  subject: z.string().trim().max(200).default('(No subject)'),
  imapAccountId: z.string().trim().max(120).optional(),
  folder: z.string().trim().max(120).optional(),
});

export type TriageEmailProposalPayload = z.infer<typeof triageEmailPayloadSchema>;

export const calendarWritePayloadSchema = z.object({
  operation: z.enum(['add', 'update', 'delete']),
  summary: z.string().trim().min(1).max(200),
  start: z.string().trim().max(40).optional(),
  end: z.string().trim().max(40).optional(),
  durationMinutes: z.number().int().min(5).max(1440).optional(),
  location: z.string().trim().max(200).optional(),
  description: z.string().trim().max(2000).optional(),
  attendees: z.array(z.string().trim().email()).max(20).optional(),
  eventId: z.string().trim().max(240).optional(),
});

export type CalendarWriteProposalPayload = z.infer<typeof calendarWritePayloadSchema>;

export type ExternalWriteDraft =
  | {
      readonly kind: 'send_email';
      readonly provider: ExternalProposalProvider;
      readonly payload: SendEmailProposalPayload;
    }
  | {
      readonly kind: 'triage_email';
      readonly provider: ExternalProposalProvider;
      readonly payload: TriageEmailProposalPayload;
    }
  | {
      readonly kind: 'calendar_write';
      readonly provider: 'google' | 'microsoft';
      readonly payload: CalendarWriteProposalPayload;
    };

export interface ExternalWriteProposalRecord {
  readonly id: string;
  readonly accountId: string;
  readonly version: number;
  readonly kind: ExternalWriteDraft['kind'];
  readonly provider: ExternalProposalProvider;
  readonly payload:
    | SendEmailProposalPayload
    | TriageEmailProposalPayload
    | CalendarWriteProposalPayload;
  readonly status: ExternalProposalStatus;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly expiresAt: number;
  readonly resultSummary?: string;
  readonly errorMessage?: string;
}

export interface PublicExternalWriteProposal {
  readonly id: string;
  readonly version: number;
  readonly kind: ExternalWriteDraft['kind'];
  readonly provider: ExternalProposalProvider;
  readonly payload:
    | SendEmailProposalPayload
    | TriageEmailProposalPayload
    | CalendarWriteProposalPayload;
  readonly status: ExternalProposalStatus;
  readonly expiresAt: number;
  readonly resultSummary?: string;
  readonly errorMessage?: string;
}

export function toPublicProposal(record: ExternalWriteProposalRecord): PublicExternalWriteProposal {
  return {
    id: record.id,
    version: record.version,
    kind: record.kind,
    provider: record.provider,
    payload: record.payload,
    status: record.status,
    expiresAt: record.expiresAt,
    ...(record.resultSummary ? { resultSummary: record.resultSummary } : {}),
    ...(record.errorMessage ? { errorMessage: record.errorMessage } : {}),
  };
}

export type ClaimResult =
  | { readonly ok: true; readonly proposal: ExternalWriteProposalRecord }
  | {
      readonly ok: false;
      readonly statusCode: 404 | 409 | 410;
      readonly code: string;
      readonly message: string;
      readonly proposal?: PublicExternalWriteProposal;
    };

export interface InternalDispatchRequest {
  readonly method: 'POST' | 'PATCH' | 'DELETE';
  readonly url: string;
  readonly payload?: Record<string, unknown>;
}

export interface InternalDispatchResponse {
  readonly statusCode: number;
  readonly body: unknown;
}

export type ProposalDispatcher = (
  req: InternalDispatchRequest,
) => Promise<InternalDispatchResponse>;

/**
 * Compute ISO end time from start + durationMinutes when calendar add omits explicit end.
 */
export function resolveCalendarEndIso(
  start: string | undefined,
  end: string | undefined,
  durationMinutes = 60,
): string | undefined {
  if (end && end.trim()) return end.trim();
  if (!start || !start.trim()) return undefined;
  const parsed = Date.parse(start);
  if (!Number.isFinite(parsed)) return undefined;
  return new Date(parsed + durationMinutes * 60_000).toISOString();
}

/**
 * Build the exact internal Relay integration route + normalized body for a claimed proposal.
 * The caller NEVER supplies a payload at approval time — only the Relay-held payload executes.
 */
export function buildDispatchRequest(
  proposal: ExternalWriteProposalRecord,
):
  | { readonly ok: true; readonly req: InternalDispatchRequest }
  | { readonly ok: false; readonly error: string } {
  if (proposal.kind === 'send_email') {
    const p = proposal.payload as SendEmailProposalPayload;
    if (proposal.provider === 'google') {
      return {
        ok: true,
        req: {
          method: 'POST',
          url: '/v1/integrations/google/gmail/send',
          payload: {
            to: p.to,
            ...(p.cc ? { cc: p.cc } : {}),
            subject: p.subject,
            text: p.text,
            ...(p.threadId ? { threadId: p.threadId } : {}),
            ...(p.inReplyTo ? { inReplyTo: p.inReplyTo } : {}),
          },
        },
      };
    }
    if (proposal.provider === 'microsoft') {
      return {
        ok: true,
        req: {
          method: 'POST',
          url: '/v1/integrations/microsoft/mail/send',
          payload: {
            to: p.to,
            ...(p.cc ? { cc: p.cc } : {}),
            subject: p.subject,
            text: p.text,
          },
        },
      };
    }
    if (!p.imapAccountId) {
      return { ok: false, error: 'IMAP send requires an explicit connected IMAP account ID.' };
    }
    return {
      ok: true,
      req: {
        method: 'POST',
        url: '/v1/integrations/imap/mail/send',
        payload: {
          accountId: p.imapAccountId,
          to: p.to,
          ...(p.cc ? { cc: p.cc } : {}),
          subject: p.subject,
          text: p.text,
          ...(p.inReplyTo ? { inReplyTo: p.inReplyTo } : {}),
        },
      },
    };
  }

  if (proposal.kind === 'triage_email') {
    const p = proposal.payload as TriageEmailProposalPayload;
    if (proposal.provider === 'google') {
      return {
        ok: true,
        req: {
          method: 'PATCH',
          url: `/v1/integrations/google/gmail/messages/${encodeURIComponent(p.messageId)}`,
          payload: { action: p.operation },
        },
      };
    }
    if (proposal.provider === 'microsoft') {
      return {
        ok: true,
        req: {
          method: 'PATCH',
          url: '/v1/integrations/microsoft/mail/message',
          payload: { id: p.messageId, action: p.operation },
        },
      };
    }
    if (!p.imapAccountId) {
      return { ok: false, error: 'IMAP triage requires an explicit connected IMAP account ID.' };
    }
    return {
      ok: true,
      req: {
        method: 'PATCH',
        url: '/v1/integrations/imap/mail/message',
        payload: {
          accountId: p.imapAccountId,
          uid: p.messageId,
          ...(p.folder ? { folder: p.folder } : {}),
          action: p.operation,
        },
      },
    };
  }

  // calendar_write
  const p = proposal.payload as CalendarWriteProposalPayload;
  if (proposal.provider === 'google') {
    if (p.operation === 'delete') {
      if (!p.eventId) return { ok: false, error: 'Deleting a Google event requires eventId.' };
      return {
        ok: true,
        req: {
          method: 'DELETE',
          url: `/v1/integrations/google/calendar/events/${encodeURIComponent(p.eventId)}`,
        },
      };
    }
    const end = resolveCalendarEndIso(p.start, p.end, p.durationMinutes ?? 60);
    if (p.operation === 'update') {
      if (!p.eventId) return { ok: false, error: 'Updating a Google event requires eventId.' };
      return {
        ok: true,
        req: {
          method: 'PATCH',
          url: `/v1/integrations/google/calendar/events/${encodeURIComponent(p.eventId)}`,
          payload: {
            summary: p.summary,
            ...(p.start ? { start: p.start } : {}),
            ...(end ? { end } : {}),
            ...(p.location ? { location: p.location } : {}),
            ...(p.description ? { description: p.description } : {}),
          },
        },
      };
    }
    if (!p.start || !end) {
      return { ok: false, error: 'Creating a Google event requires a valid ISO start time.' };
    }
    return {
      ok: true,
      req: {
        method: 'POST',
        url: '/v1/integrations/google/calendar/events',
        payload: {
          summary: p.summary,
          start: p.start,
          end,
          ...(p.location ? { location: p.location } : {}),
          ...(p.description ? { description: p.description } : {}),
          ...(p.attendees && p.attendees.length > 0 ? { attendees: p.attendees } : {}),
        },
      },
    };
  }

  if (proposal.provider === 'microsoft') {
    if (p.operation === 'delete') {
      if (!p.eventId) return { ok: false, error: 'Deleting an Outlook event requires eventId.' };
      return {
        ok: true,
        req: {
          method: 'DELETE',
          url: `/v1/integrations/microsoft/calendar/event?id=${encodeURIComponent(p.eventId)}`,
        },
      };
    }
    const end = resolveCalendarEndIso(p.start, p.end, p.durationMinutes ?? 60);
    if (p.operation === 'update') {
      if (!p.eventId) return { ok: false, error: 'Updating an Outlook event requires eventId.' };
      return {
        ok: true,
        req: {
          method: 'PATCH',
          url: '/v1/integrations/microsoft/calendar/event',
          payload: {
            id: p.eventId,
            summary: p.summary,
            ...(p.start ? { start: p.start } : {}),
            ...(end ? { end } : {}),
            ...(p.location ? { location: p.location } : {}),
            ...(p.description ? { description: p.description } : {}),
          },
        },
      };
    }
    if (!p.start || !end) {
      return { ok: false, error: 'Creating an Outlook event requires a valid ISO start time.' };
    }
    return {
      ok: true,
      req: {
        method: 'POST',
        url: '/v1/integrations/microsoft/calendar/events',
        payload: {
          summary: p.summary,
          start: p.start,
          end,
          ...(p.location ? { location: p.location } : {}),
          ...(p.description ? { description: p.description } : {}),
          ...(p.attendees && p.attendees.length > 0 ? { attendees: p.attendees } : {}),
        },
      },
    };
  }

  return { ok: false, error: `Unsupported calendar provider: ${proposal.provider}` };
}

export function isAmbiguousTimeoutError(err: unknown, statusCode?: number): boolean {
  if (statusCode === 408 || statusCode === 504) return true;
  if (!err) return false;
  if (err instanceof Error) {
    const name = err.name.toLowerCase();
    const msg = err.message.toLowerCase();
    if (
      name === 'timeouterror' ||
      name === 'aborterror' ||
      msg.includes('timed out') ||
      msg.includes('timeout') ||
      msg.includes('etimedout') ||
      msg.includes('econnreset')
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Short-lived Relay-side versioned proposal store.
 * Guarantees:
 * - User/account isolation
 * - Edit invalidates prior version (`version += 1`)
 * - Synchronous atomic claim (`pending -> executing`) preventing two-tab/multi-device double sends
 * - Ambiguous timeouts settle as `unknown` with NO blind retry allowed
 */
export class ExternalProposalStore {
  private readonly records = new Map<string, ExternalWriteProposalRecord>();

  create(
    accountId: string,
    draft: ExternalWriteDraft,
    now = Date.now(),
  ): ExternalWriteProposalRecord {
    this.pruneExpired(now);
    const id = newUlid();
    const record: ExternalWriteProposalRecord = {
      id,
      accountId,
      version: 1,
      kind: draft.kind,
      provider: draft.provider,
      payload: draft.payload,
      status: 'pending',
      createdAt: now,
      updatedAt: now,
      expiresAt: now + PROPOSAL_TTL_MS,
    };
    this.records.set(id, record);
    this.enforceAccountCap(accountId);
    return record;
  }

  getForAccount(id: string, accountId: string): ExternalWriteProposalRecord | null {
    const rec = this.records.get(id);
    if (!rec || rec.accountId !== accountId) return null;
    return rec;
  }

  edit(
    id: string,
    accountId: string,
    expectedVersion: number,
    patch: {
      readonly provider?: ExternalProposalProvider;
      readonly payload: Record<string, unknown>;
    },
    now = Date.now(),
  ):
    | { readonly ok: true; readonly proposal: ExternalWriteProposalRecord }
    | {
        readonly ok: false;
        readonly statusCode: 400 | 404 | 409 | 410;
        readonly code: string;
        readonly message: string;
      } {
    const rec = this.getForAccount(id, accountId);
    if (!rec) {
      return {
        ok: false,
        statusCode: 404,
        code: 'PROPOSAL_NOT_FOUND',
        message: 'Proposal not found.',
      };
    }
    if (now > rec.expiresAt) {
      return {
        ok: false,
        statusCode: 410,
        code: 'PROPOSAL_EXPIRED',
        message: 'Proposal has expired.',
      };
    }
    if (rec.status !== 'pending') {
      return {
        ok: false,
        statusCode: 409,
        code: 'PROPOSAL_NOT_EDITABLE',
        message: `Cannot edit a proposal in "${rec.status}" state.`,
      };
    }
    if (rec.version !== expectedVersion) {
      return {
        ok: false,
        statusCode: 409,
        code: 'VERSION_MISMATCH',
        message: 'Proposal was modified in another tab — refresh preview before editing.',
      };
    }

    const nextProvider = patch.provider ?? rec.provider;
    let validatedPayload: ExternalWriteProposalRecord['payload'];
    if (rec.kind === 'send_email') {
      const parsed = sendEmailPayloadSchema.safeParse({ ...rec.payload, ...patch.payload });
      if (!parsed.success) {
        return {
          ok: false,
          statusCode: 400,
          code: 'INVALID_PROPOSAL_PAYLOAD',
          message: parsed.error.issues[0]?.message ?? 'Invalid email payload.',
        };
      }
      validatedPayload = parsed.data;
    } else if (rec.kind === 'triage_email') {
      const parsed = triageEmailPayloadSchema.safeParse({ ...rec.payload, ...patch.payload });
      if (!parsed.success) {
        return {
          ok: false,
          statusCode: 400,
          code: 'INVALID_PROPOSAL_PAYLOAD',
          message: parsed.error.issues[0]?.message ?? 'Invalid triage payload.',
        };
      }
      validatedPayload = parsed.data;
    } else {
      if (nextProvider !== 'google' && nextProvider !== 'microsoft') {
        return {
          ok: false,
          statusCode: 400,
          code: 'INVALID_PROVIDER',
          message: 'Calendar writes require Google or Microsoft provider.',
        };
      }
      const parsed = calendarWritePayloadSchema.safeParse({ ...rec.payload, ...patch.payload });
      if (!parsed.success) {
        return {
          ok: false,
          statusCode: 400,
          code: 'INVALID_PROPOSAL_PAYLOAD',
          message: parsed.error.issues[0]?.message ?? 'Invalid calendar payload.',
        };
      }
      validatedPayload = parsed.data;
    }

    const updated: ExternalWriteProposalRecord = {
      ...rec,
      version: rec.version + 1,
      provider: nextProvider,
      payload: validatedPayload,
      updatedAt: now,
    };
    this.records.set(id, updated);
    return { ok: true, proposal: updated };
  }

  /**
   * Synchronously and atomically claims a `pending` proposal at the exact expected `version`,
   * moving it into `executing` before any async provider call occurs.
   */
  claimForExecution(
    id: string,
    accountId: string,
    expectedVersion: number,
    now = Date.now(),
  ): ClaimResult {
    const rec = this.getForAccount(id, accountId);
    if (!rec) {
      return {
        ok: false,
        statusCode: 404,
        code: 'PROPOSAL_NOT_FOUND',
        message: 'Proposal not found.',
      };
    }
    if (rec.status === 'executing') {
      return {
        ok: false,
        statusCode: 409,
        code: 'ALREADY_EXECUTING',
        message: 'This action is already being dispatched.',
        proposal: toPublicProposal(rec),
      };
    }
    if (rec.status === 'succeeded') {
      return {
        ok: false,
        statusCode: 409,
        code: 'ALREADY_COMPLETED',
        message: 'This action was already executed.',
        proposal: toPublicProposal(rec),
      };
    }
    if (rec.status === 'unknown') {
      return {
        ok: false,
        statusCode: 409,
        code: 'OUTCOME_UNKNOWN',
        message:
          'Outcome of the prior dispatch is unknown due to a timeout. Check your provider before creating a new action.',
        proposal: toPublicProposal(rec),
      };
    }
    if (rec.status === 'cancelled') {
      return {
        ok: false,
        statusCode: 409,
        code: 'PROPOSAL_CANCELLED',
        message: 'This proposal was cancelled.',
        proposal: toPublicProposal(rec),
      };
    }
    if (rec.status === 'failed') {
      return {
        ok: false,
        statusCode: 409,
        code: 'PROPOSAL_FAILED',
        message: 'This proposal failed — create a fresh proposal to try again.',
        proposal: toPublicProposal(rec),
      };
    }
    if (now > rec.expiresAt) {
      return {
        ok: false,
        statusCode: 410,
        code: 'PROPOSAL_EXPIRED',
        message: 'Proposal expired — ask Glance to prepare a fresh preview.',
        proposal: toPublicProposal(rec),
      };
    }
    if (rec.version !== expectedVersion) {
      return {
        ok: false,
        statusCode: 409,
        code: 'VERSION_MISMATCH',
        message:
          'Preview changed since you opened it — review the latest version before approving.',
        proposal: toPublicProposal(rec),
      };
    }

    const claimed: ExternalWriteProposalRecord = {
      ...rec,
      status: 'executing',
      updatedAt: now,
    };
    this.records.set(id, claimed);
    return { ok: true, proposal: claimed };
  }

  settle(
    id: string,
    status: 'succeeded' | 'failed' | 'unknown',
    detail: { readonly resultSummary?: string; readonly errorMessage?: string },
    now = Date.now(),
  ): ExternalWriteProposalRecord | null {
    const rec = this.records.get(id);
    if (!rec) return null;
    const settled: ExternalWriteProposalRecord = {
      ...rec,
      status,
      updatedAt: now,
      ...(detail.resultSummary ? { resultSummary: detail.resultSummary } : {}),
      ...(detail.errorMessage ? { errorMessage: detail.errorMessage } : {}),
    };
    this.records.set(id, settled);
    return settled;
  }

  cancel(
    id: string,
    accountId: string,
    now = Date.now(),
  ):
    | { readonly ok: true; readonly proposal: ExternalWriteProposalRecord }
    | {
        readonly ok: false;
        readonly statusCode: 404 | 409;
        readonly code: string;
        readonly message: string;
      } {
    const rec = this.getForAccount(id, accountId);
    if (!rec) {
      return {
        ok: false,
        statusCode: 404,
        code: 'PROPOSAL_NOT_FOUND',
        message: 'Proposal not found.',
      };
    }
    if (rec.status !== 'pending') {
      return {
        ok: false,
        statusCode: 409,
        code: 'CANNOT_CANCEL',
        message: `Cannot cancel proposal in "${rec.status}" state.`,
      };
    }
    const cancelled: ExternalWriteProposalRecord = {
      ...rec,
      status: 'cancelled',
      updatedAt: now,
    };
    this.records.set(id, cancelled);
    return { ok: true, proposal: cancelled };
  }

  private pruneExpired(now: number): void {
    const cutoff = now - PROPOSAL_TTL_MS * 2;
    for (const [id, rec] of this.records) {
      if (rec.updatedAt < cutoff) this.records.delete(id);
    }
  }

  private enforceAccountCap(accountId: string): void {
    const mine = [...this.records.values()]
      .filter((r) => r.accountId === accountId)
      .sort((a, b) => b.createdAt - a.createdAt);
    for (const stale of mine.slice(MAX_PROPOSALS_PER_ACCOUNT)) {
      this.records.delete(stale.id);
    }
  }
}

export async function dispatchClaimedProposal(
  store: ExternalProposalStore,
  proposal: ExternalWriteProposalRecord,
  dispatcher: ProposalDispatcher,
): Promise<ExternalWriteProposalRecord> {
  const built = buildDispatchRequest(proposal);
  if (!built.ok) {
    return (
      store.settle(proposal.id, 'failed', { errorMessage: built.error }) ?? {
        ...proposal,
        status: 'failed',
        errorMessage: built.error,
      }
    );
  }

  try {
    const res = await dispatcher(built.req);
    if (res.statusCode >= 200 && res.statusCode < 300) {
      const summary =
        proposal.kind === 'send_email'
          ? `Sent email via ${proposal.provider} to ${(proposal.payload as SendEmailProposalPayload).to}.`
          : proposal.kind === 'triage_email'
            ? `Applied ${(proposal.payload as TriageEmailProposalPayload).operation} via ${proposal.provider}.`
            : `Updated ${proposal.provider} calendar (${(proposal.payload as CalendarWriteProposalPayload).summary}).`;
      return (
        store.settle(proposal.id, 'succeeded', { resultSummary: summary }) ?? {
          ...proposal,
          status: 'succeeded',
          resultSummary: summary,
        }
      );
    }

    if (isAmbiguousTimeoutError(null, res.statusCode)) {
      const msg =
        'Provider timed out after dispatch — outcome is unknown. Verify in your Sent folder or calendar before taking further action.';
      return (
        store.settle(proposal.id, 'unknown', { errorMessage: msg }) ?? {
          ...proposal,
          status: 'unknown',
          errorMessage: msg,
        }
      );
    }

    const errBody =
      res.body && typeof res.body === 'object' ? (res.body as Record<string, unknown>) : null;
    const nestedErr =
      errBody?.['error'] && typeof errBody['error'] === 'object'
        ? (errBody['error'] as Record<string, unknown>)
        : null;
    const errMsg =
      (typeof nestedErr?.['message'] === 'string' && nestedErr['message']) ||
      (typeof errBody?.['message'] === 'string' && errBody['message']) ||
      `Provider rejected request (HTTP ${res.statusCode}).`;

    return (
      store.settle(proposal.id, 'failed', { errorMessage: errMsg }) ?? {
        ...proposal,
        status: 'failed',
        errorMessage: errMsg,
      }
    );
  } catch (err) {
    if (isAmbiguousTimeoutError(err)) {
      const msg =
        'Provider timed out after dispatch — outcome is unknown. Verify in your Sent folder or calendar before taking further action.';
      return (
        store.settle(proposal.id, 'unknown', { errorMessage: msg }) ?? {
          ...proposal,
          status: 'unknown',
          errorMessage: msg,
        }
      );
    }
    const errMsg = err instanceof Error ? err.message : 'External write failed.';
    return (
      store.settle(proposal.id, 'failed', { errorMessage: errMsg }) ?? {
        ...proposal,
        status: 'failed',
        errorMessage: errMsg,
      }
    );
  }
}
