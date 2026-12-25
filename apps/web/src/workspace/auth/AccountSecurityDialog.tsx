import { type FormEvent, type JSX, useCallback, useEffect, useRef, useState } from 'react';
import {
  type AccountProfileResponse,
  AUDIT_LABELS,
  type AuditEventSummary,
  type AuthDeviceSummary,
  authApi,
} from '../api/authApi';
import { RelayApiError } from '../api/relayClient';
import { asksBeforeSignOut } from '../messenger/signOutRequest';
import { useAuth } from '../state/authStore';
import { openSyncDialog, useSyncState } from '../sync/syncStatus';
import { Dialog } from '../ui/Dialog';
import { Icon } from '../ui/Icon';
import { showToast } from '../ui/Toast';
import type { OpenAuthenticatorSetup, SetupEnd } from './authenticatorCodes';
import { MESSENGER_AUDIT_LABELS } from './messengerAuditLabels';
import { usePasskeyClick } from './PasskeyClickDialog';
import { PasskeySection, type SignInNotice } from './PasskeySection';
import { useStepUp } from './StepUpDialog';
import './auth.css';

/** Loaded with the first setup, because few visits need it and it brings a QR library. */
const loadSetupPanel = () => import('./AuthenticatorSetup');
type SetupPanel = Awaited<ReturnType<typeof loadSetupPanel>>;

interface EndedSetup {
  readonly end: SetupEnd;
  readonly replacesCurrent: boolean;
}

export interface AccountSecurityDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onOpenPrivacyManifest: () => void;
  readonly onNavigateLogin: () => void;
}

export function AccountSecurityDialog({
  open,
  onClose,
  onOpenPrivacyManifest,
  onNavigateLogin,
}: AccountSecurityDialogProps): JSX.Element {
  const { hasLiveSession, currentDevice, refreshSession, updateLocalDisplayName, signOut } =
    useAuth();

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [profile, setProfile] = useState<AccountProfileResponse | null>(null);
  const [devices, setDevices] = useState<readonly AuthDeviceSummary[]>([]);
  const [audit, setAudit] = useState<readonly AuditEventSummary[]>([]);
  const [displayName, setDisplayName] = useState('');
  const [setupPanel, setSetupPanel] = useState<SetupPanel | null>(null);
  const [setup, setSetup] = useState<OpenAuthenticatorSetup | null>(null);
  const [endedSetup, setEndedSetup] = useState<EndedSetup | null>(null);
  const [notice, setNotice] = useState<SignInNotice | null>(null);
  const cancelDeletion = useRef<HTMLButtonElement | null>(null);
  const wantsCancel = useRef(false);
  // The button that began the deletion is gone by now, and this one has taken its place.
  useEffect(() => {
    if (!wantsCancel.current || !profile?.account.deletionScheduledFor) return;
    wantsCancel.current = false;
    cancelDeletion.current?.focus();
  }, [profile]);
  const signInHeading = useRef<HTMLHeadingElement | null>(null);
  const [totpDisableOpen, setTotpDisableOpen] = useState(false);
  const [totpDisableCode, setTotpDisableCode] = useState('');
  const sync = useSyncState().status;
  const [removedOne, setRemovedOne] = useState(false);
  const stepUp = useStepUp();
  const passkeyClick = usePasskeyClick();
  /** The unconfirmed authenticator, for code that runs when the dialog or the page goes away. */
  const openSetup = useRef<OpenAuthenticatorSetup | null>(null);
  const onScreen = useRef(false);
  const [approveCodes, setApproveCodes] = useState<Record<string, string>>({});

  /** Take the secret off the screen, and end the setup on the relay before someone else confirms it. */
  const cancelTotpSetup = useCallback((leaving = false): void => {
    const setupId = openSetup.current?.setupId;
    openSetup.current = null;
    setSetup(null);
    if (setupId) void authApi.cancelTotpSetup(setupId, leaving).catch(() => {});
  }, []);

  useEffect(() => {
    if (!open) return;
    onScreen.current = true;
    const leave = (): void => cancelTotpSetup(true);
    window.addEventListener('pagehide', leave);
    return () => {
      onScreen.current = false;
      window.removeEventListener('pagehide', leave);
      cancelTotpSetup();
    };
  }, [open, cancelTotpSetup]);

  /** Without `first`, what is on the screen stays there meanwhile, with its focus and its entries. */
  const loadData = useCallback(
    async (first = false): Promise<AccountProfileResponse | null> => {
      if (first) setLoading(true);
      setError('');
      if (!hasLiveSession) {
        const restored = await refreshSession();
        if (!restored) {
          setLoading(false);
          setProfile(null);
          setError('Sign in to a connected DayFlow relay to manage your account.');
          return null;
        }
      }

      try {
        const [acct, devRes, auditRes] = await Promise.all([
          authApi.getAccountProfile(),
          authApi.listDevices().catch(() => ({ devices: [] })),
          authApi.getAccountAudit().catch(() => ({ events: [] })),
        ]);
        setProfile(acct);
        setDisplayName(acct.account.displayName);
        setDevices(devRes.devices);
        setAudit(auditRes.events);
        return acct;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Could not load account details.';
        if (first) {
          setProfile(null);
          setError(message);
        } else showToast(message);
        return null;
      } finally {
        setLoading(false);
      }
    },
    [hasLiveSession, refreshSession],
  );

  useEffect(() => {
    if (open) {
      void loadData(true);
    } else {
      setSetup(null);
      setEndedSetup(null);
      setNotice(null);
      setTotpDisableOpen(false);
      setTotpDisableCode('');
    }
  }, [open, loadData]);

  const handleSaveName = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const trimmed = displayName.trim();
    if (!trimmed) return;
    try {
      await authApi.updateDisplayName(trimmed);
      updateLocalDisplayName(trimmed);
      showToast('Display name updated');
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update display name');
    }
  };

  const handleEnrollTotp = async (): Promise<void> => {
    setNotice(null);
    try {
      // First, so that a failed download leaves no setup behind that nobody can see.
      const panel = await loadSetupPanel();
      setSetupPanel(panel);
      await stepUp.guard('totp.enroll', async (stepUpProof) => {
        const started = await authApi.enrollTotp(stepUpProof);
        const next = { ...started, closesAt: panel.closingTime(started, Date.now()) };
        openSetup.current = next;
        if (!onScreen.current) {
          cancelTotpSetup();
          return;
        }
        setSetup(next);
        setEndedSetup(null);
        setTotpDisableOpen(false);
      });
    } catch (err) {
      showToast(
        err instanceof RelayApiError
          ? err.message
          : 'Could not start the setup. Check your connection and try again.',
      );
    }
  };

  const handleConfirmSetup = async (code: string): Promise<void> => {
    const replacesCurrent = openSetup.current?.replacesCurrent === true;
    await authApi.verifyTotp(code);
    openSetup.current = null;
    signInHeading.current?.focus();
    setSetup(null);
    setNotice({
      text: replacesCurrent
        ? 'Your new authenticator app is in use. The old one no longer works.'
        : 'Your authenticator app is turned on.',
    });
    await loadData();
  };

  const handleCancelSetup = (): void => {
    signInHeading.current?.focus();
    setEndedSetup(null);
    cancelTotpSetup();
  };

  /** The relay has forgotten this setup, so its secret leaves the page and nothing is to cancel. */
  const handleSetupEnd = (end: SetupEnd): void => {
    setEndedSetup({ end, replacesCurrent: openSetup.current?.replacesCurrent === true });
    openSetup.current = null;
    setSetup(null);
    void loadData();
  };

  const handleDisableTotp = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const code = totpDisableCode.trim();
    if (code.length < 6 || code.length > 24) {
      showToast('Enter the 6-digit code from the app, or one recovery code.');
      return;
    }
    try {
      await authApi.disableTotp(code);
      setTotpDisableOpen(false);
      setTotpDisableCode('');
      setNotice(null);
      showToast('Authenticator app disabled');
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not disable authenticator');
    }
  };

  const handleApproveDevice = async (deviceId: string, event: FormEvent): Promise<void> => {
    event.preventDefault();
    const code = (approveCodes[deviceId] ?? '').trim();
    if (!code) return;
    try {
      await authApi.approveDevice(deviceId, code);
      setApproveCodes((prev) => ({ ...prev, [deviceId]: '' }));
      showToast('Device approved');
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Approval code did not match');
    }
  };

  const handleRevokeDevice = async (deviceId: string): Promise<void> => {
    if (
      currentDevice?.id === deviceId &&
      (await asksBeforeSignOut({ kind: 'sign_out_device', deviceId }))
    ) {
      return;
    }
    try {
      await authApi.revokeDevice(deviceId);
      if (currentDevice && currentDevice.id === deviceId) {
        await signOut();
        onClose();
        onNavigateLogin();
        return;
      }
      showToast('Device revoked immediately');
      setRemovedOne(true);
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not revoke device');
    }
  };

  const handleExport = async (): Promise<void> => {
    try {
      const data = await authApi.exportAccountData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'dayflow-account-export.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast('Downloaded dayflow-account-export.json');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not export account data');
    }
  };

  const handleScheduleDelete = async (): Promise<void> => {
    const onScheduled = (): void => {
      showToast('Deletion scheduled (30-day grace period)');
      wantsCancel.current = true;
      void loadData();
    };
    if (await asksBeforeSignOut({ kind: 'delete_account', onScheduled })) return;
    try {
      await authApi.scheduleAccountDeletion();
      showToast('Deletion scheduled (30-day grace period)');
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not schedule deletion');
    }
  };

  const handleCancelDelete = async (): Promise<void> => {
    try {
      await authApi.cancelAccountDeletion();
      showToast('Account deletion cancelled');
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not cancel deletion');
    }
  };

  const handleSignOut = async (): Promise<void> => {
    if (await asksBeforeSignOut({ kind: 'sign_out' })) return;
    const ok = await signOut();
    if (!ok) {
      showToast('Could not sign out. Please try again.');
      return;
    }
    showToast('Signed out');
    onClose();
    onNavigateLogin();
  };

  return (
    <>
      <Dialog
        open={open}
        onClose={onClose}
        title="Account & devices"
        description="Manage passkeys, authenticator recovery, approved devices (DF-141), and security log"
        className="df-auth-dialog-wide"
      >
        {loading ? (
          <p className="df-auth-copy">Loading account details…</p>
        ) : error || !profile ? (
          <div className="df-auth-stack">
            <p className="df-auth-copy">{error || 'No active relay session.'}</p>
            <div className="df-auth-dialog-foot">
              <button
                type="button"
                className="df-auth-btn df-auth-btn--primary"
                onClick={() => {
                  onClose();
                  onNavigateLogin();
                }}
              >
                Sign in &amp; setup
              </button>
              <button type="button" className="df-auth-btn df-auth-btn--soft" onClick={onClose}>
                Close
              </button>
            </div>
          </div>
        ) : (
          <div className="df-auth-stack">
            {profile.account.deletionScheduledFor ? (
              <div className="df-auth-danger-banner" role="alert">
                <span>
                  Account deletion scheduled for{' '}
                  <strong>{profile.account.deletionScheduledFor.slice(0, 10)}</strong> (30-day grace
                  period).
                </span>
                <button
                  ref={cancelDeletion}
                  type="button"
                  className="df-auth-btn df-auth-btn--soft"
                  onClick={() => void handleCancelDelete()}
                >
                  Cancel deletion
                </button>
              </div>
            ) : null}

            <div className="df-acct-grid">
              <section className="df-acct-card">
                <div className="df-acct-card__head">
                  <span className="df-acct-card__title">
                    <Icon name="badge-check" size={16} />
                    <h3>Profile &amp; sign-in</h3>
                  </span>
                  <span className="df-ws-badge">
                    {profile.account.emailVerified ? 'Verified' : 'Unverified'}
                  </span>
                </div>
                <p className="df-auth-muted">{profile.account.email}</p>
                <form className="df-auth-inline-row" onSubmit={(e) => void handleSaveName(e)}>
                  <input
                    className="df-auth-input"
                    type="text"
                    maxLength={40}
                    aria-label="Display name"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                  />
                  <button type="submit" className="df-auth-btn df-auth-btn--soft">
                    Save name
                  </button>
                </form>
                {profile.identities.length > 0 ? (
                  <div className="df-acct-list">
                    {profile.identities.map((id) => (
                      <div key={id.provider} className="df-acct-row">
                        <div>
                          <strong>{id.provider.toUpperCase()}</strong>
                          <small>{id.providerEmail || 'Linked'}</small>
                        </div>
                        <span className="df-ws-badge">Connected</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <small className="df-auth-muted">No third-party OAuth providers linked.</small>
                )}
              </section>

              <section className="df-acct-card">
                <div className="df-acct-card__head">
                  <span className="df-acct-card__title">
                    <Icon name="shield-check" size={16} />
                    <h3 ref={signInHeading} tabIndex={-1}>
                      Passkeys &amp; authenticator
                    </h3>
                  </span>
                  <small className="df-auth-muted">
                    {profile.passkeys.length} passkey{profile.passkeys.length === 1 ? '' : 's'}
                  </small>
                </div>
                <PasskeySection
                  profile={profile}
                  notice={notice}
                  onNotice={setNotice}
                  reload={loadData}
                  guard={stepUp.guard}
                  askForClick={passkeyClick.askForClick}
                  focusTitle={() => signInHeading.current?.focus()}
                />

                {setupPanel && setup ? (
                  <setupPanel.AuthenticatorSetup
                    key={setup.closesAt}
                    setup={setup}
                    onConfirm={handleConfirmSetup}
                    onCancel={handleCancelSetup}
                    onEnd={handleSetupEnd}
                  />
                ) : setupPanel && endedSetup ? (
                  <setupPanel.EndedAuthenticatorSetup
                    {...endedSetup}
                    onRestart={() => void handleEnrollTotp()}
                    onClose={handleCancelSetup}
                  />
                ) : profile.totpEnabled ? (
                  <div className="df-auth-stack">
                    <div className="df-acct-row">
                      <div>
                        <strong>Authenticator app active</strong>
                        <small>{profile.totpRecoveryCodesRemaining} recovery codes left</small>
                      </div>
                      <div className="df-auth-inline-row">
                        <button
                          type="button"
                          className="df-auth-btn df-auth-btn--soft"
                          onClick={() => void handleEnrollTotp()}
                        >
                          Replace
                        </button>
                        <button
                          type="button"
                          className="df-auth-btn df-auth-btn--danger"
                          onClick={() => setTotpDisableOpen((prev) => !prev)}
                        >
                          Disable
                        </button>
                      </div>
                    </div>
                    {totpDisableOpen ? (
                      <form
                        className="df-auth-inline-row"
                        onSubmit={(e) => void handleDisableTotp(e)}
                      >
                        <input
                          className="df-auth-input"
                          type="text"
                          placeholder="Code from the app or recovery code"
                          aria-label="Verification code to disable authenticator"
                          value={totpDisableCode}
                          onChange={(e) => setTotpDisableCode(e.target.value)}
                        />
                        <button type="submit" className="df-auth-btn df-auth-btn--danger">
                          Confirm disable
                        </button>
                      </form>
                    ) : null}
                  </div>
                ) : (
                  <div className="df-auth-stack">
                    <p className="df-auth-muted">
                      An authenticator app on your phone shows codes that prove it is you, also when
                      you have lost your other devices. It is optional. DayFlow never sends codes by
                      text message.
                    </p>
                    <button
                      type="button"
                      className="df-auth-btn df-auth-btn--soft"
                      onClick={() => void handleEnrollTotp()}
                    >
                      <Icon name="shield-check" size={15} />
                      <span>Set up authenticator app</span>
                    </button>
                  </div>
                )}
              </section>

              <section className="df-acct-card">
                <div className="df-acct-card__head">
                  <span className="df-acct-card__title">
                    <Icon name="orbit" size={16} />
                    <h3>Devices (DF-141)</h3>
                  </span>
                  <small className="df-auth-muted">{devices.length} active</small>
                </div>
                <p className="df-auth-muted">
                  New devices stay pending until you confirm their 6-digit code here. Revoking any
                  device kills its session immediately.
                </p>
                {removedOne && sync.kind === 'on' ? (
                  <div className="df-auth-stack" role="status">
                    <p className="df-auth-muted">
                      That device can no longer sync. Change your sync passphrase as well, so the
                      keys it had no longer open your synced copy.
                    </p>
                    <button
                      type="button"
                      className="df-auth-btn df-auth-btn--primary"
                      onClick={() => {
                        onClose();
                        openSyncDialog('replace');
                      }}
                    >
                      Change sync passphrase
                    </button>
                  </div>
                ) : null}
                <div className="df-acct-list">
                  {devices.map((dev) => (
                    <div key={dev.id} className="df-acct-row df-acct-row--stack">
                      <div className="df-acct-row">
                        <div>
                          <strong>
                            {dev.label}
                            {dev.isCurrent ? ' · This device' : ''}
                          </strong>
                          <small>
                            {dev.platform ?? 'Browser'} ·{' '}
                            {dev.approvalStatus === 'pending' ? 'Pending approval' : 'Approved'}
                            {dev.lastSeenAt ? ` · Active ${dev.lastSeenAt.slice(0, 10)}` : ''}
                          </small>
                        </div>
                        <button
                          type="button"
                          className="df-auth-btn df-auth-btn--danger"
                          onClick={() => void handleRevokeDevice(dev.id)}
                        >
                          {dev.isCurrent ? 'Sign out device' : 'Revoke'}
                        </button>
                      </div>
                      {dev.approvalStatus === 'pending' ? (
                        <form
                          className="df-auth-inline-row"
                          onSubmit={(e) => void handleApproveDevice(dev.id, e)}
                        >
                          <input
                            className="df-auth-input"
                            type="text"
                            inputMode="numeric"
                            placeholder="123-456"
                            aria-label={`6-digit approval code for ${dev.label}`}
                            value={approveCodes[dev.id] ?? ''}
                            onChange={(e) =>
                              setApproveCodes((prev) => ({ ...prev, [dev.id]: e.target.value }))
                            }
                          />
                          <button type="submit" className="df-auth-btn df-auth-btn--primary">
                            Approve device
                          </button>
                        </form>
                      ) : null}
                    </div>
                  ))}
                </div>
              </section>

              <section className="df-acct-card">
                <div className="df-acct-card__head">
                  <span className="df-acct-card__title">
                    <Icon name="clock-3" size={16} />
                    <h3>Security log &amp; data</h3>
                  </span>
                  <small className="df-auth-muted">{audit.length} recent</small>
                </div>
                {/* It scrolls, so the keyboard has to reach it. */}
                {/* biome-ignore lint/a11y/noNoninteractiveTabindex: see above */}
                <section className="df-acct-audit" aria-label="Security log" tabIndex={0}>
                  {audit.length > 0 ? (
                    audit.slice(0, 12).map((ev, idx) => (
                      <div
                        key={ev.id ?? `${ev.eventType}-${ev.createdAt}-${idx}`}
                        className="df-acct-row"
                      >
                        <div>
                          <strong>
                            {AUDIT_LABELS[ev.eventType] ??
                              MESSENGER_AUDIT_LABELS[ev.eventType] ??
                              ev.eventType}
                          </strong>
                          <small>{ev.createdAt.replace('T', ' ').slice(0, 16)} UTC</small>
                        </div>
                      </div>
                    ))
                  ) : (
                    <small className="df-auth-muted">No security events recorded yet.</small>
                  )}
                </section>
                <div className="df-auth-inline-row">
                  <button
                    type="button"
                    className="df-auth-btn df-auth-btn--soft"
                    onClick={onOpenPrivacyManifest}
                  >
                    What is this app collecting?
                  </button>
                  <button
                    type="button"
                    className="df-auth-btn df-auth-btn--soft"
                    onClick={() => void handleExport()}
                  >
                    Export data (.json)
                  </button>
                </div>
              </section>
            </div>

            <footer className="df-auth-dialog-foot df-auth-dialog-foot--split">
              <div className="df-auth-inline-row">
                <button
                  type="button"
                  className="df-auth-btn df-auth-btn--soft"
                  onClick={() => void handleSignOut()}
                >
                  Sign out
                </button>
                {!profile.account.deletionScheduledFor ? (
                  <button
                    type="button"
                    className="df-auth-btn df-auth-btn--danger"
                    onClick={() => void handleScheduleDelete()}
                  >
                    Delete account (30-day grace)
                  </button>
                ) : null}
              </div>
              <button type="button" className="df-auth-btn df-auth-btn--primary" onClick={onClose}>
                Done
              </button>
            </footer>
          </div>
        )}
      </Dialog>
      {stepUp.dialog}
      {passkeyClick.dialog}
    </>
  );
}
