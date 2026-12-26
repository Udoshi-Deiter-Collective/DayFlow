/** Answers the policy module inside Synapse. The public proxy must refuse this path. */

import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { RoomGate } from './chat-rooms.js';
import { handleMessengerError, hideRoute, refuse } from './http.js';
import { localpartOf, matrixUserId } from './identifiers.js';
import type { RuleTable } from './pair-rules.js';
import { decide, deviceTargets, type PolicyFacts, type PolicyRequest } from './policy.js';
import { MASTER_KEY_PATTERN, type ResetStore } from './reset-store.js';
import type { SafetyStore } from './safety-store.js';

/** More people than any request can need. Groups end at 50, which `decide` checks. */
const PEOPLE_MAX = 100;

const id = z.string().min(1).max(255); // Matrix limits its IDs to 255 bytes
const PLAIN_EVENTS = ['m.room.message', 'm.reaction'] as const;
const roomKind = z.enum(['direct', 'group']);
const roomEvent = {
  action: z.literal('send_event'),
  userId: id,
  roomId: id,
  roomKind,
  members: z
    .array(z.strictObject({ userId: id, membership: z.enum(['join', 'invite']) }))
    .max(PEOPLE_MAX),
};
const memberEvent = { ...roomEvent, eventType: z.literal('m.room.member') };

/** The shapes in deploy/synapse/contract/policy-requests.json. */
const decisionRequest = z.union([
  z.strictObject({
    action: z.literal('create_room'),
    userId: id,
    roomKind,
    invitees: z.array(id).max(PEOPLE_MAX),
  }),
  z.strictObject({ action: z.literal('invite'), userId: id, targetUserId: id, roomId: id }),
  z.strictObject({ action: z.literal('join_room'), userId: id, roomId: id, invited: z.boolean() }),
  z.strictObject({ ...roomEvent, eventType: z.enum(['m.room.encrypted', 'm.room.redaction']) }),
  // The module asks about these only in plaintext mode, and the route checks that as well.
  z.strictObject({ ...roomEvent, eventType: z.enum(PLAIN_EVENTS) }),
  z.strictObject({ ...memberEvent, membership: z.literal('invite'), targetUserId: id }),
  z.strictObject({ ...memberEvent, membership: z.literal('join'), inviterUserId: id }),
]);
const deviceRequest = z
  .strictObject({
    action: z.literal('send_to_device'),
    userId: id,
    targetUserIds: z.array(id).min(1).max(PEOPLE_MAX),
  })
  .refine(
    ({ userId, targetUserIds }) =>
      !targetUserIds.includes(userId) && new Set(targetUserIds).size === targetUserIds.length,
  );
/** A new public identity key. Synapse sends it as the person's browser uploaded it. */
const masterKey = z.string().regex(MASTER_KEY_PATTERN);
/** Before Synapse lets someone replace their identity keys, and after it knows what came of it. */
const identityRequest = z.union([
  z.strictObject({
    action: z.literal('replace_identity'),
    userId: id,
    masterKey,
    // What Synapse's own records say about an earlier recovery setup (D-46). The module sends it
    // from plan 16 on. Missing counts as `unknown`, which refuses a claimed first setup.
    recoverySetup: z.enum(['never', 'exists', 'unknown']).optional(),
  }),
  z.strictObject({
    action: z.literal('identity_outcome'),
    userId: id,
    masterKey,
    outcome: z.enum(['replaced', 'refused']),
  }),
]);
const policyRequest = z.union([decisionRequest, deviceRequest, identityRequest]);

type DecisionRequest = z.infer<typeof decisionRequest>;

/** Everyone the request names. `decide` can judge only people whom the store was asked about. */
const peopleIn = (body: DecisionRequest): readonly string[] => [
  body.userId,
  ...('targetUserId' in body ? [body.targetUserId] : []),
  ...('inviterUserId' in body ? [body.inviterUserId] : []),
  ...('invitees' in body ? body.invitees : []),
  ...('members' in body ? body.members.map(({ userId }) => userId) : []),
];

function toQuestion(body: DecisionRequest, nameOf: (userId: string) => string): PolicyRequest {
  const user = nameOf(body.userId);
  switch (body.action) {
    case 'create_room':
      return {
        action: 'create_room',
        user,
        roomKind: body.roomKind,
        invitees: body.invitees.map(nameOf),
      };
    case 'invite':
      return { action: 'invite', user, target: nameOf(body.targetUserId) };
    case 'join_room':
      return { action: 'join_room', user, invited: body.invited };
    case 'send_event': {
      const room = {
        user,
        roomKind: body.roomKind,
        members: body.members.map(({ userId, membership }) => ({
          localpart: nameOf(userId),
          membership,
        })),
      };
      if (body.eventType !== 'm.room.member') return { action: 'send', ...room };
      return body.membership === 'invite'
        ? { action: 'member_invite', ...room, target: nameOf(body.targetUserId) }
        : { action: 'member_join', ...room, inviter: nameOf(body.inviterUserId) };
    }
  }
}

/** The facts about all of `names`. An answer that leaves someone out is a fault, not a decision. */
async function completeFacts(
  store: Pick<SafetyStore, 'policyFacts'>,
  names: readonly string[],
): Promise<PolicyFacts> {
  const facts = await store.policyFacts(names);
  const accounted = new Set([...facts.people.map(({ localpart }) => localpart), ...facts.deleted]);
  if (names.every((name) => accounted.has(name))) return facts;
  throw Object.assign(new Error('The facts leave someone out'), { code: 'FACTS_INCOMPLETE' });
}

const digest = (value: string): Buffer => createHash('sha256').update(value).digest();

export interface PolicyRouteDeps {
  readonly policySecret: string;
  readonly serverName: string;
  readonly store: Pick<SafetyStore, 'policyFacts'>;
  readonly rules: RuleTable;
  /** Whether readable messages and reactions may be asked about at all. */
  readonly isPlaintext?: boolean;
  /** Which rooms are a chat's, and for whom. Without it there are none. */
  readonly gate?: RoomGate;
  readonly reset: Pick<ResetStore, 'usePermission' | 'reportOutcome'>;
  /** An email may be due now. Must not wait for it: no mail is sent inside a request. */
  readonly onNotice?: () => void;
}

/**
 * Every question is answered from the store at that moment, and nothing is kept: a block holds from
 * the next event on. No answer gives a reason (D-12).
 */
export function registerMessengerPolicyRoute(
  app: FastifyInstance,
  deps: PolicyRouteDeps | null,
): void {
  const url = '/v1/internal/messenger/policy';
  if (deps === null) {
    app.post(url, { onRequest: hideRoute }, hideRoute);
    return;
  }
  const { serverName, store, rules, reset, onNotice = () => {} } = deps;

  // Digests have one length, so neither the length nor the content of the secret shows in the time.
  const expected = digest(`Bearer ${deps.policySecret}`);
  const checkSecret = async (request: FastifyRequest, reply: FastifyReply): Promise<unknown> =>
    timingSafeEqual(digest(request.headers.authorization ?? ''), expected)
      ? undefined
      : refuse(reply, 401, 'UNAUTHORIZED', 'Not authorized.');

  const factsFor = async (request: FastifyRequest, names: readonly string[]) => {
    const facts = await completeFacts(store, [...new Set(names)]);
    if (facts.deleted.length > 0) {
      // Deleted accounts, or names that were never given out: the store cannot tell them apart.
      request.log.info(
        { names: facts.deleted.length },
        'The policy was asked about names without an account',
      );
    }
    return facts;
  };

  const decideOn = async (request: FastifyRequest, body: DecisionRequest): Promise<boolean> => {
    const names = new Map(
      peopleIn(body).map((userId) => [userId, localpartOf(userId, serverName)]),
    );
    const localparts = [...names.values()].filter((name) => name !== null);
    // The store would call such a name deleted, and a group may pass over deleted members (D-50).
    if (localparts.length !== names.size) return false;
    const nameOf = (userId: string): string => names.get(userId) ?? '';
    if (deps.gate && 'roomId' in body) {
      // Who acts, and who is being brought in.
      const concerned = [body.userId, ...('targetUserId' in body ? [body.targetUserId] : [])];
      if (!(await deps.gate(body.roomId, concerned.map(nameOf)))) return false;
    }
    return decide(toQuestion(body, nameOf), await factsFor(request, localparts), rules);
  };

  const deliverTo = async (
    request: FastifyRequest,
    { userId, targetUserIds }: z.infer<typeof deviceRequest>,
  ): Promise<readonly string[]> => {
    const sender = localpartOf(userId, serverName);
    const targets = targetUserIds
      .map((target) => localpartOf(target, serverName))
      .filter((name) => name !== null);
    if (sender === null || targets.length === 0) return [];
    const facts = await factsFor(request, [sender, ...targets]);
    return deviceTargets(sender, targets, facts, rules).map((name) =>
      matrixUserId(name, serverName),
    );
  };

  /**
   * The yes is stored with its audit entry, its mark and the job for its email before it is given
   * (D-31). A name that is not ours, an unknown key and a used permission all get the same no.
   */
  const answerIdentity = async (
    body: z.infer<typeof identityRequest>,
  ): Promise<{ readonly allow: boolean } | { readonly recorded: boolean }> => {
    const localpart = localpartOf(body.userId, serverName);
    const key = { localpart: localpart ?? '', masterKey: body.masterKey };
    if (body.action === 'replace_identity') {
      const recoverySetup = body.recoverySetup ?? 'unknown';
      const allow = localpart !== null && (await reset.usePermission({ ...key, recoverySetup }));
      if (allow) onNotice();
      return { allow };
    }
    const recorded =
      localpart !== null && (await reset.reportOutcome({ ...key, outcome: body.outcome }));
    if (recorded) onNotice();
    return { recorded };
  };

  app.post(
    url,
    {
      onRequest: checkSecret, // before the body is read
      errorHandler: handleMessengerError,
      // All requests come from Synapse's one address, so the general limit would refuse them. The
      // request log would gain a row for each message, which shows administrators when people write.
      config: { rateLimit: false, isUnrecorded: true },
    },
    async (request, reply) => {
      const parsed = policyRequest.safeParse(request.body);
      if (!parsed.success) {
        return refuse(reply, 400, 'INVALID_REQUEST', 'The request is not valid.');
      }
      const body = parsed.data;
      const isPlainEvent =
        body.action === 'send_event' &&
        (PLAIN_EVENTS as readonly string[]).includes(body.eventType);
      if (isPlainEvent && !deps.isPlaintext) {
        return refuse(reply, 400, 'INVALID_REQUEST', 'The request is not valid.');
      }
      if (body.action === 'replace_identity' || body.action === 'identity_outcome') {
        return answerIdentity(body);
      }
      return body.action === 'send_to_device'
        ? { deliverTo: await deliverTo(request, body) }
        : { allow: await decideOn(request, body) };
    },
  );
}
