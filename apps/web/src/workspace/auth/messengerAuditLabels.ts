/**
 * The messenger's lines in the security log (03-UI-SPEC M1). They live here and not beside the
 * other labels, because those are part of what every start of the app loads.
 */
export const MESSENGER_AUDIT_LABELS: Readonly<Record<string, string>> = {
  'messenger.restarted': 'Started messages again',
  'messenger.restart_refused': 'Tried to start messages again; nothing was changed',
  'messenger.identity_check_passed': 'Passed the identity check to start messages again',
  'messenger.identity_check_failed': 'Failed the identity check to start messages again',
  'messenger.wait_started': 'Started the wait to start messages again',
  'messenger.wait_stopped': 'Stopped the wait to start messages again',
  'messenger.wait_ended': 'The wait to start messages again ended',
};
