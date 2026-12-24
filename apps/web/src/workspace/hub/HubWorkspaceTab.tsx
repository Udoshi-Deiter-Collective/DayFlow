import { type JSX, useMemo, useState } from 'react';
import type { CustomScenarioService, ScenarioId } from '../scenarios/scenariosStore';
import { Icon } from '../ui/Icon';
import { resolveServiceLogoId, ServiceLogo } from '../ui/ServiceLogo';
import type { ConnectionProviderSection } from './ConnectionsDialog';
import { HubFileGrid } from './HubFileGrid';
import {
  formatEventTime,
  type HubAssignment,
  type HubDriveFile,
  type HubGithubItem,
  type HubSlackMention,
  type HubTeamsChat,
  type MicrosoftHubStatus,
  type SlackHubStatus,
} from './hubApi';
import { filterHubShortcuts, HUB_APP_SHORTCUTS, type HubToolCategory } from './hubData';

export interface HubWorkspaceTabProps {
  readonly activeScenarios: readonly ScenarioId[];
  readonly customServices: readonly CustomScenarioService[];
  readonly driveFiles: readonly HubDriveFile[];
  /** A large Dropbox is still being read, so newer files may yet appear. */
  readonly filesLoading: boolean;
  readonly assignments: readonly HubAssignment[];
  readonly githubItems: readonly HubGithubItem[];
  readonly slackMentions: readonly HubSlackMention[];
  readonly teamsChats: readonly HubTeamsChat[];
  readonly microsoftStatus: MicrosoftHubStatus;
  readonly slackStatus: SlackHubStatus;
  readonly teamsAvailable: boolean;
  readonly slackAvailable: boolean;
  readonly masked: boolean;
  readonly onOpenConnections: (section?: ConnectionProviderSection) => void;
  readonly onOpenScenarios: () => void;
}

const DOCK_CATEGORY_ORDER: readonly HubToolCategory[] = [
  'Messaging & video',
  'Email & calendar',
  'Docs & storage',
  'LMS & campus',
  'Projects & dev',
  'Payroll & HR',
];

type ActivityFilter = 'all' | 'files' | 'work' | 'messaging';

/**
 * Dedicated home for the App Dock, Custom Org/Campus Portals, Messaging & Video threads,
 * Drive/OneDrive/Dropbox recent files, Canvas/Classroom coursework, and GitHub activity.
 */
export function HubWorkspaceTab({
  activeScenarios,
  customServices,
  driveFiles,
  filesLoading,
  assignments,
  githubItems,
  slackMentions,
  teamsChats,
  microsoftStatus,
  slackStatus,
  teamsAvailable,
  slackAvailable,
  masked,
  onOpenConnections,
  onOpenScenarios,
}: HubWorkspaceTabProps): JSX.Element {
  const [appQuery, setAppQuery] = useState('');
  const [includeAllScenarios, setIncludeAllScenarios] = useState(false);
  const [activityTab, setActivityTab] = useState<ActivityFilter>('all');

  const isScenarioScoped = !activeScenarios.includes('all');

  const filteredShortcuts = useMemo(() => {
    const base =
      includeAllScenarios || !isScenarioScoped
        ? HUB_APP_SHORTCUTS
        : filterHubShortcuts(activeScenarios);
    const q = appQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.subtitle.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q),
    );
  }, [activeScenarios, appQuery, includeAllScenarios, isScenarioScoped]);

  const hiddenScenarioMatches = useMemo(() => {
    const q = appQuery.trim().toLowerCase();
    if (!q || !isScenarioScoped || includeAllScenarios) return 0;
    const allCount = HUB_APP_SHORTCUTS.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.subtitle.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q),
    ).length;
    return Math.max(0, allCount - filteredShortcuts.length);
  }, [appQuery, filteredShortcuts.length, includeAllScenarios, isScenarioScoped]);

  const groupedDock = useMemo(() => {
    const groups: Array<{ category: HubToolCategory; items: typeof filteredShortcuts }> = [];
    for (const cat of DOCK_CATEGORY_ORDER) {
      const items = filteredShortcuts.filter((s) => s.category === cat);
      if (items.length > 0) groups.push({ category: cat, items });
    }
    return groups;
  }, [filteredShortcuts]);

  const filteredCustomPortals = useMemo(() => {
    const q = appQuery.trim().toLowerCase();
    if (!q) return customServices;
    return customServices.filter(
      (p) => p.name.toLowerCase().includes(q) || p.scenarioHint.toLowerCase().includes(q),
    );
  }, [appQuery, customServices]);

  const messagingCount = slackMentions.length + teamsChats.length;
  const workCount = assignments.length + githubItems.length;
  const filesCount = driveFiles.length;
  const totalActivityCount = messagingCount + workCount + filesCount;

  const showFiles = activityTab === 'all' || activityTab === 'files';
  const showWork = activityTab === 'all' || activityTab === 'work';
  const showMessaging = activityTab === 'all' || activityTab === 'messaging';

  return (
    <div className="df-hub-workspace">
      {/* Left: Searchable App Dock & Custom Portals */}
      <article className="df-bento-card df-cmd-pane" aria-label="App Dock and portals">
        <div className="df-bento-card__head">
          <div className="df-bento-title-group">
            <h2 className="df-bento-title">Apps &amp; Portals</h2>
            <span className="df-ws-badge df-ws-tabular">
              {filteredShortcuts.length + filteredCustomPortals.length}
            </span>
          </div>
          <div className="df-bento-head-actions">
            <button
              type="button"
              className="df-bento-pill-btn df-bento-pill-btn--compact"
              onClick={onOpenScenarios}
            >
              <Icon name="plus" size={12} />
              <span>Custom portal</span>
            </button>
          </div>
        </div>

        <div className="df-ws-dock-search">
          <label className="df-cal-search df-ws-dock-search__field">
            <Icon name="search" size={14} />
            <input
              type="search"
              placeholder="Search apps, video tools, or portals…"
              aria-label="Search Workspace apps and portals"
              value={appQuery}
              onChange={(e) => setAppQuery(e.target.value)}
            />
          </label>
          {isScenarioScoped ? (
            <button
              type="button"
              className="df-cat-chip"
              aria-pressed={includeAllScenarios}
              onClick={() => setIncludeAllScenarios((v) => !v)}
            >
              All scenarios
            </button>
          ) : null}
        </div>

        <div className="df-cmd-scroll">
          <div className="df-hub-dock-groups">
            {filteredCustomPortals.length > 0 ? (
              <div>
                <h3 className="df-hub-dock-label">Custom Org &amp; Campus Portals</h3>
                <div className="df-hub-dock-grid">
                  {filteredCustomPortals.map((portal) => (
                    <a
                      key={portal.id}
                      href={portal.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="df-hub-app-tile"
                    >
                      <span className="df-hub-app-tile__copy">
                        <strong>{masked ? '••••' : portal.name}</strong>
                        <small>{portal.scenarioHint}</small>
                      </span>
                      <span className="df-hub-app-tile__logo" aria-hidden="true">
                        <ServiceLogo
                          id={resolveServiceLogoId({ name: portal.name, url: portal.url })}
                          size={20}
                        />
                      </span>
                    </a>
                  ))}
                </div>
              </div>
            ) : null}

            {groupedDock.map(({ category, items }) => (
              <div key={category}>
                <h3 className="df-hub-dock-label">{category}</h3>
                <div className="df-hub-dock-grid">
                  {items.map((app) => (
                    <a
                      key={app.id}
                      href={app.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="df-hub-app-tile"
                    >
                      <span className="df-hub-app-tile__copy">
                        <strong>{app.name}</strong>
                        <small>{app.subtitle}</small>
                      </span>
                      <span className="df-hub-app-tile__logo" aria-hidden="true">
                        <ServiceLogo
                          id={resolveServiceLogoId({ id: app.id, name: app.name, url: app.url })}
                          size={20}
                        />
                      </span>
                    </a>
                  ))}
                </div>
              </div>
            ))}

            {groupedDock.length === 0 && filteredCustomPortals.length === 0 ? (
              <div className="df-cmd-empty">
                <h3>No matching apps in this scenario</h3>
                {hiddenScenarioMatches > 0 ? (
                  <>
                    <p>
                      {hiddenScenarioMatches} matching{' '}
                      {hiddenScenarioMatches === 1 ? 'app exists' : 'apps exist'} in other
                      scenarios.
                    </p>
                    <button
                      type="button"
                      className="df-bento-pill-btn"
                      onClick={() => setIncludeAllScenarios(true)}
                    >
                      Search all scenarios
                    </button>
                  </>
                ) : (
                  <p>Try a different keyword or add a custom portal URL.</p>
                )}
              </div>
            ) : null}
          </div>
        </div>
      </article>

      {/* Right: Live Messaging, Files, Coursework & GitHub Activity */}
      <article className="df-bento-card df-cmd-pane" aria-label="Workspace files and activity">
        <div className="df-bento-card__head">
          <div className="df-bento-title-group">
            <h2 className="df-bento-title">Files, Messaging &amp; Activity</h2>
            {totalActivityCount > 0 ? (
              <span className="df-ws-badge df-ws-tabular">{totalActivityCount}</span>
            ) : null}
          </div>
          <fieldset className="df-hub-tabs" aria-label="Filter workspace activity">
            <button
              type="button"
              className="df-cat-chip"
              aria-pressed={activityTab === 'all'}
              onClick={() => setActivityTab('all')}
            >
              All
            </button>
            <button
              type="button"
              className="df-cat-chip"
              aria-pressed={activityTab === 'messaging'}
              onClick={() => setActivityTab('messaging')}
            >
              Chat ({messagingCount})
            </button>
            <button
              type="button"
              className="df-cat-chip"
              aria-pressed={activityTab === 'files'}
              onClick={() => setActivityTab('files')}
            >
              Files ({filesCount})
            </button>
            <button
              type="button"
              className="df-cat-chip"
              aria-pressed={activityTab === 'work'}
              onClick={() => setActivityTab('work')}
            >
              Work ({workCount})
            </button>
          </fieldset>
        </div>

        <div className="df-cmd-scroll">
          <div className="df-hub-dock-groups">
            {showMessaging &&
            microsoftStatus.connected &&
            microsoftStatus.teams &&
            !teamsAvailable ? (
              <div className="df-hub-item">
                <p className="df-hub-item__snippet">
                  Microsoft Teams live chat triage requires organization IT consent for Chat.Read.
                  Teams meeting join links and quick launch still work immediately.
                </p>
              </div>
            ) : null}

            {showMessaging && slackStatus.connected && !slackAvailable ? (
              <div className="df-hub-item">
                <p className="df-hub-item__snippet">
                  Your Slack workspace restricts message search scopes. Launch Slack directly from
                  the App Dock.
                </p>
              </div>
            ) : null}

            {showMessaging && messagingCount > 0 ? (
              <section className="df-cmd-group" aria-label="Messaging threads">
                <div className="df-cmd-group__head">
                  <h3 className="df-cmd-group__label">Messaging mentions &amp; chats</h3>
                  <span className="df-cmd-group__count df-ws-tabular">{messagingCount}</span>
                </div>
                <div className="df-cmd-group__rows">
                  {slackMentions.map((m) => (
                    <div key={`slack-${m.id}`} className="df-hub-item">
                      <div className="df-hub-item__top">
                        <span className="df-hub-item__meta">
                          {masked ? '••••' : `${m.sender} · ${m.channel}`}
                        </span>
                        <span className="df-ws-badge">Slack</span>
                      </div>
                      <p className="df-hub-item__snippet">
                        {masked ? 'Masked by Privacy Curtain' : m.text}
                      </p>
                      <div className="df-hub-item__actions">
                        <a
                          className="df-bento-pill-btn df-bento-pill-btn--compact"
                          href={m.url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <span>Open in Slack</span>
                          <ServiceLogo id="slack" size={14} />
                        </a>
                      </div>
                    </div>
                  ))}
                  {teamsChats.map((chat) => (
                    <div key={`teams-${chat.id}`} className="df-hub-item">
                      <div className="df-hub-item__top">
                        <span className="df-hub-item__meta">
                          {masked ? '••••' : chat.sender || 'Teams'}
                        </span>
                        <span className="df-ws-badge">Teams</span>
                      </div>
                      <h4 className="df-hub-item__title">{masked ? '••••' : chat.title}</h4>
                      {chat.preview ? (
                        <p className="df-hub-item__snippet">
                          {masked ? 'Masked by Privacy Curtain' : chat.preview}
                        </p>
                      ) : null}
                      <div className="df-hub-item__actions">
                        <a
                          className="df-bento-pill-btn df-bento-pill-btn--compact"
                          href={chat.url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <span>Open in Teams</span>
                          <ServiceLogo id="teams" size={14} />
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}

            {showWork && workCount > 0 ? (
              <section className="df-cmd-group" aria-label="Coursework and GitHub">
                <div className="df-cmd-group__head">
                  <h3 className="df-cmd-group__label">Coursework &amp; GitHub</h3>
                  <span className="df-cmd-group__count df-ws-tabular">{workCount}</span>
                </div>
                <div className="df-cmd-group__rows">
                  {assignments.map((cw) => (
                    <div
                      key={`${cw.source}-${cw.id}`}
                      className="df-hub-item df-hub-item--highlight"
                    >
                      <div className="df-hub-item__top">
                        <span className="df-ws-badge">
                          {masked
                            ? cw.source === 'canvas'
                              ? 'Canvas'
                              : 'Classroom'
                            : cw.source === 'canvas'
                              ? `Canvas · ${cw.courseName}`
                              : cw.courseName}
                        </span>
                        <span className="df-hub-item__meta">
                          {cw.dueAt ? `Due ${formatEventTime(cw.dueAt, false)}` : 'No due date'}
                        </span>
                      </div>
                      <h4 className="df-hub-item__title">{masked ? '••••' : cw.title}</h4>
                      {cw.url ? (
                        <div className="df-hub-item__actions">
                          <a
                            className="df-bento-pill-btn df-bento-pill-btn--compact"
                            href={cw.url}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <span>Open assignment</span>
                            <ServiceLogo
                              id={cw.source === 'canvas' ? 'canvas' : 'classroom'}
                              size={14}
                            />
                          </a>
                        </div>
                      ) : null}
                    </div>
                  ))}
                  {githubItems.map((gh) => (
                    <div key={gh.id} className="df-hub-item">
                      <div className="df-hub-item__top">
                        <span className="df-hub-item__meta">{masked ? '••••' : gh.repo}</span>
                        <span className="df-ws-badge">
                          {gh.kind === 'review'
                            ? 'PR Review'
                            : gh.kind === 'assigned'
                              ? 'Assigned'
                              : 'GitHub'}
                        </span>
                      </div>
                      <h4 className="df-hub-item__title">
                        {masked ? '••••' : `${gh.number ? `#${gh.number} ` : ''}${gh.title}`}
                      </h4>
                      <div className="df-hub-item__actions">
                        <a
                          className="df-bento-pill-btn df-bento-pill-btn--compact"
                          href={gh.url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <span>Open on GitHub</span>
                          <ServiceLogo id="github" size={14} />
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}

            {showFiles && (filesCount > 0 || filesLoading) ? (
              <section className="df-cmd-group" aria-label="Recent files">
                <div className="df-cmd-group__head">
                  <h3 className="df-cmd-group__label">Recent files</h3>
                  <span className="df-cmd-group__count df-ws-tabular">{filesCount}</span>
                </div>
                {filesLoading ? (
                  <p className="df-hub-item__meta" role="status">
                    Still looking through your Dropbox. Newer files may appear.
                  </p>
                ) : null}
                <HubFileGrid files={driveFiles} masked={masked} />
              </section>
            ) : null}

            {(activityTab === 'all' && totalActivityCount === 0 && !filesLoading) ||
            (activityTab === 'messaging' && messagingCount === 0) ||
            (activityTab === 'files' && filesCount === 0 && !filesLoading) ||
            (activityTab === 'work' && workCount === 0) ? (
              <div className="df-cmd-empty">
                <h3>Connect collaboration tools</h3>
                <p>
                  Connect Slack, Microsoft Teams, Google Drive, OneDrive, Dropbox, Canvas LMS, or
                  GitHub to surface live threads, recent files, coursework, and PR reviews here.
                </p>
                <div className="df-hub-item__actions">
                  <button
                    type="button"
                    className="df-bento-cta"
                    onClick={() => onOpenConnections('slack')}
                  >
                    <span>Connect Slack</span>
                    <ServiceLogo id="slack" size={15} />
                  </button>
                  <button
                    type="button"
                    className="df-bento-pill-btn"
                    onClick={() => onOpenConnections('canvas')}
                  >
                    <span>Canvas LMS</span>
                    <ServiceLogo id="canvas" size={15} />
                  </button>
                  <button
                    type="button"
                    className="df-bento-pill-btn"
                    onClick={() => onOpenConnections('github')}
                  >
                    <span>GitHub</span>
                    <ServiceLogo id="github" size={15} />
                  </button>
                  <button
                    type="button"
                    className="df-bento-pill-btn"
                    onClick={() => onOpenConnections('google')}
                  >
                    <span>Drive / OneDrive</span>
                    <span className="df-service-logo-pair" aria-hidden="true">
                      <ServiceLogo id="gdrive" size={14} />
                      <ServiceLogo id="onedrive" size={14} />
                    </span>
                  </button>
                  <button
                    type="button"
                    className="df-bento-pill-btn"
                    onClick={() => onOpenConnections('dropbox')}
                  >
                    <span>Dropbox</span>
                    <ServiceLogo id="dropbox" size={15} />
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </article>
    </div>
  );
}
