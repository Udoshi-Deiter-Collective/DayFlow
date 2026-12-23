import { describe, expect, it } from 'vitest';
import { commandText, findTrigger, matchChoices, placeMenu, step } from './suggestionModel';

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
  it('puts an exact label ahead of longer ones', () => {
    const pages = ['Planning', 'My plan', 'Plan'].map((label) => ({ id: label, label }));
    expect(matchChoices(pages, 'plan').map((p) => p.id)).toEqual(['Plan', 'Planning', 'My plan']);
  });
  it('matches nothing when only punctuation is typed', () => {
    expect(ids('/')).toEqual([]);
  });
});

describe('finding the command being typed', () => {
  const slash = (line: string): string | null => findTrigger(line, '/', [' '])?.query ?? null;

  it('starts at the beginning or after a space', () => {
    expect(findTrigger('see /hea', '/', [' '])).toEqual({ index: 4, query: 'hea' });
    expect(slash('/')).toBe('');
    expect(slash('and/or')).toBeNull();
    expect(slash('this / that')).toBeNull();
    expect(slash('plain')).toBeNull();
  });
  it('lets the command itself contain the character', () => {
    expect(slash('/task Give 3/4 dose')).toBe('task Give 3/4 dose');
    expect(slash('/task this / that')).toBe('task this / that');
  });
  it('works anywhere when any character may come before', () => {
    expect(findTrigger('see[[Ward', '[[', null)).toEqual({ index: 3, query: 'Ward' });
  });
  it('gives up on a long line', () => {
    expect(slash(`/${'x'.repeat(201)}`)).toBeNull();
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
