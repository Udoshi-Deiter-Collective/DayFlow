import type { WhyActionId } from '@dayflow/ui';
import { whyOverlayStore, whyPopoverStore } from '../../why/whyOverlayStore';
import type { ActionHandler } from '../types';

/**
 * Why popover and overlay (05-22, BOARD-03/04). The handlers only move the two React-free stores;
 * the lazily loaded `WhyPopover` / `WhyOverlay` mounted by WorkspaceApp render whatever they hold.
 * `why:explain` needs a target: the dispatcher has resolved it (the button's Watch, else the
 * focused one). Opening the popover closes a latched overlay so only one Why surface shows.
 */
export function useWhyHandlers(): Record<WhyActionId, ActionHandler> {
  return {
    'why:explain': (ctx) => {
      if (ctx.targetId === undefined) return;
      whyOverlayStore.close();
      whyPopoverStore.open(ctx.targetId);
    },
    // W toggles the latch; from the palette or a button "Show why" only ever shows it.
    'why:overlay-latch': (ctx) => {
      whyPopoverStore.close();
      if (ctx.source === 'shortcut' || whyOverlayStore.getSnapshot().mode !== 'latched') {
        whyOverlayStore.latch();
      }
    },
    'why:overlay-close': () => whyOverlayStore.close(),
  };
}
