import { type FormEvent, type JSX, useState } from 'react';
import { useDispatch } from '../actions/ActionDispatchProvider';
import { isSampleWatch } from '../board/watchBindings';
import { useBoard, type WatchChannel } from '../state/boardStore';
import { Icon } from '../ui/Icon';

const CHANNELS: readonly WatchChannel[] = ['Board only', 'Daily brief', 'Alert me'];
const CATEGORIES = [
  'Around town',
  'World news',
  'Tech & work',
  'Fintech',
  'Music',
  'Markets',
  'Culture',
  'Space',
];

export function WatchesView(): JSX.Element {
  const {
    state,
    entries,
    togglePauseWatch,
    setWatchMode,
    addWatch,
    removeWatch,
    toggleQuietHours,
    setAlertLimit,
  } = useBoard();
  const dispatch = useDispatch();

  const [newName, setNewName] = useState('');
  const [newKind, setNewKind] = useState(CATEGORIES[0] ?? 'Tech & work');
  const [newMode, setNewMode] = useState<WatchChannel>('Daily brief');

  const handleAdd = (event: FormEvent): void => {
    event.preventDefault();
    if (!newName.trim()) return;
    addWatch(newName, newKind, newMode);
    setNewName('');
  };

  return (
    <section className="df-subview" aria-label="Watches and alert rules">
      <div className="df-subview__head">
        <div>
          <h1>Watches &amp; alert rules</h1>
          <p className="df-bento-muted">
            Control what reaches your board, daily brief, or immediate alerts. Every override is
            undoable for 30 seconds.
          </p>
        </div>
        <span className="df-ws-badge df-ws-tabular">{state.w.length} watches</span>
      </div>

      <div className="df-subview-grid">
        <section className="df-bento-card">
          <div className="df-bento-card__head">
            <h2 className="df-bento-title">My watches</h2>
          </div>

          <form className="df-watch-add-form" onSubmit={handleAdd}>
            <input
              type="text"
              className="df-ws-search-input"
              maxLength={55}
              aria-label="New watch name"
              placeholder="Add a watch (e.g. Brooklyn jazz shows)…"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
            <select
              className="df-select"
              aria-label="Watch category"
              value={newKind}
              onChange={(e) => setNewKind(e.target.value)}
            >
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <select
              className="df-select"
              aria-label="Watch channel"
              value={newMode}
              onChange={(e) => setNewMode(e.target.value as WatchChannel)}
            >
              {CHANNELS.map((ch) => (
                <option key={ch} value={ch}>
                  {ch}
                </option>
              ))}
            </select>
            <button type="submit" className="df-bento-cta">
              <Icon name="plus" size={14} />
              <span>Add</span>
            </button>
          </form>

          <div className="df-watch-list">
            {state.w.map((watch) => (
              <div
                key={watch.id}
                className={watch.paused ? 'df-watch-row is-paused' : 'df-watch-row'}
              >
                <div className="df-watch-row__info">
                  <strong>
                    {watch.pinned ? '★ ' : ''}
                    {watch.name}
                  </strong>
                  <small>
                    {watch.kind} · {watch.source}
                    {isSampleWatch(watch.id) ? (
                      <>
                        {' '}
                        <span className="df-ws-badge">Sample</span>
                      </>
                    ) : null}
                  </small>
                </div>
                <div className="df-watch-row__controls">
                  <select
                    className="df-select"
                    aria-label={`Delivery channel for ${watch.name}`}
                    value={watch.mode}
                    onChange={(e) => setWatchMode(watch.id, e.target.value as WatchChannel)}
                  >
                    {CHANNELS.map((ch) => (
                      <option key={ch} value={ch}>
                        {ch}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className={watch.pinned ? 'df-ws-icon-btn active' : 'df-ws-icon-btn'}
                    aria-label={watch.pinned ? `Unpin ${watch.name}` : `Pin ${watch.name}`}
                    data-action="widget:pin"
                    onClick={() => dispatch('widget:pin', { targetId: watch.id, source: 'button' })}
                  >
                    <Icon name="sparkles" size={14} />
                  </button>
                  <button
                    type="button"
                    className="df-ws-icon-btn"
                    aria-label={watch.paused ? `Resume ${watch.name}` : `Pause ${watch.name}`}
                    onClick={() => togglePauseWatch(watch.id)}
                  >
                    <Icon name={watch.paused ? 'play' : 'pause'} size={14} />
                  </button>
                  <button
                    type="button"
                    className="df-ws-icon-btn"
                    aria-label={`Remove ${watch.name}`}
                    onClick={() => removeWatch(watch.id)}
                  >
                    <Icon name="trash-2" size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>

        <aside className="df-bento-col">
          <section className="df-bento-card">
            <div className="df-bento-card__head">
              <h2 className="df-bento-title">Daily alert cap</h2>
            </div>
            <div className="df-tune-pills">
              {[2, 3, 5, 8].map((cap) => (
                <button
                  key={cap}
                  type="button"
                  className={state.limit === cap ? 'df-chip active' : 'df-chip'}
                  aria-pressed={state.limit === cap}
                  onClick={() => setAlertLimit(cap)}
                >
                  {cap} / day
                </button>
              ))}
            </div>
            <button
              type="button"
              className="df-quiet-row"
              aria-pressed={state.quiet}
              onClick={toggleQuietHours}
            >
              <Icon name="moon" size={15} />
              <span className="df-quiet-row__copy">
                <strong>Quiet hours</strong>
                <small className="df-ws-tabular">
                  {state.start} – {state.end}
                </small>
              </span>
              <span className={state.quiet ? 'df-toggle on' : 'df-toggle'} aria-hidden="true" />
            </button>
          </section>

          <section className="df-bento-card">
            <div className="df-bento-card__head">
              <h2 className="df-bento-title">Filtered out</h2>
            </div>
            <div className="df-audit-bars">
              {entries.slice(0, 8).map((entry) => (
                <div key={entry.watch.id} className="df-audit-bar">
                  <span className="df-audit-bar__name">{entry.watch.name}</span>
                  <span className="df-audit-bar__track" aria-hidden="true">
                    <span
                      className="df-audit-bar__fill"
                      style={{
                        width: `${Math.min(100, Math.round((entry.filteredCount / 42) * 100))}%`,
                      }}
                    />
                  </span>
                  <strong className="df-ws-tabular">{entry.filteredCount}</strong>
                </div>
              ))}
            </div>
          </section>
        </aside>
      </div>
    </section>
  );
}
