/**
 * The order of a chosen sign-out (03-UI-SPEC O1). Messages are deleted only once the sign-in has
 * certainly ended. A mark in the browser stands for what is not finished, so that a page that closes
 * in the middle neither loses messages nor leaves them behind (T-03-71, T-03-72).
 */

/**
 * What the refresh of the sign-in says. `ended`: any 401, because the mark shows that the person
 * chose to sign out.
 */
export type SignInAnswer = 'live' | 'ended' | 'no_answer';

export interface SignOutSteps {
  mark(isCertain: boolean): Promise<void>;
  unmark(): Promise<void>;
  /** The messenger stops sending, or goes on. */
  pauseSending(isPaused: boolean): void;
  /**
   * Ends the sign-in. Once that is certain, it runs `whenEnded` before the app forgets who was signed
   * in. False: refused, or no answer.
   */
  end(whenEnded: () => Promise<void>): Promise<boolean>;
  ask(): Promise<SignInAnswer>;
  /** Deletes everything of this account in this browser. Rejects if something is left. */
  wipe(): Promise<void>;
}

/** `failed`: nothing was deleted. `copy_left`: signed out, but the deletion has to be repeated. */
export type SignOutResult = 'done' | 'failed' | 'copy_left';

export async function deleteAfterEnd(
  steps: Pick<SignOutSteps, 'mark' | 'unmark' | 'wipe'>,
): Promise<'done' | 'copy_left'> {
  // Even if the mark cannot be written, the messages have to go.
  await steps.mark(true).catch(() => undefined);
  try {
    await steps.wipe();
    await steps.unmark();
    return 'done';
  } catch {
    return 'copy_left';
  }
}

/** After a refusal or a lost answer: only the refresh of the sign-in tells which of them it was. */
export async function resumeSignOut(steps: Omit<SignOutSteps, 'end'>): Promise<SignOutResult> {
  switch (await steps.ask().catch(() => 'no_answer' as const)) {
    case 'ended':
      return deleteAfterEnd(steps);
    case 'live':
      await steps.unmark();
      steps.pauseSending(false);
      return 'failed';
    case 'no_answer':
      return 'failed';
  }
}

export async function runSignOut(steps: SignOutSteps): Promise<SignOutResult> {
  await steps.mark(false);
  steps.pauseSending(true);
  const results: SignOutResult[] = [];
  await steps
    .end(async () => {
      results.push(await deleteAfterEnd(steps));
    })
    .catch(() => false);
  return results[0] ?? resumeSignOut(steps);
}
