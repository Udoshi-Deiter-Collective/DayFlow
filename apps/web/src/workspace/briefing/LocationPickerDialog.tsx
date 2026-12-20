import { type JSX, useEffect, useState } from 'react';
import type { WorkspaceLocale } from '../api/newsApi';
import { useBoard } from '../state/boardStore';
import { Dialog } from '../ui/Dialog';
import { showToast } from '../ui/Toast';
import { defaultUnitsForCountry, OFFLINE_LOCALES, searchLocations } from './briefingUtils';
import './briefing.css';

export interface LocationPickerDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

export function LocationPickerDialog({ open, onClose }: LocationPickerDialogProps): JSX.Element {
  const { state, setLocale, setUnits } = useBoard();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<readonly WorkspaceLocale[]>(OFFLINE_LOCALES);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const timer = window.setTimeout(() => {
      setSearching(true);
      void searchLocations(query).then((list) => {
        if (active) {
          setResults(list);
          setSearching(false);
        }
      });
    }, 180);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [open, query]);

  const handleSelect = (loc: WorkspaceLocale): void => {
    setLocale(loc);
    setUnits(defaultUnitsForCountry(loc.countryCode));
    showToast(`Location set to ${loc.name}`);
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Choose location"
      description="Updates live local weather, automatic °F/°C units, local news desk, and the 3D globe beacon."
    >
      <input
        type="search"
        className="df-ws-search-input"
        aria-label="Search city or region"
        placeholder="Search any city (e.g. London, Tokyo, Austin, Bengaluru)…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />

      <div className="df-loc-list">
        {searching ? <p className="df-loc-row__sub">Searching Open-Meteo geocoding…</p> : null}
        {results.map((loc) => {
          const isCurrent = loc.id === state.locale.id;
          return (
            <button
              key={loc.id}
              type="button"
              className="df-loc-row"
              aria-current={isCurrent ? 'true' : undefined}
              onClick={() => handleSelect(loc)}
            >
              <div>
                <strong>{loc.name}</strong>
                <div className="df-loc-row__sub">
                  {[loc.admin1, loc.country].filter(Boolean).join(', ')}
                </div>
              </div>
              <span className="df-loc-row__sub df-ws-tabular">
                {defaultUnitsForCountry(loc.countryCode) === 'imperial' ? '°F' : '°C'}
              </span>
            </button>
          );
        })}
      </div>
    </Dialog>
  );
}
