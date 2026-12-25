import { describe, expect, it } from 'vitest';
import { AUDIT_LABELS } from '../api/authApi';
import { MESSENGER_AUDIT_LABELS } from './messengerAuditLabels';

describe('the messenger in the security log', () => {
  it('says "Started messages again"', () => {
    expect(MESSENGER_AUDIT_LABELS['messenger.restarted']).toBe('Started messages again');
  });

  it('never says that nothing was changed about a start that worked', () => {
    expect(MESSENGER_AUDIT_LABELS['messenger.restart_refused']).toContain('nothing was changed');
    expect(MESSENGER_AUDIT_LABELS['messenger.restarted']).not.toContain('nothing');
  });

  it('names every event of the wait and of the identity check', () => {
    expect(Object.keys(MESSENGER_AUDIT_LABELS).sort()).toEqual([
      'messenger.identity_check_failed',
      'messenger.identity_check_passed',
      'messenger.restart_refused',
      'messenger.restarted',
      'messenger.wait_ended',
      'messenger.wait_started',
      'messenger.wait_stopped',
    ]);
  });

  it('shares no event with the labels that every start loads', () => {
    for (const event of Object.keys(MESSENGER_AUDIT_LABELS)) {
      expect(AUDIT_LABELS[event]).toBeUndefined();
    }
  });
});
