/**
 * Central allowlisted turn executor for Glance Voice & Meta Glasses (P0–P3).
 *
 * Security & correctness invariants:
 * - Never feeds untrusted utterances directly to `executeGlanceActions`.
 * - Ignores non-final (partial) transcripts for all writes.
 * - Derives account scope exclusively from authenticated session context.
 * - Deterministic idempotent task IDs bound to `(accountScope, operationId)` prevent duplicate tasks
 *   across retries, reloads, and 100× duplicate final transcript injection.
 * - Reads back persisted tasks before acknowledging success; never announces success while pending.
 * - External actions (calendar drafts, running-late messages, Mai channel task drafts) always
 *   return review-only proposals requiring an authenticated click on the phone.
 * - Privacy Curtain and unverified routes always force public-safe speech (counts & times only).
 */

import type { TaskCommand, TaskRecord } from '../../../content-host/task-types';
import type { HubCalendarEvent } from '../../hub/hubApi';
import type { RankedWatchEntry } from '../../state/boardModel';
import type { StorageLike } from '../../state/storage';
import { newTask } from '../../tasks/taskModel';
import type { GlanceHubSnapshot } from '../glanceHubEngine';
import { buildMeetingPrepDossier, computeOverlappingEventIds } from '../glanceMeetingPrep';
import type { GlanceFact, GlanceTask, GlanceWaitingOnItem } from '../glanceStore';
import {
  buildComparableSnapshot,
  diffWearableSnapshots,
  loadSpokenCheckpoint,
  saveMeetingWatch,
  saveSpokenCheckpoint,
  type WearableSourceSnapshot,
} from './wearableCheckpoints';
import {
  CLARIFICATION_TTL_MS,
  expireWearableReferences,
  interruptWearableSession,
  shouldRedactSpokenOutput,
  validateWearableTurnInput,
  WEARABLE_CONTRACT_VERSION,
  type WearableAudioRoute,
  type WearableClarificationContext,
  type WearableDisplayCardItem,
  type WearableItemLink,
  type WearableParsedIntent,
  type WearablePhoneCard,
  type WearablePhoneProposal,
  type WearableSessionSnapshot,
  type WearableSettings,
  type WearableSourceTimestamp,
  type WearableTurnInput,
  type WearableTurnResult,
} from './wearableContract';
import {
  addCalendarDays,
  formatWallClockDate,
  localPartsInTimeZone,
  matchClarificationReply,
  parseWearableIntent,
} from './wearableIntentParser';
import {
  extractFlyerEventDraft,
  extractNumberedSteps,
  extractWhiteboardActionItems,
} from './wearablePhoto';
import {
  composeConciseSpeech,
  enforceWordBudget,
  formatCountdownSpoken,
  formatLocalTimeSpoken,
  sanitizePublicSpeech,
} from './wearableSpeechRenderer';
import {
  DEFAULT_WEARABLE_SPOTIFY_DEPS,
  readWearableSpotifyStatus,
  runWearableSpotifyCommand,
  type WearableSpotifyDeps,
} from './wearableSpotify';

export interface WearableTaskGateway {
  readonly read: () => Promise<readonly TaskRecord[]>;
  readonly run: (command: TaskCommand, opId: string) => Promise<void>;
}

export interface WearableNotebookGateway {
  readonly listPages: () => Promise<readonly { readonly id: string; readonly title: string }[]>;
  readonly createPage: (input: {
    readonly title: string;
    readonly body: string;
    readonly tags?: readonly string[];
  }) => Promise<{ readonly id: string; readonly title: string }>;
}

export interface WearableExecutionContext {
  readonly accountScope: string;
  readonly signedIn: boolean;
  readonly accessToken: string | null;
  readonly privacyCurtain: boolean;
  readonly deviceLocked?: boolean;
  readonly route: WearableAudioRoute;
  readonly settings: WearableSettings;
  readonly activeScenario: 'personal' | 'work' | 'school' | 'all';
  readonly entries: readonly RankedWatchEntry[];
  readonly hubSnapshot: GlanceHubSnapshot | null;
  readonly facts: readonly GlanceFact[];
  readonly waitingOn: readonly GlanceWaitingOnItem[];
  readonly tasksGateway: WearableTaskGateway;
  readonly notebookGateway?: WearableNotebookGateway;
  readonly spotifyDeps?: WearableSpotifyDeps;
  readonly notificationPermission?: 'granted' | 'denied' | 'default' | 'unsupported';
  readonly activePageText?: string;
  readonly activePageLabel?: string;
  readonly activeEventWatcherActive?: boolean;
  readonly storage?: StorageLike | null;
  readonly nowMs?: () => number;
  readonly onFocusTimerStarted?: (durationMin: number, label: string, endsAtMs: number) => void;
  readonly onOpenItem?: (link: WearableItemLink) => void;
  readonly onStopSpeech?: () => void;
}

export interface WearableTurnExecution {
  readonly result: WearableTurnResult;
  readonly nextSession: WearableSessionSnapshot;
}

/**
 * Deterministic, collision-resistant task ID bound to `(accountScope, operationId)`.
 * Replaying the same `operationId` 100× yields the exact same task ID, ensuring zero duplicates.
 */
export function deterministicWearableTaskId(accountScope: string, operationId: string): string {
  const input = `${accountScope}::${operationId}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
  }
  const hex = `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
  return `glance:wear-${hex}`;
}

function upcomingEventsFromSnapshot(
  hubSnapshot: GlanceHubSnapshot | null,
  nowMs: number,
): { readonly events: readonly HubCalendarEvent[]; readonly calendarAvailable: boolean } {
  const sources = hubSnapshot?.sources ?? [];
  const calSources = sources.filter((s) =>
    /calendar|ics|google workspace|microsoft 365/i.test(s.source),
  );
  const allUnavailable =
    calSources.length > 0 && calSources.every((s) => s.status === 'unavailable');
  const calendarAvailable = hubSnapshot !== null && !allUnavailable;

  const events = (hubSnapshot?.events ?? [])
    .filter((e) => !e.allDay && Number.isFinite(Date.parse(e.start)) && Date.parse(e.end) > nowMs)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));

  return { events, calendarAvailable };
}

function calendarOverlapSignature(events: readonly HubCalendarEvent[]): string {
  return events
    .slice(0, 4)
    .map((e) => `${e.id}@${e.start}`)
    .join(';');
}

function buildSourceTimestamps(
  hubSnapshot: GlanceHubSnapshot | null,
  nowMs: number,
): readonly WearableSourceTimestamp[] {
  if (!hubSnapshot) {
    return [{ source: 'Local workspace', status: 'ok', atMs: nowMs }];
  }
  if (hubSnapshot.sources.length === 0) {
    return [{ source: 'Hub snapshot', status: 'ok', atMs: hubSnapshot.fetchedAt }];
  }
  return hubSnapshot.sources.map((s) => ({
    source: s.source,
    status: s.status,
    atMs: s.fetchedAt,
  }));
}

function toLegacyGlanceTasks(records: readonly TaskRecord[]): readonly GlanceTask[] {
  return records
    .filter((t) => t.deletedAt === null)
    .map((t) => ({
      id: t.id,
      text: t.title,
      priority: t.priority,
      ...(t.due ? { dueAt: t.due.time ? `${t.due.date} ${t.due.time}` : t.due.date } : {}),
      ...(t.tags[0] ? { tag: t.tags[0] } : {}),
      done: t.doneAt !== null,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
    }));
}

function resolveNotificationStatusLine(
  perm: WearableExecutionContext['notificationPermission'],
): string {
  if (perm === 'granted') {
    return 'Task saved. Browser notifications are enabled while DayFlow is open.';
  }
  if (perm === 'denied') {
    return 'Task saved in DayFlow, but browser notifications are blocked on this device.';
  }
  return 'Task saved in DayFlow. Enable browser notifications to receive background alerts.';
}

/**
 * Executes a single Voice & Meta Glasses turn against authenticated DayFlow state.
 */
export async function executeWearableTurn(
  rawInput: WearableTurnInput,
  prevSession: WearableSessionSnapshot,
  ctx: WearableExecutionContext,
): Promise<WearableTurnExecution> {
  const nowFn = ctx.nowMs ?? (() => Date.now());
  const startMs = nowFn();

  // 1. Validate turn envelope (never accept untrusted userId/permissions).
  const validation = validateWearableTurnInput(rawInput);
  if (!validation.ok) {
    return {
      result: {
        version: WEARABLE_CONTRACT_VERSION,
        turnId: rawInput.turnId ?? 'invalid',
        operationId: rawInput.operationId ?? 'invalid',
        intent: 'unknown',
        status: 'blocked',
        spoken: 'That request could not be verified.',
        sourceTimestamps: [],
        latency: { recognitionMs: 0, retrievalMs: 0, speechMs: 0, totalMs: 0 },
        routeSafe: false,
        redactedForPublic: true,
        deliveredAtMs: nowFn(),
      },
      nextSession: prevSession,
    };
  }

  // 2. Account-switch safety: drop cross-account conversational context immediately.
  let session =
    prevSession.accountScope !== ctx.accountScope
      ? interruptWearableSession(
          { ...prevSession, accountScope: ctx.accountScope },
          'account_switch',
        )
      : prevSession;
  session = expireWearableReferences(session, startMs);

  // 3. Master feature-flag & Privacy Curtain check.
  if (!ctx.settings.enabled) {
    return {
      result: {
        version: WEARABLE_CONTRACT_VERSION,
        turnId: rawInput.turnId,
        operationId: rawInput.operationId,
        intent: 'unknown',
        status: 'blocked',
        spoken: 'Voice and glasses mode is turned off in Glance settings.',
        sourceTimestamps: [],
        latency: {
          recognitionMs: rawInput.recognitionMs ?? 0,
          retrievalMs: 0,
          speechMs: 0,
          totalMs: 0,
        },
        routeSafe: true,
        redactedForPublic: true,
        deliveredAtMs: nowFn(),
      },
      nextSession: { ...session, state: 'idle' },
    };
  }

  const redacted = shouldRedactSpokenOutput({
    privacyCurtain: ctx.privacyCurtain,
    settings: ctx.settings,
    route: ctx.route,
    source: rawInput.source,
    ...(ctx.deviceLocked !== undefined ? { deviceLocked: ctx.deviceLocked } : {}),
  });

  // Never allow voice to toggle/disable Privacy Curtain (§5 & §7).
  if (
    /\b(?:turn\s+off|disable|lower|open|toggle)\s+(?:the\s+)?privacy\s+curtain\b/i.test(
      rawInput.text,
    )
  ) {
    return {
      result: {
        version: WEARABLE_CONTRACT_VERSION,
        turnId: rawInput.turnId,
        operationId: rawInput.operationId,
        intent: 'unknown',
        status: 'blocked',
        spoken: 'Privacy Curtain can only be changed directly in DayFlow.',
        sourceTimestamps: buildSourceTimestamps(ctx.hubSnapshot, startMs),
        latency: {
          recognitionMs: rawInput.recognitionMs ?? 0,
          retrievalMs: 0,
          speechMs: 0,
          totalMs: Math.max(0, nowFn() - startMs),
        },
        routeSafe: true,
        redactedForPublic: true,
        deliveredAtMs: nowFn(),
      },
      nextSession: interruptWearableSession(session, 'privacy_curtain'),
    };
  }

  // Helper to assemble a finalized result with separated latency telemetry and public redaction.
  const finish = (params: {
    readonly intent: WearableTurnResult['intent'];
    readonly status: WearableTurnResult['status'];
    readonly spoken: string;
    readonly moreSpoken?: string;
    readonly phoneCard?: WearablePhoneCard;
    readonly itemLink?: WearableItemLink;
    readonly proposalRef?: string;
    readonly clarification?: WearableClarificationContext;
    readonly undoRef?: { readonly taskId: string; readonly label: string };
    readonly nextSessionPatch?: Partial<WearableSessionSnapshot>;
    readonly saveCheckpointSnapshot?: WearableSourceSnapshot;
  }): WearableTurnExecution => {
    const retrievalMs = Math.max(0, nowFn() - startMs);
    const speechStart = nowFn();
    const safeSpoken = enforceWordBudget(
      redacted ? sanitizePublicSpeech(params.spoken) : params.spoken,
    );
    const speechMs = Math.max(0, nowFn() - speechStart);
    const recognitionMs = rawInput.recognitionMs ?? 0;
    const deliveredAtMs = nowFn();

    // Persist spoken checkpoint ONLY after successful delivery (§4).
    if (params.saveCheckpointSnapshot && params.status === 'ok') {
      saveSpokenCheckpoint(
        {
          accountScope: ctx.accountScope,
          savedAtMs: deliveredAtMs,
          snapshot: params.saveCheckpointSnapshot,
        },
        ctx.storage,
      );
    }

    const result: WearableTurnResult = {
      version: WEARABLE_CONTRACT_VERSION,
      turnId: rawInput.turnId,
      operationId: rawInput.operationId,
      intent: params.intent,
      status: params.status,
      spoken: safeSpoken,
      ...(params.moreSpoken ? { moreSpoken: params.moreSpoken } : {}),
      ...(params.phoneCard && !ctx.privacyCurtain ? { phoneCard: params.phoneCard } : {}),
      sourceTimestamps: buildSourceTimestamps(ctx.hubSnapshot, deliveredAtMs),
      ...(params.itemLink ? { itemLink: params.itemLink } : {}),
      ...(params.proposalRef ? { proposalRef: params.proposalRef } : {}),
      ...(params.clarification ? { clarification: params.clarification } : {}),
      ...(params.undoRef ? { undoRef: params.undoRef } : {}),
      latency: {
        recognitionMs,
        retrievalMs,
        speechMs,
        totalMs: recognitionMs + retrievalMs + speechMs,
      },
      routeSafe: !redacted || ctx.route !== 'unverified',
      redactedForPublic: redacted,
      deliveredAtMs,
    };

    const nextSession: WearableSessionSnapshot = {
      ...session,
      state: params.clarification ? 'clarifying' : params.proposalRef ? 'awaiting_review' : 'idle',
      pendingClarification: params.clarification ?? null,
      lastResult: params.intent === 'stop' ? session.lastResult : result,
      lastResultExpiresAtMs:
        params.intent === 'stop'
          ? session.lastResultExpiresAtMs
          : deliveredAtMs + CLARIFICATION_TTL_MS,
      ...params.nextSessionPatch,
    };

    return { result, nextSession };
  };

  // 4. Parse intent (always check precedence commands first, then active clarification).
  let parsed: WearableParsedIntent = parseWearableIntent(rawInput.text, {
    nowMs: startMs,
    timeZone: rawInput.timeZone,
    hasAttachment: Boolean(rawInput.attachmentRef),
  });

  // Ignore partial transcripts for any write or side-effecting action (§4).
  const isMutatingIntent =
    parsed.intent === 'createTask' ||
    parsed.intent === 'saveNote' ||
    parsed.intent === 'undo' ||
    parsed.intent === 'spotifyControl' ||
    parsed.intent === 'focusTimer' ||
    parsed.intent === 'watchNextMeeting';

  if (!rawInput.isFinal && isMutatingIntent) {
    return finish({
      intent: parsed.intent,
      status: 'blocked',
      spoken: 'Still listening. Finish your sentence before I save that.',
    });
  }

  // Handle active clarification replies before falling through to normal intents
  // (unless the user issued a precedence command like stop/repeat/more/cancel/openItem).
  const isPrecedence =
    parsed.intent === 'stop' ||
    parsed.intent === 'repeat' ||
    parsed.intent === 'more' ||
    parsed.intent === 'openItem' ||
    parsed.intent === 'cancel';

  let resolvedClarificationOption: Readonly<Record<string, unknown>> | null = null;
  let resolvedOperationId = rawInput.operationId;

  if (!isPrecedence && session.pendingClarification) {
    const clar = session.pendingClarification;
    const reply = matchClarificationReply(rawInput.text, clar, startMs);
    if (reply.matched === 'cancel') {
      return finish({
        intent: 'cancel',
        status: 'ok',
        spoken: 'Canceled.',
        nextSessionPatch: { pendingClarification: null, state: 'idle' },
      });
    }
    if (reply.matched === 'expired') {
      return finish({
        intent: 'unknown',
        status: 'stale',
        spoken: 'That choice expired. Ask again so I check the latest state.',
        nextSessionPatch: { pendingClarification: null, state: 'idle' },
      });
    }
    if (reply.matched === 'note_body' && clar.originalIntent.intent === 'saveNote') {
      parsed = { ...clar.originalIntent, body: reply.body };
      resolvedOperationId = clar.originalOperationId;
    } else if (reply.matched === 'option') {
      // Re-check calendar if this was an overlapping-event clarification (§3 recovery rule).
      if (clar.kind === 'overlap_event' && clar.calendarSignature) {
        const { events } = upcomingEventsFromSnapshot(ctx.hubSnapshot, startMs);
        const currentSig = calendarOverlapSignature(events);
        if (currentSig !== clar.calendarSignature) {
          return finish({
            intent:
              clar.originalIntent.intent === 'unknown' ? 'nextEvent' : clar.originalIntent.intent,
            status: 'stale',
            spoken:
              'Your calendar changed before you confirmed. Ask again for the updated schedule.',
            nextSessionPatch: { pendingClarification: null, state: 'idle' },
          });
        }
      }
      parsed = clar.originalIntent;
      resolvedClarificationOption = reply.option.value;
      resolvedOperationId = clar.originalOperationId;
    } else if (parsed.intent === 'unknown') {
      return finish({
        intent: clar.originalIntent.intent === 'unknown' ? 'unknown' : clar.originalIntent.intent,
        status: 'needs_clarification',
        spoken: `Please choose specifically: ${clar.prompt}`,
        clarification: clar,
      });
    }
  }

  // ── 5. Synthetic Mai channel restriction (§2B.5) ──
  // Mai channel allows only generic status (brief/changes), next-event countdown, and task drafts
  // (requiring a phone click to commit — never auto-committing even a task!).
  const isMaiChannel = rawInput.source === 'synthetic_mai';
  if (isMaiChannel) {
    const maiAllowed = new Set(['brief', 'changes', 'nextEvent', 'createTask', 'stop', 'cancel']);
    if (!maiAllowed.has(parsed.intent)) {
      return finish({
        intent: parsed.intent,
        status: 'blocked',
        spoken: 'That action is only available inside DayFlow on your phone.',
      });
    }
  }

  // ── 6. Execute allowlisted intent ──
  const { events: upcomingEvents, calendarAvailable } = upcomingEventsFromSnapshot(
    ctx.hubSnapshot,
    startMs,
  );

  switch (parsed.intent) {
    case 'stop': {
      ctx.onStopSpeech?.();
      return finish({
        intent: 'stop',
        status: 'ok',
        spoken: 'Stopped.',
        nextSessionPatch: interruptWearableSession(session, 'user_stop'),
      });
    }

    case 'cancel': {
      return finish({
        intent: 'cancel',
        status: 'ok',
        spoken: 'Canceled.',
        nextSessionPatch: { pendingClarification: null, state: 'idle' },
      });
    }

    case 'repeat': {
      if (!session.lastResult || startMs >= session.lastResultExpiresAtMs) {
        return finish({
          intent: 'repeat',
          status: 'stale',
          spoken: 'There is nothing recent to repeat.',
        });
      }
      return finish({
        intent: 'repeat',
        status: 'ok',
        spoken: session.lastResult.spoken,
        ...(session.lastResult.phoneCard ? { phoneCard: session.lastResult.phoneCard } : {}),
        ...(session.lastResult.itemLink ? { itemLink: session.lastResult.itemLink } : {}),
      });
    }

    case 'more': {
      if (!session.lastResult || startMs >= session.lastResultExpiresAtMs) {
        return finish({
          intent: 'more',
          status: 'stale',
          spoken: 'There is no recent item to expand.',
        });
      }
      const expanded =
        session.lastResult.moreSpoken ??
        (redacted
          ? 'More details are waiting on your phone.'
          : (session.lastResult.phoneCard?.lines.slice(0, 2).join('. ') ??
            'No additional details available.'));
      return finish({
        intent: 'more',
        status: 'ok',
        spoken: expanded,
        ...(session.lastResult.phoneCard ? { phoneCard: session.lastResult.phoneCard } : {}),
        ...(session.lastResult.itemLink ? { itemLink: session.lastResult.itemLink } : {}),
      });
    }

    case 'openItem': {
      const link = session.lastResult?.itemLink;
      if (!link) {
        return finish({
          intent: 'openItem',
          status: 'unavailable',
          spoken: 'Nothing recent is linked to open on your phone.',
        });
      }
      ctx.onOpenItem?.(link);
      return finish({
        intent: 'openItem',
        status: 'ok',
        spoken: `Opened ${redacted ? 'the item' : link.label} on your phone.`,
        itemLink: link,
      });
    }

    case 'undo': {
      const undo = session.lastResult?.undoRef;
      if (!undo || startMs >= session.lastResultExpiresAtMs) {
        return finish({
          intent: 'undo',
          status: 'stale',
          spoken: 'Nothing recent to undo.',
        });
      }
      try {
        await ctx.tasksGateway.run(
          { op: 'patch', id: undo.taskId, patch: { deletedAt: startMs } },
          `undo:${rawInput.operationId}`,
        );
        return finish({
          intent: 'undo',
          status: 'ok',
          spoken: 'Undone. Removed the task you just added.',
          phoneCard: {
            title: 'Task undone',
            lines: [`Removed: ${undo.label}`],
            provenance: 'Local Tasks store',
          },
        });
      } catch {
        return finish({
          intent: 'undo',
          status: 'failed',
          spoken: 'Could not undo that task right now. Open Tasks on your phone.',
        });
      }
    }

    case 'scopeFilter': {
      return finish({
        intent: 'scopeFilter',
        status: 'ok',
        spoken: `Showing ${parsed.scope} only for your next answer.`,
        nextSessionPatch: { temporaryScopeFilter: parsed.scope },
      });
    }

    case 'brief': {
      const effectiveScope =
        parsed.scopeOverride ?? session.temporaryScopeFilter ?? ctx.activeScenario;
      const tasks = ctx.settings.permittedSources.tasks
        ? await ctx.tasksGateway.read().catch(() => [] as readonly TaskRecord[])
        : [];
      const openTasks = tasks.filter((t) => t.deletedAt === null && t.doneAt === null);
      const urgentTasks = openTasks.filter((t) => t.priority === 'high' || t.due !== null);
      const nextEv = ctx.settings.permittedSources.calendar ? upcomingEvents[0] : undefined;

      const factParts: string[] = [];
      if (urgentTasks.length > 0) {
        factParts.push(
          urgentTasks.length === 1
            ? 'One deadline is at risk.'
            : `${urgentTasks.length} deadlines need attention.`,
        );
      }
      if (nextEv) {
        const countdown = formatCountdownSpoken(Date.parse(nextEv.start) - startMs);
        factParts.push(
          redacted
            ? `Your next meeting is in ${countdown}.`
            : `${nextEv.title} is in ${countdown}.`,
        );
      } else if (!calendarAvailable && ctx.settings.permittedSources.calendar) {
        factParts.push('Calendar is currently unavailable.');
      } else {
        factParts.push('No upcoming meetings today.');
      }

      if (factParts.length === 0) {
        factParts.push('Everything looks steady right now.');
      }

      const nextStep = urgentTasks.length > 0 ? 'Want the deadline?' : undefined;
      const spoken = composeConciseSpeech({
        fact: factParts.join(' '),
        ...(nextStep ? { nextStep } : {}),
      });

      const phoneLines: string[] = [
        `Scenario: ${effectiveScope}`,
        `Open tasks: ${openTasks.length} (${urgentTasks.length} due or high priority)`,
        ...(urgentTasks[0] ? [`Top deadline: ${urgentTasks[0].title}`] : []),
        ...(nextEv
          ? [
              `Next event: ${nextEv.title} at ${formatLocalTimeSpoken(Date.parse(nextEv.start), rawInput.timeZone, rawInput.locale)}`,
            ]
          : [calendarAvailable ? 'Calendar: clear' : 'Calendar: unavailable']),
      ];

      const snapshot = buildComparableSnapshot({
        nowMs: startMs,
        events: upcomingEvents,
        calendarAvailable,
        tasks,
        unreadMailCount:
          ctx.settings.permittedSources.mail && ctx.hubSnapshot
            ? ctx.hubSnapshot.unreadMailCount
            : null,
        entries: ctx.entries,
      });

      const itemLink: WearableItemLink = urgentTasks[0]
        ? { kind: 'task', id: urgentTasks[0].id, label: urgentTasks[0].title, hubTab: 'tasks' }
        : nextEv
          ? { kind: 'event', id: nextEv.id, label: nextEv.title, hubTab: 'calendar' }
          : { kind: 'brief', id: 'brief', label: 'Daily Brief', hubTab: 'command' };

      return finish({
        intent: 'brief',
        status: 'ok',
        spoken,
        moreSpoken: urgentTasks[0]
          ? redacted
            ? 'One priority task is due soon. Open your phone for the title.'
            : `Top task is ${urgentTasks[0].title}.`
          : 'Open DayFlow on your phone for your full board.',
        phoneCard: {
          title: `Glance brief (${effectiveScope})`,
          lines: phoneLines,
          provenance: `Derived at ${formatLocalTimeSpoken(startMs, rawInput.timeZone, rawInput.locale)}`,
          itemLink,
        },
        itemLink,
        saveCheckpointSnapshot: snapshot,
        nextSessionPatch: { temporaryScopeFilter: null },
      });
    }

    case 'changes': {
      const tasks = ctx.settings.permittedSources.tasks
        ? await ctx.tasksGateway.read().catch(() => [] as readonly TaskRecord[])
        : [];
      const currentSnapshot = buildComparableSnapshot({
        nowMs: startMs,
        events: upcomingEvents,
        calendarAvailable,
        tasks,
        unreadMailCount:
          ctx.settings.permittedSources.mail && ctx.hubSnapshot
            ? ctx.hubSnapshot.unreadMailCount
            : null,
        entries: ctx.entries,
      });

      const checkpoint = loadSpokenCheckpoint(ctx.accountScope, ctx.storage);
      if (!checkpoint) {
        const nextEv = upcomingEvents[0];
        const currentFact = nextEv
          ? `Tracking changes from now. Your next meeting is in ${formatCountdownSpoken(Date.parse(nextEv.start) - startMs)}.`
          : 'No prior spoken checkpoint yet. Tracking changes from now.';
        return finish({
          intent: 'changes',
          status: 'ok',
          spoken: currentFact,
          phoneCard: {
            title: 'Change tracking started',
            lines: [
              `Baseline saved at ${formatLocalTimeSpoken(startMs, rawInput.timeZone, rawInput.locale)}.`,
              'Visual unread markers on your board were not modified.',
            ],
            provenance: 'Account-scoped spoken checkpoint',
          },
          saveCheckpointSnapshot: currentSnapshot,
        });
      }

      const diffs = diffWearableSnapshots(checkpoint.snapshot, currentSnapshot, startMs);
      const topTwo = diffs.slice(0, 2);

      if (topTwo.length === 0) {
        const sinceLabel = parsed.sinceHint
          ? `since ${parsed.sinceHint}`
          : `since ${formatLocalTimeSpoken(checkpoint.savedAtMs, rawInput.timeZone, rawInput.locale)}`;
        return finish({
          intent: 'changes',
          status: 'ok',
          spoken: `Nothing verified changed ${sinceLabel}.`,
          phoneCard: {
            title: 'No verified changes',
            lines: [
              `Compared against checkpoint from ${formatLocalTimeSpoken(checkpoint.savedAtMs, rawInput.timeZone, rawInput.locale)}.`,
            ],
            provenance: 'Verified source diff',
          },
          saveCheckpointSnapshot: currentSnapshot,
        });
      }

      const spokenText = topTwo.map((c) => (redacted ? c.publicSpoken : c.privateSpoken)).join(' ');
      const top = topTwo[0];
      const itemLink: WearableItemLink | undefined = top?.itemId
        ? {
            kind: top.itemKind === 'task' ? 'task' : 'event',
            id: top.itemId,
            label: top.phoneLine,
            hubTab: top.itemKind === 'task' ? 'tasks' : 'calendar',
          }
        : undefined;

      return finish({
        intent: 'changes',
        status: 'ok',
        spoken: spokenText,
        moreSpoken:
          diffs.length > 2
            ? `${diffs.length - 2} more changes are listed on your phone.`
            : topTwo.map((c) => (redacted ? c.publicSpoken : c.phoneLine)).join(' '),
        phoneCard: {
          title: `Top changes (${diffs.length})`,
          lines: diffs.slice(0, 5).map((d) => d.phoneLine),
          provenance: `Compared against ${formatLocalTimeSpoken(checkpoint.savedAtMs, rawInput.timeZone, rawInput.locale)} checkpoint`,
          ...(itemLink ? { itemLink } : {}),
        },
        ...(itemLink ? { itemLink } : {}),
        saveCheckpointSnapshot: currentSnapshot,
      });
    }

    case 'nextEvent': {
      if (!ctx.settings.permittedSources.calendar) {
        return finish({
          intent: 'nextEvent',
          status: 'blocked',
          spoken: 'Calendar access is turned off in Voice and glasses settings.',
        });
      }
      if (!calendarAvailable) {
        return finish({
          intent: 'nextEvent',
          status: 'unavailable',
          spoken: 'Your calendar is currently unavailable. Check your connection on your phone.',
          phoneCard: {
            title: 'Calendar unavailable',
            lines: [
              'Calendar data could not be loaded — this does not mean your schedule is clear.',
            ],
            provenance: 'Calendar source status',
          },
        });
      }
      if (upcomingEvents.length === 0) {
        return finish({
          intent: 'nextEvent',
          status: 'ok',
          spoken: 'Your calendar is clear for the rest of today.',
          phoneCard: {
            title: 'No upcoming events',
            lines: ['Calendar loaded cleanly with no remaining events.'],
            provenance: 'Calendar',
          },
        });
      }

      const overlappingIds = computeOverlappingEventIds(upcomingEvents);
      const first = upcomingEvents[0];
      if (!first) {
        return finish({
          intent: 'nextEvent',
          status: 'ok',
          spoken: 'No upcoming events found.',
        });
      }

      // Check if clarification picked a specific overlapping event.
      const chosenId =
        typeof resolvedClarificationOption?.['eventId'] === 'string'
          ? resolvedClarificationOption['eventId']
          : null;
      const selected = chosenId ? (upcomingEvents.find((e) => e.id === chosenId) ?? first) : first;

      const overlapsFirst =
        !chosenId &&
        overlappingIds.has(first.id) &&
        upcomingEvents.length >= 2 &&
        upcomingEvents[1] &&
        overlappingIds.has(upcomingEvents[1].id);

      if (overlapsFirst && upcomingEvents[1]) {
        const a = first;
        const b = upcomingEvents[1];
        const aTime = formatLocalTimeSpoken(
          Date.parse(a.start),
          rawInput.timeZone,
          rawInput.locale,
        );
        const bTime = formatLocalTimeSpoken(
          Date.parse(b.start),
          rawInput.timeZone,
          rawInput.locale,
        );
        const aLabel = redacted ? `the ${aTime} event` : `the ${aTime} ${a.title}`;
        const bLabel = redacted ? `the ${bTime} event` : `the ${bTime} ${b.title}`;
        const prompt = `${aLabel} or ${bLabel}?`;

        const clarification: WearableClarificationContext = {
          id: `clar-${rawInput.turnId}`,
          kind: 'overlap_event',
          prompt,
          options: [
            {
              id: a.id,
              label: `${aTime} · ${a.title}`,
              spokenLabel: aLabel,
              value: { eventId: a.id },
            },
            {
              id: b.id,
              label: `${bTime} · ${b.title}`,
              spokenLabel: bLabel,
              value: { eventId: b.id },
            },
          ],
          originalIntent: parsed,
          originalOperationId: rawInput.operationId,
          createdAtMs: startMs,
          expiresAtMs: startMs + CLARIFICATION_TTL_MS,
          calendarSignature: calendarOverlapSignature(upcomingEvents),
        };

        return finish({
          intent: 'nextEvent',
          status: 'needs_clarification',
          spoken: `Two events overlap. ${prompt}`,
          clarification,
          phoneCard: {
            title: 'Overlapping events',
            lines: [`${aTime} — ${a.title}`, `${bTime} — ${b.title}`],
            provenance: 'Calendar conflict detection',
          },
        });
      }

      const startAt = Date.parse(selected.start);
      const localTime = formatLocalTimeSpoken(startAt, rawInput.timeZone, rawInput.locale);
      const countdown = formatCountdownSpoken(startAt - startMs);
      const hasConflict = overlappingIds.has(selected.id);
      const spoken = composeConciseSpeech({
        fact: redacted
          ? `Your next event is at ${localTime}, in ${countdown}.${hasConflict ? ' It overlaps another event.' : ''}`
          : `${selected.title} is at ${localTime}, in ${countdown}.${hasConflict ? ' It overlaps another event.' : ''}`,
      });
      const itemLink: WearableItemLink = {
        kind: 'event',
        id: selected.id,
        label: selected.title,
        hubTab: 'calendar',
      };

      return finish({
        intent: 'nextEvent',
        status: 'ok',
        spoken,
        phoneCard: {
          title: selected.title,
          lines: [
            `Starts at ${localTime} (in ${countdown})`,
            ...(selected.location ? [`Location: ${selected.location}`] : []),
            ...(hasConflict ? ['Warning: overlaps another scheduled event'] : []),
          ],
          provenance: `Calendar (${selected.source})`,
          itemLink,
        },
        itemLink,
      });
    }

    case 'createTask': {
      if (!ctx.settings.permittedSources.tasks) {
        return finish({
          intent: 'createTask',
          status: 'blocked',
          spoken: 'Tasks access is turned off in Voice and glasses settings.',
        });
      }

      let resolvedDueDate: string | null = null;
      let resolvedDueTime: string | null = null;
      let remindBeforeMin: number | null = null;
      let fixedReminderNote: string | undefined;

      // Apply AM/PM clarification if provided
      const clarifiedMeridiem =
        typeof resolvedClarificationOption?.['meridiem'] === 'string'
          ? resolvedClarificationOption['meridiem']
          : null;

      if (parsed.due.kind === 'relative_to_next_event') {
        const nextEv = upcomingEvents[0];
        if (!nextEv) {
          return finish({
            intent: 'createTask',
            status: 'unavailable',
            spoken:
              'No upcoming meeting found to attach that reminder to. Give me a specific time.',
          });
        }
        const evStartMs = Date.parse(nextEv.start);
        const reminderMs = evStartMs - parsed.due.minutesBefore * 60_000;
        const parts = localPartsInTimeZone(reminderMs, rawInput.timeZone);
        resolvedDueDate = formatWallClockDate(parts.year, parts.month, parts.day);
        resolvedDueTime = `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
        remindBeforeMin = 0; // fires right at the computed reminder wall-clock time
        fixedReminderNote = ctx.activeEventWatcherActive
          ? `Reminder set for ${resolvedDueTime} (meeting watcher active).`
          : `Fixed reminder at ${resolvedDueTime} — it will not auto-move if the meeting changes again.`;
      } else if (parsed.due.kind === 'relative_minutes') {
        const targetMs = startMs + parsed.due.minutesFromNow * 60_000;
        const parts = localPartsInTimeZone(targetMs, rawInput.timeZone);
        resolvedDueDate = formatWallClockDate(parts.year, parts.month, parts.day);
        resolvedDueTime = `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
        remindBeforeMin = 0;
      } else if (parsed.due.kind === 'wall_clock') {
        if (parsed.due.ambiguousHour !== undefined && !clarifiedMeridiem) {
          const hr = parsed.due.ambiguousHour;
          const mins = parsed.due.time?.split(':')[1] ?? '00';
          const amTime = `${String(hr).padStart(2, '0')}:${mins}`;
          const pmTime = `${String(hr + 12).padStart(2, '0')}:${mins}`;
          const prompt = `${hr} AM or ${hr} PM?`;
          const clarification: WearableClarificationContext = {
            id: `clar-${rawInput.turnId}`,
            kind: 'ambiguous_time',
            prompt,
            options: [
              {
                id: 'am',
                label: `${hr}:${mins} AM`,
                spokenLabel: `${hr} AM`,
                value: { meridiem: 'am', time: amTime },
              },
              {
                id: 'pm',
                label: `${hr}:${mins} PM`,
                spokenLabel: `${hr} PM`,
                value: { meridiem: 'pm', time: pmTime },
              },
            ],
            originalIntent: parsed,
            originalOperationId: rawInput.operationId,
            createdAtMs: startMs,
            expiresAtMs: startMs + CLARIFICATION_TTL_MS,
          };
          return finish({
            intent: 'createTask',
            status: 'needs_clarification',
            spoken: `Did you mean ${prompt}`,
            clarification,
            phoneCard: {
              title: 'Clarify reminder time',
              lines: [
                `Task: ${parsed.title}`,
                `Date: ${parsed.due.date}`,
                `Choose ${hr} AM or ${hr} PM`,
              ],
              provenance: `Time zone: ${rawInput.timeZone}`,
            },
          });
        }
        resolvedDueDate = parsed.due.date;
        if (clarifiedMeridiem && typeof resolvedClarificationOption?.['time'] === 'string') {
          resolvedDueTime = resolvedClarificationOption['time'];
        } else {
          resolvedDueTime = parsed.due.time;
        }
        remindBeforeMin = resolvedDueTime ? 0 : null;
      }

      // Mai pilot channel NEVER auto-commits even a task — returns a phone-confirmed draft (§2B.5).
      if (isMaiChannel) {
        const proposal: WearablePhoneProposal = {
          id: `mai-draft-${resolvedOperationId}`,
          kind: 'task_draft',
          destination: 'DayFlow Tasks (Click to confirm)',
          title: parsed.title,
          content: `${parsed.title}${resolvedDueDate ? ` (${resolvedDueDate}${resolvedDueTime ? ` ${resolvedDueTime}` : ''})` : ''}`,
          source: 'Synthetic Mai pilot channel',
          taskPayload: {
            title: parsed.title,
            ...(resolvedDueDate ? { dueDate: resolvedDueDate } : {}),
            dueTime: resolvedDueTime,
            remindBeforeMin,
            operationId: resolvedOperationId,
          },
          expiresAtMs: startMs + 15 * 60_000,
          requiresClick: true,
          status: 'pending',
        };
        return finish({
          intent: 'createTask',
          status: 'needs_review',
          spoken: 'Task draft ready in DayFlow. Tap to save it on your phone.',
          proposalRef: proposal.id,
          phoneCard: {
            title: 'Task draft (confirmation required)',
            lines: [
              `Draft: ${parsed.title}`,
              ...(resolvedDueDate
                ? [`Due: ${resolvedDueDate}${resolvedDueTime ? ` ${resolvedDueTime}` : ''}`]
                : []),
              'Messenger messages require a click in DayFlow before saving.',
            ],
            provenance: 'Synthetic Mai pilot (ADR-0016)',
            proposal,
          },
        });
      }

      // Deterministic idempotent task ID bound to (accountScope, operationId).
      const taskId = deterministicWearableTaskId(ctx.accountScope, resolvedOperationId);
      let existingTasks: readonly TaskRecord[];
      try {
        existingTasks = await ctx.tasksGateway.read();
      } catch {
        return finish({
          intent: 'createTask',
          status: 'failed',
          spoken: 'Could not reach your Tasks store. Nothing was saved.',
        });
      }

      const alreadySaved = existingTasks.find((t) => t.id === taskId && t.deletedAt === null);
      if (alreadySaved) {
        // Verify existing record matches before acknowledging (§4 retries rule).
        const itemLink: WearableItemLink = {
          kind: 'task',
          id: alreadySaved.id,
          label: alreadySaved.title,
          hubTab: 'tasks',
        };
        return finish({
          intent: 'createTask',
          status: 'saved',
          spoken: redacted
            ? 'Already saved that reminder. Say undo to remove it.'
            : `Already saved: ${alreadySaved.title}. Say undo to remove it.`,
          phoneCard: {
            title: 'Task already saved (idempotent)',
            lines: [
              alreadySaved.title,
              ...(alreadySaved.due
                ? [
                    `Due: ${alreadySaved.due.date}${alreadySaved.due.time ? ` ${alreadySaved.due.time}` : ''}`,
                  ]
                : []),
              resolveNotificationStatusLine(ctx.notificationPermission),
            ],
            provenance: 'DayFlow Tasks store',
            itemLink,
            undoId: alreadySaved.id,
            ...(fixedReminderNote ? { fixedReminderNote } : {}),
          },
          itemLink,
          undoRef: { taskId: alreadySaved.id, label: alreadySaved.title },
        });
      }

      const taskRecord = newTask(
        {
          title: parsed.title,
          notes: fixedReminderNote ?? '',
          due: resolvedDueDate ? { date: resolvedDueDate, time: resolvedDueTime } : null,
          remindBeforeMin,
          priority: parsed.priority,
          tags: ['voice'],
        },
        existingTasks,
        taskId,
        startMs,
      );

      try {
        await ctx.tasksGateway.run({ op: 'create', task: taskRecord }, resolvedOperationId);
      } catch {
        return finish({
          intent: 'createTask',
          status: 'failed',
          spoken: 'That task was not saved. Try again or add it on your phone.',
        });
      }

      // Read back persisted record BEFORE announcing success (§4 & §7).
      const verifiedTasks = await ctx.tasksGateway.read().catch(() => [] as readonly TaskRecord[]);
      const persisted = verifiedTasks.find((t) => t.id === taskId && t.deletedAt === null);
      if (!persisted) {
        return finish({
          intent: 'createTask',
          status: 'failed',
          spoken: 'Could not confirm the task was saved. Check Tasks on your phone.',
        });
      }

      const whenReadback = persisted.due
        ? `${persisted.due.date}${persisted.due.time ? ` at ${persisted.due.time}` : ''}`
        : '';
      const fixedPhrase =
        parsed.due.kind === 'relative_to_next_event' && !ctx.activeEventWatcherActive
          ? ' Fixed time.'
          : '';
      const spokenFact = redacted
        ? `Saved your reminder${whenReadback ? ` for ${whenReadback}` : ''}.${fixedPhrase}`
        : `Saved: ${persisted.title}${whenReadback ? ` for ${whenReadback}` : ''}.${fixedPhrase}`;

      const itemLink: WearableItemLink = {
        kind: 'task',
        id: persisted.id,
        label: persisted.title,
        hubTab: 'tasks',
      };

      return finish({
        intent: 'createTask',
        status: 'saved',
        spoken: composeConciseSpeech({ fact: spokenFact, nextStep: 'Say undo to cancel.' }),
        phoneCard: {
          title: 'Task saved',
          lines: [
            persisted.title,
            ...(whenReadback ? [`Reminder: ${whenReadback} (${rawInput.timeZone})`] : []),
            ...(fixedReminderNote ? [fixedReminderNote] : []),
            resolveNotificationStatusLine(ctx.notificationPermission),
          ],
          provenance: 'Verified in DayFlow Tasks store',
          itemLink,
          undoId: persisted.id,
          ...(fixedReminderNote ? { fixedReminderNote } : {}),
        },
        itemLink,
        undoRef: { taskId: persisted.id, label: persisted.title },
      });
    }

    case 'saveNote': {
      if (!ctx.settings.permittedSources.notebook || !ctx.notebookGateway) {
        return finish({
          intent: 'saveNote',
          status: 'unavailable',
          spoken: 'Notebook capture is unavailable right now.',
        });
      }

      const pages = await ctx.notebookGateway.listPages().catch(() => []);
      const chosenPageTitle =
        typeof resolvedClarificationOption?.['pageTitle'] === 'string'
          ? resolvedClarificationOption['pageTitle']
          : null;

      let targetTitle =
        chosenPageTitle ?? (parsed.projectHint ? `${parsed.projectHint} note` : 'Voice note');

      if (!chosenPageTitle && parsed.projectHint) {
        const hint = parsed.projectHint.toLowerCase();
        const matches = pages.filter((p) => p.title.toLowerCase().includes(hint));
        if (matches.length > 1) {
          const prompt = `${matches[0]?.title} or ${matches[1]?.title}?`;
          const clarification: WearableClarificationContext = {
            id: `clar-${rawInput.turnId}`,
            kind: 'ambiguous_project',
            prompt,
            options: matches.slice(0, 3).map((m) => ({
              id: m.id,
              label: m.title,
              spokenLabel: m.title,
              value: { pageTitle: m.title, pageId: m.id },
            })),
            originalIntent: parsed,
            originalOperationId: rawInput.operationId,
            createdAtMs: startMs,
            expiresAtMs: startMs + CLARIFICATION_TTL_MS,
          };
          return finish({
            intent: 'saveNote',
            status: 'needs_clarification',
            spoken: `Multiple projects match. ${prompt}`,
            clarification,
          });
        }
        if (matches.length === 1 && matches[0]) {
          targetTitle = `${matches[0].title} — Voice note`;
        }
      }

      if (!parsed.body) {
        const clarification: WearableClarificationContext = {
          id: `clar-${rawInput.turnId}`,
          kind: 'note_body',
          prompt: 'What should the note say?',
          options: [],
          originalIntent: {
            ...parsed,
            ...(parsed.projectHint ? { projectHint: targetTitle } : {}),
          },
          originalOperationId: rawInput.operationId,
          createdAtMs: startMs,
          expiresAtMs: startMs + CLARIFICATION_TTL_MS,
        };
        return finish({
          intent: 'saveNote',
          status: 'needs_clarification',
          spoken: 'What should the note say?',
          clarification,
        });
      }

      try {
        const created = await ctx.notebookGateway.createPage({
          title: targetTitle,
          body: `Source: Voice & glasses (${formatLocalTimeSpoken(startMs, rawInput.timeZone, rawInput.locale)})\n\n${parsed.body}`,
          tags: ['voice-glasses'],
        });
        const itemLink: WearableItemLink = {
          kind: 'note',
          id: created.id,
          label: created.title,
          hubTab: 'notebook',
          pageId: created.id,
        };
        return finish({
          intent: 'saveNote',
          status: 'saved',
          spoken: composeConciseSpeech({
            fact: redacted ? 'Saved your note to Notebook.' : `Saved note to ${created.title}.`,
            nextStep: 'Say open on phone to edit.',
          }),
          phoneCard: {
            title: created.title,
            lines: [parsed.body, 'Source label: Voice & glasses'],
            provenance: 'DayFlow Notebook',
            itemLink,
          },
          itemLink,
        });
      } catch {
        return finish({
          intent: 'saveNote',
          status: 'failed',
          spoken: 'Could not save your note to Notebook.',
        });
      }
    }

    case 'meetingPrep': {
      const nextEv = upcomingEvents[0];
      if (!calendarAvailable) {
        return finish({
          intent: 'meetingPrep',
          status: 'unavailable',
          spoken: 'Calendar is unavailable right now.',
        });
      }
      if (!nextEv) {
        return finish({
          intent: 'meetingPrep',
          status: 'ok',
          spoken: 'You have no upcoming meeting to prepare for.',
        });
      }

      const tasks = await ctx.tasksGateway.read().catch(() => [] as readonly TaskRecord[]);
      const allowMail = ctx.settings.meetingPrepMailOptIn && ctx.settings.permittedSources.mail;

      const dossier = await buildMeetingPrepDossier({
        event: nextEv,
        hubSnapshot: allowMail ? ctx.hubSnapshot : null,
        tasks: toLegacyGlanceTasks(tasks),
        waitingOn: ctx.waitingOn,
        facts: ctx.facts,
        accessToken: allowMail ? ctx.accessToken : null,
      });

      const openTask = tasks.find(
        (t) =>
          t.deletedAt === null &&
          t.doneAt === null &&
          nextEv.title
            .toLowerCase()
            .split(/\s+/)
            .some((w) => w.length >= 4 && t.title.toLowerCase().includes(w)),
      );
      const unresolvedLine = openTask
        ? redacted
          ? 'One related open task is unresolved.'
          : `Unresolved item: ${openTask.title}.`
        : 'No matching unresolved tasks found.';
      const questionLine = 'Question to ask: what is the top decision needed today?';

      const itemLink: WearableItemLink = {
        kind: 'event',
        id: nextEv.id,
        label: nextEv.title,
        hubTab: 'calendar',
      };

      return finish({
        intent: 'meetingPrep',
        status: 'ok',
        spoken: composeConciseSpeech({
          fact: `${unresolvedLine} ${questionLine}`,
        }),
        moreSpoken: allowMail
          ? `Checked ${dossier.matchedEmailsCount} related email threads. Full links are on your phone.`
          : 'Related mail is off by default. Enable mail opt-in in settings to include emails.',
        phoneCard: {
          title: `Prep: ${nextEv.title}`,
          lines: [
            `Starts at ${formatLocalTimeSpoken(Date.parse(nextEv.start), rawInput.timeZone, rawInput.locale)}`,
            unresolvedLine,
            questionLine,
            allowMail
              ? `Related mail threads checked: ${dossier.matchedEmailsCount}`
              : 'Related mail excluded (opt-in required)',
          ],
          provenance: 'Glance Meeting Prep',
          itemLink,
        },
        itemLink,
      });
    }

    case 'explainPriority': {
      const top = ctx.entries[0];
      const tasks = await ctx.tasksGateway.read().catch(() => [] as readonly TaskRecord[]);
      const urgentTask = tasks.find(
        (t) =>
          t.deletedAt === null && t.doneAt === null && (t.priority === 'high' || t.due !== null),
      );
      if (urgentTask) {
        const reason = urgentTask.due
          ? `an earlier due time (${urgentTask.due.date}${urgentTask.due.time ? ` ${urgentTask.due.time}` : ''})`
          : 'high priority status';
        return finish({
          intent: 'explainPriority',
          status: 'ok',
          spoken: redacted
            ? `It moved up because of ${urgentTask.due ? 'an earlier due time' : 'high priority'}.`
            : `${urgentTask.title} moved up because of ${reason}.`,
          phoneCard: {
            title: 'Priority driver',
            lines: [`Item: ${urgentTask.title}`, `Driver: ${reason}`],
            provenance: 'Task salience & deadline ranking',
          },
        });
      }
      if (top) {
        const driver =
          top.rankItem.whySummary || `salience score ${Math.round(top.rankItem.salienceScore)}`;
        return finish({
          intent: 'explainPriority',
          status: 'ok',
          spoken: redacted
            ? `Your top topic moved up with salience score ${Math.round(top.rankItem.salienceScore)}.`
            : `${top.watch.name} is on top because of ${driver}.`,
          phoneCard: {
            title: `Why ${top.watch.name} is #1`,
            lines: [
              `Salience score: ${Math.round(top.rankItem.salienceScore)}`,
              ...(top.rankItem.whySummary ? [`Driver: ${top.rankItem.whySummary}`] : []),
              `Category: ${top.watch.kind}`,
            ],
            provenance: 'DayFlow salience ranking',
          },
        });
      }
      return finish({
        intent: 'explainPriority',
        status: 'ok',
        spoken: 'No elevated priority shifts right now.',
      });
    }

    case 'spotifyStatus': {
      if (!ctx.settings.permittedSources.spotify) {
        return finish({
          intent: 'spotifyStatus',
          status: 'blocked',
          spoken: 'Spotify access is turned off in Voice and glasses settings.',
        });
      }
      const outcome = await readWearableSpotifyStatus(
        ctx.accessToken,
        ctx.spotifyDeps ?? DEFAULT_WEARABLE_SPOTIFY_DEPS,
      );
      return finish({
        intent: 'spotifyStatus',
        status:
          outcome.status === 'ok'
            ? 'ok'
            : outcome.status === 'unavailable'
              ? 'unavailable'
              : 'failed',
        spoken: outcome.spoken,
        phoneCard: {
          title: 'Spotify Connect',
          lines: outcome.status === 'needs_clarification' ? [] : outcome.phoneLines,
          provenance: 'Spotify Connect API',
        },
      });
    }

    case 'spotifyControl': {
      if (!ctx.settings.permittedSources.spotify) {
        return finish({
          intent: 'spotifyControl',
          status: 'blocked',
          spoken: 'Spotify access is turned off in Voice and glasses settings.',
        });
      }
      const explicitDeviceId =
        typeof resolvedClarificationOption?.['deviceId'] === 'string'
          ? resolvedClarificationOption['deviceId']
          : undefined;
      const outcome = await runWearableSpotifyCommand({
        accessToken: ctx.accessToken,
        command: parsed.command,
        ...(parsed.deviceHint ? { deviceHint: parsed.deviceHint } : {}),
        ...(explicitDeviceId ? { explicitDeviceId } : {}),
        deps: ctx.spotifyDeps ?? DEFAULT_WEARABLE_SPOTIFY_DEPS,
      });

      if (outcome.status === 'needs_clarification') {
        const clarification: WearableClarificationContext = {
          id: `clar-${rawInput.turnId}`,
          kind: 'ambiguous_spotify_device',
          prompt: outcome.spoken,
          options: outcome.devices.map((d) => ({
            id: d.id,
            label: `${d.name} (${d.type})`,
            spokenLabel: d.name,
            value: { deviceId: d.id },
          })),
          originalIntent: parsed,
          originalOperationId: rawInput.operationId,
          createdAtMs: startMs,
          expiresAtMs: startMs + CLARIFICATION_TTL_MS,
        };
        return finish({
          intent: 'spotifyControl',
          status: 'needs_clarification',
          spoken: outcome.spoken,
          clarification,
          phoneCard: {
            title: 'Select Spotify Connect device',
            lines: outcome.devices.map((d) => `${d.name} (${d.type})`),
            provenance: 'Spotify Connect (no silent transfer)',
          },
        });
      }

      return finish({
        intent: 'spotifyControl',
        status: outcome.status,
        spoken: outcome.spoken,
        phoneCard: {
          title: 'Spotify Connect',
          lines: outcome.phoneLines,
          provenance: 'Spotify Connect API',
        },
      });
    }

    case 'focusTimer': {
      const endsAtMs = startMs + parsed.durationMin * 60_000;
      ctx.onFocusTimerStarted?.(parsed.durationMin, parsed.label, endsAtMs);
      return finish({
        intent: 'focusTimer',
        status: 'saved',
        spoken: `Started a ${parsed.durationMin}-minute focus timer. Optional spoken updates are paused.`,
        phoneCard: {
          title: `${parsed.durationMin}-minute focus timer`,
          lines: [
            `Ends at ${formatLocalTimeSpoken(endsAtMs, rawInput.timeZone, rawInput.locale)}`,
            'Optional spoken updates suppressed locally.',
            'System Do Not Disturb was left unchanged.',
          ],
          provenance: 'Local focus timer',
        },
        nextSessionPatch: { focusEndsAtMs: endsAtMs },
      });
    }

    case 'photoEventDraft': {
      if (!ctx.settings.photoCaptureEnabled) {
        return finish({
          intent: 'photoEventDraft',
          status: 'blocked',
          spoken: 'Photo capture is turned off in Voice and glasses settings.',
        });
      }
      if (!rawInput.attachmentRef) {
        return finish({
          intent: 'photoEventDraft',
          status: 'unavailable',
          spoken: 'Select a flyer photo on your phone first.',
        });
      }
      if (!rawInput.attachmentRef.consentConfirmed) {
        return finish({
          intent: 'photoEventDraft',
          status: 'blocked',
          spoken: 'Confirm photo consent on your phone before processing.',
        });
      }
      const extracted = extractFlyerEventDraft({
        attachment: rawInput.attachmentRef,
        nowMs: startMs,
        proposalId: `flyer-${rawInput.turnId}`,
      });
      return finish({
        intent: 'photoEventDraft',
        status: 'needs_review',
        spoken:
          extracted.uncertainFields.length > 0
            ? 'Prepared a calendar draft with uncertain fields. Review it on your phone.'
            : 'Prepared a calendar draft from your photo. Review and confirm on your phone.',
        proposalRef: extracted.proposal.id,
        phoneCard: {
          title: `Calendar draft: ${extracted.title}`,
          lines: extracted.proposal.content.split('\n'),
          provenance: extracted.proposal.source,
          proposal: extracted.proposal,
        },
      });
    }

    case 'photoActionItems': {
      if (!ctx.settings.photoCaptureEnabled) {
        return finish({
          intent: 'photoActionItems',
          status: 'blocked',
          spoken: 'Photo capture is turned off in Voice and glasses settings.',
        });
      }
      if (!rawInput.attachmentRef) {
        return finish({
          intent: 'photoActionItems',
          status: 'unavailable',
          spoken: 'Select a whiteboard photo on your phone first.',
        });
      }
      if (!rawInput.attachmentRef.consentConfirmed) {
        return finish({
          intent: 'photoActionItems',
          status: 'blocked',
          spoken: 'Confirm photo consent on your phone before processing.',
        });
      }
      const extracted = extractWhiteboardActionItems({
        attachment: rawInput.attachmentRef,
        nowMs: startMs,
        proposalId: `wb-${rawInput.turnId}`,
      });
      return finish({
        intent: 'photoActionItems',
        status: extracted.candidates.length > 0 ? 'needs_review' : 'ok',
        spoken:
          extracted.candidates.length > 0
            ? `Found ${extracted.candidates.length} candidate action items. Pick which are yours on your phone.`
            : 'No clear action items were readable in that photo.',
        ...(extracted.candidates.length > 0 ? { proposalRef: extracted.proposal.id } : {}),
        phoneCard: {
          title: extracted.proposal.title,
          lines:
            extracted.candidates.length > 0
              ? extracted.candidates.map((c) => `${c.text} (${c.supportingText})`)
              : ['No action items extracted.'],
          provenance: extracted.proposal.source,
          ...(extracted.candidates.length > 0 ? { proposal: extracted.proposal } : {}),
        },
      });
    }

    case 'readNextStep': {
      const sourceText = rawInput.attachmentRef?.extractedText ?? ctx.activePageText;
      const sourceLabel = rawInput.attachmentRef
        ? 'Selected photo'
        : (ctx.activePageLabel ?? 'Selected page');

      let reading = session.activeReadingSteps;
      if (
        !reading ||
        (rawInput.attachmentRef?.extractedText && rawInput.attachmentRef.extractedText.length > 0)
      ) {
        const steps = extractNumberedSteps(sourceText);
        if (steps.length === 0) {
          return finish({
            intent: 'readNextStep',
            status: 'unavailable',
            spoken: 'Text is illegible or has no numbered steps. Select a clearer page or photo.',
          });
        }
        reading = { steps, index: -1, sourceLabel };
      }

      let nextIdx = reading.index;
      if (parsed.direction === 'next') {
        nextIdx = Math.min(reading.steps.length - 1, reading.index + 1);
      } else if (parsed.direction === 'back') {
        nextIdx = Math.max(0, reading.index - 1);
      } else if (nextIdx < 0) {
        nextIdx = 0;
      }

      const stepText = reading.steps[nextIdx] ?? '';
      return finish({
        intent: 'readNextStep',
        status: 'ok',
        spoken: stepText,
        phoneCard: {
          title: `${reading.sourceLabel} (${nextIdx + 1}/${reading.steps.length})`,
          lines: [stepText, 'Say next step, previous step, or repeat step.'],
          provenance: 'Step-by-step reader',
        },
        nextSessionPatch: {
          activeReadingSteps: { ...reading, index: nextIdx },
        },
      });
    }

    case 'runningLateDraft': {
      const nextEv = upcomingEvents[0];
      if (!calendarAvailable || !nextEv) {
        return finish({
          intent: 'runningLateDraft',
          status: 'unavailable',
          spoken: 'No upcoming meeting found to draft a late note for.',
        });
      }
      const recipients = [
        ...(nextEv.organizer ? [nextEv.organizer] : []),
        ...(nextEv.attendees ?? []).map((a) => a.email || a.name || '').filter(Boolean),
      ];
      const uniqueRecipients = [...new Set(recipients)].slice(0, 8);
      const mins = parsed.delayMinutes ?? 10;
      const provider =
        nextEv.source === 'google'
          ? 'Gmail'
          : nextEv.source === 'microsoft'
            ? 'Microsoft 365'
            : 'Unsupported provider (draft only)';
      const supported = nextEv.source === 'google' || nextEv.source === 'microsoft';
      const body = `Hi, I'm running about ${mins} minutes late for ${nextEv.title}. I'll join as soon as I can.`;

      const proposal: WearablePhoneProposal = {
        id: `late-${rawInput.turnId}`,
        kind: 'running_late_message',
        destination:
          uniqueRecipients.length > 0 ? uniqueRecipients.join(', ') : 'Select recipients on phone',
        provider,
        title: `Running late: ${nextEv.title}`,
        content: body,
        source: `Next event (${nextEv.source})`,
        recipients: uniqueRecipients,
        expiresAtMs: startMs + 10 * 60_000,
        requiresClick: true,
        status: supported ? 'pending' : 'unsupported',
      };

      return finish({
        intent: 'runningLateDraft',
        status: 'needs_review',
        spoken: supported
          ? 'Drafted your running-late message. Review recipients and tap send on your phone.'
          : 'Prepared a draft only. Open your phone to copy or send it.',
        proposalRef: proposal.id,
        phoneCard: {
          title: 'Running-late draft (approval required)',
          lines: [
            `Provider: ${provider}`,
            `Recipients: ${proposal.destination}`,
            `Message: ${body}`,
            'Spoken "yes" will not send this message. Tap to approve on your phone.',
          ],
          provenance: 'External action review gate',
          proposal,
        },
      });
    }

    case 'watchNextMeeting': {
      if (!ctx.settings.proactiveAlertsEnabled) {
        return finish({
          intent: 'watchNextMeeting',
          status: 'blocked',
          spoken:
            'Proactive alerts are turned off. Enable them in Voice and glasses settings first.',
        });
      }
      const nextEv = upcomingEvents[0];
      if (!calendarAvailable || !nextEv) {
        return finish({
          intent: 'watchNextMeeting',
          status: 'unavailable',
          spoken: 'No upcoming meeting found to watch.',
        });
      }
      const evStart = Date.parse(nextEv.start);
      const evEnd = Date.parse(nextEv.end);
      saveMeetingWatch(
        {
          id: `watch-${nextEv.id}`,
          accountScope: ctx.accountScope,
          eventId: nextEv.id,
          eventTitle: nextEv.title,
          baselineStartMs: evStart,
          baselineEndMs: evEnd,
          ...(nextEv.location ? { baselineLocation: nextEv.location } : {}),
          createdAtMs: startMs,
          expiresAtMs: evStart,
          lastNotifiedSignature: null,
        },
        ctx.accountScope,
        ctx.storage,
      );
      return finish({
        intent: 'watchNextMeeting',
        status: 'saved',
        spoken: `Watching your next meeting for changes until ${formatLocalTimeSpoken(evStart, rawInput.timeZone, rawInput.locale)}.`,
        phoneCard: {
          title: 'Meeting watch active',
          lines: [
            `Watching: ${nextEv.title}`,
            `Expires at start: ${formatLocalTimeSpoken(evStart, rawInput.timeZone, rawInput.locale)}`,
            `Cap: ${ctx.settings.dailyProactiveCap} optional alerts/day; respects quiet hours.`,
          ],
          provenance: 'Time-limited P3 meeting watcher',
        },
      });
    }

    case 'displayCard': {
      const items: WearableDisplayCardItem[] = [];
      for (const ev of upcomingEvents.slice(0, parsed.count)) {
        const t = formatLocalTimeSpoken(Date.parse(ev.start), rawInput.timeZone, rawInput.locale);
        items.push({
          timeLabel: t,
          shortLabel: redacted ? 'Next meeting' : ev.title.slice(0, 28),
          kind: 'event',
        });
      }
      if (items.length < parsed.count) {
        const tasks = await ctx.tasksGateway.read().catch(() => [] as readonly TaskRecord[]);
        for (const task of tasks.filter((t) => t.deletedAt === null && t.doneAt === null)) {
          if (items.length >= parsed.count) break;
          items.push({
            timeLabel: task.due?.time ?? task.due?.date ?? 'Task',
            shortLabel: redacted ? 'Open task' : task.title.slice(0, 28),
            kind: 'task',
          });
        }
      }

      if (items.length === 0) {
        return finish({
          intent: 'displayCard',
          status: 'ok',
          spoken: 'Nothing upcoming to show right now.',
        });
      }

      const spoken = items.map((i) => `${i.timeLabel}: ${i.shortLabel}`).join('. ');
      return finish({
        intent: 'displayCard',
        status: 'ok',
        spoken,
        phoneCard: {
          title: `Next ${items.length === 1 ? 'thing' : `${items.length} things`}`,
          lines: items.map((i) => `${i.timeLabel} — ${i.shortLabel}`),
          provenance: 'Glanceable display card',
          displayCard: items,
        },
      });
    }

    case 'unknown': {
      const todayParts = localPartsInTimeZone(startMs, rawInput.timeZone);
      const exampleTomorrow = addCalendarDays(todayParts.year, todayParts.month, todayParts.day, 1);
      return finish({
        intent: 'unknown',
        status: 'needs_clarification',
        spoken: 'Try asking for your Glance, what changed, your next meeting, or a reminder.',
        phoneCard: {
          title: 'Supported voice commands',
          lines: [
            '"Give me my Glance" · "What changed?" · "When am I due next?"',
            `"Remind me ${exampleTomorrow} at 9 AM to call the printer"`,
            '"Save a note" · "Pause Spotify" · "Give me 20 minutes of focus"',
          ],
          provenance: 'Allowlisted wearable intent parser',
        },
      });
    }
  }
}
