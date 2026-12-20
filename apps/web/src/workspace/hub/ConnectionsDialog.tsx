import { type FormEvent, type JSX, useState } from 'react';
import { useAuth } from '../state/authStore';
import { Dialog } from '../ui/Dialog';
import { Icon } from '../ui/Icon';
import { showToast } from '../ui/Toast';
import {
  disconnectGoogle,
  disconnectMicrosoft,
  type GoogleHubStatus,
  type IcsSubscription,
  type MicrosoftHubStatus,
  startGoogleConnect,
  startMicrosoftConnect,
  validateIcsSubscriptionUrl,
} from './hubApi';
import './hub.css';

export interface ConnectionsDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly googleStatus: GoogleHubStatus;
  readonly microsoftStatus: MicrosoftHubStatus;
  readonly icsSubscriptions: readonly IcsSubscription[];
  readonly onSaveIcsSubscriptions: (next: readonly IcsSubscription[]) => void;
  readonly onRefresh: () => void;
  readonly onNavigateLogin: () => void;
}

export function ConnectionsDialog({
  open,
  onClose,
  googleStatus,
  microsoftStatus,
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
  const [busy, setBusy] = useState(false);

  const [icsLabel, setIcsLabel] = useState('');
  const [icsUrl, setIcsUrl] = useState('');
  const [icsScenario, setIcsScenario] = useState<'school' | 'work' | 'personal'>('school');
  const [icsError, setIcsError] = useState<string | null>(null);

  const handleConnectGoogle = async (): Promise<void> => {
    if (!hasLiveSession) {
      onClose();
      onNavigateLogin();
      return;
    }
    setBusy(true);
    const res = await startGoogleConnect(getAccessToken(), {
      calendar: true,
      gmail: true,
      drive: wantDrive,
      classroom: wantClassroom,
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
      onClose();
      onNavigateLogin();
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

  const handleAddIcs = (ev: FormEvent): void => {
    ev.preventDefault();
    const cleanUrl = validateIcsSubscriptionUrl(icsUrl);
    const label = icsLabel.trim().slice(0, 48);
    if (!label || !cleanUrl) {
      setIcsError('Enter a feed name and a valid https:// .ics URL.');
      return;
    }
    const next: IcsSubscription[] = [
      ...icsSubscriptions.filter((s) => s.url !== cleanUrl),
      { id: `ics-${Date.now().toString(36)}`, label, url: cleanUrl, scenario: icsScenario },
    ];
    onSaveIcsSubscriptions(next);
    setIcsLabel('');
    setIcsUrl('');
    setIcsError(null);
    showToast(`Added ${label} calendar feed`);
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Manage suite connections"
      description="OAuth tokens stay envelope-encrypted on Relay with zero server-side storage of your emails, events, or grades."
    >
      <section className="df-hub-conn-card">
        <div className="df-hub-conn-head">
          <div>
            <h3>Google Workspace (Mail · Calendar · Drive · Classroom)</h3>
            <span className="df-hub-item__meta">
              {googleStatus.connected
                ? `Connected as ${googleStatus.email ?? 'Google account'}`
                : googleStatus.configured
                  ? hasLiveSession
                    ? 'Ready to connect via PKCE OAuth'
                    : 'Sign in to your DayFlow account to connect OAuth services'
                  : 'Set GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET on Relay to enable'}
            </span>
          </div>
          {googleStatus.connected ? (
            <button
              type="button"
              className="df-bento-pill-btn"
              disabled={busy}
              onClick={() => void handleDisconnectGoogle()}
            >
              Disconnect
            </button>
          ) : (
            <button
              type="button"
              className="df-bento-cta"
              disabled={busy || !googleStatus.configured}
              onClick={() => void handleConnectGoogle()}
            >
              {hasLiveSession ? 'Connect Google' : 'Sign in first'}
            </button>
          )}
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
      </section>

      <section className="df-hub-conn-card">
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
                  : 'Set MICROSOFT_CLIENT_ID & MICROSOFT_CLIENT_SECRET on Relay to enable'}
            </span>
          </div>
          {microsoftStatus.connected ? (
            <button
              type="button"
              className="df-bento-pill-btn"
              disabled={busy}
              onClick={() => void handleDisconnectMicrosoft()}
            >
              Disconnect
            </button>
          ) : (
            <button
              type="button"
              className="df-bento-cta"
              disabled={busy || !microsoftStatus.configured}
              onClick={() => void handleConnectMicrosoft()}
            >
              {hasLiveSession ? 'Connect Microsoft' : 'Sign in first'}
            </button>
          )}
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
      </section>

      <section className="df-hub-conn-card">
        <div className="df-hub-conn-head">
          <div>
            <h3>Course & Team ICS Calendar Feeds (Zero IT Approval)</h3>
            <span className="df-hub-item__meta">
              Paste any Canvas, Blackboard, Moodle, Outlook, or iCloud https://...ics calendar URL.
            </span>
          </div>
        </div>
        <form className="df-hub-inline-form" onSubmit={handleAddIcs}>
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
          <button type="submit" className="df-bento-cta">
            <Icon name="plus" size={14} />
            <span>Add</span>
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

      <section className="df-hub-conn-card">
        <div className="df-hub-conn-head">
          <div>
            <h3>Upcoming Native Connectors (Wave S3)</h3>
            <span className="df-hub-item__meta">
              Canvas LMS REST API, Slack mentions, and GitHub PR reviews plug directly into this
              panel next.
            </span>
          </div>
        </div>
      </section>
    </Dialog>
  );
}
