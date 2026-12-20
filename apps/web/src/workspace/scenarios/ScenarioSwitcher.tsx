import type { JSX } from 'react';
import { Icon } from '../ui/Icon';
import { SCENARIOS, useScenarios } from './scenariosStore';
import './scenarios.css';

export interface ScenarioSwitcherProps {
  readonly onOpenEditor: () => void;
}

/**
 * Topbar center scenario switcher (`Personal | Work | School | ALL` + Manage button).
 */
export function ScenarioSwitcher({ onOpenEditor }: ScenarioSwitcherProps): JSX.Element {
  const { state, toggleScenario } = useScenarios();

  return (
    <fieldset className="df-scenario-bar" aria-label="Workspace scenarios">
      {SCENARIOS.map((sc) => {
        const pressed = state.active.includes(sc.id);
        return (
          <button
            key={sc.id}
            type="button"
            className="df-scenario-pill"
            aria-pressed={pressed}
            title={sc.description}
            onClick={() => toggleScenario(sc.id)}
          >
            {sc.label}
          </button>
        );
      })}
      <button
        type="button"
        className="df-scenario-manage"
        aria-label="Manage scenarios"
        title="Manage scenarios"
        onClick={onOpenEditor}
      >
        <Icon name="sliders-horizontal" size={14} />
      </button>
    </fieldset>
  );
}
