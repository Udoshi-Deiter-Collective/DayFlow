import { describe, expect, it } from 'vitest';
import {
  cannotWrite,
  invitedMore,
  madeBy,
  makerHasLeft,
  nameProblem,
  peopleChosen,
  peopleIn,
} from './groupModel';

const NAMES: Readonly<Record<string, string>> = { ann: 'Ann', ben: 'Ben', lea: 'Lea', tom: 'Tom' };
const nameOf = (id: string) => NAMES[id] ?? null;
const group = {
  ...({ kind: 'group', isInvitation: false, creatorId: 'ann' } as const),
  joinedIds: ['lea', 'me', 'ben', 'ann', 'new'],
  invitedIds: ['tom', 'x', 'y'],
};
const contacts = new Set(['ann', 'ben', 'tom']);

describe('who is in a group', () => {
  it('puts the maker first and counts invited people without a name', () => {
    const people = peopleIn(group, 'me', nameOf, contacts);
    expect(people.others.map((p) => p.userId)).toEqual(['ann', 'ben', 'lea', 'tom', 'new']);
    expect(people.others[2]).toMatchObject({ isContact: false, isInvited: false });
    expect(people).toMatchObject({ unnamedInvited: 2, count: 8, hasMakerLeft: false });
    expect(madeBy(people)).toBe('Made by Ann · 8 people');
    expect(invitedMore(1)).toBe('1 more person is invited');
    expect(invitedMore(2)).toBe('2 more people are invited');
  });

  it('knows when the maker has left, and who that was', () => {
    const left = { ...group, joinedIds: ['me', 'ben'] };
    expect(peopleIn(left, 'me', nameOf, contacts).hasMakerLeft).toBe(true);
    expect(madeBy(peopleIn({ ...left, creatorId: 'gone' }, 'me', nameOf, contacts))).toBe(
      '5 people',
    );
    expect(madeBy(peopleIn({ ...left, creatorId: 'me' }, 'me', nameOf, contacts))).toBe(
      'Made by you · 5 people',
    );
    expect(makerHasLeft('Ann')).toContain('Ann made this group and has left.');
  });

  it('says how many were chosen', () => {
    expect([0, 1, 3].map(peopleChosen)).toEqual(['', '1 person chosen', '3 people chosen']);
  });
});

describe('a group in which nobody can write', () => {
  const of = (joinedIds: string[], invitedIds: string[] = []) => ({
    ...group,
    joinedIds,
    invitedIds,
  });
  it.each([
    ['alone', of(['me']), true],
    ['alone, someone invited', of(['me'], ['x']), false],
    ['with a contact', of(['me', 'ben']), false],
    ['with one stranger', of(['me', 'lea'], ['x']), true],
    ['with two strangers', of(['me', 'lea', 'new']), false],
    ['only invited', { ...of(['lea'], ['me']), isInvitation: true }, false],
    ['a chat of two', { ...of(['me', 'lea']), kind: 'direct' as const }, false],
  ])('%s', (_name, chat, expected) => {
    expect(cannotWrite(chat, 'me', contacts)).toBe(expected);
  });
  it('is not claimed while the contacts are unknown', () => {
    expect(cannotWrite(of(['me', 'lea']), 'me', null)).toBe(false);
  });
});

describe('nameProblem', () => {
  it('wants a new name of 1 to 100 signs', () => {
    expect(nameProblem('  ', 'Hiking')).toBe('Give the group a name.');
    expect(nameProblem(' Hiking ', 'Hiking')).toBe('The group has this name already.');
    expect(nameProblem('x'.repeat(101), null)).toBe('A name can have up to 100 characters.');
    expect(nameProblem('🙂'.repeat(100), null)).toBeNull();
    expect(nameProblem('Hiking 2027', 'Hiking')).toBeNull();
    expect(nameProblem('Hiking', null)).toBeNull();
  });
});
