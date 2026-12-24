/**
 * ADR-0014, exemption 5: when Glance's looping animations may run. The loops themselves are in
 * `glance-workspace.css`; every one of them stops under `data-motion="frozen"`.
 *
 * Idle loops are decoration, so any freeze trigger holds them, and so does Glance's own panel being
 * open. Loops that show Glance listening, thinking or speaking were asked for by the user, who is
 * then necessarily pointing at it or typing into it, so pointer and focus alone do not stop those.
 */

import { useSyncExternalStore } from 'react';
import { type FreezeReason, motionFreeze } from '../orbit/motionFreeze';
import { type GlanceAvatarState, useGlancePresence } from './glancePresence';

export type GlanceMotion = 'ambient' | 'active' | 'frozen';

export interface GlanceMotionInput {
  readonly state: GlanceAvatarState;
  readonly open: boolean;
  /** The user's Still motion setting. The Orbit stage reports it too, but only while mounted. */
  readonly stillMotion: boolean;
  /** Reduced motion or a hidden page, read directly because the stage may not be mounted. */
  readonly halted: boolean;
  readonly reasons: readonly FreezeReason[];
}

export const glanceMotion = ({
  state,
  open,
  stillMotion,
  halted,
  reasons,
}: GlanceMotionInput): GlanceMotion => {
  if (stillMotion || halted) return 'frozen';
  if (state === 'idle') return open || reasons.length > 0 ? 'frozen' : 'ambient';
  return reasons.every((r) => r === 'pointer' || r === 'focus') ? 'active' : 'frozen';
};

const reducedMotion = (): MediaQueryList | undefined =>
  window.matchMedia?.('(prefers-reduced-motion: reduce)');
const subscribeHalted = (fn: () => void): (() => void) => {
  const query = reducedMotion();
  query?.addEventListener('change', fn);
  document.addEventListener('visibilitychange', fn);
  return () => {
    query?.removeEventListener('change', fn);
    document.removeEventListener('visibilitychange', fn);
  };
};
const isHalted = (): boolean => document.hidden || (reducedMotion()?.matches ?? false);

export const useGlanceMotion = (open: boolean, stillMotion: boolean): GlanceMotion => {
  const { state } = useGlancePresence();
  const reasons = useSyncExternalStore(motionFreeze.subscribe, motionFreeze.getSnapshot);
  const halted = useSyncExternalStore(subscribeHalted, isHalted);
  return glanceMotion({ state, open, stillMotion, halted, reasons });
};
