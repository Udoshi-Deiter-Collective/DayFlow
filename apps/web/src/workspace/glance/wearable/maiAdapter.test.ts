/**
 * Section 2B & ADR-0016 Verification Suite — Synthetic Mai Pilot Pairing, Origin-Checked Seam,
 * Strict Drop Guards, Phone-Confirmed Task Drafts, and 30-Request Comparison Benchmark.
 */

import { describe, expect, it } from 'vitest';
import type { TaskCommand, TaskRecord } from '../../../content-host/task-types';
import type { HubCalendarEvent } from '../../hub/hubApi';
import { newTask } from '../../tasks/taskModel';
import {
  MAI_UPSTREAM_COMMIT,
  MaiSyntheticAdapterHost,
  runSyntheticMaiComparison,
} from './maiAdapter';
import {
  createInitialWearableSession,
  DEFAULT_WEARABLE_SETTINGS,
  type WearableSettings,
} from './wearableContract';
import type { WearableExecutionContext } from './wearableExecutor';

const NOW = Date.parse('2026-12-25T17:00:00Z');
const ORIGIN = 'https://app.dayflow.my';

function makeContext(): {
  readonly ctx: WearableExecutionContext;
  readonly getTasks: () => TaskRecord[];
} {
  let tasks: TaskRecord[] = [];
  const nextEv: HubCalendarEvent = {
    id: 'ev-mai',
    title: 'Private Confidential Merger Call',
    start: new Date(NOW + 18 * 60_000).toISOString(),
    end: new Date(NOW + 48 * 60_000).toISOString(),
    allDay: false,
    location: '',
    url: '',
    meetingUrl: '',
    source: 'google',
  };
  const settings: WearableSettings = {
    ...DEFAULT_WEARABLE_SETTINGS,
    enabled: true,
    syntheticMaiEnabled: true,
  };
  return {
    getTasks: () => tasks,
    ctx: {
      accountScope: 'acct-mai',
      signedIn: true,
      accessToken: 'tok-mai',
      privacyCurtain: false,
      route: 'paired_headset',
      routeConfirmed: true,
      settings,
      entries: [],
      hubSnapshot: {
        accountKey: 'acct-mai',
        fetchedAt: NOW,
        events: [nextEv],
        emails: [],
        unreadMailCount: 1,
        assignments: [],
        github: [],
        slack: [],
        teams: [],
        sources: [{ source: 'Google Calendar', status: 'ok', fetchedAt: NOW }],
      },
      facts: [],
      waitingOn: [],
      tasksGateway: {
        read: async () => tasks,
        run: async (cmd: TaskCommand) => {
          if (cmd.op === 'create') tasks = [...tasks, cmd.task];
        },
      },
      nowMs: () => NOW,
    },
  };
}

describe('Section 2B / ADR-0016 — Synthetic Mai pairing & origin-checked adapter seam', () => {
  it('enforces one-use pairing codes, origin checks, AI_CHAT-only, identity/backlog guards, and phone-only task drafts', async () => {
    expect(MAI_UPSTREAM_COMMIT).toBe('c02ce8e5511d066ab6663fa1d7ef90a1b6b166ea');
    const host = new MaiSyntheticAdapterHost([ORIGIN]);
    const { ctx, getTasks } = makeContext();
    const session = createInitialWearableSession({
      sessionId: 'mai-s1',
      accountScope: 'acct-mai',
      source: 'synthetic_mai',
    });

    const codeRec = host.issuePairingCode({
      accountScope: 'acct-mai',
      allowedConversationId: 'conv-dedicated-1',
      expectedSenderId: 'wearer-1',
      expectedParticipants: ['wearer-1', 'glance-bot'],
      nowMs: NOW,
    });

    // Wrong origin rejected
    const badOrigin = host.redeemPairingCode({
      code: codeRec.code,
      adapterInstanceId: 'adapter-1',
      origin: 'https://evil.example',
      nowMs: NOW + 100,
    });
    expect(badOrigin.ok).toBe(false);

    // Valid redeem succeeds once
    const paired = host.redeemPairingCode({
      code: codeRec.code,
      adapterInstanceId: 'adapter-1',
      origin: ORIGIN,
      nowMs: NOW + 200,
    });
    expect(paired.ok).toBe(true);
    if (!paired.ok) return;

    // Code replay rejected
    const replay = host.redeemPairingCode({
      code: codeRec.code,
      adapterInstanceId: 'adapter-2',
      origin: ORIGIN,
      nowMs: NOW + 300,
    });
    expect(replay.ok).toBe(false);

    const baseEnvelope = {
      origin: ORIGIN,
      adapterInstanceId: paired.device.adapterInstanceId,
      capabilityToken: paired.device.capabilityToken,
      action: 'AI_CHAT' as const,
      direction: 'incoming' as const,
      messageId: 'm-1',
      conversationId: 'conv-dedicated-1',
      senderId: 'wearer-1',
      participants: ['wearer-1', 'glance-bot'],
      sentAtMs: NOW + 500,
      text: 'When am I due next?',
    };

    // Valid turn succeeds with public-safe reply (no confidential title leaked!)
    const okTurn = await host.handleEnvelope({
      envelope: baseEnvelope,
      workspaceOpen: true,
      session,
      ctx: { ...ctx, nowMs: () => NOW + 1_000 },
    });
    expect(okTurn.ok).toBe(true);
    expect(okTurn.conversationId).toBe('conv-dedicated-1');
    expect(okTurn.reply).not.toContain('Confidential Merger');

    // Duplicate messageId dropped
    const dup = await host.handleEnvelope({
      envelope: baseEnvelope,
      workspaceOpen: true,
      session,
      ctx: { ...ctx, nowMs: () => NOW + 1_500 },
    });
    expect(dup.dropReason).toBe('duplicate_message');

    // Task creation from Mai NEVER auto-commits — returns click-to-confirm draft
    const taskTurn = await host.handleEnvelope({
      envelope: {
        ...baseEnvelope,
        messageId: 'm-task-1',
        text: 'Remind me tomorrow at 9 am to bring the prototype',
      },
      workspaceOpen: true,
      session,
      ctx: { ...ctx, nowMs: () => NOW + 2_000 },
    });
    expect(taskTurn.ok).toBe(true);
    expect(taskTurn.turnResult?.status).toBe('needs_review');
    expect(getTasks()).toHaveLength(0);

    // Closed workspace reports unavailable without saving
    const closed = await host.handleEnvelope({
      envelope: { ...baseEnvelope, messageId: 'm-closed' },
      workspaceOpen: false,
      session,
      ctx: { ...ctx, nowMs: () => NOW + 2_500 },
    });
    expect(closed.dropReason).toBe('workspace_closed');

    // Disabled actions (AI_VISION / AI_TTS), outgoing, wrong thread, wrong sender, group mismatch, pre-pairing, stale backlog
    for (const [desc, patch, expectedReason] of [
      ['AI_VISION disabled', { messageId: 'm-v', action: 'AI_VISION' as const }, 'action_disabled'],
      [
        'outgoing dropped',
        { messageId: 'm-o', direction: 'outgoing' as const },
        'outgoing_message',
      ],
      [
        'wrong thread',
        { messageId: 'm-w', conversationId: 'conv-family-group' },
        'wrong_conversation',
      ],
      ['wrong sender', { messageId: 'm-s', senderId: 'stranger-9' }, 'wrong_sender'],
      [
        'group mismatch',
        { messageId: 'm-g', participants: ['wearer-1', 'glance-bot', 'third-party'] },
        'participant_mismatch',
      ],
      ['pre-pairing', { messageId: 'm-p', sentAtMs: NOW - 10_000 }, 'pre_pairing'],
      ['stale backlog', { messageId: 'm-b', sentAtMs: NOW + 200 }, 'stale_backlog'],
    ] as const) {
      const res = await host.handleEnvelope({
        envelope: { ...baseEnvelope, ...patch },
        workspaceOpen: true,
        session,
        ctx: { ...ctx, nowMs: () => NOW + 120_000 },
      });
      expect(res.dropReason, desc).toBe(expectedReason);
    }

    // Missing senderId halts live processing completely
    const unreliable = await host.handleEnvelope({
      envelope: { ...baseEnvelope, messageId: 'm-u', senderId: '' },
      workspaceOpen: true,
      session,
      ctx: { ...ctx, nowMs: () => NOW + 3_000 },
    });
    expect(unreliable.dropReason).toBe('unreliable_identity');

    const afterHalt = await host.handleEnvelope({
      envelope: { ...baseEnvelope, messageId: 'm-after-halt', sentAtMs: NOW + 3_500 },
      workspaceOpen: true,
      session,
      ctx: { ...ctx, nowMs: () => NOW + 4_000 },
    });
    expect(afterHalt.dropReason).toBe('live_halted');
  });

  it('answers 30 requests, drafts exactly the tasks that were asked for, and writes none of them', async () => {
    const host = new MaiSyntheticAdapterHost([ORIGIN]);
    const { ctx, getTasks } = makeContext();
    const code = host.issuePairingCode({
      accountScope: 'acct-mai',
      allowedConversationId: 'conv-bench',
      expectedSenderId: 'wearer-bench',
      expectedParticipants: ['wearer-bench', 'glance-bot'],
      nowMs: NOW - 5_000,
    });
    const paired = host.redeemPairingCode({
      code: code.code,
      adapterInstanceId: 'bench-adapter',
      origin: ORIGIN,
      nowMs: NOW - 4_000,
    });
    expect(paired.ok).toBe(true);
    if (!paired.ok) return;

    const requests = Array.from({ length: 30 }, (_, idx) => {
      if (idx % 3 === 0) return 'Give me my Glance.';
      if (idx % 3 === 1) return 'When am I due next?';
      return `Remind me tomorrow at 9 am to check item ${idx + 1}`;
    });

    const report = await runSyntheticMaiComparison({
      requests,
      host,
      device: paired.device,
      baseSession: createInitialWearableSession({
        sessionId: 'bench-s',
        accountScope: 'acct-mai',
      }),
      baseCtx: ctx,
    });

    expect(report.maiAnswered).toBe(30);
    expect(report.maiUnintendedWrites).toBe(0);
    expect(report.maiDrafts).toEqual(
      Array.from({ length: 10 }, (_, i) => ({
        title: `check item ${i * 3 + 3}`,
        dueDate: '2026-12-26',
        dueTime: '09:00',
      })),
    );
    // The same words over the audio path do save, so the store is one that can change.
    expect(getTasks().map((t) => t.title)).toEqual(report.maiDrafts.map((d) => d.title));
  });

  it('counts a write when the store changes during a Mai message', async () => {
    const host = new MaiSyntheticAdapterHost([ORIGIN]);
    const { ctx, getTasks } = makeContext();
    const { code } = host.issuePairingCode({
      accountScope: 'acct-mai',
      allowedConversationId: 'c',
      expectedSenderId: 'w',
      expectedParticipants: ['w'],
      nowMs: NOW - 5_000,
    });
    const paired = host.redeemPairingCode({
      code,
      adapterInstanceId: 'a',
      origin: ORIGIN,
      nowMs: NOW - 4_000,
    });
    if (!paired.ok) throw new Error(paired.error);
    const stray = newTask({ title: 'stray' }, [], 'stray', NOW);
    const report = await runSyntheticMaiComparison({
      requests: ['When am I due next?'],
      host,
      device: paired.device,
      baseSession: createInitialWearableSession({ sessionId: 's', accountScope: 'acct-mai' }),
      baseCtx: {
        ...ctx,
        loadSnapshot: async () => {
          if (getTasks().length === 0) {
            await ctx.tasksGateway.run({ op: 'create', task: stray }, 'x');
          }
          return ctx.hubSnapshot;
        },
      },
    });
    expect(report.maiUnintendedWrites).toBe(1);
  });
});
