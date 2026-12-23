import { expect, it } from 'vitest';
import { snippetParts } from './snippet';

it('splits a snippet into plain and matched text', () => {
  expect(snippetParts('Order \u0001potas\u0002sium \u0001<b>\u0002')).toEqual([
    { text: 'Order ', match: false },
    { text: 'potas', match: true },
    { text: 'sium ', match: false },
    { text: '<b>', match: true },
  ]);
  expect(snippetParts('')).toEqual([]);
});
