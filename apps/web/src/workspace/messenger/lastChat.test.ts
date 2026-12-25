import { expect, it } from 'vitest';
import { lastChat } from './lastChat';

it('remembers the open chat for the same person only', () => {
  expect(lastChat.get('ann')).toBeNull();
  lastChat.set('ann', '!room');
  expect(lastChat.get('ann')).toBe('!room');
  expect(lastChat.get('ben')).toBeNull();
  lastChat.set('ann', null);
  expect(lastChat.get('ann')).toBeNull();
});
