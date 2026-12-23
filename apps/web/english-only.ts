import type { Plugin } from 'vite';

/** One language's messages in React Aria, such as `react-aria/dist/private/intl/dnd/fr-FR.mjs`. */
const MESSAGES =
  /[\\/]react-(?:aria|stately)(?:-components)?[\\/].*[\\/]intl[\\/].*[a-z]{2}-[A-Z]{2}\.m?js$/;

/**
 * Leave React Aria's translations out of the build. DayFlow's interface is English only, so they
 * would add download size and give screen readers a second language. React Aria skips empty entries
 * and falls back to en-US. Remove this when DayFlow is translated.
 */
export function englishOnly(): Plugin {
  return {
    name: 'dayflow-english-only',
    apply: 'build',
    enforce: 'pre',
    load: (id) =>
      MESSAGES.test(id) && !/en-US\.m?js$/.test(id) ? 'export default undefined;' : null,
  };
}
