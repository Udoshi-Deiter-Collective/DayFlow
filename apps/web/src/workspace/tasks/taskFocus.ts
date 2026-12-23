/** Open one task in the Hub's Tasks tab, from anywhere in the app. */

import { createFocusRequests } from '../state/focusRequest';

export const {
  focus: focusTask,
  consume: consumeTaskFocus,
  useFocus: useTaskFocus,
} = createFocusRequests();
