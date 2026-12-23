import { describe, expect, it } from 'vitest';
import { commandText, matchChoices, placeMenu, step } from './suggestionModel';

const ITEMS = [
  { id: 'sub', label: 'Small heading' },
  { id: 'h', label: 'Heading 1', keywords: 'title' },
  { id: 'list', label: 'Bullet list' },
];
const ids = (query: string): readonly string[] => matchChoices(ITEMS, query).map((i) => i.id);

describe('menu matching', () => {
  it('offers everything until something is typed', () => {
    expect(ids('')).toEqual(['sub', 'h', 'list']);
  });
  it('matches word starts and keywords, best label first', () => {
    expect(ids('hea')).toEqual(['h', 'sub']);
    expect(ids('tit')).toEqual(['h']);
    expect(ids('bul li')).toEqual(['list']);
    expect(ids('ullet')).toEqual([]);
  });
  it('stays out of ordinary writing', () => {
    expect(ids(' or that')).toEqual([]);
    expect(ids('/')).toEqual([]);
  });
});

it('wraps at both ends', () => {
  expect([step(0, -1, 3), step(2, 1, 3), step(0, 1, 3), step(0, 1, 0)]).toEqual([2, 0, 1, 0]);
});

it('reads the text after a command', () => {
  expect(commandText('task Call the lab ', 'task')).toBe('Call the lab');
  expect(commandText('task ', 'task')).toBe('');
  expect(commandText('tasks', 'task')).toBeNull();
});

it('keeps the menu inside the window', () => {
  const menu = { width: 200, height: 100 };
  const view = { width: 400, height: 300 };
  expect(placeMenu({ left: 10, top: 20, bottom: 40 }, menu, view)).toEqual({ left: 10, top: 44 });
  expect(placeMenu({ left: 390, top: 250, bottom: 270 }, menu, view)).toEqual({
    left: 192,
    top: 146,
  });
});
