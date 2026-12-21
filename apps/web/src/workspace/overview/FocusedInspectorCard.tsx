import { type JSX, useEffect, useState } from 'react';
import { useDispatch } from '../actions/ActionDispatchProvider';
import { HIDDEN_WATCH, isCurtained } from '../privacy/curtain';
import { MaskedText } from '../privacy/MaskedText';
import type { RankedWatchEntry, WorkspaceStory } from '../state/boardModel';
import { Icon, type IconName } from '../ui/Icon';

export interface FocusedInspectorCardProps {
  readonly entry: RankedWatchEntry | null;
  readonly curtainOn: boolean;
  readonly isBookmarked: (storyId: string) => boolean;
  readonly onToggleBookmark: (story: WorkspaceStory) => void;
  readonly className?: string;
}

const INSPECTOR_ICONS: Readonly<Record<string, IconName>> = {
  local: 'landmark',
  weather: 'cloud-sun',
  world: 'globe',
  culture: 'music-2',
  fintech: 'wallet',
  social: 'radio',
  tech: 'layers',
  space: 'rocket',
  '0': 'music-2',
  '1': 'wallet',
  '2': 'chart-no-axes-combined',
  '3': 'headphones',
  '4': 'rocket',
};

const INSPECTOR_TONES: Readonly<Record<string, string>> = {
  local: 'df-insp-tone--1',
  weather: 'df-insp-tone--4',
  world: 'df-insp-tone--3',
  culture: 'df-insp-tone--5',
  fintech: 'df-insp-tone--7',
  social: 'df-insp-tone--2',
  tech: 'df-insp-tone--6',
  space: 'df-insp-tone--8',
};

const DEFAULT_RELATED_SITES: Readonly<Record<string, readonly string[]>> = {
  local: [
    'gothamist.com',
    'nytimes.com/section/nyregion',
    'patch.com',
    'axios.com/local',
    'wnyc.org',
  ],
  world: ['aljazeera.com', 'bbc.com/news', 'apnews.com', 'reuters.com', 'nytimes.com'],
  weather: ['weather.gov', 'noaa.gov', 'windy.com', 'weather.com', 'wunderground.com'],
  tech: ['theverge.com', 'arstechnica.com', 'techcrunch.com', 'wired.com', 'news.ycombinator.com'],
  fintech: ['coinbase.com', 'bloomberg.com', 'ft.com', 'coindesk.com', 'wsj.com'],
  social: ['reddit.com', 'bsky.app', 'substack.com', 'youtube.com', 'x.com'],
  culture: ['pitchfork.com', 'rollingstone.com', 'vulture.com', 'npr.org/music', 'theatlantic.com'],
  space: ['nasa.gov', 'spacenews.com', 'arstechnica.com/space', 'esa.int'],
};

const FALLBACK_BY_KIND: Readonly<Record<string, readonly string[]>> = {
  'Around town': DEFAULT_RELATED_SITES['local'] ?? [],
  'World news': DEFAULT_RELATED_SITES['world'] ?? [],
  Weather: DEFAULT_RELATED_SITES['weather'] ?? [],
  'Tech & work': DEFAULT_RELATED_SITES['tech'] ?? [],
  Fintech: DEFAULT_RELATED_SITES['fintech'] ?? [],
  Markets: DEFAULT_RELATED_SITES['fintech'] ?? [],
  Social: DEFAULT_RELATED_SITES['social'] ?? [],
  Culture: DEFAULT_RELATED_SITES['culture'] ?? [],
  Music: DEFAULT_RELATED_SITES['culture'] ?? [],
  Space: DEFAULT_RELATED_SITES['space'] ?? [],
};

function domainLabel(domain: string): string {
  return domain.replace(/^www\./, '');
}

/**
 * Editorial Right Inspector shared by Overview (`/next`) and Fullscreen Orbit (`/next/orbit`).
 * Renders the focused topic header, lead story, collapsible Related websites drawer, and
 * stacked live stories below the lead — with Privacy Curtain masking and zero raw debug chrome.
 */
export function FocusedInspectorCard({
  entry,
  curtainOn,
  isBookmarked,
  onToggleBookmark,
  className = 'df-bento-card df-inspector-card',
}: FocusedInspectorCardProps): JSX.Element {
  const dispatch = useDispatch();
  const [imageFailed, setImageFailed] = useState<Record<string, boolean>>({});
  const [relatedState, setRelatedState] = useState<{ watchId: string | null; open: boolean }>({
    watchId: null,
    open: false,
  });
  const [catalogState, setCatalogState] = useState<{
    watchId: string | null;
    domains: readonly string[] | null;
  }>({ watchId: null, domains: null });

  const watchId = entry?.watch.id ?? null;
  const relatedOpen = relatedState.watchId === watchId && relatedState.open;
  const catalogDomains = catalogState.watchId === watchId ? catalogState.domains : null;

  // Lazily pull custom catalog area domains ONLY when user expands Related websites
  useEffect(() => {
    if (!relatedOpen || !watchId || DEFAULT_RELATED_SITES[watchId]) return;
    let active = true;
    void import('../catalog/catalogData')
      .then(({ CATALOG_AREAS }) => {
        if (!active) return;
        const areaMatch = /^area-(\d+)$/.exec(watchId);
        const areaId = areaMatch ? Number(areaMatch[1]) : null;
        const found = areaId ? CATALOG_AREAS.find((a) => a.id === areaId) : null;
        if (found) {
          setCatalogState({
            watchId,
            domains: found.sites
              .filter(([, role]) => role !== 'P')
              .slice(0, 6)
              .map(([domain]) => domain),
          });
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [relatedOpen, watchId]);

  if (!entry) {
    return (
      <article className={className} aria-live="polite">
        <p className="df-bento-muted">No active watches selected.</p>
      </article>
    );
  }

  const masked = isCurtained(entry.watch, curtainOn);
  const watchTitle = masked ? HIDDEN_WATCH : entry.watch.name;
  const lead = entry.leadStory;
  const leadHasImage = Boolean(lead?.image && !imageFailed[lead.id]) && !masked;
  const moreStories = entry.stories.slice(1, 5);
  const iconName = INSPECTOR_ICONS[entry.watch.id] ?? 'radio';
  const toneClass = INSPECTOR_TONES[entry.watch.id] ?? 'df-insp-tone--1';

  const relatedDomains =
    catalogDomains ??
    DEFAULT_RELATED_SITES[entry.watch.id] ??
    FALLBACK_BY_KIND[entry.watch.kind] ??
    [];

  return (
    <article className={className} aria-live="polite">
      <div className="df-bento-card__head">
        <div className="df-bento-title-group">
          <span
            className={`df-inspector-badge ${toneClass}`}
            title={entry.rankItem.whySummary}
            aria-hidden="true"
          >
            <Icon name={iconName} size={13} />
          </span>
          <h2 className="df-bento-title">
            <MaskedText text={entry.watch.name} masked={masked} />
          </h2>
        </div>
        <div className="df-bento-head-actions">
          <button
            type="button"
            className={entry.rankItem.pinned ? 'df-ws-icon-btn active' : 'df-ws-icon-btn'}
            aria-label={entry.rankItem.pinned ? `Unpin ${watchTitle}` : `Pin ${watchTitle} as hero`}
            title={entry.rankItem.pinned ? 'Unpin' : 'Pin as hero'}
            data-action="widget:pin"
            onClick={() => dispatch('widget:pin', { targetId: entry.watch.id, source: 'button' })}
          >
            <Icon name="sparkles" size={14} />
          </button>
          <button
            type="button"
            className="df-ws-icon-btn"
            aria-label={`Mute ${watchTitle} for 24 hours`}
            title="Mute topic for 24h"
            data-action="topic:mute24h"
            onClick={() =>
              dispatch('topic:mute24h', { targetId: entry.watch.id, source: 'button' })
            }
          >
            <Icon name="bell-off" size={14} />
          </button>
        </div>
      </div>

      {lead ? (
        <div className="df-inspector-story">
          {leadHasImage && lead.image ? (
            <img
              className="df-inspector-art"
              src={lead.image}
              alt=""
              onError={() => setImageFailed((prev) => ({ ...prev, [lead.id]: true }))}
            />
          ) : null}
          <h3 className="df-inspector-headline">
            <MaskedText text={lead.headline} masked={masked} />
          </h3>
          <p className="df-bento-muted">
            {lead.source} · {entry.watch.kind} · {lead.age}
          </p>
          <p className="df-inspector-dek">
            <MaskedText text={lead.dek} masked={masked} />
          </p>
          <div className="df-inspector-cta">
            {lead.url ? (
              <a className="df-bento-cta" href={lead.url} target="_blank" rel="noopener noreferrer">
                <span>Read at {lead.source}</span>
                <Icon name="arrow-up-right" size={15} />
              </a>
            ) : null}
            <button
              type="button"
              className={isBookmarked(lead.id) ? 'df-ws-icon-btn active' : 'df-ws-icon-btn'}
              aria-label={isBookmarked(lead.id) ? 'Remove bookmark' : 'Save bookmark'}
              aria-pressed={isBookmarked(lead.id)}
              onClick={() => onToggleBookmark(lead)}
            >
              <Icon name="bookmark" size={15} />
            </button>
          </div>
        </div>
      ) : (
        <p className="df-bento-muted">Quiet watch — no new updates yet.</p>
      )}

      {relatedDomains.length > 0 && !masked ? (
        <details
          key={entry.watch.id}
          className="df-related-sites"
          open={relatedOpen}
          onToggle={(ev) => setRelatedState({ watchId, open: ev.currentTarget.open })}
        >
          <summary className="df-related-sites__summary">
            <span>Related websites</span>
          </summary>
          <div className="df-related-sites__links">
            {relatedDomains.map((domain) => (
              <a
                key={domain}
                className="df-related-site-pill"
                href={`https://${domain}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                <span>{domainLabel(domain)}</span>
                <Icon name="arrow-up-right" size={12} />
              </a>
            ))}
          </div>
        </details>
      ) : null}

      {moreStories.length > 0 ? (
        <section className="df-inspector-more" aria-label="More live stories">
          {moreStories.map((story) => {
            const saved = isBookmarked(story.id);
            return (
              <div key={story.id} className="df-inspector-mini">
                <div className="df-inspector-mini__head">
                  <div className="df-inspector-mini__meta">
                    <span className="df-mini-tag">{story.kind}</span>
                    <span className="df-bento-muted">
                      {story.source} · {story.age}
                    </span>
                  </div>
                  <button
                    type="button"
                    className={
                      saved
                        ? 'df-ws-icon-btn df-ws-icon-btn--xs active'
                        : 'df-ws-icon-btn df-ws-icon-btn--xs'
                    }
                    aria-label={saved ? 'Remove bookmark' : 'Save bookmark'}
                    aria-pressed={saved}
                    onClick={() => onToggleBookmark(story)}
                  >
                    <Icon name="bookmark" size={13} />
                  </button>
                </div>
                {story.url ? (
                  <a
                    className="df-inspector-mini__title"
                    href={story.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <MaskedText text={story.headline} masked={masked} />
                  </a>
                ) : (
                  <p className="df-inspector-mini__title">
                    <MaskedText text={story.headline} masked={masked} />
                  </p>
                )}
                {story.dek ? (
                  <p className="df-inspector-mini__dek">
                    <MaskedText text={story.dek} masked={masked} />
                  </p>
                ) : null}
              </div>
            );
          })}
        </section>
      ) : null}
    </article>
  );
}
