import { describe, expect, it, vi } from 'vitest';
import {
  DICTATION_TOOLS,
  type DictationPort,
  dictationCommand,
  dictationContext,
  isDictationTool,
  runDictationTool,
} from './glanceDictation';
import { DICTATION_OFFERS } from './glanceSurfaceContext';

const port = (over: Partial<DictationPort> = {}) => ({
  saveTask: vi.fn(async () => ({ id: '1', kind: 'Task' as const, text: 'x' })),
  saveNote: vi.fn(async () => ({ id: '2', kind: 'Note' as const, text: 'x' })),
  addToPage: vi.fn(async () => null),
  ...over,
});

describe('dictation', () => {
  it('starts from what the Tasks and Notebook tabs offer', () => {
    expect(dictationCommand(DICTATION_OFFERS.tasks?.prompt ?? '')).toBe('task');
    expect(dictationCommand(DICTATION_OFFERS.notebook?.prompt ?? '')).toBe('note');
    expect(dictationCommand('/dictate email')).toBeNull();
    expect(dictationCommand('please /dictate task')).toBeNull();
  });

  it('can only add: a task, a page, or text on the open page', () => {
    expect(DICTATION_TOOLS.map((t) => t.name)).toEqual([
      'save_task',
      'save_note',
      'add_to_open_page',
    ]);
    expect(isDictationTool({ name: 'delete_task' })).toBe(false);
  });

  it('tells the model the day, and whether a page is open', () => {
    const now = new Date(2026, 5, 19, 9, 5);
    const context = dictationContext('note', false, now);
    expect(context).toContain('Friday, 2026-06-19, and it is 09:05');
    expect(context).toContain('No page is open');
    expect(dictationContext('note', true, now)).toContain('call add_to_open_page');
  });

  it('saves a task with its date and priority', async () => {
    const p = port();
    const onSaved = vi.fn();
    const args = { title: ' Call the lab ', due: '2026-06-19 15:00', priority: 'high' };
    expect(await runDictationTool({ name: 'save_task', args }, p, onSaved)).toEqual({ ok: true });
    expect(p.saveTask).toHaveBeenCalledWith({
      title: 'Call the lab',
      due: '2026-06-19 15:00',
      priority: 'high',
    });
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it('keeps every word of a note, and names one without a title after its first words', async () => {
    const p = port();
    const text = 'So the garden needs, um, new soil before the roses go in';
    await runDictationTool({ name: 'save_note', args: { text } }, p, vi.fn());
    expect(p.saveNote).toHaveBeenCalledWith('So the garden needs, um, new', text);
  });

  it('reports what was not saved', async () => {
    const onSaved = vi.fn();
    const failing = port({ saveTask: async () => Promise.reject(new Error('x')) });
    const run = (name: string, args: Record<string, unknown>) =>
      runDictationTool({ name, args }, failing, onSaved);
    expect(await run('save_task', { title: 'a' })).toMatchObject({ ok: false });
    expect(await run('save_task', { title: 7 })).toMatchObject({ ok: false });
    expect(await run('add_to_open_page', { text: 'a' })).toMatchObject({ ok: false });
    expect(onSaved).not.toHaveBeenCalled();
  });
});
