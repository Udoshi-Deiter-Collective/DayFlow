/** Open one page in the Hub's Notebook tab, from anywhere in the app. */

import { createFocusRequests } from '../state/focusRequest';

export const {
  focus: focusPage,
  consume: consumePageFocus,
  useFocus: usePageFocus,
} = createFocusRequests();
