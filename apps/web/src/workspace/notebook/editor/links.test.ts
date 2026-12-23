import { expect, it } from 'vitest';
import { toLinkUrl } from './links';

it.each([
  ['example.org', 'https://example.org/'],
  [' http://a.org/x?y=1 ', 'http://a.org/x?y=1'],
  ['localhost:3000/a', 'https://localhost:3000/a'],
  ['sam@example.org', 'mailto:sam@example.org'],
  ['javascript:alert(1)', null],
  ['data:text/html,hi', null],
  ['file:///etc/passwd', null],
  ['two words', null],
  ['', null],
])('turns %j into %j', (input, expected) => {
  expect(toLinkUrl(input)).toBe(expected);
});
