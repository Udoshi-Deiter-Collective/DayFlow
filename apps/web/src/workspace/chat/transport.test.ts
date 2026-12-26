import { describe, expect, it } from 'vitest';
import type { Message } from './api';
import { relayTransport } from './transport';

describe('a message from the relay', () => {
  it('cannot say of itself that it was encrypted', () => {
    const claimed = { id: 1, isEncrypted: true } as Message;
    expect(relayTransport.fromRelay(claimed).isEncrypted).toBeUndefined();
  });
});
