import { type JSX, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  EMPTY_SPOTIFY_HUB_STATUS,
  fetchSpotifyPlayback,
  fetchSpotifyStatus,
  SPOTIFY_UPDATED_EVENT,
  type SpotifyHubStatus,
  type SpotifyPlaybackState,
  spotifyPause,
  startSpotifyConnect,
  transferSpotifyPlayback,
} from '../api/spotifyApi';
import { accountScope } from '../state/accountScope';
import { useAuth } from '../state/authStore';
import { Dialog } from '../ui/Dialog';
import { ServiceLogo } from '../ui/ServiceLogo';
import { showToast } from '../ui/Toast';
import { SpotifyStudioDialog } from './SpotifyStudioDialog';
import {
  disconnectBrowserPlayer,
  ensureBrowserPlayerReady,
  getBrowserPlayerSnapshot,
  subscribeBrowserPlayer,
  subscribeBrowserPlayerStateChange,
} from './spotifyWebPlayer';
import './spotify.css';

export interface SpotifyModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly masked: boolean;
  readonly onNavigateLogin: () => void;
}

const POLL_PLAYING_MS = 10_000;
const POLL_IDLE_MS = 25_000;

interface CachedSpotifySnapshot {
  readonly accountKey: string;
  readonly status: SpotifyHubStatus;
  readonly playback: SpotifyPlaybackState | null;
}

/** Keeps last known status/playback across modal close/reopen so reopening never flashes. */
let cachedSnapshot: CachedSpotifySnapshot | null = null;

function readCache(accountKey: string): CachedSpotifySnapshot | null {
  return cachedSnapshot && cachedSnapshot.accountKey === accountKey ? cachedSnapshot : null;
}

/**
 * Full-featured per-user Spotify modal opened from the topbar Spotify logo button.
 * Closing the modal keeps built-in browser playback (`spotifyWebPlayer`) running uninterrupted.
 */
export function SpotifyModal({
  open,
  onClose,
  masked,
  onNavigateLogin,
}: SpotifyModalProps): JSX.Element | null {
  const { account, hasLiveSession, getAccessToken } = useAuth();
  const accountKey = hasLiveSession ? accountScope(account) : '';
  const initialCache = accountKey ? readCache(accountKey) : null;

  const [status, setStatus] = useState<SpotifyHubStatus>(
    initialCache?.status ?? EMPTY_SPOTIFY_HUB_STATUS,
  );
  const [statusLoaded, setStatusLoaded] = useState(Boolean(initialCache));
  const [playback, setPlayback] = useState<SpotifyPlaybackState | null>(
    initialCache?.playback ?? null,
  );
  const [displayProgressMs, setDisplayProgressMs] = useState(
    initialCache?.playback?.progressMs ?? 0,
  );
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [reconnectNeeded, setReconnectNeeded] = useState(false);

  const browserPlayer = useSyncExternalStore(
    subscribeBrowserPlayer,
    getBrowserPlayerSnapshot,
    getBrowserPlayerSnapshot,
  );

  const isPlayingRef = useRef(false);
  isPlayingRef.current = Boolean(playback?.isPlaying);
  const statusRef = useRef(status);
  statusRef.current = status;

  const updatePlayback = useCallback(
    (next: SpotifyPlaybackState | null) => {
      setPlayback(next);
      setDisplayProgressMs(next?.progressMs ?? 0);
      if (accountKey) {
        cachedSnapshot = { accountKey, status: statusRef.current, playback: next };
      }
    },
    [accountKey],
  );

  const patchPlayback = useCallback(
    (updater: (prev: SpotifyPlaybackState) => SpotifyPlaybackState) => {
      setPlayback((prev) => {
        if (!prev) return prev;
        const next = updater(prev);
        setDisplayProgressMs(next.progressMs);
        if (accountKey) {
          cachedSnapshot = { accountKey, status: statusRef.current, playback: next };
        }
        return next;
      });
    },
    [accountKey],
  );

  const handleControlError = useCallback((code: string, message: string) => {
    if (code === 'SPOTIFY_RECONNECT_REQUIRED') {
      setReconnectNeeded(true);
      setNotice('Spotify session expired. Reconnect to resume.');
      return;
    }
    if (code === 'SPOTIFY_PREMIUM_REQUIRED') {
      setNotice('Playback controls require Spotify Premium.');
      return;
    }
    if (code === 'SPOTIFY_NO_ACTIVE_DEVICE') {
      setNotice('No active Spotify device. Click Play here to stream in this browser.');
      return;
    }
    setNotice(message);
  }, []);

  const refreshPlayback = useCallback(async () => {
    if (!hasLiveSession) return;
    const token = getAccessToken();
    if (!token) return;
    const res = await fetchSpotifyPlayback(token);
    if (res.ok) {
      updatePlayback(res.data);
      setReconnectNeeded(false);
      if (res.data.active) setNotice(null);
      return;
    }
    if (res.code === 'SPOTIFY_NOT_CONNECTED') {
      const nextStatus: SpotifyHubStatus = { ...statusRef.current, connected: false };
      setStatus(nextStatus);
      updatePlayback(null);
      if (accountKey) cachedSnapshot = { accountKey, status: nextStatus, playback: null };
      return;
    }
    handleControlError(res.code, res.error);
  }, [accountKey, getAccessToken, handleControlError, hasLiveSession, updatePlayback]);

  const refreshStatus = useCallback(async () => {
    if (!hasLiveSession) {
      cachedSnapshot = null;
      setStatus(EMPTY_SPOTIFY_HUB_STATUS);
      setPlayback(null);
      setStatusLoaded(true);
      return;
    }
    const next = await fetchSpotifyStatus(getAccessToken());
    setStatus(next);
    statusRef.current = next;
    setStatusLoaded(true);
    if (accountKey) {
      cachedSnapshot = {
        accountKey,
        status: next,
        playback: next.connected ? (readCache(accountKey)?.playback ?? null) : null,
      };
    }
    if (next.connected) {
      await refreshPlayback();
    } else {
      updatePlayback(null);
    }
  }, [accountKey, getAccessToken, hasLiveSession, refreshPlayback, updatePlayback]);

  useEffect(() => {
    if (!open) return;
    void refreshStatus();
  }, [open, refreshStatus]);

  useEffect(() => {
    const onUpdated = (): void => {
      if (open) void refreshStatus();
      else cachedSnapshot = null;
    };
    window.addEventListener(SPOTIFY_UPDATED_EVENT, onUpdated);
    return () => window.removeEventListener(SPOTIFY_UPDATED_EVENT, onUpdated);
  }, [open, refreshStatus]);

  useEffect(() => {
    if (!open) return;
    return subscribeBrowserPlayerStateChange(() => void refreshPlayback());
  }, [open, refreshPlayback]);

  // Poll playback while the modal is open and visible.
  useEffect(() => {
    if (!open || !hasLiveSession || !status.connected || reconnectNeeded) return;
    let timer = 0;
    const schedule = (): void => {
      window.clearTimeout(timer);
      if (document.visibilityState !== 'visible') return;
      const delay = isPlayingRef.current ? POLL_PLAYING_MS : POLL_IDLE_MS;
      timer = window.setTimeout(() => {
        void refreshPlayback().finally(schedule);
      }, delay);
    };
    const onVis = (): void => {
      if (document.visibilityState === 'visible') {
        void refreshPlayback().finally(schedule);
      } else {
        window.clearTimeout(timer);
      }
    };
    schedule();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [open, hasLiveSession, status.connected, reconnectNeeded, refreshPlayback]);

  // Smooth 1-second local progress interpolation while playing.
  useEffect(() => {
    if (!open || !playback?.isPlaying || !playback.item) return;
    const duration = playback.item.durationMs;
    const id = window.setInterval(() => {
      setDisplayProgressMs((prev) => Math.min(duration, prev + 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [open, playback?.isPlaying, playback?.item]);

  const handleConnect = useCallback(async (): Promise<void> => {
    if (!hasLiveSession) {
      onClose();
      onNavigateLogin();
      return;
    }
    setBusy(true);
    const res = await startSpotifyConnect(getAccessToken(), 'overview');
    setBusy(false);
    if (res.authUrl) {
      window.location.assign(res.authUrl);
      return;
    }
    showToast(res.error ?? 'Could not start Spotify sign-in.');
  }, [getAccessToken, hasLiveSession, onClose, onNavigateLogin]);

  /**
   * Resolves a target device when the user plays a playlist or track while no device is active:
   * automatically uses or activates the local browser player if the account supports streaming.
   */
  const resolvePlayDeviceId = useCallback(async (): Promise<string | undefined> => {
    if (playback?.device?.id) return playback.device.id;
    if (browserPlayer.status === 'ready' && browserPlayer.deviceId) {
      return browserPlayer.deviceId;
    }
    if (status.canStream && status.product === 'premium') {
      const ready = await ensureBrowserPlayerReady(getAccessToken);
      if (ready.ok) return ready.deviceId;
    }
    return undefined;
  }, [
    browserPlayer.deviceId,
    browserPlayer.status,
    getAccessToken,
    playback?.device?.id,
    status.canStream,
    status.product,
  ]);

  const handlePlayOnThisBrowser = useCallback(async (): Promise<void> => {
    if (!status.canStream) {
      await handleConnect();
      return;
    }
    setBusy(true);
    const ready = await ensureBrowserPlayerReady(getAccessToken);
    if (!ready.ok) {
      setBusy(false);
      if (ready.code === 'SPOTIFY_STREAMING_SCOPE_REQUIRED') {
        setStatus((prev) => ({ ...prev, canStream: false }));
      }
      handleControlError(ready.code, ready.error);
      showToast(ready.error);
      return;
    }
    const transferred = await transferSpotifyPlayback(getAccessToken(), ready.deviceId, true);
    setBusy(false);
    if (!transferred.ok) {
      handleControlError(transferred.code, transferred.error);
      showToast(transferred.error);
      return;
    }
    setNotice(null);
    showToast('Switched Spotify to this browser');
    // Spotify Connect takes ~0.5-1.2s to reflect device transfer on /me/player.
    window.setTimeout(() => void refreshPlayback(), 500);
    window.setTimeout(() => void refreshPlayback(), 1_400);
  }, [getAccessToken, handleConnect, handleControlError, refreshPlayback, status.canStream]);

  const handleStopBrowserPlayer = useCallback(async (): Promise<void> => {
    setBusy(true);
    const wasActiveHere =
      Boolean(browserPlayer.deviceId) && playback?.device?.id === browserPlayer.deviceId;
    if (wasActiveHere && playback?.isPlaying) {
      await spotifyPause(getAccessToken(), browserPlayer.deviceId ?? undefined);
    }
    disconnectBrowserPlayer();
    setBusy(false);
    showToast('Disconnected browser player');
    window.setTimeout(() => void refreshPlayback(), 450);
  }, [
    browserPlayer.deviceId,
    getAccessToken,
    playback?.device?.id,
    playback?.isPlaying,
    refreshPlayback,
  ]);

  if (!open) return null;

  if (hasLiveSession && status.connected) {
    return (
      <SpotifyStudioDialog
        open={open}
        initialTab="player"
        onClose={onClose}
        status={status}
        playback={playback}
        displayProgressMs={displayProgressMs}
        accessToken={getAccessToken()}
        masked={masked}
        notice={notice}
        reconnectNeeded={reconnectNeeded}
        externalBusy={busy}
        browserPlayer={browserPlayer}
        onReconnect={handleConnect}
        onPatchPlayback={patchPlayback}
        onResolvePlayDeviceId={resolvePlayDeviceId}
        onPlayOnThisBrowser={handlePlayOnThisBrowser}
        onStopBrowserPlayer={handleStopBrowserPlayer}
        onRefreshPlayback={refreshPlayback}
        onDisconnected={() => {
          disconnectBrowserPlayer();
          cachedSnapshot = null;
          setStatus((prev) => ({ ...prev, connected: false }));
          setPlayback(null);
        }}
        onControlError={handleControlError}
      />
    );
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Spotify"
      description="Personal playback, devices, playlists, queue, and search"
      className="df-sp-studio"
    >
      <div className="df-sp-studio__body">
        {!hasLiveSession ? (
          <>
            <p className="df-sp-connect-copy">
              Sign in to your DayFlow account to connect Spotify for live Now Playing, in-browser
              playback, Spotify Connect device switching, playlists, and queue controls.
            </p>
            <div className="df-sp-connect-actions">
              <button
                type="button"
                className="df-bento-pill-btn"
                onClick={() => {
                  onClose();
                  onNavigateLogin();
                }}
              >
                <span>Sign in</span>
              </button>
            </div>
          </>
        ) : !statusLoaded ? (
          <p className="df-sp-connect-copy">Checking Spotify connection…</p>
        ) : status.configured ? (
          <>
            <p className="df-sp-connect-copy">
              Connect your Spotify account to control playback, stream directly in this browser,
              switch between your Spotify Connect devices, and play your playlists or queue.
            </p>
            <div className="df-sp-connect-actions">
              <button
                type="button"
                className="df-bento-pill-btn"
                disabled={busy}
                onClick={() => void handleConnect()}
              >
                <span>{busy ? 'Opening Spotify…' : 'Connect Spotify'}</span>
                <ServiceLogo id="spotify" size={14} />
              </button>
            </div>
          </>
        ) : (
          <p className="df-sp-connect-copy">
            Spotify OAuth is not configured on this DayFlow server yet. An administrator can add
            Spotify credentials in Admin → Integrations (or .env).
          </p>
        )}
      </div>
    </Dialog>
  );
}
