import type { AuthApi } from '../api/authApi';
import { RelayApiError, type RelayClient } from '../api/relayClient';
import { field } from './messengerApi';

/**
 * The relay's routes for starting again and for the wait before it (plans 09, 13 and 15), behind
 * one interface. An answer that does not look as agreed counts as no answer, so that nothing is
 * concluded from it. The relay chooses the method; this code never tries another way by itself.
 */

const TIMEOUT_MS = 20_000;

export type Method = 'passkey' | 'totp' | 'email';
/** Strongest first. */
export type LostFactor = 'passkey' | 'totp';

export type Choice =
  | { readonly kind: 'now'; readonly method: 'passkey' | 'totp' }
  | {
      readonly kind: 'after_wait';
      readonly method: 'totp' | 'email';
      readonly why: 'only_email' | 'lost';
    }
  /** A way was added, replaced or removed less than 24 hours ago. */
  | { readonly kind: 'settling'; readonly until: number }
  | { readonly kind: 'sign_in_again'; readonly method: Method }
  | { readonly kind: 'none' };

export interface Wait {
  readonly id: string;
  readonly state: 'waiting' | 'ready' | 'over';
  readonly method: 'totp' | 'email';
  readonly lost: readonly LostFactor[];
  readonly step: { readonly at: number; readonly of: number };
  readonly endsAt: number;
  readonly usableUntil: number;
  /** `endsAt` plus 24 hours for each step still to come. */
  readonly earliestAt: number;
  readonly startedHere: boolean;
  /** Starting again was tried with it, and its outcome is not a certain refusal. */
  readonly used: boolean;
  /** Why it is over. Null while it runs, or if the relay did not say. */
  readonly reason: WaitEnd | null;
}

/**
 * `stronger_used` and `continued` have no screen: messages were started again with a stronger way,
 * or the second wait follows. `other`: anything else, the account's state included.
 */
export type WaitEnd =
  'stopped' | 'factor_changed' | 'expired' | 'stronger_used' | 'continued' | 'other';

/** `starting`: the email is on its way; for 30 seconds nobody knows whether the wait begins. */
export type WaitNow = Wait | 'starting' | null;

export interface Starts {
  readonly left: number;
  /** From when one start is free, or null if one is now. */
  readonly oneFrom: number | null;
  readonly twoFrom: number | null;
}

export interface IdentityFacts {
  readonly choice: Choice;
  readonly maskedEmail: string | null;
  /** What follows if these ways are reported lost. No entry: nothing weaker is left. */
  readonly afterLoss: readonly { readonly lost: readonly LostFactor[]; readonly choice: Choice }[];
  /** An upload after I1 was refused because an earlier setup could not be ruled out. */
  readonly firstSetupRefused: boolean;
  /** Null: the relay did not say. */
  readonly starts: Starts | null;
  readonly wait: WaitNow;
}

/** What the screen shows. It is sent with both requests, and the relay never takes another. */
export type Way =
  | { readonly way: 'now' }
  | { readonly way: 'after_wait'; readonly waitId: string }
  | { readonly way: 'first_setup'; readonly lost: readonly LostFactor[] };

/** What the person gives. A code of the app may also be one of its recovery codes. */
export type Proof =
  { readonly method: 'passkey' } | { readonly method: 'totp' | 'email'; readonly code: string };

export type Begun =
  /** `method`: null if the relay did not name it with this answer. */
  | { readonly kind: 'check'; readonly checkId: string; readonly method: Method | null }
  /** Read `choiceNow` again and go where it leads. */
  | { readonly kind: 'way_not_open' }
  /** A refusal, a limit and no answer look alike. */
  | { readonly kind: 'refused' };

export type ProofProblem = 'passkey_failed' | 'wrong_code' | 'refused';
export type Proved =
  | { readonly kind: 'permission'; readonly permissionId: string }
  | { readonly kind: 'problem'; readonly problem: ProofProblem };

export type WaitBegun =
  | { readonly kind: 'check'; readonly checkId: string; readonly method: 'totp' | 'email' | null }
  /** One runs already. Nothing was sent. */
  | { readonly kind: 'wait'; readonly wait: Wait | 'starting' }
  | { readonly kind: 'limit'; readonly possibleAt: number | null }
  | { readonly kind: 'refused' };

export type WaitStarted =
  | { readonly kind: 'started'; readonly wait: Wait | 'starting' }
  | { readonly kind: 'wrong_code' }
  /** The relay said that no wait has begun. `email`: the mail server did not take the email. */
  | {
      readonly kind: 'not_started';
      readonly reason: 'email' | 'limit' | 'refused';
      readonly possibleAt: number | null;
    }
  /** Anything else. Ask `choiceNow` before saying a word about the wait. */
  | { readonly kind: 'unclear' };

export type WaitStopped =
  /** `used`: `unknown` if the relay did not say, so "nothing was changed" is not said. */
  | { readonly kind: 'stopped'; readonly used: boolean | 'unknown'; readonly starts: Starts | null }
  /** It had ended already. */
  | { readonly kind: 'nothing'; readonly starts: Starts | null }
  | { readonly kind: 'unclear' };

export interface IdentityCheck {
  /** Null: no answer. */
  choiceNow(): Promise<IdentityFacts | null>;
  begin(way: Way): Promise<Begun>;
  /** A code by email for an opened check. False: it may or may not arrive. */
  sendCode(checkId: string): Promise<boolean>;
  prove(input: {
    readonly way: Way;
    readonly checkId: string;
    readonly proof: Proof;
  }): Promise<Proved>;
  /** Ties a permission to the new public identity key. */
  bind(permissionId: string, masterKey: string): Promise<boolean>;
  beginWait(lost: readonly LostFactor[]): Promise<WaitBegun>;
  startWait(input: {
    readonly lost: readonly LostFactor[];
    readonly checkId: string;
    readonly proof: Exclude<Proof, { readonly method: 'passkey' }>;
  }): Promise<WaitStarted>;
  /** W1 has shown a wait that is over. */
  waitShown(waitId: string): Promise<void>;
  /** Needs no proof, because it can only stop. */
  stopWait(waitId: string): Promise<WaitStopped>;
}

/** The shared identity check of the account, as far as this needs it. */
export interface StepUpPort extends Pick<AuthApi, 'sendStepUpEmail' | 'verifyStepUp'> {
  /** Asks the browser for the passkey and answers with the proof. */
  passkeyProof(checkId: string): Promise<string>;
}

// ---- Reading ----

const METHODS: readonly unknown[] = ['passkey', 'totp', 'email'] satisfies Method[];
const isMethod = (value: unknown): value is Method => METHODS.includes(value);
const isLost = (value: unknown): value is LostFactor => value === 'passkey' || value === 'totp';

/** A time from the relay, as a number or as text. */
const time = (value: unknown): number | null => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const parsed = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isNaN(parsed) ? null : parsed;
};

function readChoice(value: unknown): Choice | null {
  const [kind, method, why] = ['kind', 'method', 'why'].map((name) => field(value, name));
  switch (kind) {
    case 'now':
      return method === 'passkey' || method === 'totp' ? { kind, method } : null;
    case 'after_wait':
      return (method === 'totp' || method === 'email') && (why === 'only_email' || why === 'lost')
        ? { kind, method, why }
        : null;
    case 'settling': {
      const until = time(field(value, 'until'));
      return until === null ? null : { kind, until };
    }
    case 'sign_in_again':
      return isMethod(method) ? { kind, method } : null;
    case 'none':
      return { kind };
    default:
      return null;
  }
}

function readLost(value: unknown): readonly LostFactor[] | null {
  return Array.isArray(value) && value.every(isLost) ? value : null;
}

const ENDS: readonly unknown[] = [
  ...(['stopped', 'factor_changed', 'expired', 'stronger_used', 'continued'] satisfies WaitEnd[]),
];
const isWaitEnd = (value: unknown): value is WaitEnd => ENDS.includes(value);

/** Undefined: it does not look as agreed. */
function readWait(value: unknown): WaitNow | undefined {
  if (value === null || value === undefined) return null;
  const get = (name: string): unknown => field(value, name);
  const state = get('state');
  if (state === 'starting') return 'starting';
  const [id, method, lost] = [get('id'), get('method'), readLost(get('lost'))];
  const [at, of] = [field(get('step'), 'at'), field(get('step'), 'of')];
  const [endsAt, usableUntil, earliestAt] = ['endsAt', 'usableUntil', 'earliestAt'].map((name) =>
    time(get(name)),
  );
  const [startedHere, used, reason] = [get('startedHere'), get('used'), get('reason')];
  if (state !== 'waiting' && state !== 'ready' && state !== 'over') return undefined;
  if (typeof id !== 'string' || (method !== 'totp' && method !== 'email') || lost === null) {
    return undefined;
  }
  if (typeof at !== 'number' || typeof of !== 'number') return undefined;
  if (endsAt == null || usableUntil == null || earliestAt == null) return undefined;
  if (typeof startedHere !== 'boolean' || typeof used !== 'boolean') return undefined;
  return {
    id,
    state,
    method,
    lost,
    step: { at, of },
    endsAt,
    usableUntil,
    earliestAt,
    startedHere,
    used,
    reason: state !== 'over' ? null : isWaitEnd(reason) ? reason : 'other',
  };
}

function readStarts(value: unknown): Starts | null {
  const left = field(value, 'left');
  if (typeof left !== 'number') return null;
  return { left, oneFrom: time(field(value, 'oneFrom')), twoFrom: time(field(value, 'twoFrom')) };
}

export function readFacts(body: unknown): IdentityFacts | null {
  const choice = readChoice(field(body, 'choice'));
  const wait = readWait(field(body, 'wait'));
  const listed = field(body, 'afterLoss');
  if (choice === null || wait === undefined) return null;
  const afterLoss = (Array.isArray(listed) ? listed : []).flatMap((entry: unknown) => {
    const [lost, next] = [readLost(field(entry, 'lost')), readChoice(field(entry, 'choice'))];
    return lost === null || next === null ? [] : [{ lost, choice: next }];
  });
  const maskedEmail = field(body, 'maskedEmail');
  return {
    choice,
    maskedEmail: typeof maskedEmail === 'string' ? maskedEmail : null,
    afterLoss,
    firstSetupRefused: field(body, 'firstSetupRefused') === true,
    starts: readStarts(field(body, 'starts')),
    wait,
  };
}

// ---- Asking ----

interface Reply {
  readonly status: number;
  readonly code: string | null;
  readonly body: unknown;
  /** What a refusal says beside its code. */
  readonly details: unknown;
}

const WRONG_CODES: readonly string[] = ['STEP_UP_FAILED', 'STEP_UP_EXPIRED'];
/** A 6-digit code is of the app; anything else is one of its recovery codes. */
const stepUpAnswer = ({ method, code }: Exclude<Proof, { readonly method: 'passkey' }>) => {
  const text = code.trim();
  if (method === 'email') return { method, code: text } as const;
  return { method: /^\d{6}$/.test(text) ? 'totp' : 'recovery_code', code: text } as const;
};

export function createIdentityCheck(client: RelayClient, stepUp: StepUpPort): IdentityCheck {
  const ask = async (
    path: string,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE' = 'GET',
    body?: unknown,
  ): Promise<Reply | null> => {
    try {
      const signal = AbortSignal.timeout(TIMEOUT_MS);
      const answer = await client.request<unknown>(path, {
        method,
        signal,
        ...(body === undefined ? {} : { body }),
      });
      return { status: 200, code: null, body: answer, details: null };
    } catch (error) {
      if (!(error instanceof RelayApiError)) return null;
      return { status: error.status, code: error.code, body: null, details: error.details };
    }
  };

  /** The proof of the shared check, or what went wrong. */
  const proofOf = async (
    checkId: string,
    proof: Proof,
  ): Promise<{ readonly proof: string } | { readonly problem: ProofProblem }> => {
    try {
      if (proof.method === 'passkey') return { proof: await stepUp.passkeyProof(checkId) };
      return { proof: (await stepUp.verifyStepUp(checkId, stepUpAnswer(proof))).proof };
    } catch (error) {
      const code = error instanceof RelayApiError ? error.code : null;
      if (proof.method === 'passkey') {
        // The browser's own refusals are no `RelayApiError`.
        const isMine = code === null || code === 'STEP_UP_FAILED';
        return { problem: isMine ? 'passkey_failed' : 'refused' };
      }
      return { problem: code !== null && WRONG_CODES.includes(code) ? 'wrong_code' : 'refused' };
    }
  };

  /** The relay names every answer that its one method takes; the first is the method itself. */
  const readCheck = (reply: Reply | null): { checkId: string; method: Method | null } | null => {
    const checkId = reply?.status === 200 ? field(reply.body, 'checkId') : undefined;
    if (typeof checkId !== 'string') return null;
    const methods: unknown = field(reply?.body, 'methods');
    const named = Array.isArray(methods) ? methods.find(isMethod) : field(reply?.body, 'method');
    return { checkId, method: isMethod(named) ? named : null };
  };

  return {
    choiceNow: async () => {
      const reply = await ask('/v1/messenger/identity-check');
      return reply?.status === 200 ? readFacts(reply.body) : null;
    },
    begin: async (way) => {
      const reply = await ask('/v1/messenger/identity-check', 'POST', way);
      const check = readCheck(reply);
      if (check !== null) return { kind: 'check', ...check };
      return reply?.code === 'WAY_NOT_OPEN' ? { kind: 'way_not_open' } : { kind: 'refused' };
    },
    sendCode: (checkId) =>
      stepUp.sendStepUpEmail(checkId).then(
        () => true,
        () => false,
      ),
    prove: async ({ way, checkId, proof }) => {
      const shown = await proofOf(checkId, proof);
      if ('problem' in shown) return { kind: 'problem', problem: shown.problem };
      const body = { ...way, stepUpProof: shown.proof };
      const reply = await ask('/v1/messenger/reset-permissions', 'POST', body);
      const permissionId = reply?.status === 200 ? field(reply.body, 'permissionId') : undefined;
      return typeof permissionId === 'string'
        ? { kind: 'permission', permissionId }
        : { kind: 'problem', problem: 'refused' };
    },
    bind: async (permissionId, masterKey) => {
      const path = `/v1/messenger/reset-permissions/${encodeURIComponent(permissionId)}/key`;
      return (await ask(path, 'PUT', { masterKey }))?.status === 200;
    },
    beginWait: async (lost) => {
      const reply = await ask('/v1/messenger/reset-waits/check', 'POST', { lost });
      const check = readCheck(reply);
      if (check !== null) {
        const method = check.method === 'passkey' ? null : check.method;
        return { kind: 'check', checkId: check.checkId, method };
      }
      const wait = reply?.status === 200 ? readWait(field(reply.body, 'wait')) : undefined;
      if (wait !== undefined && wait !== null) return { kind: 'wait', wait };
      const possibleAt = time(field(reply?.details, 'possibleAt'));
      if (possibleAt !== null || field(reply?.details, 'reason') === 'limit') {
        return { kind: 'limit', possibleAt };
      }
      return { kind: 'refused' };
    },
    startWait: async ({ lost, checkId, proof }) => {
      const shown = await proofOf(checkId, proof);
      if ('problem' in shown) {
        // Nothing has reached the routes of the wait, so none can have begun.
        return shown.problem === 'wrong_code'
          ? { kind: 'wrong_code' }
          : { kind: 'not_started', reason: 'refused', possibleAt: null };
      }
      const body = { lost, stepUpProof: shown.proof };
      const reply = await ask('/v1/messenger/reset-waits', 'POST', body);
      const wait = reply?.status === 200 ? readWait(field(reply.body, 'wait') ?? reply.body) : null;
      if (wait !== undefined && wait !== null) return { kind: 'started', wait };
      if (reply?.code === 'STEP_UP_REQUIRED') {
        return { kind: 'not_started', reason: 'refused', possibleAt: null };
      }
      if (reply?.code !== 'WAIT_NOT_STARTED') return { kind: 'unclear' };
      const reason = field(reply.details, 'reason');
      return {
        kind: 'not_started',
        reason: reason === 'email' || reason === 'limit' ? reason : 'refused',
        possibleAt: time(field(reply.details, 'possibleAt')),
      };
    },
    waitShown: async (waitId) => {
      await ask(`/v1/messenger/reset-waits/${encodeURIComponent(waitId)}/shown`, 'PUT');
    },
    stopWait: async (waitId) => {
      const reply = await ask(`/v1/messenger/reset-waits/${encodeURIComponent(waitId)}`, 'DELETE');
      const result = reply?.status === 200 ? field(reply.body, 'result') : undefined;
      const starts = readStarts(field(reply?.body, 'starts'));
      if (result === 'nothing') return { kind: 'nothing', starts };
      if (result !== 'stopped') return { kind: 'unclear' };
      const used = field(reply?.body, 'used');
      return { kind: 'stopped', used: typeof used === 'boolean' ? used : 'unknown', starts };
    },
  };
}
