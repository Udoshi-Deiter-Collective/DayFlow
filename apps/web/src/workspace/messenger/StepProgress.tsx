import type { JSX } from 'react';

/** Steps, never a percentage that nobody measured. The words beside it are the screen's status. */
export const StepProgress = ({
  step,
  of,
  label,
}: {
  readonly step: number;
  readonly of: number;
  readonly label: string;
}): JSX.Element => (
  <progress className="df-msg__progress" aria-label={label} max={of} value={step - 0.5} />
);
