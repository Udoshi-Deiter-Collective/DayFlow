import { type JSX, useMemo, useState } from 'react';
import type { WorkspaceRoute } from '../router';
import { useBoard } from '../state/boardStore';
import { Icon } from '../ui/Icon';
import { showToast } from '../ui/Toast';

export interface SavedViewProps {
  readonly onNavigate: (route: WorkspaceRoute) => void;
}

export function SavedView({ onNavigate }: SavedViewProps): JSX.Element {
  const { bookmarks, toggleBookmark } = useBoard();
  const [chip, setChip] = useState('All');

  const categories = useMemo(
    () => ['All', ...Array.from(new Set(bookmarks.map((b) => b.kind)))],
    [bookmarks],
  );

  const visible = useMemo(
    () => (chip === 'All' ? bookmarks : bookmarks.filter((b) => b.kind === chip)),
    [bookmarks, chip],
  );

  const handleExportDigest = (): void => {
    if (bookmarks.length === 0) return;
    const lines = [
      '# DayFlow Saved Digest',
      `Exported: ${new Date().toISOString()}`,
      '',
      ...bookmarks.map(
        (b) =>
          `- **${b.headline}** (${b.source} · ${b.kind})${b.url ? ` — ${b.url}` : ''}\n  ${b.dek}`,
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'dayflow-saved-digest.md';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Exported dayflow-saved-digest.md');
  };

  return (
    <section className="df-subview" aria-label="Saved bookmarks">
      <div className="df-subview__head">
        <div>
          <h1>Saved bookmarks</h1>
          <p className="df-bento-muted">
            Stories you saved from Overview or Orbit, ready for offline Markdown digest export.
          </p>
        </div>
        <div className="df-bento-head-actions">
          <button
            type="button"
            className="df-bento-pill-btn"
            disabled={bookmarks.length === 0}
            onClick={handleExportDigest}
          >
            <Icon name="newspaper" size={14} />
            <span>Export digest (.md)</span>
          </button>
        </div>
      </div>

      <section className="df-bento-card">
        {categories.length > 1 ? (
          <fieldset className="df-chipset" aria-label="Bookmark categories">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                className={chip === cat ? 'df-chip active' : 'df-chip'}
                onClick={() => setChip(cat)}
              >
                {cat}
              </button>
            ))}
          </fieldset>
        ) : null}

        {visible.length > 0 ? (
          <div className="df-feed-list">
            {visible.map((story) => (
              <article key={story.id} className="df-feed-item">
                <div className="df-feed-item__meta">
                  <span className="df-ws-badge">{story.source}</span>
                  <span className="df-bento-muted">{story.kind}</span>
                  <span className="df-bento-muted">{story.age}</span>
                </div>
                <div className="df-feed-item__row">
                  <div className="df-feed-item__text">
                    <h3>{story.headline}</h3>
                    <p>{story.dek}</p>
                  </div>
                  <div className="df-feed-item__actions">
                    <button
                      type="button"
                      className="df-ws-icon-btn active"
                      aria-label="Remove bookmark"
                      onClick={() => toggleBookmark(story)}
                    >
                      <Icon name="bookmark" size={14} />
                    </button>
                    {story.url ? (
                      <a
                        className="df-ws-icon-btn"
                        href={story.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Read at ${story.source}`}
                      >
                        <Icon name="arrow-up-right" size={14} />
                      </a>
                    ) : null}
                  </div>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="df-empty-state">
            <h2>No bookmarks saved yet</h2>
            <p className="df-bento-muted">
              Tap the bookmark icon on any story in Overview to save it here.
            </p>
            <button
              type="button"
              className="df-bento-pill-btn"
              onClick={() => onNavigate('overview')}
            >
              Back to Overview
            </button>
          </div>
        )}
      </section>
    </section>
  );
}
