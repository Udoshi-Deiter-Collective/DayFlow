import { describe, expect, it } from 'vitest';
import { handoffs } from './handoff';

describe('handoffs', () => {
  it('offers iMessage on Apple devices only', () => {
    expect(handoffs('Mozilla/5.0 (iPhone)').map((h) => h.app)).toContain('imessage');
    expect(handoffs('Mozilla/5.0 (Windows NT 10.0)').map((h) => h.app)).not.toContain('imessage');
  });

  it('puts nothing of ours into an address', () => {
    for (const { href } of handoffs('iPhone')) expect(href).not.toMatch(/[?#&]/);
  });
});
