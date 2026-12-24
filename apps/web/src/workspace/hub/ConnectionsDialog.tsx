import { type FormEvent, type JSX, useEffect, useRef, useState } from 'react';
import { disconnectSpotify, type SpotifyHubStatus, startSpotifyConnect } from '../api/spotifyApi';
import { useAuth } from '../state/authStore';
import { Dialog } from '../ui/Dialog';
import { Icon } from '../ui/Icon';
import { ServiceLogo, type ServiceLogoId } from '../ui/ServiceLogo';
import { showToast } from '../ui/Toast';
import {
  type CanvasHubStatus,
  connectCanvas,
  connectImapAccount,
  type DropboxHubStatus,
  disconnectCanvas,
  disconnectDropbox,
  disconnectGithub,
  disconnectGoogle,
  disconnectImapAccount,
  disconnectMicrosoft,
  disconnectSlack,
  type GithubHubStatus,
  type GoogleHubStatus,
  type IcsSubscription,
  IMAP_PROVIDER_PRESETS,
  type ImapHubStatus,
  type MicrosoftHubStatus,
  type SlackHubStatus,
  startDropboxConnect,
  startGithubConnect,
  startGoogleConnect,
  startMicrosoftConnect,
  startSlackConnect,
  validateIcsSubscriptionUrl,
  verifyIcsFeed,
} from './hubApi';
import './hub.css';

export type ConnectionProviderSection =
  'google' | 'microsoft' | 'imap' | 'ics' | 'canvas' | 'slack' | 'github' | 'dropbox' | 'spotify';

export interface ConnectionsDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly initialFocus?: ConnectionProviderSection | null;
  readonly googleStatus: GoogleHubStatus;
  readonly microsoftStatus: MicrosoftHubStatus;
  readonly imapStatus: ImapHubStatus;
  readonly canvasStatus: CanvasHubStatus;
  readonly slackStatus: SlackHubStatus;
  readonly githubStatus: GithubHubStatus;
  readonly dropboxStatus: DropboxHubStatus;
  readonly spotifyStatus: SpotifyHubStatus;
  readonly icsSubscriptions: readonly IcsSubscription[];
  readonly onSaveIcsSubscriptions: (next: readonly IcsSubscription[]) => void;
  readonly onRefresh: () => void;
  readonly onNavigateLogin: () => void;
}

export function ConnectionsDialog({
  open,
  onClose,
  initialFocus = null,
  googleStatus,
  microsoftStatus,
  imapStatus,
  canvasStatus,
  slackStatus,
  githubStatus,
  dropboxStatus,
  spotifyStatus,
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

  // Custom IMAP / SMTP (Apple iCloud, Hostinger, Fastmail, Zoho, Yahoo, Custom)
  const [imapPreset, setImapPreset] = useState('icloud');
  const [imapLabel, setImapLabel] = useState('Apple Mail');
  const [imapEmail, setImapEmail] = useState('');
  const [imapUsername, setImapUsername] = useState('');
  const [imapPassword, setImapPassword] = useState('');
  const [imapHost, setImapHost] = useState('imap.mail.me.com');
  const [imapPort, setImapPort] = useState(993);
  const [smtpHost, setSmtpHost] = useState('smtp.mail.me.com');
  const [smtpPort, setSmtpPort] = useState(587);
  const [imapError, setImapError] = useState<string | null>(null);
  const [imapBusy, setImapBusy] = useState(false);

  const [icsLabel, setIcsLabel] = useState('');
  const [icsUrl, setIcsUrl] = useState('');
  const [icsScenario, setIcsScenario] = useState<'school' | 'work' | 'personal'>('school');
  const [icsError, setIcsError] = useState<string | null>(null);
  const [icsBusy, setIcsBusy] = useState(false);

  const sectionRefs = useRef<Partial<Record<ConnectionProviderSection, HTMLElement | null>>>({});

  useEffect(() => {
    if (!open || !initialFocus) return;
    const timer = window.setTimeout(() => {
      sectionRefs.current[initialFocus]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 40);
    return () => window.clearTimeout(timer);
  }, [open, initialFocus]);

  const goSignIn = (): void => {
    onClose();
    onNavigateLogin();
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

  const handleConnectDropbox = async (): Promise<void> => {
    if (!hasLiveSession) {
      goSignIn();
      return;
    }
    setBusy(true);
    const res = await startDropboxConnect(getAccessToken());
    setBusy(false);
    if (res.authUrl) {
      window.location.assign(res.authUrl);
      return;
    }
    showToast(res.error ?? 'Could not connect Dropbox');
  };

  const handleDisconnectDropbox = async (): Promise<void> => {
    setBusy(true);
    const ok = await disconnectDropbox(getAccessToken());
    setBusy(false);
    showToast(ok ? 'Disconnected Dropbox' : 'Could not disconnect Dropbox');
    if (ok) onRefresh();
  };

  const handleConnectSpotify = async (): Promise<void> => {
    if (!hasLiveSession) {
      goSignIn();
      return;
    }
    setBusy(true);
    const res = await startSpotifyConnect(getAccessToken(), 'hub');
    setBusy(false);
    if (res.authUrl) {
      window.location.assign(res.authUrl);
      return;
    }
    showToast(res.error ?? 'Could not connect Spotify');
  };

  const handleDisconnectSpotify = async (): Promise<void> => {
    setBusy(true);
    const ok = await disconnectSpotify(getAccessToken());
    setBusy(false);
    showToast(ok ? 'Disconnected Spotify' : 'Could not disconnect Spotify');
    if (ok) onRefresh();
  };

  const applyImapPreset = (presetId: string): void => {
    const preset = IMAP_PROVIDER_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setImapPreset(preset.id);
    setImapLabel(preset.id === 'custom' ? 'Custom Mail' : preset.name);
    setImapHost(preset.imapHost);
    setImapPort(preset.imapPort);
    setSmtpHost(preset.smtpHost);
    setSmtpPort(preset.smtpPort);
    setImapError(null);
  };

  const handleImapEmailChange = (val: string): void => {
    setImapEmail(val);
    if (imapPreset === 'custom' && val.includes('@')) {
      const domain = val.split('@')[1]?.trim().toLowerCase() ?? '';
      if (domain.includes('.')) {
        if (!imapHost) setImapHost(`imap.${domain}`);
        if (!smtpHost) setSmtpHost(`smtp.${domain}`);
      }
    }
  };

  const handleConnectImap = async (ev: FormEvent): Promise<void> => {
    ev.preventDefault();
    if (!hasLiveSession) {
      goSignIn();
      return;
    }
    const email = imapEmail.trim();
    const label = imapLabel.trim() || email;
    if (!email.includes('@') || !imapPassword || !imapHost.trim() || !smtpHost.trim()) {
      setImapError('Enter your email, password, IMAP server, and SMTP server.');
      return;
    }
    setImapBusy(true);
    setImapError(null);
    const res = await connectImapAccount(getAccessToken(), {
      label,
      preset: imapPreset,
      email,
      ...(imapUsername.trim() ? { username: imapUsername.trim() } : {}),
      password: imapPassword,
      imapHost: imapHost.trim(),
      imapPort,
      smtpHost: smtpHost.trim(),
      smtpPort,
    });
    setImapBusy(false);
    if (!res.ok) {
      setImapError(res.error);
      return;
    }
    setImapEmail('');
    setImapUsername('');
    setImapPassword('');
    showToast(`Verified & connected ${res.account.label} (${res.account.email})`);
    onRefresh();
  };

  const handleDisconnectImap = async (accountId: string, label: string): Promise<void> => {
    setImapBusy(true);
    const ok = await disconnectImapAccount(getAccessToken(), accountId);
    setImapBusy(false);
    showToast(ok ? `Removed ${label}` : `Could not remove ${label}`);
    if (ok) onRefresh();
  };

  const activeImapPresetMeta =
    IMAP_PROVIDER_PRESETS.find((p) => p.id === imapPreset) ?? IMAP_PROVIDER_PRESETS[0]!;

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
    logo: ServiceLogoId;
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
          <span>Disconnect</span>
          <ServiceLogo id={opts.logo} size={14} />
        </button>
      );
    }
    if (!opts.configured) {
      return <span className="df-ws-badge">Unavailable</span>;
    }
    if (!hasLiveSession) {
      return (
        <button type="button" className="df-bento-cta" disabled={busy} onClick={goSignIn}>
          <span>Sign in to connect</span>
          <ServiceLogo id={opts.logo} size={14} />
        </button>
      );
    }
    return (
      <button type="button" className="df-bento-cta" disabled={busy} onClick={opts.onConnect}>
        <span>{opts.label}</span>
        <ServiceLogo id={opts.logo} size={14} />
      </button>
    );
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Manage suite connections"
      description="OAuth tokens stay envelope-encrypted with zero server-side storage of your emails, events, or grades."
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
                    ? 'Connect rich HTML Gmail, direct send, Calendar, Drive, and Classroom'
                    : 'Sign in to your DayFlow account to connect Google Workspace'
                  : 'Not yet enabled by your workspace administrator'}
            </span>
          </div>
          {renderOAuthAction({
            logo: 'google',
            label: 'Connect Google',
            configured: googleStatus.configured,
            connected: googleStatus.connected,
            onConnect: () => void handleConnectGoogle(),
            onDisconnect: () => void handleDisconnectGoogle(),
          })}
        </div>
        {!googleStatus.connected && googleStatus.configured ? (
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
        ) : googleStatus.connected ? (
          <div className="df-sc-chips">
            {googleStatus.gmailFull ? (
              <span className="df-ws-badge">Gmail Rich HTML</span>
            ) : googleStatus.gmail ? (
              <button
                type="button"
                className="df-cat-chip"
                disabled={busy}
                onClick={() => void handleConnectGoogle()}
              >
                Upgrade Gmail for Rich HTML &amp; Send
              </button>
            ) : null}
            {googleStatus.gmailSend ? <span className="df-ws-badge">Direct Send</span> : null}
            {googleStatus.calendar ? <span className="df-ws-badge">Calendar</span> : null}
            {googleStatus.drive ? <span className="df-ws-badge">Drive</span> : null}
            {googleStatus.classroom ? <span className="df-ws-badge">Classroom</span> : null}
          </div>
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
                  : 'Not yet enabled by your workspace administrator'}
            </span>
          </div>
          {renderOAuthAction({
            logo: 'microsoft',
            label: 'Connect Microsoft',
            configured: microsoftStatus.configured,
            connected: microsoftStatus.connected,
            onConnect: () => void handleConnectMicrosoft(),
            onDisconnect: () => void handleDisconnectMicrosoft(),
          })}
        </div>
        {!microsoftStatus.connected && microsoftStatus.configured ? (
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
        ) : microsoftStatus.connected ? (
          <div className="df-sc-chips">
            {microsoftStatus.mail ? <span className="df-ws-badge">Outlook Rich HTML</span> : null}
            {microsoftStatus.mailSend ? (
              <span className="df-ws-badge">Direct Send</span>
            ) : microsoftStatus.mail ? (
              <button
                type="button"
                className="df-cat-chip"
                disabled={busy}
                onClick={() => void handleConnectMicrosoft()}
              >
                Upgrade Outlook for Actions &amp; Send
              </button>
            ) : null}
            {microsoftStatus.calendar ? <span className="df-ws-badge">Calendar</span> : null}
            {microsoftStatus.drive ? <span className="df-ws-badge">OneDrive</span> : null}
            {microsoftStatus.teams ? <span className="df-ws-badge">Teams</span> : null}
          </div>
        ) : null}
      </section>

      <section
        ref={(el) => {
          sectionRefs.current.imap = el;
        }}
        className={cardClass('imap')}
      >
        <div className="df-hub-conn-head">
          <div>
            <h3>Apple Mail, Hostinger &amp; Custom IMAP / SMTP</h3>
            <span className="df-hub-item__meta">
              {imapStatus.accounts.length > 0
                ? `${imapStatus.accounts.length} custom ${imapStatus.accounts.length === 1 ? 'mailbox' : 'mailboxes'} connected — TLS-verified & envelope-encrypted`
                : 'Connect iCloud Mail, Hostinger, Fastmail, Zoho, Yahoo, or any custom domain email'}
            </span>
          </div>
          {!hasLiveSession ? (
            <button type="button" className="df-bento-cta" onClick={goSignIn}>
              <span>Sign in to connect</span>
              <ServiceLogo id="imap" size={14} />
            </button>
          ) : (
            <span className="df-ws-badge">Ready now</span>
          )}
        </div>

        {imapStatus.accounts.length > 0 ? (
          <div className="df-imap-connected-list">
            {imapStatus.accounts.map((acc) => (
              <div key={acc.id} className="df-imap-connected-row">
                <div>
                  <strong>{acc.label}</strong>
                  <span className="df-hub-item__meta">
                    {' '}
                    · {acc.email} ({acc.imapHost}:{acc.imapPort})
                  </span>
                </div>
                <button
                  type="button"
                  className="df-bento-pill-btn df-bento-pill-btn--compact"
                  disabled={imapBusy}
                  onClick={() => void handleDisconnectImap(acc.id, acc.label)}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        ) : null}

        {hasLiveSession ? (
          <>
            <fieldset className="df-sc-chips df-imap-presets" aria-label="Mail provider presets">
              {IMAP_PROVIDER_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="df-cat-chip"
                  aria-pressed={imapPreset === p.id}
                  onClick={() => applyImapPreset(p.id)}
                >
                  {p.name}
                </button>
              ))}
            </fieldset>
            <p className="df-hub-item__meta">{activeImapPresetMeta.hint}</p>

            <form className="df-imap-form" onSubmit={(e) => void handleConnectImap(e)}>
              <label className="df-cal-field">
                <span>Account label</span>
                <input
                  type="text"
                  className="df-ws-search-input"
                  placeholder="e.g. Apple Mail or Work Domain"
                  value={imapLabel}
                  onChange={(e) => setImapLabel(e.target.value)}
                  required
                />
              </label>
              <label className="df-cal-field">
                <span>Email address</span>
                <input
                  type="email"
                  className="df-ws-search-input"
                  placeholder="you@icloud.com or you@yourdomain.com"
                  value={imapEmail}
                  onChange={(e) => handleImapEmailChange(e.target.value)}
                  required
                />
              </label>
              <label className="df-cal-field">
                <span>Password / App-Specific Password</span>
                <input
                  type="password"
                  className="df-ws-search-input"
                  placeholder="Encrypted with your account DEK"
                  value={imapPassword}
                  onChange={(e) => setImapPassword(e.target.value)}
                  required
                />
              </label>
              <label className="df-cal-field">
                <span>Username (optional if same as email)</span>
                <input
                  type="text"
                  className="df-ws-search-input"
                  placeholder="Leave blank to use email"
                  value={imapUsername}
                  onChange={(e) => setImapUsername(e.target.value)}
                />
              </label>
              <label className="df-cal-field">
                <span>IMAP server (Incoming)</span>
                <input
                  type="text"
                  className="df-ws-search-input"
                  placeholder="imap.hostinger.com"
                  value={imapHost}
                  onChange={(e) => setImapHost(e.target.value)}
                  required
                />
              </label>
              <label className="df-cal-field">
                <span>IMAP port</span>
                <select
                  className="df-ws-search-input"
                  value={imapPort}
                  onChange={(e) => setImapPort(Number(e.target.value))}
                >
                  <option value={993}>993 (TLS — Recommended)</option>
                  <option value={143}>143 (STARTTLS)</option>
                </select>
              </label>
              <label className="df-cal-field">
                <span>SMTP server (Outgoing)</span>
                <input
                  type="text"
                  className="df-ws-search-input"
                  placeholder="smtp.hostinger.com"
                  value={smtpHost}
                  onChange={(e) => setSmtpHost(e.target.value)}
                  required
                />
              </label>
              <label className="df-cal-field">
                <span>SMTP port</span>
                <select
                  className="df-ws-search-input"
                  value={smtpPort}
                  onChange={(e) => setSmtpPort(Number(e.target.value))}
                >
                  <option value={465}>465 (SSL/TLS)</option>
                  <option value={587}>587 (STARTTLS)</option>
                  <option value={2525}>2525 (Alt STARTTLS)</option>
                </select>
              </label>
              <div className="df-imap-form__actions">
                <button type="submit" className="df-bento-cta" disabled={imapBusy}>
                  <Icon name="shield-check" size={14} />
                  <span>{imapBusy ? 'Testing IMAP & SMTP…' : 'Verify & Connect Mailbox'}</span>
                </button>
              </div>
            </form>
            {imapError ? <p className="df-sc-error">{imapError}</p> : null}
          </>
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
            <h3>Course &amp; Team ICS Calendar Feeds (Zero IT Approval)</h3>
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
              <span>Disconnect</span>
              <ServiceLogo id="canvas" size={14} />
            </button>
          ) : !hasLiveSession ? (
            <button type="button" className="df-bento-cta" onClick={goSignIn}>
              <span>Sign in to connect</span>
              <ServiceLogo id="canvas" size={14} />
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
              <span>Connect Canvas</span>
              <ServiceLogo id="canvas" size={14} />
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
                    ? 'Calm triage for direct mentions and saved items via Slack OAuth'
                    : 'Sign in to your DayFlow account to connect Slack'
                  : 'Not yet enabled by your workspace administrator'}
            </span>
          </div>
          {renderOAuthAction({
            logo: 'slack',
            label: 'Connect Slack',
            configured: slackStatus.configured,
            connected: slackStatus.connected,
            onConnect: () => void handleConnectSlack(),
            onDisconnect: () => void handleDisconnectSlack(),
          })}
        </div>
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
                  : 'Not yet enabled by your workspace administrator'}
            </span>
          </div>
          {renderOAuthAction({
            logo: 'github',
            label: 'Connect GitHub',
            configured: githubStatus.configured,
            connected: githubStatus.connected,
            onConnect: () => void handleConnectGithub(),
            onDisconnect: () => void handleDisconnectGithub(),
          })}
        </div>
        {!githubStatus.connected && githubStatus.configured ? (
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
        ) : githubStatus.connected ? (
          <div className="df-sc-chips">
            <span className="df-ws-badge">Notifications</span>
            <span className="df-ws-badge">PR Reviews</span>
            {githubStatus.includePrivateRepos ? (
              <span className="df-ws-badge">Private repos</span>
            ) : null}
          </div>
        ) : null}
      </section>

      <section
        ref={(el) => {
          sectionRefs.current.dropbox = el;
        }}
        className={cardClass('dropbox')}
      >
        <div className="df-hub-conn-head">
          <div>
            <h3>Dropbox (Recent Files)</h3>
            <span className="df-hub-item__meta">
              {dropboxStatus.connected
                ? `Connected as ${dropboxStatus.email ?? 'Dropbox account'}`
                : dropboxStatus.configured
                  ? hasLiveSession
                    ? 'Shows file names and dates only. DayFlow cannot open or change your files'
                    : 'Sign in to your DayFlow account to connect Dropbox'
                  : 'Not yet enabled by your workspace administrator'}
            </span>
          </div>
          {renderOAuthAction({
            logo: 'dropbox',
            label: 'Connect Dropbox',
            configured: dropboxStatus.configured,
            connected: dropboxStatus.connected,
            onConnect: () => void handleConnectDropbox(),
            onDisconnect: () => void handleDisconnectDropbox(),
          })}
        </div>
      </section>

      <section
        ref={(el) => {
          sectionRefs.current.spotify = el;
        }}
        className={cardClass('spotify')}
      >
        <div className="df-hub-conn-head">
          <div>
            <h3>Spotify (Now Playing &amp; Controls)</h3>
            <span className="df-hub-item__meta">
              {spotifyStatus.connected
                ? `Connected as ${spotifyStatus.displayName ?? spotifyStatus.email ?? 'Spotify account'}${
                    spotifyStatus.product === 'premium'
                      ? ' · Premium'
                      : spotifyStatus.product
                        ? ` · ${spotifyStatus.product}`
                        : ''
                  }`
                : spotifyStatus.configured
                  ? hasLiveSession
                    ? 'Live Now Playing, playback controls, devices, playlists & queue from the Spotify button in the top bar'
                    : 'Sign in to your DayFlow account to connect Spotify'
                  : 'Not yet enabled by your workspace administrator'}
            </span>
          </div>
          {renderOAuthAction({
            logo: 'spotify',
            label: 'Connect Spotify',
            configured: spotifyStatus.configured,
            connected: spotifyStatus.connected,
            onConnect: () => void handleConnectSpotify(),
            onDisconnect: () => void handleDisconnectSpotify(),
          })}
        </div>
        {spotifyStatus.connected ? (
          <div className="df-sc-chips">
            <span className="df-ws-badge">Now Playing</span>
            <span className="df-ws-badge">Playlists</span>
            <span className="df-ws-badge">Queue</span>
            {spotifyStatus.product === 'premium' ? (
              <span className="df-ws-badge">Playback Controls</span>
            ) : null}
          </div>
        ) : null}
      </section>
    </Dialog>
  );
}
