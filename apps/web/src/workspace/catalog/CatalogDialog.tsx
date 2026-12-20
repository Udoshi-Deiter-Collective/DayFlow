import { type JSX, useMemo, useState } from 'react';
import { useBoard } from '../state/boardStore';
import { Dialog } from '../ui/Dialog';
import { Icon } from '../ui/Icon';
import { showToast } from '../ui/Toast';
import { CATALOG_AREAS, type CatalogArea } from './catalogData';
import { catalogAreaToWatch, catalogWatchId } from './catalogHelpers';
import './catalog.css';

export interface CatalogDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

const BROWSEABLE_AREAS = CATALOG_AREAS.filter((area) => area.type !== 'Sites');

export function CatalogDialog({ open, onClose }: CatalogDialogProps): JSX.Element {
  const { state, upsertWatch, togglePauseWatch } = useBoard();
  const [query, setQuery] = useState('');
  const [selectedGroup, setSelectedGroup] = useState<string>('All');

  const groups = useMemo(
    () => ['All', ...Array.from(new Set(BROWSEABLE_AREAS.map((a) => a.group)))],
    [],
  );

  const activeWatchIds = useMemo(() => {
    const map = new Map<string, boolean>();
    for (const w of state.w) {
      map.set(w.id, !w.paused);
    }
    return map;
  }, [state.w]);

  const filteredAreas = useMemo(() => {
    const q = query.trim().toLowerCase();
    return BROWSEABLE_AREAS.filter((area) => {
      if (selectedGroup !== 'All' && area.group !== selectedGroup) return false;
      if (!q) return true;
      return (
        area.name.toLowerCase().includes(q) ||
        area.group.toLowerCase().includes(q) ||
        area.idea.toLowerCase().includes(q) ||
        area.sites.some(([domain]) => domain.toLowerCase().includes(q))
      );
    });
  }, [query, selectedGroup]);

  const handleToggleArea = (area: CatalogArea): void => {
    const id = catalogWatchId(area);
    const existing = state.w.find((w) => w.id === id);
    if (existing) {
      togglePauseWatch(id);
      return;
    }
    upsertWatch(catalogAreaToWatch(area));
    showToast(`Added ${area.name} to your board`);
  };

  const activeTotal = Array.from(activeWatchIds.values()).filter(Boolean).length;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Interests catalog"
      description="Browse 47 curated areas and 295 verified websites. Active topics feed directly into your Spatial Orbit and Daily Brief."
    >
      <div className="df-cat-toolbar">
        <input
          type="search"
          className="df-ws-search-input"
          aria-label="Search interests catalog"
          placeholder="Search topics, ideas, or domains (e.g. github.com, finance, travel)…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <fieldset className="df-cat-groups" aria-label="Catalog categories">
          {groups.map((group) => (
            <button
              key={group}
              type="button"
              className="df-cat-chip"
              aria-pressed={selectedGroup === group}
              onClick={() => setSelectedGroup(group)}
            >
              {group}
            </button>
          ))}
        </fieldset>
      </div>

      <div className="df-cat-grid">
        {filteredAreas.map((area) => {
          const id = catalogWatchId(area);
          const isActive = activeWatchIds.get(id) === true;
          return (
            <article
              key={area.id}
              className={isActive ? 'df-cat-card df-cat-card--active' : 'df-cat-card'}
            >
              <div>
                <div className="df-cat-card__head">
                  <h3 className="df-cat-card__title">{area.name}</h3>
                  <span className="df-cat-card__group">{area.type}</span>
                </div>
                <p className="df-cat-card__idea">{area.idea}</p>
              </div>
              <div className="df-cat-card__foot">
                <span className="df-cat-card__sites">{area.sites.length} curated sites</span>
                <button
                  type="button"
                  className={
                    isActive ? 'df-ws-action-btn df-ws-action-btn--primary' : 'df-ws-action-btn'
                  }
                  aria-pressed={isActive}
                  onClick={() => handleToggleArea(area)}
                >
                  <Icon name={isActive ? 'check' : 'plus'} size={14} />
                  <span>{isActive ? 'In orbit' : 'Add'}</span>
                </button>
              </div>
            </article>
          );
        })}
      </div>

      <div className="df-cat-summary">
        <span className="df-cat-card__sites">
          Showing {filteredAreas.length} of {BROWSEABLE_AREAS.length} topics · {activeTotal} active
        </span>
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
