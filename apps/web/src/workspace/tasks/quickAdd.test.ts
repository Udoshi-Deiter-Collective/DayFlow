import { describe, expect, it } from 'vitest';
import { parseQuickAdd } from './quickAdd';

/** A Wednesday. */
const NOW = new Date(2026, 11, 23, 10, 0);
const parse = (text: string) => parseQuickAdd(text, NOW);
const on = (date: string, time: string | null = null) => ({ date, time });

describe('parseQuickAdd', () => {
  it.each([
    ['Call lab friday 3pm', { title: 'Call lab', due: on('2026-12-25', '15:00') }],
    [
      'Renew passport !high #travel',
      { title: 'Renew passport', priority: 'high', tags: ['travel'], due: null },
    ],
    ['Water plants every week', { title: 'Water plants', repeat: 'weekly', due: on('2026-12-23') }],
    ['Read "May report"', { title: 'Read "May report"', due: null }],
    ['Read "friday notes" tomorrow', { title: 'Read "friday notes"', due: on('2026-12-24') }],
    ['tomorrow', { title: 'tomorrow', due: null }],
    ['Send invoice by monday', { title: 'Send invoice', due: on('2026-12-28') }],
    [
      'Stand-up every weekday at 9am',
      { title: 'Stand-up', repeat: 'weekday', due: on('2026-12-24', '09:00') },
    ],
    ['Team review every friday', { title: 'Team review', repeat: 'weekly', due: on('2026-12-25') }],
    ['Pay rent on Jan 1 monthly', { title: 'Pay rent', repeat: 'monthly', due: on('2027-01-01') }],
    ['Read the daily report', { title: 'Read the daily report', repeat: 'none', due: null }],
    ['Plan May budget', { title: 'Plan May budget', due: null }],
    ['Fix #123', { title: 'Fix #123', tags: [] }],
    ['Buy 3 apples', { title: 'Buy 3 apples', due: null }],
    ['Check oven in 2 hours', { title: 'Check oven', due: on('2026-12-23', '12:00') }],
  ])('%s', (text, expected) => {
    expect(parse(text)).toMatchObject(expected);
  });

  it('leaves plain text alone', () => {
    expect(parse('  Buy   milk ')).toEqual({
      title: 'Buy milk',
      due: null,
      repeat: 'none',
      priority: 'normal',
      tags: [],
    });
  });

  it('is empty for blank input and caps very long titles', () => {
    expect(parse('   ').title).toBe('');
    expect(parse('x'.repeat(900)).title).toHaveLength(500);
  });
});
