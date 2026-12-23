import { expect, it } from 'vitest';
import { fileNameFrom } from './contentFiles';

it('turns any title into a safe file name', () => {
  expect(fileNameFrom('Rounds: 3/4 "ICU"?')).toBe('Rounds 3 4 ICU');
  expect(fileNameFrom('../../etc/passwd')).toBe('etc passwd');
  expect(fileNameFrom(' \n ')).toBe('Untitled');
  expect(fileNameFrom('CON')).toBe('CON_');
  expect(fileNameFrom('é'.repeat(200))).toHaveLength(80);
  expect(fileNameFrom('Ends with dots...')).toBe('Ends with dots');
});
