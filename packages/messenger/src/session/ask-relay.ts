import type { RelayPort, SessionResult } from '../contract.js';

export type RelayAnswer =
  | Extract<SessionResult, { readonly kind: 'session' | 'unreachable' }>
  | { readonly kind: 'ended' | 'signed_out' | 'mismatch' | 'refused' };

/** `replaced`: another request won the race. Ask once more; if it comes again, the device is gone. */
export async function askRelay(
  relay: RelayPort,
  resumeDeviceId: string | null,
): Promise<RelayAnswer> {
  const ask = (): Promise<SessionResult> =>
    relay
      .openSession(resumeDeviceId)
      .catch((): SessionResult => ({ kind: 'unreachable', retryAfterMs: null }));
  const first = await ask();
  const answer = first.kind === 'replaced' ? await ask() : first;
  if (answer.kind === 'session' || answer.kind === 'unreachable') return answer;
  return { kind: answer.kind === 'replaced' ? 'mismatch' : answer.kind };
}
