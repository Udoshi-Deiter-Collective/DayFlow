import { type FormEvent, type JSX, useEffect, useRef, useState } from 'react';
import { useAuth } from '../state/authStore';
import { Dialog } from '../ui/Dialog';
import { Icon } from '../ui/Icon';
import { showToast } from '../ui/Toast';
import {
  type CanvasHubStatus,
  connectCanvas,
  disconnectCanvas,
  disconnectGithub,
  disconnectGoogle,
  disconnectMicrosoft,
  disconnectSlack,
  type GithubHubStatus,
  type GoogleHubStatus,
  type IcsSubscription,
  type MicrosoftHubStatus,
  type SlackHubStatus,
  startGithubConnect,
  startGoogleConnect,
  startMicrosoftConnect,
  startSlackConnect,
  validateIcsSubscriptionUrl,
  verifyIcsFeed,
} from './hubApi';
import './hub.css';

export type ConnectionProviderSection =
  'google' | 'microsoft' | 'ics' | 'canvas' | 'slack' | 'github';

type OAuthProviderId = 'google' | 'microsoft' | 'slack' | 'github';

const OAUTH_SETUP_INFO: Record<
  OAuthProviderId,
  {
    readonly envVars: string;
    readonly callbackPath: string;
    readonly consoleLabel: string;
    readonly consoleUrl: string;
  }
> = {
  google: {
    envVars: 'GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET',
    callbackPath: '/v1/integrations/google/callback',
    consoleLabel: 'Google Cloud Console',
    consoleUrl: 'https://console.cloud.google.com/apis/credentials',
  },
  microsoft: {
    envVars: 'MICROSOFT_CLIENT_ID & MICROSOFT_CLIENT_SECRET',
    callbackPath: '/v1/integrations/microsoft/callback',
    consoleLabel: 'Microsoft Entra ID',
    consoleUrl:
      'https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade',
  },
  slack: {
    envVars: 'SLACK_CLIENT_ID & SLACK_CLIENT_SECRET',
    callbackPath: '/v1/integrations/slack/callback',
    consoleLabel: 'Slack API Apps',
    consoleUrl: 'https://api.slack.com/apps',
  },
  github: {
    envVars: 'GITHUB_CLIENT_ID & GITHUB_CLIENT_SECRET',
    callbackPath: '/v1/integrations/github/callback',
    consoleLabel: 'GitHub OAuth Apps',
    consoleUrl: 'https://github.com/settings/developers',
  },
};

export interface ConnectionsDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly initialFocus?: ConnectionProviderSection | null;
  readonly googleStatus: GoogleHubStatus;
  readonly microsoftStatus: MicrosoftHubStatus;
  readonly canvasStatus: CanvasHubStatus;
  readonly slackStatus: SlackHubStatus;
  readonly githubStatus: GithubHubStatus;
  readonly icsSubscriptions: readonly IcsSubscription[];
  readonly onSaveIcsSubscriptions: (next: readonly IcsSubscription[]) => void;
  readonly onRefresh: () => void;
  readonly onNavigateLogin: () => void;
}

function OAuthSetupGuide({ provider }: { readonly provider: OAuthProviderId }): JSX.Element {
  const info = OAUTH_SETUP_INFO[provider];
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://www.dayflow.my';
  const callbackUri = `${origin}${info.callbackPath}`;

  const copyUri = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(callbackUri);
      showToast('Copied OAuth callback URI');
    } catch {
      showToast('Select and copy the callback URI manually');
    }
  };

  return (
    <div className="df-hub-setup-box">
      <p>
        Register an OAuth app in <strong>{info.consoleLabel}</strong>, then save{' '}
        <code className="df-hub-setup-code">{info.envVars}</code> in{' '}
        <a href="/admin" target="_blank" rel="noopener noreferrer">
          Admin Console → Hub &amp; OAuth
        </a>{' '}
        (encrypted at rest, activates live) or Relay <code>.env</code>.
      </p>
      <div className="df-hub-setup-row">
        <code className="df-hub-setup-code">{callbackUri}</code>
        <div className="df-hub-item__actions">
          <button type="button" className="df-bento-pill-btn" onClick={() => void copyUri()}>
            Copy callback URI
          </button>
          <a className="df-bento-pill-btn" href="/admin" target="_blank" rel="noopener noreferrer">
            <span>Open Admin Console</span>
            <Icon name="arrow-up-right" size={12} />
          </a>
          <a
            className="df-bento-pill-btn"
            href="/admin"
            target="_blank"
            rel="noopener noreferrer"
          >
            <span>Open Admin Console</span>
            <Icon name="arrow-up-right" size={12} />
          </a>
          <a
            className="df-bento-pill-btn"
            href={info.consoleUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            <span>{info.consoleLabel}</span>
            <Icon name="arrow-up-right" size={12} />
          </a>
        </div>
      </div>
    </div>
  );
}

export function ConnectionsDialog({
  open,
  onClose,
  initialFocus = null,
  googleStatus,
  microsoftStatus,
  canvasStatus,
  slackStatus,
  githubStatus,
  icsSubscriptions,
  onSaveIcsSubscriptions,
  onRefresh,
  onNavigateLogin,
}: ConnectionsDialogProps): JSX.Element {
  const { hasLiveSession, getAccessToken } = useAuth();
  const [wantDrive, setWantDrive] = useState(true);
  const [wantClassroom, setWantClassroom] = useState(true);
  const [wantMsDrive, setWantMsDrive] = useState(true);
  const [wantMsTeams, setWantMsTeams] = useState(true);
  const [wantGhPrivate, setWantGhPrivate] = useState(false);
  const [canvasDomain, setCanvasDomain] = useState('');
  const [canvasToken, setCanvasToken] = useState('');
  const [canvasError, setCanvasError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [openSetup, setOpenSetup] = useState<OAuthProviderId | null>(null);

  const [icsLabel, setIcsLabel] = useState('');
  const [icsUrl, setIcsUrl] = useState('');
  const [icsScenario, setIcsScenario] = useState<'school' | 'work' | 'personal'>('school');
  const [icsError, setIcsError] = useState<string | null>(null);
  const [icsBusy, setIcsBusy] = useState(false);

  const sectionRefs = useRef<Partial<Record<ConnectionProviderSection, HTMLElement | null>>>({});

  useEffect(() => {
    if (!open || !initialFocus) return;
    if (
      (initialFocus === 'google' && !googleStatus.configured) ||
      (initialFocus === 'microsoft' && !microsoftStatus.configured) ||
      (initialFocus === 'slack' && !slackStatus.configured) ||
      (initialFocus === 'github' && !githubStatus.configured)
    ) {
      setOpenSetup(initialFocus);
    }
    const timer = window.setTimeout(() => {
      sectionRefs.current[initialFocus]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 40);
    return () => window.clearTimeout(timer);
  }, [
    open,
    initialFocus,
    googleStatus.configured,
    microsoftStatus.configured,
    slackStatus.configured,
    githubStatus.configured,
  ]);

  const goSignIn = (): void => {
    onClose();
    onNavigateLogin();
  };

  const toggleSetup = (provider: OAuthProviderId): void => {
    setOpenSetup((prev) => (prev === provider ? null : provider));
  };

  const handleConnectGoogle = async (): Promise<void> => {
    if (!hasLiveSession) {
      goSignIn();
      return;
    }
    setBusy(true);
    const res = await startGoogleConnect(getAccessToken(), {
      calendar: true,
      gmail: true,
      drive: wantDrive,
      classroom: wantClassroom,
      returnTo: 'hub',
    });
    setBusy(false);
    if (res.authUrl) {
      window.location.assign(res.authUrl);
      return;
    }
    showToast(res.error ?? 'Could not connect Google Workspace');
  };

  const handleDisconnectGoogle = async (): Promise<void> => {
    setBusy(true);
    const ok = await disconnectGoogle(getAccessToken());
    setBusy(false);
    showToast(ok ? 'Disconnected Google Workspace' : 'Could not disconnect Google Workspace');
    if (ok) onRefresh();
  };

  const handleConnectMicrosoft = async (): Promise<void> => {
    if (!hasLiveSession) {
      goSignIn();
      return;
    }
    setBusy(true);
    const res = await startMicrosoftConnect(getAccessToken(), {
      mail: true,
      calendar: true,
      drive: wantMsDrive,
      teams: wantMsTeams,
    });
    setBusy(false);
    if (res.authUrl) {
      window.location.assign(res.authUrl);
      return;
    }
    showToast(res.error ?? 'Could not connect Microsoft 365');
  };

  const handleDisconnectMicrosoft = async (): Promise<void> => {
    setBusy(true);
    const ok = await disconnectMicrosoft(getAccessToken());
    setBusy(false);
    showToast(ok ? 'Disconnected Microsoft 365' : 'Could not disconnect Microsoft 365');
    if (ok) onRefresh();
  };

  const handleConnectCanvas = async (ev: FormEvent): Promise<void> => {
    ev.preventDefault();
    if (!hasLiveSession) {
      goSignIn();
      return;
    }
    const domain = canvasDomain.trim();
    const accessToken = canvasToken.trim();
    if (!domain || accessToken.length < 10) {
      setCanvasError('Enter your Canvas domain (e.g. canvas.university.edu) and API token.');
      return;
    }
    setBusy(true);
    setCanvasError(null);
    const res = await connectCanvas(getAccessToken(), { domain, accessToken });
    setBusy(false);
    if (!res.ok) {
      setCanvasError(res.error);
      return;
    }
    setCanvasDomain('');
    setCanvasToken('');
    showToast(`Connected Canvas LMS (${res.domain})`);
    onRefresh();
  };

  const handleDisconnectCanvas = async (): Promise<void> => {
    setBusy(true);
    const ok = await disconnectCanvas(getAccessToken());
    setBusy(false);
    showToast(ok ? 'Disconnected Canvas LMS' : 'Could not disconnect Canvas LMS');
    if (ok) onRefresh();
  };

  const handleConnectSlack = async (): Promise<void> => {
    if (!hasLiveSession) {
      goSignIn();
      return;
    }
    setBusy(true);
    const res = await startSlackConnect(getAccessToken());
    setBusy(false);
    if (res.authUrl) {
      window.location.assign(res.authUrl);
      return;
    }
    showToast(res.error ?? 'Could not connect Slack');
  };

  const handleDisconnectSlack = async (): Promise<void> => {
    setBusy(true);
    const ok = await disconnectSlack(getAccessToken());
    setBusy(false);
    showToast(ok ? 'Disconnected Slack' : 'Could not disconnect Slack');
    if (ok) onRefresh();
  };

  const handleConnectGithub = async (): Promise<void> => {
    if (!hasLiveSession) {
      goSignIn();
      return;
    }
    setBusy(true);
    const res = await startGithubConnect(getAccessToken(), {
      includePrivateRepos: wantGhPrivate,
    });
    setBusy(false);
    if (res.authUrl) {
      window.location.assign(res.authUrl);
      return;
    }
    showToast(res.error ?? 'Could not connect GitHub');
  };

  const handleDisconnectGithub = async (): Promise<void> => {
    setBusy(true);
    const ok = await disconnectGithub(getAccessToken());
    setBusy(false);
    showToast(ok ? 'Disconnected GitHub' : 'Could not disconnect GitHub');
    if (ok) onRefresh();
  };

  const handleAddIcs = async (ev: FormEvent): Promise<void> => {
    ev.preventDefault();
    const cleanUrl = validateIcsSubscriptionUrl(icsUrl);
    const label = icsLabel.trim().slice(0, 48);
    if (!label || !cleanUrl) {
      setIcsError('Enter a feed name and a valid https:// .ics URL.');
      return;
    }
    setIcsBusy(true);
    setIcsError(null);
    const check = await verifyIcsFeed(hasLiveSession ? getAccessToken() : null, {
      url: cleanUrl,
      label,
    });
    setIcsBusy(false);
    if (!check.ok) {
      setIcsError(check.error);
      return;
    }
    const next: IcsSubscription[] = [
      ...icsSubscriptions.filter((s) => s.url !== cleanUrl),
      { id: `ics-${Date.now().toString(36)}`, label, url: cleanUrl, scenario: icsScenario },
    ];
    onSaveIcsSubscriptions(next);
    setIcsLabel('');
    setIcsUrl('');
    showToast(`Added ${label} (${check.count} upcoming ${check.count === 1 ? 'event' : 'events'})`);
  };

  const cardClass = (id: ConnectionProviderSection): string =>
    initialFocus === id ? 'df-hub-conn-card df-hub-conn-card--focus' : 'df-hub-conn-card';

  const renderOAuthAction = (opts: {
    provider: OAuthProviderId;
    label: string;
    configured: boolean;
    connected: boolean;
    onConnect: () => void;
    onDisconnect: () => void;
  }): JSX.Element => {
    if (opts.connected) {
      return (
        <button
          type="button"
          className="df-bento-pill-btn"
          disabled={busy}
          onClick={opts.onDisconnect}
        >
          Disconnect
        </button>
      );
    }
    if (!opts.configured) {
      const expanded = openSetup === opts.provider;
      return (
        <button
          type="button"
          className="df-bento-pill-btn"
          aria-expanded={expanded}
          onClick={() => toggleSetup(opts.provider)}
        >
          {expanded ? 'Hide setup' : 'OAuth setup'}
        </button>
      );
    }
    if (!hasLiveSession) {
      return (
        <button type="button" className="df-bento-cta" disabled={busy} onClick={goSignIn}>
          Sign in to connect
        </button>
      );
    }
    return (
      <button type="button" className="df-bento-cta" disabled={busy} onClick={opts.onConnect}>
        {opts.label}
      </button>
    );
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Manage suite connections"
      description="OAuth tokens stay envelope-encrypted on Relay with zero server-side storage of your emails, events, or grades."
    >
      {!hasLiveSession ? (
        <div className="df-hub-conn-banner">
          <p>
            You are browsing as Guest. ICS calendar feeds work immediately; sign in to encrypt and
            connect accounts.
          </p>
          <button type="button" className="df-bento-cta" onClick={goSignIn}>
            Sign in
          </button>
        </div>
      ) : null}

      <section
        ref={(el) => {
          sectionRefs.current.google = el;
        }}
        className={cardClass('google')}
      >
        <div className="df-hub-conn-head">
          <div>
            <h3>Google Workspace (Mail · Calendar · Drive · Classroom)</h3>
            <span className="df-hub-item__meta">
              {googleStatus.connected
                ? `Connected as ${googleStatus.email ?? 'Google account'}`
                : googleStatus.configured
                  ? hasLiveSession
                    ? 'Ready to connect via PKCE OAuth'
                    : 'Sign in to your DayFlow account to connect Google Workspace'
                  : 'Server OAuth credentials not yet configured on Relay'}
            </span>
          </div>
          {renderOAuthAction({
            provider: 'google',
            label: 'Connect Google',
            configured: googleStatus.configured,
            connected: googleStatus.connected,
            onConnect: () => void handleConnectGoogle(),
            onDisconnect: () => void handleDisconnectGoogle(),
          })}
        </div>
        {!googleStatus.connected ? (
          <div className="df-sc-chips">
            <button
              type="button"
              className="df-cat-chip"
              aria-pressed={wantDrive}
              onClick={() => setWantDrive((p) => !p)}
            >
              Include Drive recent files
            </button>
            <button
              type="button"
              className="df-cat-chip"
              aria-pressed={wantClassroom}
              onClick={() => setWantClassroom((p) => !p)}
            >
              Include Google Classroom (School)
            </button>
          </div>
        ) : (
          <div className="df-sc-chips">
            {googleStatus.gmail ? <span className="df-ws-badge">Gmail metadata</span> : null}
            {googleStatus.calendar ? <span className="df-ws-badge">Calendar</span> : null}
            {googleStatus.drive ? <span className="df-ws-badge">Drive</span> : null}
            {googleStatus.classroom ? <span className="df-ws-badge">Classroom</span> : null}
          </div>
        )}
        {!googleStatus.configured && openSetup === 'google' ? (
          <OAuthSetupGuide provider="google" />
        ) : null}
      </section>

      <section
        ref={(el) => {
          sectionRefs.current.microsoft = el;
        }}
        className={cardClass('microsoft')}
      >
        <div className="df-hub-conn-head">
          <div>
            <h3>Microsoft 365 (Outlook · Calendar · OneDrive · Teams)</h3>
            <span className="df-hub-item__meta">
              {microsoftStatus.connected
                ? `Connected as ${microsoftStatus.email ?? 'Microsoft account'}`
                : microsoftStatus.configured
                  ? hasLiveSession
                    ? 'Works with personal, corporate Entra ID & .edu M365 accounts'
                    : 'Sign in to your DayFlow account to connect Microsoft 365'
                  : 'Server OAuth credentials not yet configured on Relay'}
            </span>
          </div>
          {renderOAuthAction({
            provider: 'microsoft',
            label: 'Connect Microsoft',
            configured: microsoftStatus.configured,
            connected: microsoftStatus.connected,
            onConnect: () => void handleConnectMicrosoft(),
            onDisconnect: () => void handleDisconnectMicrosoft(),
          })}
        </div>
        {!microsoftStatus.connected ? (
          <div className="df-sc-chips">
            <button
              type="button"
              className="df-cat-chip"
              aria-pressed={wantMsDrive}
              onClick={() => setWantMsDrive((p) => !p)}
            >
              Include OneDrive recent files
            </button>
            <button
              type="button"
              className="df-cat-chip"
              aria-pressed={wantMsTeams}
              onClick={() => setWantMsTeams((p) => !p)}
            >
              Include Teams chats (when org permits)
            </button>
          </div>
        ) : (
          <div className="df-sc-chips">
            {microsoftStatus.mail ? <span className="df-ws-badge">Outlook Mail</span> : null}
            {microsoftStatus.calendar ? <span className="df-ws-badge">Calendar</span> : null}
            {microsoftStatus.drive ? <span className="df-ws-badge">OneDrive</span> : null}
            {microsoftStatus.teams ? <span className="df-ws-badge">Teams</span> : null}
          </div>
        )}
        {!microsoftStatus.configured && openSetup === 'microsoft' ? (
          <OAuthSetupGuide provider="microsoft" />
        ) : null}
      </section>

      <section
        ref={(el) => {
          sectionRefs.current.ics = el;
        }}
        className={cardClass('ics')}
      >
        <div className="df-hub-conn-head">
          <div>
            <h3>Course & Team ICS Calendar Feeds (Zero IT Approval)</h3>
            <span className="df-hub-item__meta">
              Paste any Canvas, Blackboard, Moodle, Outlook, or iCloud https://...ics calendar URL.
            </span>
          </div>
          <span className="df-ws-badge">Ready now</span>
        </div>
        <form className="df-hub-inline-form" onSubmit={(e) => void handleAddIcs(e)}>
          <label>
            <span>Feed name</span>
            <input
              type="text"
              className="df-ws-search-input"
              placeholder="e.g. Canvas Fall Schedule"
              value={icsLabel}
              onChange={(e) => setIcsLabel(e.target.value)}
            />
          </label>
          <label>
            <span>HTTPS ICS URL</span>
            <input
              type="url"
              className="df-ws-search-input"
              placeholder="https://canvas.university.edu/feeds/..."
              value={icsUrl}
              onChange={(e) => setIcsUrl(e.target.value)}
            />
          </label>
          <button type="submit" className="df-bento-cta" disabled={icsBusy}>
            <Icon name="plus" size={14} />
            <span>{icsBusy ? 'Verifying…' : 'Add'}</span>
          </button>
        </form>
        <div className="df-sc-chips">
          {(['school', 'work', 'personal'] as const).map((sc) => (
            <button
              key={sc}
              type="button"
              className="df-cat-chip"
              aria-pressed={icsScenario === sc}
              onClick={() => setIcsScenario(sc)}
            >
              Tag: {sc}
            </button>
          ))}
        </div>
        {icsError ? <p className="df-sc-error">{icsError}</p> : null}
        {icsSubscriptions.length > 0 ? (
          <div className="df-sc-chips">
            {icsSubscriptions.map((sub) => (
              <button
                key={sub.id}
                type="button"
                className="df-bento-pill-btn"
                aria-label={`Remove ${sub.label} calendar feed`}
                onClick={() => {
                  onSaveIcsSubscriptions(icsSubscriptions.filter((s) => s.id !== sub.id));
                  showToast(`Removed ${sub.label}`);
                }}
              >
                <span>
                  {sub.label} ({sub.scenario})
                </span>
                <Icon name="x" size={12} />
              </button>
            ))}
          </div>
        ) : null}
      </section>

      <section
        ref={(el) => {
          sectionRefs.current.canvas = el;
        }}
        className={cardClass('canvas')}
      >
        <div className="df-hub-conn-head">
          <div>
            <h3>Canvas LMS (Courses · Assignments · Deadlines)</h3>
            <span className="df-hub-item__meta">
              {canvasStatus.connected
                ? `Connected to ${canvasStatus.domain}${canvasStatus.userName ? ` as ${canvasStatus.userName}` : ''}`
                : hasLiveSession
                  ? 'Zero IT approval — paste your school Canvas domain and Personal Access Token'
                  : 'Sign in to your DayFlow account to encrypt and store a Canvas API token'}
            </span>
          </div>
          {canvasStatus.connected ? (
            <button
              type="button"
              className="df-bento-pill-btn"
              disabled={busy}
              onClick={() => void handleDisconnectCanvas()}
            >
              Disconnect
            </button>
          ) : !hasLiveSession ? (
            <button type="button" className="df-bento-cta" onClick={goSignIn}>
              Sign in to connect
            </button>
          ) : (
            <span className="df-ws-badge">Ready now</span>
          )}
        </div>
        {!canvasStatus.connected && hasLiveSession ? (
          <form className="df-hub-inline-form" onSubmit={(e) => void handleConnectCanvas(e)}>
            <label>
              <span>Canvas domain</span>
              <input
                type="text"
                className="df-ws-search-input"
                placeholder="canvas.university.edu"
                value={canvasDomain}
                onChange={(e) => setCanvasDomain(e.target.value)}
              />
            </label>
            <label>
              <span>Personal Access Token</span>
              <input
                type="password"
                className="df-ws-search-input"
                placeholder="Paste Canvas token"
                value={canvasToken}
                onChange={(e) => setCanvasToken(e.target.value)}
              />
            </label>
            <button type="submit" className="df-bento-cta" disabled={busy}>
              Connect Canvas
            </button>
          </form>
        ) : canvasStatus.connected ? (
          <div className="df-sc-chips">
            <span className="df-ws-badge">Courses &amp; To-Do</span>
            <span className="df-ws-badge">Encrypted token</span>
          </div>
        ) : null}
        {canvasError ? <p className="df-sc-error">{canvasError}</p> : null}
      </section>

      <section
        ref={(el) => {
          sectionRefs.current.slack = el;
        }}
        className={cardClass('slack')}
      >
        <div className="df-hub-conn-head">
          <div>
            <h3>Slack (Mentions &amp; Saved Triage)</h3>
            <span className="df-hub-item__meta">
              {slackStatus.connected
                ? `Connected to ${slackStatus.teamName ?? 'Slack workspace'}`
                : slackStatus.configured
                  ? hasLiveSession
                    ? 'Calm triage for direct mentions and saved items via Slack OAuth v2'
                    : 'Sign in to your DayFlow account to connect Slack'
                  : 'Server OAuth credentials not yet configured on Relay'}
            </span>
          </div>
          {renderOAuthAction({
            provider: 'slack',
            label: 'Connect Slack',
            configured: slackStatus.configured,
            connected: slackStatus.connected,
            onConnect: () => void handleConnectSlack(),
            onDisconnect: () => void handleDisconnectSlack(),
          })}
        </div>
        {!slackStatus.configured && openSetup === 'slack' ? (
          <OAuthSetupGuide provider="slack" />
        ) : null}
      </section>

      <section
        ref={(el) => {
          sectionRefs.current.github = el;
        }}
        className={cardClass('github')}
      >
        <div className="df-hub-conn-head">
          <div>
            <h3>GitHub (PR Reviews · Assigned Issues · Notifications)</h3>
            <span className="df-hub-item__meta">
              {githubStatus.connected
                ? `Connected as @${githubStatus.login ?? 'github-user'}`
                : githubStatus.configured
                  ? hasLiveSession
                    ? 'Surface review-requested PRs and notifications right in Collab Live Activity'
                    : 'Sign in to your DayFlow account to connect GitHub'
                  : 'Server OAuth credentials not yet configured on Relay'}
            </span>
          </div>
          {renderOAuthAction({
            provider: 'github',
            label: 'Connect GitHub',
            configured: githubStatus.configured,
            connected: githubStatus.connected,
            onConnect: () => void handleConnectGithub(),
            onDisconnect: () => void handleDisconnectGithub(),
          })}
        </div>
        {!githubStatus.connected ? (
          <div className="df-sc-chips">
            <button
              type="button"
              className="df-cat-chip"
              aria-pressed={wantGhPrivate}
              onClick={() => setWantGhPrivate((p) => !p)}
            >
              Include private repositories (repo scope)
            </button>
          </div>
        ) : (
          <div className="df-sc-chips">
            <span className="df-ws-badge">Notifications</span>
            <span className="df-ws-badge">PR Reviews</span>
            {githubStatus.includePrivateRepos ? (
              <span className="df-ws-badge">Private repos</span>
            ) : null}
          </div>
        )}
        {!githubStatus.configured && openSetup === 'github' ? (
          <OAuthSetupGuide provider="github" />
        ) : null}
      </section>
    </Dialog>
  );
}
