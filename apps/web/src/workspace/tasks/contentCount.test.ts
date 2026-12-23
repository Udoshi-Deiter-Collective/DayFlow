import { expect, it } from 'vitest';
import { contentCount } from './contentCount';

it('counts tasks and pages in words', () => {
  expect(contentCount(2, 1)).toBe('2 tasks and 1 page');
  expect(contentCount(1, 0)).toBe('1 task');
  expect(contentCount(0, 3)).toBe('3 pages');
  expect(contentCount(0, 0)).toBe('nothing');
});
