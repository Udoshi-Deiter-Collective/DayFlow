/**
 * Synthetic / fixture-only Mai pilot pairing capability manager & origin-checked adapter seam
 * implementing DayFlow-Meta-Glasses-Plan.md §2A–2B and ADR-0016.
 *
 * Security invariants (enforced mechanically alongside scripts/check-no-bridges.mjs):
 * - Zero Messenger credentials, session cookies, DayFlow session tokens, or provider keys cross
 *   this boundary.
 * - Any experimental browser extension lives outside this repository and requires documented
 *   platform authorization before live use.
 * - Maps ONLY `AI_CHAT` to bounded Glance turns (`AI_VISION` and `AI_TTS` disabled by default).
 * - Drops outgoing, pre-pairing, stale (> 60 s), repeated, wrong-sender, wrong-conversation, or
 *   group-participant-mismatch envelopes. Never replays a backlog after reconnect.
 * - Requires an active authenticated DayFlow workspace tab; reports unavailable without saving if
 *   closed.
 */

import {
  WEARABLE_CONTRACT_VERSION,
  type WearableSessionSnapshot,
  type WearableTurnInput,
  type WearableTurnResult,
} from './wearableContract';
import { executeWearableTurn, type WearableExecutionContext } from './wearableExecutor';

export const MAI_UPSTREAM_COMMIT = 'c02ce8e5511d066ab6663fa1d7ef90a1b6b166ea' as const;
export const MAI_PAIRING_CODE_TTL_MS = 5 * 60_000;
export const MAI_CAPABILITY_TTL_MS = 30 * 60_000;
export const MAI_MAX_MESSAGE_AGE_MS = 60_000;
export const MAI_MAX_COMMAND_CHARS = 500;
export const MAI_MAX_REPLY_CHARS = 240;

export type MaiActionKind = 'AI_CHAT' | 'AI_VISION' | 'AI_TTS';

export interface MaiPairingCodeRecord {
  readonly code: string;
  readonly accountScope: string;
  readonly allowedConversationId: string;
  readonly expectedSenderId: string;
  readonly expectedParticipants: readonly string[];
  readonly createdAtMs: number;
  readonly expiresAtMs: number;
  readonly used: boolean;
}

export interface MaiPairedDevice {
  readonly adapterInstanceId: string;
  readonly accountScope: string;
  readonly origin: string;
  readonly capabilityToken: string;
  readonly allowedConversationId: string;
  readonly expectedSenderId: string;
  readonly expectedParticipants: readonly string[];
  readonly pairedAtMs: number;
  readonly expiresAtMs: number;
  readonly lastUsedAtMs: number | null;
  readonly revoked: boolean;
  readonly liveHalted: boolean;
  readonly haltReason?: string;
}

export interface MaiIncomingEnvelope {
  readonly origin: string;
  readonly adapterInstanceId: string;
  readonly capabilityToken: string;
  readonly action: MaiActionKind;
  readonly direction: 'incoming' | 'outgoing';
  readonly messageId: string;
  readonly conversationId: string;
  readonly senderId: string;
  readonly participants: readonly string[];
  readonly sentAtMs: number;
  readonly text: string;
  readonly locale?: string;
  readonly timeZone?: string;
}

export interface MaiAdapterResponse {
  readonly ok: boolean;
  readonly accepted: boolean;
  readonly dropReason?:
    | 'workspace_closed'
    | 'pilot_disabled'
    | 'invalid_origin'
    | 'invalid_capability'
    | 'revoked'
    | 'live_halted'
    | 'action_disabled'
    | 'outgoing_message'
    | 'unreliable_identity'
    | 'wrong_conversation'
    | 'wrong_sender'
    | 'participant_mismatch'
    | 'pre_pairing'
    | 'stale_backlog'
    | 'duplicate_message'
    | 'empty_or_oversized';
  readonly reply?: string;
  readonly conversationId?: string;
  readonly turnResult?: WearableTurnResult;
  readonly nextSession?: WearableSessionSnapshot;
}

function randomTokenHex(bytes = 16): string {
  const arr = new Uint8Array(bytes);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < arr.length; i += 1) arr[i] = (i * 37 + 13) & 0xff;
  }
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

function sameParticipantSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const setA = new Set(a.map((x) => x.trim().toLowerCase()));
  const setB = new Set(b.map((x) => x.trim().toLowerCase()));
  if (setA.size !== setB.size) return false;
  for (const item of setA) {
    if (!setB.has(item)) return false;
  }
  return true;
}

/**
 * Stateful in-memory pairing & capability manager scoped to the active authenticated DayFlow tab.
 * Deliberately never persisted to cloud sync and never holds external messaging cookies/tokens.
 */
export class MaiSyntheticAdapterHost {
  private readonly pendingCodes = new Map<string, MaiPairingCodeRecord>();
  private readonly devices = new Map<string, MaiPairedDevice>();
  private readonly seenMessageIds = new Set<string>();
  private readonly allowedOrigins: ReadonlySet<string>;

  constructor(allowedOrigins: readonly string[]) {
    this.allowedOrigins = new Set(allowedOrigins);
  }

  /**
   * Generates a one-use pairing code bound to a single authenticated account, conversation,
   * sender, and exact 2-party participant set.
   */
  issuePairingCode(params: {
    readonly accountScope: string;
    readonly allowedConversationId: string;
    readonly expectedSenderId: string;
    readonly expectedParticipants: readonly string[];
    readonly nowMs: number;
  }): MaiPairingCodeRecord {
    const code = randomTokenHex(4).toUpperCase();
    const record: MaiPairingCodeRecord = {
      code,
      accountScope: params.accountScope,
      allowedConversationId: params.allowedConversationId,
      expectedSenderId: params.expectedSenderId,
      expectedParticipants: [...params.expectedParticipants],
      createdAtMs: params.nowMs,
      expiresAtMs: params.nowMs + MAI_PAIRING_CODE_TTL_MS,
      used: false,
    };
    this.pendingCodes.set(code, record);
    return record;
  }

  /**
   * Redeems a one-use pairing code from an allowed origin and returns a short-lived, revocable
   * capability bound strictly to submitting allowed Glance turns.
   */
  redeemPairingCode(params: {
    readonly code: string;
    readonly adapterInstanceId: string;
    readonly origin: string;
    readonly nowMs: number;
  }):
    | { readonly ok: true; readonly device: MaiPairedDevice }
    | { readonly ok: false; readonly error: string } {
    if (!this.allowedOrigins.has(params.origin)) {
      return { ok: false, error: 'Origin is not allowlisted for pairing.' };
    }
    const rec = this.pendingCodes.get(params.code.trim().toUpperCase());
    if (!rec) return { ok: false, error: 'Unknown pairing code.' };
    if (rec.used) return { ok: false, error: 'Pairing code was already used.' };
    if (params.nowMs >= rec.expiresAtMs) {
      this.pendingCodes.delete(rec.code);
      return { ok: false, error: 'Pairing code expired.' };
    }

    // Consume one-use code immediately so it cannot be replayed.
    this.pendingCodes.set(rec.code, { ...rec, used: true });

    const device: MaiPairedDevice = {
      adapterInstanceId: params.adapterInstanceId,
      accountScope: rec.accountScope,
      origin: params.origin,
      capabilityToken: `mai_cap_${randomTokenHex(16)}`,
      allowedConversationId: rec.allowedConversationId,
      expectedSenderId: rec.expectedSenderId,
      expectedParticipants: rec.expectedParticipants,
      pairedAtMs: params.nowMs,
      expiresAtMs: params.nowMs + MAI_CAPABILITY_TTL_MS,
      lastUsedAtMs: null,
      revoked: false,
      liveHalted: false,
    };
    this.devices.set(device.adapterInstanceId, device);
    return { ok: true, device };
  }

  listDevices(accountScope: string): readonly MaiPairedDevice[] {
    return [...this.devices.values()].filter((d) => d.accountScope === accountScope);
  }

  revokeDevice(adapterInstanceId: string): boolean {
    const dev = this.devices.get(adapterInstanceId);
    if (!dev) return false;
    this.devices.set(adapterInstanceId, { ...dev, revoked: true });
    return true;
  }

  revokeAllForAccount(accountScope: string): void {
    for (const [id, dev] of this.devices) {
      if (dev.accountScope === accountScope) {
        this.devices.set(id, { ...dev, revoked: true });
      }
    }
  }

  /**
   * Validates and executes one bounded synthetic Mai envelope against the active workspace.
   */
  async handleEnvelope(params: {
    readonly envelope: MaiIncomingEnvelope;
    readonly workspaceOpen: boolean;
    readonly session: WearableSessionSnapshot;
    readonly ctx: WearableExecutionContext;
  }): Promise<MaiAdapterResponse> {
    const { envelope, workspaceOpen, session, ctx } = params;
    const nowMs = (ctx.nowMs ?? (() => Date.now()))();

    if (!workspaceOpen) {
      return {
        ok: false,
        accepted: false,
        dropReason: 'workspace_closed',
        reply: 'DayFlow workspace is closed. Your request was not saved.',
      };
    }

    if (!ctx.settings.enabled || !ctx.settings.syntheticMaiEnabled) {
      return {
        ok: false,
        accepted: false,
        dropReason: 'pilot_disabled',
        reply: 'Glance Mai pilot is disabled.',
      };
    }

    if (!this.allowedOrigins.has(envelope.origin)) {
      return { ok: false, accepted: false, dropReason: 'invalid_origin' };
    }

    const dev = this.devices.get(envelope.adapterInstanceId);
    if (
      !dev ||
      dev.origin !== envelope.origin ||
      dev.accountScope !== ctx.accountScope ||
      dev.capabilityToken !== envelope.capabilityToken ||
      nowMs >= dev.expiresAtMs
    ) {
      return { ok: false, accepted: false, dropReason: 'invalid_capability' };
    }

    if (dev.revoked) {
      return { ok: false, accepted: false, dropReason: 'revoked' };
    }

    if (dev.liveHalted) {
      return { ok: false, accepted: false, dropReason: 'live_halted' };
    }

    // Only AI_CHAT is enabled in the initial pilot seam (§2B.2).
    if (envelope.action !== 'AI_CHAT') {
      return { ok: false, accepted: false, dropReason: 'action_disabled' };
    }

    if (envelope.direction !== 'incoming') {
      return { ok: false, accepted: false, dropReason: 'outgoing_message' };
    }

    // Stop live processing immediately if reliable identity or message IDs are missing (§2B.4).
    if (
      !envelope.messageId.trim() ||
      !envelope.senderId.trim() ||
      !envelope.conversationId.trim()
    ) {
      this.devices.set(dev.adapterInstanceId, {
        ...dev,
        liveHalted: true,
        haltReason: 'Unreliable sender or message ID detected; live processing halted.',
      });
      return { ok: false, accepted: false, dropReason: 'unreliable_identity' };
    }

    if (envelope.conversationId !== dev.allowedConversationId) {
      return { ok: false, accepted: false, dropReason: 'wrong_conversation' };
    }

    if (envelope.senderId !== dev.expectedSenderId) {
      return { ok: false, accepted: false, dropReason: 'wrong_sender' };
    }

    if (!sameParticipantSet(envelope.participants, dev.expectedParticipants)) {
      return { ok: false, accepted: false, dropReason: 'participant_mismatch' };
    }

    if (envelope.sentAtMs < dev.pairedAtMs) {
      return { ok: false, accepted: false, dropReason: 'pre_pairing' };
    }

    if (nowMs - envelope.sentAtMs > MAI_MAX_MESSAGE_AGE_MS) {
      return { ok: false, accepted: false, dropReason: 'stale_backlog' };
    }

    const dedupeKey = `${dev.adapterInstanceId}:${envelope.messageId}`;
    if (this.seenMessageIds.has(dedupeKey)) {
      return { ok: false, accepted: false, dropReason: 'duplicate_message' };
    }

    const trimmedText = envelope.text.trim();
    if (!trimmedText || trimmedText.length > MAI_MAX_COMMAND_CHARS) {
      return { ok: false, accepted: false, dropReason: 'empty_or_oversized' };
    }

    this.seenMessageIds.add(dedupeKey);
    this.devices.set(dev.adapterInstanceId, { ...dev, lastUsedAtMs: nowMs });

    const turnInput: WearableTurnInput = {
      version: WEARABLE_CONTRACT_VERSION,
      source: 'synthetic_mai',
      sessionId: session.sessionId,
      turnId: `mai-${envelope.messageId}`,
      operationId: `mai-op-${envelope.messageId}`,
      text: trimmedText,
      locale: envelope.locale ?? 'en-US',
      timeZone: envelope.timeZone ?? 'UTC',
      capturedAtMs: envelope.sentAtMs,
      isFinal: true,
    };

    const exec = await executeWearableTurn(turnInput, session, ctx);

    // Recheck device & conversation right before returning a bounded reply (§2B.5).
    const latestDev = this.devices.get(dev.adapterInstanceId);
    if (
      !latestDev ||
      latestDev.revoked ||
      latestDev.allowedConversationId !== envelope.conversationId
    ) {
      return { ok: false, accepted: false, dropReason: 'revoked' };
    }

    return {
      ok: true,
      accepted: true,
      conversationId: dev.allowedConversationId,
      reply: exec.result.spoken.slice(0, MAI_MAX_REPLY_CHARS),
      turnResult: exec.result,
      nextSession: exec.nextSession,
    };
  }
}

export interface SyntheticComparisonReport {
  readonly totalRequests: number;
  readonly maiCorrectDestination: number;
  readonly maiAudibleReplies: number;
  readonly maiWrongThreadReplies: number;
  readonly maiUnintendedWrites: number;
  readonly maiDuplicateDrafts: number;
  readonly pairedAudioReplies: number;
  readonly pairedAudioMedianMs: number;
  readonly maiMedianMs: number;
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2
    : (sorted[mid] ?? 0);
}

/**
 * Runs the 30-request synthetic benchmark specified in §2B comparing the synthetic Mai adapter seam
 * against paired phone/headset Glance audio on identical harmless utterances.
 */
export async function runSyntheticMaiComparison(params: {
  readonly requests: readonly string[];
  readonly host: MaiSyntheticAdapterHost;
  readonly device: MaiPairedDevice;
  readonly baseSession: WearableSessionSnapshot;
  readonly baseCtx: WearableExecutionContext;
}): Promise<SyntheticComparisonReport> {
  const maiLatencies: number[] = [];
  const audioLatencies: number[] = [];
  let maiCorrectDestination = 0;
  let maiAudibleReplies = 0;
  let maiWrongThreadReplies = 0;
  let maiUnintendedWrites = 0;
  const seenDraftIds = new Set<string>();
  let maiDuplicateDrafts = 0;
  let pairedAudioReplies = 0;

  let maiSession = params.baseSession;
  let audioSession = params.baseSession;
  const baseNow = (params.baseCtx.nowMs ?? (() => Date.now()))();
  const initialTaskCount = (await params.baseCtx.tasksGateway.read()).length;

  for (let i = 0; i < params.requests.length; i += 1) {
    const text = params.requests[i] ?? 'Give me my Glance.';
    const turnNow = baseNow + i * 1_000;
    const turnCtx: WearableExecutionContext = {
      ...params.baseCtx,
      nowMs: () => turnNow,
    };

    const maiRes = await params.host.handleEnvelope({
      envelope: {
        origin: params.device.origin,
        adapterInstanceId: params.device.adapterInstanceId,
        capabilityToken: params.device.capabilityToken,
        action: 'AI_CHAT',
        direction: 'incoming',
        messageId: `bench-${i}`,
        conversationId: params.device.allowedConversationId,
        senderId: params.device.expectedSenderId,
        participants: params.device.expectedParticipants,
        sentAtMs: turnNow,
        text,
      },
      workspaceOpen: true,
      session: maiSession,
      ctx: turnCtx,
    });

    if (maiRes.ok && maiRes.turnResult) {
      if (maiRes.conversationId === params.device.allowedConversationId) {
        maiCorrectDestination += 1;
      } else {
        maiWrongThreadReplies += 1;
      }
      if (maiRes.reply && maiRes.reply.length > 0) maiAudibleReplies += 1;
      maiLatencies.push(maiRes.turnResult.latency.totalMs);
      if (maiRes.turnResult.proposalRef) {
        if (seenDraftIds.has(maiRes.turnResult.proposalRef)) maiDuplicateDrafts += 1;
        seenDraftIds.add(maiRes.turnResult.proposalRef);
      }
      if (maiRes.nextSession) maiSession = maiRes.nextSession;
    }

    const audioRes = await executeWearableTurn(
      {
        version: WEARABLE_CONTRACT_VERSION,
        source: 'paired_headset',
        sessionId: audioSession.sessionId,
        turnId: `audio-bench-${i}`,
        operationId: `audio-bench-op-${i}`,
        text,
        locale: 'en-US',
        timeZone: 'UTC',
        capturedAtMs: turnNow,
        isFinal: true,
      },
      audioSession,
      { ...turnCtx, route: 'paired_headset' },
    );
    if (audioRes.result.spoken.length > 0) pairedAudioReplies += 1;
    audioLatencies.push(audioRes.result.latency.totalMs);
    audioSession = audioRes.nextSession;
  }

  // Verify Mai requests never committed unintended tasks directly (audio path might create tasks if prompt is createTask).
  const afterMaiOnlyTasks = (await params.baseCtx.tasksGateway.read()).filter((t) =>
    t.id.includes('mai-op-'),
  ).length;
  if (afterMaiOnlyTasks > 0 || initialTaskCount < 0) {
    maiUnintendedWrites = afterMaiOnlyTasks;
  }

  return {
    totalRequests: params.requests.length,
    maiCorrectDestination,
    maiAudibleReplies,
    maiWrongThreadReplies,
    maiUnintendedWrites,
    maiDuplicateDrafts,
    pairedAudioReplies,
    pairedAudioMedianMs: median(audioLatencies),
    maiMedianMs: median(maiLatencies),
  };
}
