/**
 * The tuning profile the workspace's live engine boots with. Until 05-18 bridges the workspace's
 * Tune dialog into a core `TuningProfile`, the engine runs the built-in Orient preset with the
 * workspace's default intake (72 h half-life; drop cap 5, the core step nearest the workspace's 4)
 * and no Source Faucet closed.
 * Imported only from the lazily loaded engine path, so `@dayflow/core` stays out of the main chunk.
 */

import { BUILT_IN_PRESETS, type TuningProfile } from '@dayflow/core';

export const WORKSPACE_ENGINE_PROFILE: TuningProfile = {
  schemaVersion: 1,
  profileId: 'workspace-default',
  disclosureLevel: 'L1',
  activePreset: 'orient',
  salienceOffsets: BUILT_IN_PRESETS.orient,
  intake: {
    halfLifeHours: 72,
    diversityFloorPct: 20,
    indieBias: 50,
    dropCap: 5,
    calmHeadlines: false,
    scrollFriction: 'finite',
    intentionalGate: { enabled: false, gatedSourceIds: [], releaseCondition: 'manual_release' },
  },
  attention: {
    density: 'comfortable',
    bandwidth: 'orient_30s',
    horizonLens: 'baseline_30d',
    sensory: 'standard',
    interruptPreset: 'important',
    refreshMultiplier: 1,
    attentionBudgetMin: null,
    privacyCurtainActive: false,
    essentialOnlyActive: false,
    rapidKeyboardTriage: false,
  },
  chronotype: 'midday',
  schedule: [],
  aiAutonomy: 'off',
  lockedKnobs: [],
  // A fixed stamp: the engine never reads an ambient clock, and this profile is a constant.
  updatedAt: '2026-01-01T00:00:00.000Z',
};
