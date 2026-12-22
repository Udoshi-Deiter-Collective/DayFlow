import type { JSX } from 'react';
import { formatWeatherTemp } from '../api/newsApi';
import { useScenarios } from '../scenarios/scenariosStore';
import { useBoard } from '../state/boardStore';
import { Dialog } from '../ui/Dialog';
import { Icon } from '../ui/Icon';
import { showToast } from '../ui/Toast';
import { buildDailyBriefMarkdown } from './briefingUtils';
import './briefing.css';

export interface DailyBriefDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onFocusWatch: (watchId: string) => void;
}

export function DailyBriefDialog({
  open,
  onClose,
  onFocusWatch,
}: DailyBriefDialogProps): JSX.Element {
  const { state, entries, bookmarks, weather } = useBoard();
  const { filterEntries, state: scenarioState } = useScenarios();

  const scopedEntries = filterEntries(entries);
  const weatherLine =
    weather.temp !== null
      ? `${formatWeatherTemp(weather)} · ${weather.condition}`
      : weather.condition;
  const privacyOn = state.tuning.privacy;
  const activeScenarioLabel = scenarioState.active.includes('all')
    ? 'ALL scenarios'
    : scenarioState.active.join(' + ');

  const markdown = buildDailyBriefMarkdown({
    localeName: state.locale.name,
    weatherLine,
    entries: scopedEntries,
    bookmarks,
    privacyOn,
  });

  const handleCopy = (): void => {
    void navigator.clipboard?.writeText(markdown).then(
      () => showToast('Copied Daily Brief Markdown'),
      () => showToast('Clipboard unavailable in this browser context'),
    );
  };

  const handleDownload = (): void => {
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dayflow-brief-${new Date().toISOString().slice(0, 10)}.md`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Downloaded Daily Brief (.md)');
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Daily brief"
      description="Engine-ranked summary of what shifted across your active watches."
    >
      <div className="df-brief-meta">
        <span>
          <strong>{state.locale.name}</strong> · {weatherLine}
        </span>
        <span>
          Scope: {activeScenarioLabel} · {scopedEntries.length} ranked topics
        </span>
      </div>

      <div className="df-brief-list">
        {scopedEntries.slice(0, 8).map((entry) => {
          const maskedFintech = privacyOn && entry.watch.kind === 'Fintech';
          const headline = maskedFintech
            ? '•••• (masked by Privacy Curtain)'
            : (entry.leadStory?.headline ?? 'Quiet watch — no new updates yet.');
          return (
            <article
              key={entry.watch.id}
              className={
                entry.rankItem.isHero ? 'df-brief-item df-brief-item--hero' : 'df-brief-item'
              }
            >
              <div className="df-brief-item__head">
                <span className="df-ws-badge">
                  {entry.watch.name} · {entry.rankItem.tier}
                </span>
                <button
                  type="button"
                  className="df-ws-action-btn"
                  onClick={() => {
                    onFocusWatch(entry.watch.id);
                    onClose();
                  }}
                >
                  <span>Focus</span>
                  <Icon name="arrow-up-right" size={13} />
                </button>
              </div>
              <h3 className="df-brief-item__headline">{headline}</h3>
              <p className="df-brief-item__why">Why: {entry.rankItem.whySummary}</p>
            </article>
          );
        })}
      </div>

      <div className="df-brief-actions">
        <div className="df-sc-chips">
          <button type="button" className="df-ws-action-btn" onClick={handleCopy}>
            <Icon name="bookmark" size={14} />
            <span>Copy Markdown</span>
          </button>
          <button type="button" className="df-ws-action-btn" onClick={handleDownload}>
            <Icon name="arrow-up-right" size={14} />
            <span>Download .md</span>
          </button>
        </div>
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
