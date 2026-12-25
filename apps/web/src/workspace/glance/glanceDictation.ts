/**
 * Dictating a task or a note in Glance Live: what the model is told, the few things it may save, and
 * the checks on what it asks for. It can add a task, add a page, and add text to the open page.
 * There is no tool that changes, deletes or sends anything.
 */

import { toLocalDate } from '../../content-host/task-dates';
import type { DictationKind } from './glanceSurfaceContext';
import type { LiveToolCall, LiveToolDeclaration } from './glanceVoice';

export interface DictatedTask {
  readonly title: string;
  readonly due: string | null;
  readonly priority: 'low' | 'normal' | 'high';
}

export interface SavedDictation {
  readonly id: string;
  readonly kind: 'Task' | 'Note' | 'Added to page';
  readonly text: string;
}

/** Each one resolves to what was saved, or null when it was not. */
export interface DictationPort {
  saveTask(task: DictatedTask): Promise<SavedDictation | null>;
  saveNote(title: string, text: string): Promise<SavedDictation | null>;
  /** Null as well when no page is open. */
  addToPage(text: string): Promise<SavedDictation | null>;
}

const text = (description: string): Readonly<Record<string, unknown>> => ({
  type: 'STRING',
  description,
});

export const DICTATION_TOOLS: readonly LiveToolDeclaration[] = [
  {
    name: 'save_task',
    description: 'Adds one task to the task list. Call it once for each task.',
    parameters: {
      type: 'OBJECT',
      properties: {
        title: text('What is to be done, in the words of the speaker, without the date.'),
        due: text('Only when a day or time was said: YYYY-MM-DD, or YYYY-MM-DD HH:mm.'),
        priority: { type: 'STRING', enum: ['low', 'normal', 'high'] },
      },
      required: ['title'],
    },
  },
  {
    name: 'save_note',
    description: 'Adds a new page to the notebook.',
    parameters: {
      type: 'OBJECT',
      properties: {
        title: text('A short title of a few words.'),
        text: text('Everything that was dictated, word for word.'),
      },
      required: ['title', 'text'],
    },
  },
  {
    name: 'add_to_open_page',
    description: 'Adds text at the end of the notebook page that is open now.',
    parameters: {
      type: 'OBJECT',
      properties: { text: text('Everything that was dictated, word for word.') },
      required: ['text'],
    },
  },
];

const NAMES = new Set(DICTATION_TOOLS.map((tool) => tool.name));
export const isDictationTool = (call: LiveToolCall): boolean => NAMES.has(call.name);

/** `/dictate task`, sent by the Hub's Tasks and Notebook tabs. */
export const dictationCommand = (input: string): DictationKind | null => {
  const kind = /^\/dictate (task|note)$/i.exec(input.trim())?.[1]?.toLowerCase();
  return kind === 'task' || kind === 'note' ? kind : null;
};

export const dictationContext = (kind: DictationKind, pageOpen: boolean, now: Date): string => {
  const time = now.toTimeString().slice(0, 5);
  const day = now.toLocaleDateString('en-US', { weekday: 'long' });
  return [
    `DICTATION MODE. The user pressed a button to dictate a ${kind}. Your job is to take it down and save it.`,
    'For this call the user allows save_task, save_note and add_to_open_page. Saving with them needs no confirmation: the user sees each save and can undo it. This replaces the read-only rule for these three tools only.',
    `Today is ${day}, ${toLocalDate(now)}, and it is ${time} for the user. Turn "tomorrow" or "Friday at three" into a date.`,
    'As soon as a task is clear, call save_task at once. Ask one short question only if what is to be done is missing. Never ask for a date or a priority.',
    `For a note, wait until the user has finished, then call save_note. ${
      pageOpen
        ? 'If the user asks to add to this page or the open page, call add_to_open_page instead.'
        : 'No page is open to add to.'
    }`,
    "Keep the speaker's own words in a note, in their language. Add light punctuation and paragraphs. Do not shorten, summarise, correct or add anything.",
    'After a save, say only a word or two, such as "Saved", and go on listening. If a tool reports an error, tell the user it was not saved.',
    'Say nothing before the user speaks. You cannot change, delete or send anything.',
  ].join('\n');
};

const said = (args: Readonly<Record<string, unknown>>, key: string): string => {
  const value = args[key];
  return typeof value === 'string' ? value.trim() : '';
};

const NOT_SAVED = { ok: false, error: 'It was not saved.' } as const;

export const runDictationTool = async (
  call: LiveToolCall,
  port: DictationPort,
  onSaved: (saved: SavedDictation) => void,
): Promise<Record<string, unknown>> => {
  const args = call.args ?? {};
  const words = said(args, 'text');
  const title = said(args, 'title');
  if ((call.name === 'save_task' ? title : words) === '') {
    return { ok: false, error: 'Nothing was dictated yet.' };
  }
  const priority = said(args, 'priority');
  const save = (): Promise<SavedDictation | null> => {
    switch (call.name) {
      case 'save_task':
        return port.saveTask({
          title,
          due: said(args, 'due') || null,
          priority: priority === 'low' || priority === 'high' ? priority : 'normal',
        });
      case 'save_note':
        return port.saveNote(title || words.split(/\s+/).slice(0, 6).join(' '), words);
      case 'add_to_open_page':
        return port.addToPage(words);
      default:
        return Promise.resolve(null);
    }
  };
  try {
    const saved = await save();
    if (saved === null) {
      return call.name === 'add_to_open_page'
        ? { ok: false, error: 'It was not added. Offer to save it as a new note.' }
        : NOT_SAVED;
    }
    onSaved(saved);
    return { ok: true };
  } catch {
    return NOT_SAVED;
  }
};
