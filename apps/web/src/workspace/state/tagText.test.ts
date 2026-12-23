import { expect, it } from 'vitest';
import { parseTags } from './tagText';

it('reads tags and explains what cannot be saved', () => {
  expect(parseTags(' #work, home ,, work')).toEqual(['work', 'home']);
  expect(parseTags('')).toEqual([]);
  expect(parseTags('x'.repeat(41))).toBe('Keep each tag under 41 characters');
  expect(parseTags(Array.from({ length: 21 }, (_, i) => `t${i}`).join())).toBe(
    'Use at most 20 tags',
  );
});
