import { type FormEvent, type JSX, useActionState, useEffect, useRef, useState } from 'react';
import { methodLabel, type OAuthProviderId } from '../api/authApi';
import { hasHeldInvite } from '../messenger/contacts/inviteLink';
import { asksBeforeSignOut } from '../messenger/signOutRequest';
import type { WorkspaceRoute } from '../router';
import { useAuth } from '../state/authStore';
import { BrandWordmark } from '../ui/BrandWordmark';
import { Icon } from '../ui/Icon';
import { resolveServiceLogoId, ServiceLogo } from '../ui/ServiceLogo';
import { showToast } from '../ui/Toast';
import './auth.css';
import { LoginSwirl } from './LoginSwirl';
import { PrivacyManifestDialog } from './PrivacyManifestDialog';

export interface AuthShowcaseProps {
  readonly mode: 'login' | 'request-account';
  readonly onNavigate: (route: WorkspaceRoute) => void;
}

interface EmailActionState {
  readonly error: string;
}

const ALL_OAUTH_PROVIDERS: readonly (readonly [OAuthProviderId, string])[] = [
  ['google', 'Google'],
  ['microsoft', 'Microsoft'],
  ['apple', 'Apple'],
  ['github', 'GitHub'],
];

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Split Liquid Glass Auth Showcase (`/next/login` and `/next/request-account`),
 * ported from Alpha with React 19 `useActionState`, zero small logo on left panel,
 * large two-tone DayFlow wordmark + centered transparent logo + bottom marketing pills
 * on right panel, and interactive galaxy particle `LoginSwirl` canvas backdrop.
 */
export function AuthShowcase({ mode, onNavigate: navigate }: AuthShowcaseProps): JSX.Element {
  const {
    account,
    accountId,
    hasLiveSession,
    deviceStatus,
    pendingVerificationCode,
    relay,
    authError,
    clearAuthError,
    startEmailSignIn,
    verifyEmailCode,
    signInWithPasskey,
    signInWithProvider,
    continueAsGuest,
    checkDeviceApproval,
    recoverPendingDevice,
    signOut,
  } = useAuth();

  /** Whoever came with an invite goes on with it after signing in. */
  const onNavigate: typeof navigate = (route) =>
    navigate(route === 'overview' && hasHeldInvite() ? 'messages' : route);

  const handleSignOut = async (): Promise<void> => {
    // Without an account, as with "Cancel sign-in", signing out deletes no messages.
    if (accountId !== null && (await asksBeforeSignOut({ kind: 'sign_out' }))) return;
    void signOut();
  };

  const requestAccount = mode === 'request-account';
  const pendingDevice = deviceStatus === 'pending_approval';

  const [swirlPaused, setSwirlPaused] = useState<boolean>(prefersReducedMotion);
  const [manifestOpen, setManifestOpen] = useState(false);
  const [firstName, setFirstName] = useState('');
  const [email, setEmail] = useState(account.email);
  const [otpChallengeId, setOtpChallengeId] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [otpError, setOtpError] = useState('');
  const [otpBusy, setOtpBusy] = useState(false);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [localError, setLocalError] = useState('');
  const [recoverCode, setRecoverCode] = useState('');
  const [recoverError, setRecoverError] = useState('');
  const passkeyAbortRef = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      passkeyAbortRef.current?.abort();
      passkeyAbortRef.current = null;
    },
    [],
  );

  const switchMode = (nextMode: 'login' | 'request-account'): void => {
    setOtpChallengeId(null);
    setOtpCode('');
    setOtpError('');
    setLocalError('');
    clearAuthError();
    onNavigate(nextMode);
  };

  const [emailState, submitEmailAction, emailPending] = useActionState<EmailActionState, FormData>(
    async (_prev, formData) => {
      const submittedEmail = String(formData.get('email') ?? '').trim();
      const submittedFirst = String(formData.get('firstName') ?? '').trim();

      if (!submittedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(submittedEmail)) {
        return { error: 'Enter a valid email address.' };
      }

      try {
        const result = await startEmailSignIn({
          email: submittedEmail,
          intent: requestAccount ? 'request-account' : 'sign-in',
          ...(submittedFirst ? { firstName: submittedFirst } : {}),
        });
        if (result.mode === 'otp') {
          setOtpChallengeId(result.challengeId);
          setOtpCode('');
          setOtpError('');
          return { error: '' };
        }
        showToast(
          requestAccount
            ? `Workspace ready, ${result.displayName}`
            : `Welcome back, ${result.displayName}`,
        );
        onNavigate('overview');
        return { error: '' };
      } catch (err) {
        return {
          error: err instanceof Error ? err.message : 'Could not send sign-in code.',
        };
      }
    },
    { error: '' },
  );

  const handleOtpSubmit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (!otpChallengeId) return;
    if (otpCode.replace(/\D/g, '').length !== 6) {
      setOtpError('Enter the 6-digit code from your email.');
      return;
    }
    setOtpBusy(true);
    setOtpError('');
    try {
      const payload = await verifyEmailCode(otpChallengeId, otpCode.trim());
      if (payload.deviceStatus !== 'pending_approval') {
        showToast(`Signed in as ${payload.account?.displayName || email}`);
        onNavigate('overview');
      }
    } catch (err) {
      setOtpError(err instanceof Error ? err.message : 'Incorrect or expired code.');
    } finally {
      setOtpBusy(false);
    }
  };

  const handlePasskey = async (): Promise<void> => {
    if (passkeyBusy) {
      passkeyAbortRef.current?.abort();
      return;
    }
    const controller = new AbortController();
    passkeyAbortRef.current = controller;
    setPasskeyBusy(true);
    setLocalError('');
    try {
      const res = await signInWithPasskey(email.trim() || undefined, {
        signal: controller.signal,
      });
      if (!res.pending) {
        showToast(res.mode === 'live' ? 'Passkey verified' : 'Passkey verified locally (preview)');
        onNavigate('overview');
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Passkey verification failed.');
    } finally {
      if (passkeyAbortRef.current === controller) {
        passkeyAbortRef.current = null;
      }
      setPasskeyBusy(false);
    }
  };

  const handleProvider = (provider: OAuthProviderId): void => {
    const res = signInWithProvider(provider);
    if (!res.redirected) {
      showToast(`Signed in locally with ${methodLabel(provider, true)}`);
      onNavigate('overview');
    }
  };

  const handleCheckApproval = async (): Promise<void> => {
    try {
      const status = await checkDeviceApproval();
      if (status === 'approved') {
        showToast('Device approved — sync is now active');
        onNavigate('overview');
      } else {
        showToast('Still waiting for approval from an already-approved device');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not check device status');
    }
  };

  const handleRecoverSubmit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const trimmed = recoverCode.trim();
    if (!trimmed) {
      setRecoverError('Enter an authenticator or recovery code.');
      return;
    }
    setRecoverError('');
    try {
      const approved = await recoverPendingDevice(trimmed);
      if (approved) {
        showToast('Device approved via recovery factor');
        onNavigate('overview');
      }
    } catch (err) {
      setRecoverError(err instanceof Error ? err.message : 'Recovery verification failed.');
    }
  };

  const enabledProviders = requestAccount
    ? []
    : relay.reachable
      ? ALL_OAUTH_PROVIDERS.filter(([id]) => Boolean(relay.providers?.oauth?.[id]))
      : ALL_OAUTH_PROVIDERS;

  const emailAvailable = relay.reachable ? Boolean(relay.providers?.email) : true;
  const visibleError = localError || emailState.error || authError;

  const heading = hasLiveSession
    ? `Welcome back, ${account.displayName}`
    : pendingDevice
      ? 'Confirm this device'
      : otpChallengeId
        ? 'Check your inbox'
        : requestAccount
          ? 'Create workspace'
          : 'Welcome back!';

  const lede = hasLiveSession
    ? account.email
    : pendingDevice || otpChallengeId
      ? ''
      : requestAccount
        ? 'Start your encrypted workspace or configure your local-first board.'
        : 'Enter your email for a one-time code, use a passkey, or explore locally.';

  return (
    <div className="df-auth-page" data-passkey-active={passkeyBusy ? 'true' : undefined}>
      <LoginSwirl paused={swirlPaused || passkeyBusy} />

      <section className="df-auth-shell" aria-label="DayFlow account sign-in">
        <div className="df-auth-card">
          {!hasLiveSession && !pendingDevice ? (
            <div className="df-auth-card__top">
              <nav className="df-auth-capsule" aria-label="Account mode">
                <button
                  type="button"
                  className={
                    requestAccount
                      ? 'df-auth-capsule__pill df-auth-capsule__pill--active'
                      : 'df-auth-capsule__pill'
                  }
                  aria-current={requestAccount ? 'page' : undefined}
                  onClick={() => switchMode('request-account')}
                >
                  Sign Up
                </button>
                <button
                  type="button"
                  className={
                    !requestAccount
                      ? 'df-auth-capsule__pill df-auth-capsule__pill--active'
                      : 'df-auth-capsule__pill'
                  }
                  aria-current={!requestAccount ? 'page' : undefined}
                  onClick={() => switchMode('login')}
                >
                  Sign In
                </button>
              </nav>
            </div>
          ) : null}

          <div className="df-auth-head">
            <div className="df-auth-head__row">
              <h1>{heading}</h1>
              <span className="df-auth-tag">
                <span
                  className={
                    relay.reachable
                      ? 'df-auth-dot df-auth-dot--live'
                      : 'df-auth-dot df-auth-dot--ice'
                  }
                  aria-hidden="true"
                />
                {relay.reachable ? 'Relay sync' : 'Local-first'}
              </span>
            </div>
            {lede ? <p className="df-auth-lede">{lede}</p> : null}
          </div>

          {hasLiveSession ? (
            <div className="df-auth-stack">
              <button
                type="button"
                className="df-auth-btn df-auth-btn--primary df-auth-btn--lg"
                onClick={() => onNavigate('overview')}
              >
                <span>Open DayFlow</span>
                <Icon name="arrow-right" size={16} />
              </button>
            </div>
          ) : pendingDevice ? (
            <div className="df-auth-pending" role="status">
              <div className="df-auth-head__row">
                <span className="df-acct-card__title">
                  <Icon name="shield-check" size={16} />
                  <h2>Approve this new device</h2>
                </span>
                <span className="df-ws-badge">DF-141</span>
              </div>
              <p className="df-auth-copy">
                Your account already has an approved device. Open{' '}
                <strong>Account &amp; Devices</strong> on an approved device and enter this
                confirmation code:
              </p>
              <output className="df-auth-verify-code" aria-label="Device approval code">
                {pendingVerificationCode || 'Waiting…'}
              </output>
              <div className="df-auth-btn-row">
                <button
                  type="button"
                  className="df-auth-btn df-auth-btn--primary"
                  onClick={() => void handleCheckApproval()}
                >
                  Check approval status
                </button>
                <button
                  type="button"
                  className="df-auth-btn df-auth-btn--soft"
                  onClick={handleSignOut}
                >
                  Cancel sign-in
                </button>
              </div>
              <details className="df-auth-details">
                <summary>
                  Lost all previously approved devices? Recover with authenticator or recovery code
                </summary>
                <form className="df-auth-stack" onSubmit={(e) => void handleRecoverSubmit(e)}>
                  <label className="df-auth-label" htmlFor="df-auth-recover-code">
                    6-digit authenticator code or recovery code
                  </label>
                  <div className="df-auth-inline-row">
                    <input
                      id="df-auth-recover-code"
                      className="df-auth-input"
                      type="text"
                      autoComplete="one-time-code"
                      placeholder="123456 or ABCD-EFGH"
                      value={recoverCode}
                      onChange={(e) => setRecoverCode(e.target.value)}
                    />
                    <button type="submit" className="df-auth-btn df-auth-btn--soft">
                      Approve this device
                    </button>
                  </div>
                  {recoverError ? (
                    <div className="df-auth-err" role="alert">
                      {recoverError}
                    </div>
                  ) : null}
                </form>
              </details>
            </div>
          ) : otpChallengeId ? (
            <form
              className="df-auth-stack"
              noValidate
              data-unsaved=""
              onSubmit={(e) => void handleOtpSubmit(e)}
            >
              <label className="df-auth-label" htmlFor="df-auth-otp-code">
                Enter the 6-digit code sent to {email}
              </label>
              <p className="df-auth-muted">
                Check your inbox (or click the magic link in the email). Codes expire in 10 minutes.
              </p>
              <div className="df-auth-inline-row">
                <input
                  id="df-auth-otp-code"
                  className="df-auth-input"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="123-456"
                  value={otpCode}
                  onChange={(e) => {
                    setOtpCode(e.target.value);
                    setOtpError('');
                  }}
                />
                <button
                  type="submit"
                  className="df-auth-btn df-auth-btn--primary"
                  disabled={otpBusy}
                >
                  {otpBusy ? 'Verifying…' : 'Verify code'}
                </button>
              </div>
              {otpError ? (
                <div className="df-auth-err" role="alert">
                  {otpError}
                </div>
              ) : null}
              <button
                type="button"
                className="df-auth-btn df-auth-btn--soft"
                onClick={() => {
                  setOtpChallengeId(null);
                  setOtpCode('');
                  setOtpError('');
                }}
              >
                Use another email
              </button>
            </form>
          ) : (
            <>
              {emailAvailable ? (
                <form className="df-auth-form" action={submitEmailAction} noValidate>
                  {requestAccount ? (
                    <div className="df-auth-field">
                      <label className="df-auth-label" htmlFor="df-auth-first-name">
                        First name
                      </label>
                      <div className="df-auth-input-wrap">
                        <span className="df-auth-input-icon" aria-hidden="true">
                          <Icon name="user" size={16} />
                        </span>
                        <input
                          id="df-auth-first-name"
                          name="firstName"
                          type="text"
                          autoComplete="given-name"
                          maxLength={40}
                          placeholder="First name"
                          value={firstName}
                          onChange={(e) => setFirstName(e.target.value)}
                        />
                      </div>
                    </div>
                  ) : null}

                  <div className="df-auth-field">
                    <label className="df-auth-label" htmlFor="df-auth-email">
                      Email address
                    </label>
                    <div className="df-auth-input-wrap">
                      <span className="df-auth-input-icon" aria-hidden="true">
                        <Icon name="mail" size={16} />
                      </span>
                      <input
                        id="df-auth-email"
                        name="email"
                        type="email"
                        autoComplete="email"
                        placeholder="you@example.com"
                        aria-invalid={visibleError ? true : undefined}
                        value={email}
                        onChange={(e) => {
                          setEmail(e.target.value);
                          setLocalError('');
                        }}
                      />
                    </div>
                  </div>

                  {visibleError ? (
                    <div className="df-auth-err" role="alert">
                      {visibleError}
                    </div>
                  ) : null}

                  <div className="df-auth-btn-row">
                    <button
                      type="submit"
                      className="df-auth-btn df-auth-btn--primary df-auth-btn--lg"
                      disabled={emailPending}
                    >
                      {emailPending
                        ? 'Sending…'
                        : requestAccount
                          ? 'Create workspace'
                          : relay.reachable
                            ? 'Send sign-in code'
                            : 'Sign in'}
                    </button>
                    {!requestAccount ? (
                      <button
                        type="button"
                        className="df-auth-btn df-auth-btn--soft"
                        aria-busy={passkeyBusy || undefined}
                        onClick={() => void handlePasskey()}
                      >
                        <Icon name="key-round" size={16} />
                        <span>{passkeyBusy ? 'Cancel passkey check' : 'Use Passkey'}</span>
                      </button>
                    ) : null}
                  </div>
                </form>
              ) : (
                <div className="df-auth-stack">
                  <p className="df-auth-copy">Email verification is currently unavailable.</p>
                  {visibleError ? (
                    <div className="df-auth-err" role="alert">
                      {visibleError}
                    </div>
                  ) : null}
                  {!requestAccount ? (
                    <button
                      type="button"
                      className="df-auth-btn df-auth-btn--soft"
                      aria-busy={passkeyBusy || undefined}
                      onClick={() => void handlePasskey()}
                    >
                      <Icon name="shield-check" size={16} />
                      <span>{passkeyBusy ? 'Cancel passkey check' : 'Use Passkey'}</span>
                    </button>
                  ) : null}
                </div>
              )}

              {enabledProviders.length > 0 ? (
                <>
                  <div className="df-auth-divider">
                    <span>{relay.reachable ? 'Or continue with' : 'Or preview with'}</span>
                  </div>
                  <div className="df-auth-providers">
                    {enabledProviders.map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        className="df-auth-btn df-auth-btn--soft"
                        onClick={() => handleProvider(id)}
                      >
                        <span>{label}</span>
                        <ServiceLogo id={resolveServiceLogoId({ id, name: label })} size={16} />
                      </button>
                    ))}
                  </div>
                </>
              ) : null}
            </>
          )}

          <div className="df-auth-footer">
            {hasLiveSession ? (
              <button
                type="button"
                className="df-auth-btn df-auth-btn--soft"
                onClick={handleSignOut}
              >
                Sign out
              </button>
            ) : !pendingDevice ? (
              <button
                type="button"
                className="df-auth-btn df-auth-btn--soft df-auth-btn--guest"
                onClick={() => {
                  continueAsGuest();
                  navigate('overview');
                }}
              >
                <span>Explore as a Guest</span>
                <Icon name="arrow-right" size={16} />
              </button>
            ) : null}

            <div className="df-auth-links">
              <button
                type="button"
                className="df-auth-text-btn"
                onClick={() => setManifestOpen(true)}
              >
                What DayFlow collects
              </button>
              <button
                type="button"
                className="df-auth-text-btn"
                onClick={() => setSwirlPaused((prev) => !prev)}
              >
                {swirlPaused ? 'Play background motion' : 'Pause background motion'}
              </button>
            </div>
          </div>
        </div>

        <aside className="df-auth-showcase" aria-label="DayFlow brand showcase">
          <div className="df-auth-showcase__head">
            <BrandWordmark showLogo={false} size="hero" />
          </div>

          <div className="df-auth-showcase__stage">
            <div className="df-auth-logo-hero">
              <img
                src="/dayflow-logo.png"
                alt="DayFlow"
                className="df-auth-logo-img"
                width={268}
                height={268}
              />
            </div>
            <div className="df-auth-showcase__copy">
              <h2>Eleven seconds to clarity.</h2>
              <p>
                A living control deck and 3D Orbit that promotes what deviates from your
                baseline—and quiets the rest.
              </p>
            </div>
          </div>

          <div className="df-auth-showcase__footer">
            <div className="df-auth-pills">
              <span className="df-auth-tag">
                <span className="df-auth-dot df-auth-dot--live" aria-hidden="true" />
                Local-first
              </span>
              <span className="df-auth-tag">
                <span className="df-auth-dot df-auth-dot--ice" aria-hidden="true" />
                E2EE layout sync
              </span>
              <span className="df-auth-tag">
                <span className="df-auth-dot df-auth-dot--warn" aria-hidden="true" />
                Zero feeds
              </span>
            </div>
          </div>
        </aside>
      </section>

      <PrivacyManifestDialog open={manifestOpen} onClose={() => setManifestOpen(false)} />
    </div>
  );
}
