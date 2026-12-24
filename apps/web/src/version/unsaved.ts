/** What a reload would lose, and what can be saved before one. */

const savers = new Set<() => Promise<boolean>>();

/** Have something saved before a reload. The function answers whether everything was stored. */
export const saveBeforeReload = (save: () => Promise<boolean>): void => {
  savers.add(save);
};

const SAVE_LIMIT_MS = 5_000;

/** Whether all of it was stored in time. */
export const saveAll = async (): Promise<boolean> => {
  const saved = Promise.all([...savers].map((save) => save().catch(() => false)));
  const late = new Promise<readonly boolean[]>((resolve) => {
    setTimeout(() => resolve([false]), SAVE_LIMIT_MS);
  });
  return (await Promise.race([saved, late])).every(Boolean);
};

type Field = HTMLInputElement | HTMLTextAreaElement;
const FIELDS =
  'textarea, input:not([type]), input[type="text"], input[type="email"], input[type="url"], input[type="tel"], input[type="password"], input[type="number"]';

/** Fields the user typed in. React keeps `defaultValue` equal to `value`, so that alone cannot tell. */
const typed = new WeakSet<EventTarget>();
export const watchTyping = (): void => {
  document.addEventListener(
    'input',
    ({ target }) => {
      if (target !== null) typed.add(target);
    },
    true,
  );
};

/**
 * Typed text that is still in a form, or something marked `data-unsaved`. A field that saves by itself
 * is marked `data-self-saving`. A closed dialog keeps its fields in the Alpha page, and they count for
 * nothing.
 */
export const hasUnsaved = (): boolean =>
  document.querySelector('[data-unsaved]') !== null ||
  [...document.querySelectorAll<Field>(FIELDS)].some(
    (field) =>
      field.value.trim() !== '' &&
      (typed.has(field) || field.value !== field.defaultValue) &&
      !field.readOnly &&
      !field.hasAttribute('data-self-saving') &&
      field.closest('dialog:not([open])') === null,
  );
