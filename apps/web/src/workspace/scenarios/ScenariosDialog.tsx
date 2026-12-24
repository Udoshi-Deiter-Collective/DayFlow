import { type FormEvent, type JSX, useState } from 'react';
import { useBoard } from '../state/boardStore';
import { DEFAULT_SATELLITES } from '../state/satellitesStore';
import { Dialog } from '../ui/Dialog';
import { Icon } from '../ui/Icon';
import { resolveServiceLogoId, ServiceLogo } from '../ui/ServiceLogo';
import { showToast } from '../ui/Toast';
import {
  EDITABLE_SCENARIO_IDS,
  type EditableScenarioId,
  EXTRA_SCENARIO_SERVICES,
  SCENARIOS,
  useScenarios,
} from './scenariosStore';
import './scenarios.css';

export interface ScenariosDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

export function ScenariosDialog({ open, onClose }: ScenariosDialogProps): JSX.Element {
  const { state: boardState } = useBoard();
  const {
    state,
    toggleOrbitInScenario,
    toggleServiceInScenario,
    addCustomPortal,
    removeCustomPortal,
    resetScenarios,
  } = useScenarios();

  const [tab, setTab] = useState<EditableScenarioId>('personal');
  const [customName, setCustomName] = useState('');
  const [customUrl, setCustomUrl] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const bucket = state.scenarios[tab];
  const meta = SCENARIOS.find((s) => s.id === tab);

  const serviceOptions: readonly {
    readonly ref: string;
    readonly label: string;
    readonly url: string;
  }[] = [
    ...DEFAULT_SATELLITES.map((s) => ({ ref: `preset:${s.name}`, label: s.name, url: s.url })),
    ...EXTRA_SCENARIO_SERVICES.filter((s) => s.scenario === tab).map((s) => ({
      ref: s.id,
      label: s.name,
      url: s.url,
    })),
    ...state.customServices
      .filter((c) => c.scenarioHint === tab)
      .map((c) => ({ ref: c.id, label: c.name, url: c.url })),
  ];

  const handleAddCustom = (ev: FormEvent): void => {
    ev.preventDefault();
    const res = addCustomPortal(tab, customName, customUrl);
    if (!res.ok) {
      setFormError(res.error);
      return;
    }
    setFormError(null);
    setCustomName('');
    setCustomUrl('');
    showToast(`Added ${res.service.name} to ${meta?.label ?? tab}`);
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Manage scenarios"
      description={
        meta?.description ?? 'Assign interests and orbiting portals per workspace context.'
      }
    >
      <fieldset className="df-sc-tabs" aria-label="Select scenario to edit">
        {EDITABLE_SCENARIO_IDS.map((sid) => {
          const item = SCENARIOS.find((s) => s.id === sid);
          return (
            <button
              key={sid}
              type="button"
              className="df-cat-chip"
              aria-pressed={tab === sid}
              onClick={() => {
                setTab(sid);
                setFormError(null);
              }}
            >
              {item?.label ?? sid}
            </button>
          );
        })}
      </fieldset>

      <section className="df-sc-section">
        <h3>Interests in {meta?.label ?? tab}</h3>
        <div className="df-sc-chips">
          {boardState.w.map((watch) => {
            const included = bucket.orbits.includes(watch.id);
            return (
              <button
                key={watch.id}
                type="button"
                className="df-cat-chip"
                aria-pressed={included}
                onClick={() => toggleOrbitInScenario(tab, watch.id)}
              >
                {watch.name}
              </button>
            );
          })}
        </div>
      </section>

      <section className="df-sc-section">
        <h3>Orbiting portals ({bucket.services.length} / 16)</h3>
        <div className="df-sc-chips">
          {serviceOptions.map((opt) => {
            const included = bucket.services.includes(opt.ref);
            return (
              <button
                key={opt.ref}
                type="button"
                className="df-cat-chip"
                aria-pressed={included}
                onClick={() => toggleServiceInScenario(tab, opt.ref)}
              >
                <span>{opt.label}</span>
                <ServiceLogo
                  id={resolveServiceLogoId({ id: opt.ref, name: opt.label, url: opt.url })}
                  size={14}
                />
              </button>
            );
          })}
        </div>
      </section>

      <section className="df-sc-section">
        <h3>Add custom HTTPS portal</h3>
        <form className="df-sc-form" onSubmit={handleAddCustom}>
          <label>
            <span>Label</span>
            <input
              type="text"
              className="df-ws-search-input"
              placeholder="e.g. Company Wiki"
              maxLength={24}
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
            />
          </label>
          <label>
            <span>URL (https://)</span>
            <input
              type="url"
              className="df-ws-search-input"
              placeholder="https://portal.example.com/"
              value={customUrl}
              onChange={(e) => setCustomUrl(e.target.value)}
            />
          </label>
          <button type="submit" className="df-ws-action-btn df-ws-action-btn--primary">
            <Icon name="plus" size={14} />
            <span>Add</span>
          </button>
        </form>
        {formError ? <p className="df-sc-error">{formError}</p> : null}
        {state.customServices.length > 0 ? (
          <div className="df-sc-chips" style={{ marginTop: 8 }}>
            {state.customServices.map((c) => (
              <button
                key={c.id}
                type="button"
                className="df-ws-action-btn"
                aria-label={`Remove custom portal ${c.name}`}
                onClick={() => {
                  removeCustomPortal(c.id);
                  showToast(`Removed ${c.name}`);
                }}
              >
                <Icon name="x" size={12} />
                <span>{c.name}</span>
                <ServiceLogo id={resolveServiceLogoId({ name: c.name, url: c.url })} size={14} />
              </button>
            ))}
          </div>
        ) : null}
      </section>

      <div className="df-sc-foot">
        <button
          type="button"
          className="df-ws-action-btn"
          onClick={() => {
            resetScenarios();
            showToast('Scenarios reset to defaults');
          }}
        >
          Reset defaults
        </button>
        <button
          type="button"
          className="df-ws-action-btn df-ws-action-btn--primary"
          onClick={onClose}
        >
          Done
        </button>
      </div>
    </Dialog>
  );
}
