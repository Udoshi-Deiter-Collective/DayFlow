import { describeTuningProfile, type SensoryMode, type TuningProfile } from '@dayflow/core';
import type { TuneActionId } from '@dayflow/ui';
import { type JSX, useId } from 'react';
import { useDispatch } from '../../actions/ActionDispatchProvider';
import { useBoard } from '../../state/boardStore';

const MODES: readonly (readonly [SensoryMode, string, TuneActionId])[] = [
  ['standard', 'Standard', 'tune:sensory-standard'],
  ['still', 'Still', 'tune:sensory-still'],
  ['texture_first', 'Texture first', 'tune:sensory-texture'],
];

/** The one-line description core gives each mode (the same words the Simple Motion card uses). */
const describeMode = (profile: TuningProfile, mode: SensoryMode): string =>
  describeTuningProfile({
    ...profile,
    attention: { ...profile.attention, sensory: mode },
  }).cards.find((c) => c.id === 'sensory')?.body ?? '';

/**
 * The Sensory Governor (TUNE-03): Standard, Still (BOARD-08's layout latch: 10-tick dwell, at most
 * one move an hour, ambient motion frozen) and Texture first. A native radio group, so arrow keys
 * move between modes; each choice dispatches its registry action, which writes core
 * `attention.sensory` with a ledgered reason.
 */
export function SensoryGovernor(): JSX.Element {
  const { coreTuning } = useBoard();
  const dispatch = useDispatch();
  const name = useId();
  const current = coreTuning.attention.sensory;
  return (
    <fieldset className="df-tune-radios" data-tune-sensory={current}>
      <legend className="df-tune-card__label">Sensory Governor</legend>
      {MODES.map(([mode, label, action]) => {
        const descId = `${name}-${mode}`;
        return (
          <label key={mode} className="df-tune-radio">
            <input
              type="radio"
              name={name}
              value={mode}
              checked={current === mode}
              aria-describedby={descId}
              data-action={action}
              onChange={() => dispatch(action, { source: 'button' })}
            />
            <span className="df-tune-radio__text">
              <span className="df-tune-radio__label">{label}</span>
              <span id={descId} className="df-tune-card__body">
                {describeMode(coreTuning, mode)}
              </span>
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}
