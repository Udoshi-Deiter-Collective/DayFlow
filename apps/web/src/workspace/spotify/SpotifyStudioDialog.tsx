import { type FormEvent, type JSX, useCallback, useEffect, useState } from 'react';
import {
  addSpotifyToQueue,
  disconnectSpotify,
  fetchSpotifyDevices,
  fetchSpotifyPlaylists,
  fetchSpotifyQueue,
  formatSpotifyDuration,
  nextSpotifyRepeatMode,
  type SpotifyDeviceSummary,
  type SpotifyHubStatus,
  type SpotifyPlaybackState,
  type SpotifyPlaylistSummary,
  type SpotifyQueueState,
  type SpotifySearchResult,
  searchSpotify,
  spotifyNext,
  spotifyPause,
  spotifyPlay,
  spotifyPrevious,
  spotifySeek,
  spotifySetRepeat,
  spotifySetShuffle,
  spotifySetTrackSaved,
  spotifySetVolume,
  transferSpotifyPlayback,
} from '../api/spotifyApi';
import { Dialog } from '../ui/Dialog';
import { Icon, type IconName } from '../ui/Icon';
import { ServiceLogo } from '../ui/ServiceLogo';
import { showToast } from '../ui/Toast';
import type { BrowserPlayerSnapshot } from './spotifyWebPlayer';
import './spotify.css';

export type SpotifyStudioTab = 'player' | 'playlists' | 'queue' | 'search';

export interface SpotifyStudioDialogProps {
  readonly open: boolean;
  readonly initialTab: SpotifyStudioTab;
  readonly onClose: () => void;
  readonly status: SpotifyHubStatus;
  readonly playback: SpotifyPlaybackState | null;
  readonly displayProgressMs: number;
  readonly accessToken: string | null;
  readonly masked: boolean;
  readonly notice: string | null;
  readonly reconnectNeeded?: boolean;
  readonly externalBusy?: boolean;
  readonly browserPlayer: BrowserPlayerSnapshot;
  readonly onReconnect?: () => Promise<void>;
  readonly onPatchPlayback?: (
    updater: (prev: SpotifyPlaybackState) => SpotifyPlaybackState,
  ) => void;
  readonly onResolvePlayDeviceId?: () => Promise<string | undefined>;
  readonly onPlayOnThisBrowser: () => Promise<void>;
  readonly onStopBrowserPlayer: () => Promise<void>;
  readonly onRefreshPlayback: () => Promise<void>;
  readonly onDisconnected: () => void;
  readonly onControlError: (code: string, message: string) => void;
}

function deviceIcon(type: string): IconName {
  const lower = type.toLowerCase();
  if (lower.includes('smartphone') || lower.includes('mobile')) return 'smartphone';
  if (lower.includes('computer') || lower.includes('laptop')) return 'monitor';
  if (lower.includes('speaker') || lower.includes('cast') || lower.includes('avr')) {
    return 'speaker';
  }
  return 'headphones';
}

export function SpotifyStudioDialog({
  open,
  initialTab,
  onClose,
  status,
  playback,
  displayProgressMs,
  accessToken,
  masked,
  notice,
  reconnectNeeded = false,
  externalBusy = false,
  browserPlayer,
  onReconnect,
  onPatchPlayback,
  onResolvePlayDeviceId,
  onPlayOnThisBrowser,
  onStopBrowserPlayer,
  onRefreshPlayback,
  onDisconnected,
  onControlError,
}: SpotifyStudioDialogProps): JSX.Element {
  const [tab, setTab] = useState<SpotifyStudioTab>(initialTab);
  const [devices, setDevices] = useState<readonly SpotifyDeviceSummary[]>([]);
  const [devicesLoading, setDevicesLoading] = useState(false);
  const [playlists, setPlaylists] = useState<readonly SpotifyPlaylistSummary[]>([]);
  const [playlistsLoaded, setPlaylistsLoaded] = useState(false);
  const [playlistsLoading, setPlaylistsLoading] = useState(false);
  const [queueState, setQueueState] = useState<SpotifyQueueState | null>(null);
  const [queueLoading, setQueueLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [searchResult, setSearchResult] = useState<SpotifySearchResult | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const [localBusy, setLocalBusy] = useState(false);
  const [scrubMs, setScrubMs] = useState<number | null>(null);
  const [volumeDraft, setVolumeDraft] = useState<number | null>(null);

  const busy = localBusy || externalBusy;
  const activeDeviceId = playback?.device?.id ?? null;

  // Reset local volume draft whenever playback moves to another device so it reflects that device.
  useEffect(() => {
    void activeDeviceId;
    setVolumeDraft(null);
  }, [activeDeviceId]);

  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  const loadDevices = useCallback(async () => {
    setDevicesLoading(true);
    const res = await fetchSpotifyDevices(accessToken);
    setDevicesLoading(false);
    if (res.ok) setDevices(res.data);
  }, [accessToken]);

  const loadPlaylists = useCallback(async () => {
    setPlaylistsLoading(true);
    const res = await fetchSpotifyPlaylists(accessToken);
    setPlaylistsLoading(false);
    if (res.ok) {
      setPlaylists(res.data);
      setPlaylistsLoaded(true);
    } else {
      onControlError(res.code, res.error);
    }
  }, [accessToken, onControlError]);

  const loadQueue = useCallback(async () => {
    setQueueLoading(true);
    const res = await fetchSpotifyQueue(accessToken);
    setQueueLoading(false);
    if (res.ok) {
      setQueueState(res.data);
    } else {
      onControlError(res.code, res.error);
    }
  }, [accessToken, onControlError]);

  useEffect(() => {
    if (!open) return;
    if (tab === 'player') void loadDevices();
    if (tab === 'playlists' && !playlistsLoaded) void loadPlaylists();
    if (tab === 'queue') void loadQueue();
  }, [open, tab, playlistsLoaded, loadDevices, loadPlaylists, loadQueue]);

  const runAction = async (
    action: () => Promise<{ ok: true } | { ok: false; error: string; code: string }>,
    opts?: {
      readonly toastOk?: string;
      readonly optimistic?: (prev: SpotifyPlaybackState) => SpotifyPlaybackState;
      readonly refreshDevices?: boolean;
      readonly switchToPlayer?: boolean;
    },
  ): Promise<void> => {
    setLocalBusy(true);
    if (opts?.optimistic && onPatchPlayback) {
      onPatchPlayback(opts.optimistic);
    }
    const res = await action();
    setLocalBusy(false);
    if (!res.ok) {
      onControlError(res.code, res.error);
      showToast(res.error);
      void onRefreshPlayback();
      return;
    }
    if (opts?.toastOk) showToast(opts.toastOk);
    if (opts?.switchToPlayer) setTab('player');
    window.setTimeout(() => {
      void onRefreshPlayback();
      if (opts?.refreshDevices || tab === 'player') void loadDevices();
      if (tab === 'queue') void loadQueue();
    }, 500);
  };

  const playContextOrTrack = async (
    payload: { readonly contextUri?: string; readonly uris?: readonly string[] },
    toastOk?: string,
  ): Promise<void> => {
    setLocalBusy(true);
    const deviceId = onResolvePlayDeviceId ? await onResolvePlayDeviceId() : undefined;
    const res = await spotifyPlay(accessToken, {
      ...payload,
      ...(deviceId ? { deviceId } : {}),
    });
    setLocalBusy(false);
    if (!res.ok) {
      onControlError(res.code, res.error);
      showToast(res.error);
      return;
    }
    if (toastOk) showToast(toastOk);
    setTab('player');
    window.setTimeout(() => {
      void onRefreshPlayback();
      void loadDevices();
    }, 550);
  };

  const handleSearch = async (ev: FormEvent): Promise<void> => {
    ev.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;
    setSearchLoading(true);
    const res = await searchSpotify(accessToken, trimmed, 8);
    setSearchLoading(false);
    if (res.ok) {
      setSearchResult(res.data);
    } else {
      onControlError(res.code, res.error);
      showToast(res.error);
    }
  };

  const handleDisconnect = async (): Promise<void> => {
    setLocalBusy(true);
    const ok = await disconnectSpotify(accessToken);
    setLocalBusy(false);
    if (ok) {
      showToast('Disconnected Spotify');
      onDisconnected();
      onClose();
    } else {
      showToast('Could not disconnect Spotify');
    }
  };

  const item = playback?.item ?? null;
  const durationMs = item?.durationMs ?? 0;
  const shownProgressMs = scrubMs ?? displayProgressMs;
  const activeVolume = volumeDraft ?? playback?.device?.volumePercent ?? 50;
  const accountLabel = masked
    ? 'Spotify account'
    : (status.displayName ?? status.email ?? 'Spotify account');

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Spotify Studio"
      description={`${accountLabel}${status.product === 'premium' ? ' · Premium' : status.product ? ` · ${status.product}` : ''}`}
      className="df-sp-studio"
    >
      <div className="df-sp-studio__body">
        <div className="df-sp-studio__tabs">
          <div className="df-sp-studio__tablist" role="tablist" aria-label="Spotify views">
            {(
              [
                ['player', 'Now Playing', 'music-2'],
                ['playlists', 'Playlists', 'list-music'],
                ['queue', 'Up Next', 'audio-lines'],
                ['search', 'Search', 'search'],
              ] as const
            ).map(([id, label, icon]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                className={tab === id ? 'df-sp-tab active' : 'df-sp-tab'}
                onClick={() => setTab(id)}
              >
                <Icon name={icon} size={13} />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            className="df-bento-pill-btn df-bento-pill-btn--compact"
            onClick={() => {
              void onRefreshPlayback();
              if (tab === 'player') void loadDevices();
              if (tab === 'playlists') void loadPlaylists();
              if (tab === 'queue') void loadQueue();
            }}
          >
            <Icon name="refresh-cw" size={12} />
            <span>Sync</span>
          </button>
        </div>

        {notice ? (
          <p className="df-sp-notice">
            <span>{notice}</span>
            {reconnectNeeded && onReconnect ? (
              <button
                type="button"
                className="df-bento-pill-btn df-bento-pill-btn--compact"
                disabled={busy}
                onClick={() => void onReconnect()}
              >
                Reconnect
              </button>
            ) : (
              <a href="https://open.spotify.com" target="_blank" rel="noopener noreferrer">
                Open Spotify
              </a>
            )}
          </p>
        ) : null}

        {tab === 'player' ? (
          <>
            <div className="df-sp-studio__hero">
              <div className="df-sp-studio__art">
                {!masked && item?.albumArtUrl ? (
                  <img src={item.albumArtUrl} alt="" />
                ) : (
                  <Icon name="music-2" size={30} />
                )}
              </div>
              <div className="df-sp-studio__meta">
                <h3 className="df-sp-studio__title">
                  {item ? (masked ? '••••' : item.name) : 'Nothing playing right now'}
                </h3>
                <p className="df-sp-studio__sub">
                  {item
                    ? masked
                      ? 'Masked while Privacy Curtain is active'
                      : `${item.artists.join(', ')}${item.albumName ? ` · ${item.albumName}` : ''}`
                    : 'Pick a playlist, search a track, or start Spotify on any device.'}
                </p>

                <div className="df-sp-progress">
                  <input
                    type="range"
                    className="df-sp-range"
                    aria-label="Playback position"
                    aria-valuetext={`${formatSpotifyDuration(shownProgressMs)} of ${formatSpotifyDuration(durationMs)}`}
                    min={0}
                    max={Math.max(1, durationMs)}
                    value={Math.min(shownProgressMs, Math.max(1, durationMs))}
                    disabled={!item || durationMs <= 0}
                    onChange={(ev) => setScrubMs(Number(ev.target.value))}
                    onPointerUp={() => {
                      if (scrubMs === null) return;
                      const targetMs = scrubMs;
                      setScrubMs(null);
                      void runAction(() => spotifySeek(accessToken, targetMs), {
                        optimistic: (prev) => ({ ...prev, progressMs: targetMs }),
                      });
                    }}
                    onKeyUp={() => {
                      if (scrubMs === null) return;
                      const targetMs = scrubMs;
                      setScrubMs(null);
                      void runAction(() => spotifySeek(accessToken, targetMs), {
                        optimistic: (prev) => ({ ...prev, progressMs: targetMs }),
                      });
                    }}
                  />
                  <div className="df-sp-times df-ws-tabular">
                    <span>{formatSpotifyDuration(shownProgressMs)}</span>
                    <span>{formatSpotifyDuration(durationMs)}</span>
                  </div>
                </div>

                <div className="df-sp-controls">
                  <button
                    type="button"
                    className={playback?.shuffleState ? 'df-sp-ctrl-btn active' : 'df-sp-ctrl-btn'}
                    aria-label="Toggle shuffle"
                    aria-pressed={Boolean(playback?.shuffleState)}
                    disabled={busy}
                    onClick={() => {
                      const nextShuffle = !playback?.shuffleState;
                      void runAction(() => spotifySetShuffle(accessToken, nextShuffle), {
                        optimistic: (prev) => ({ ...prev, shuffleState: nextShuffle }),
                      });
                    }}
                  >
                    <Icon name="shuffle" size={14} />
                  </button>
                  <button
                    type="button"
                    className="df-sp-ctrl-btn"
                    aria-label="Previous track"
                    disabled={busy}
                    onClick={() => void runAction(() => spotifyPrevious(accessToken))}
                  >
                    <Icon name="skip-back" size={15} />
                  </button>
                  <button
                    type="button"
                    className="df-sp-ctrl-btn df-sp-ctrl-btn--play"
                    aria-label={playback?.isPlaying ? 'Pause' : 'Play'}
                    disabled={busy}
                    onClick={() => {
                      const nextPlaying = !playback?.isPlaying;
                      void runAction(
                        async () => {
                          if (!nextPlaying) return spotifyPause(accessToken);
                          const deviceId = onResolvePlayDeviceId
                            ? await onResolvePlayDeviceId()
                            : undefined;
                          return spotifyPlay(accessToken, deviceId ? { deviceId } : undefined);
                        },
                        { optimistic: (prev) => ({ ...prev, isPlaying: nextPlaying }) },
                      );
                    }}
                  >
                    <Icon name={playback?.isPlaying ? 'pause' : 'play'} size={16} />
                  </button>
                  <button
                    type="button"
                    className="df-sp-ctrl-btn"
                    aria-label="Next track"
                    disabled={busy}
                    onClick={() => void runAction(() => spotifyNext(accessToken))}
                  >
                    <Icon name="skip-forward" size={15} />
                  </button>
                  <button
                    type="button"
                    className={
                      playback && playback.repeatState !== 'off'
                        ? 'df-sp-ctrl-btn active'
                        : 'df-sp-ctrl-btn'
                    }
                    aria-label={`Repeat mode: ${playback?.repeatState ?? 'off'}`}
                    disabled={busy}
                    onClick={() => {
                      const nextRepeat = nextSpotifyRepeatMode(playback?.repeatState ?? 'off');
                      void runAction(() => spotifySetRepeat(accessToken, nextRepeat), {
                        optimistic: (prev) => ({ ...prev, repeatState: nextRepeat }),
                      });
                    }}
                  >
                    <Icon
                      name={playback?.repeatState === 'track' ? 'repeat-1' : 'repeat'}
                      size={14}
                    />
                  </button>
                  {item?.kind === 'track' ? (
                    <button
                      type="button"
                      className={playback?.isSaved ? 'df-sp-ctrl-btn active' : 'df-sp-ctrl-btn'}
                      aria-label={
                        playback?.isSaved ? 'Remove from Liked Songs' : 'Save to Liked Songs'
                      }
                      aria-pressed={Boolean(playback?.isSaved)}
                      disabled={busy}
                      onClick={() => {
                        const nextSaved = !playback?.isSaved;
                        void runAction(
                          () => spotifySetTrackSaved(accessToken, item.id, nextSaved),
                          {
                            toastOk: nextSaved
                              ? 'Saved to Liked Songs'
                              : 'Removed from Liked Songs',
                            optimistic: (prev) => ({ ...prev, isSaved: nextSaved }),
                          },
                        );
                      }}
                    >
                      <Icon name="heart" size={14} />
                    </button>
                  ) : null}
                </div>
              </div>
            </div>

            {playback?.device?.supportsVolume !== false ? (
              <div className="df-sp-volume-row">
                <button
                  type="button"
                  className="df-sp-ctrl-btn"
                  aria-label={activeVolume === 0 ? 'Unmute Spotify' : 'Mute Spotify'}
                  disabled={busy || !playback?.device}
                  onClick={() => {
                    const nextVol = activeVolume === 0 ? 50 : 0;
                    setVolumeDraft(null);
                    void runAction(() => spotifySetVolume(accessToken, nextVol), {
                      optimistic: (prev) =>
                        prev.device
                          ? { ...prev, device: { ...prev.device, volumePercent: nextVol } }
                          : prev,
                    });
                  }}
                >
                  <Icon name={activeVolume === 0 ? 'volume-x' : 'volume-2'} size={15} />
                </button>
                <input
                  type="range"
                  className="df-sp-range"
                  aria-label="Spotify volume"
                  min={0}
                  max={100}
                  value={activeVolume}
                  disabled={!playback?.device}
                  onChange={(ev) => setVolumeDraft(Number(ev.target.value))}
                  onPointerUp={() => {
                    if (volumeDraft === null) return;
                    const targetVol = volumeDraft;
                    setVolumeDraft(null);
                    void runAction(() => spotifySetVolume(accessToken, targetVol), {
                      optimistic: (prev) =>
                        prev.device
                          ? { ...prev, device: { ...prev.device, volumePercent: targetVol } }
                          : prev,
                    });
                  }}
                  onKeyUp={() => {
                    if (volumeDraft === null) return;
                    const targetVol = volumeDraft;
                    setVolumeDraft(null);
                    void runAction(() => spotifySetVolume(accessToken, targetVol), {
                      optimistic: (prev) =>
                        prev.device
                          ? { ...prev, device: { ...prev.device, volumePercent: targetVol } }
                          : prev,
                    });
                  }}
                />
                <span className="df-sp-volume-pct df-ws-tabular">{activeVolume}%</span>
              </div>
            ) : null}

            <div>
              <h4 className="df-sp-section-title">Spotify Connect Devices</h4>

              {(() => {
                const isLocalActive =
                  Boolean(browserPlayer.deviceId) &&
                  playback?.device?.id === browserPlayer.deviceId;
                const remoteDevices = devices.filter((d) => d.id !== browserPlayer.deviceId);
                return (
                  <>
                    <div
                      className={isLocalActive ? 'df-sp-local-device active' : 'df-sp-local-device'}
                    >
                      <div className="df-sp-local-device__info">
                        <Icon name="monitor" size={16} />
                        <div className="df-sp-local-device__copy">
                          <strong>This Browser (DayFlow)</strong>
                          <small>
                            {isLocalActive
                              ? playback?.isPlaying
                                ? 'Playing audio right here'
                                : 'Selected · paused'
                              : browserPlayer.status === 'connecting'
                                ? 'Connecting browser audio player…'
                                : !status.canStream
                                  ? 'One-time reconnect needed to stream audio in this tab'
                                  : status.product === 'free'
                                    ? 'In-browser streaming requires Spotify Premium'
                                    : browserPlayer.error
                                      ? browserPlayer.error
                                      : 'Stream Spotify directly on this machine'}
                          </small>
                        </div>
                      </div>
                      <div className="df-sp-local-device__actions">
                        {isLocalActive ? (
                          <button
                            type="button"
                            className="df-bento-pill-btn df-bento-pill-btn--compact"
                            disabled={busy}
                            onClick={() => void onStopBrowserPlayer()}
                          >
                            <span>Disconnect browser</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="df-bento-pill-btn df-bento-pill-btn--compact"
                            disabled={
                              busy ||
                              browserPlayer.status === 'connecting' ||
                              status.product === 'free'
                            }
                            onClick={() => {
                              void onPlayOnThisBrowser().then(() => {
                                window.setTimeout(() => void loadDevices(), 600);
                                window.setTimeout(() => void loadDevices(), 1_450);
                              });
                            }}
                          >
                            <Icon name="play" size={12} />
                            <span>
                              {!status.canStream
                                ? 'Enable browser playback'
                                : browserPlayer.status === 'connecting'
                                  ? 'Connecting…'
                                  : 'Play here'}
                            </span>
                          </button>
                        )}
                      </div>
                    </div>

                    {devicesLoading ? (
                      <p className="df-bento-muted">Checking other Spotify devices…</p>
                    ) : remoteDevices.length > 0 ? (
                      <div className="df-sp-devices">
                        {remoteDevices.map((dev) => (
                          <button
                            key={dev.id}
                            type="button"
                            className={
                              dev.isActive ? 'df-sp-device-btn active' : 'df-sp-device-btn'
                            }
                            disabled={busy || dev.isRestricted}
                            onClick={() => {
                              if (dev.isActive) {
                                const nextPlaying = !playback?.isPlaying;
                                void runAction(
                                  () =>
                                    nextPlaying
                                      ? spotifyPlay(accessToken, { deviceId: dev.id })
                                      : spotifyPause(accessToken, dev.id),
                                  {
                                    toastOk: nextPlaying
                                      ? `Resumed on ${masked ? 'device' : dev.name}`
                                      : `Paused on ${masked ? 'device' : dev.name}`,
                                    optimistic: (prev) => ({ ...prev, isPlaying: nextPlaying }),
                                    refreshDevices: true,
                                  },
                                );
                              } else {
                                void runAction(
                                  () => transferSpotifyPlayback(accessToken, dev.id, true),
                                  {
                                    toastOk: `Playing on ${masked ? 'selected device' : dev.name}`,
                                    refreshDevices: true,
                                  },
                                );
                              }
                            }}
                          >
                            <Icon name={deviceIcon(dev.type)} size={16} />
                            <span className="df-sp-device-btn__copy">
                              <strong>{masked ? 'Device' : dev.name}</strong>
                              <small>
                                {dev.isActive
                                  ? playback?.isPlaying
                                    ? 'Active · click to pause'
                                    : 'Paused · click to resume'
                                  : dev.type}
                              </small>
                            </span>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p className="df-bento-muted">No other Spotify devices detected right now.</p>
                    )}
                  </>
                );
              })()}
            </div>
          </>
        ) : null}

        {tab === 'playlists' ? (
          <div>
            {playlistsLoading ? (
              <p className="df-bento-muted">Loading your Spotify playlists…</p>
            ) : playlists.length > 0 ? (
              <div className="df-sp-playlist-grid">
                {playlists.map((pl) => (
                  <div key={pl.id} className="df-sp-playlist-card">
                    <div className="df-sp-thumb">
                      {!masked && pl.imageUrl ? (
                        <img src={pl.imageUrl} alt="" />
                      ) : (
                        <Icon name="list-music" size={16} />
                      )}
                    </div>
                    <div className="df-sp-meta">
                      <span className="df-sp-track">{masked ? '••••' : pl.name}</span>
                      <span className="df-sp-artist">
                        {pl.trackCount} {pl.trackCount === 1 ? 'track' : 'tracks'}
                        {!masked && pl.ownerName ? ` · ${pl.ownerName}` : ''}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="df-sp-ctrl-btn"
                      aria-label={`Play ${masked ? 'playlist' : pl.name}`}
                      disabled={busy}
                      onClick={() =>
                        void playContextOrTrack(
                          { contextUri: pl.uri },
                          `Playing ${masked ? 'playlist' : pl.name}`,
                        )
                      }
                    >
                      <Icon name="play" size={14} />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="df-bento-muted">No playlists found in your Spotify library.</p>
            )}
          </div>
        ) : null}

        {tab === 'queue' ? (
          <div className="df-sp-studio__body">
            {queueLoading ? (
              <p className="df-bento-muted">Loading queue…</p>
            ) : (
              <>
                <div>
                  <h4 className="df-sp-section-title">Up Next</h4>
                  {queueState && queueState.queue.length > 0 ? (
                    <div className="df-sp-list">
                      {queueState.queue.map((track) => (
                        <div key={track.uri} className="df-sp-row">
                          <div className="df-sp-thumb">
                            {!masked && track.albumArtUrl ? (
                              <img src={track.albumArtUrl} alt="" />
                            ) : (
                              <Icon name="music-2" size={15} />
                            )}
                          </div>
                          <div className="df-sp-meta">
                            <span className="df-sp-track">{masked ? '••••' : track.name}</span>
                            <span className="df-sp-artist">
                              {masked ? 'Hidden' : track.artists.join(', ')} ·{' '}
                              {formatSpotifyDuration(track.durationMs)}
                            </span>
                          </div>
                          <div className="df-sp-row__actions">
                            <button
                              type="button"
                              className="df-sp-ctrl-btn"
                              aria-label={`Play ${masked ? 'track' : track.name}`}
                              disabled={busy}
                              onClick={() => void playContextOrTrack({ uris: [track.uri] })}
                            >
                              <Icon name="play" size={14} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="df-bento-muted">Queue is empty right now.</p>
                  )}
                </div>

                {queueState?.recentlyPlayedAvailable && queueState.recentlyPlayed.length > 0 ? (
                  <div>
                    <h4 className="df-sp-section-title">Recently Played</h4>
                    <div className="df-sp-list">
                      {queueState.recentlyPlayed.map((track) => (
                        <div key={track.uri} className="df-sp-row">
                          <div className="df-sp-thumb">
                            {!masked && track.albumArtUrl ? (
                              <img src={track.albumArtUrl} alt="" />
                            ) : (
                              <Icon name="music-2" size={15} />
                            )}
                          </div>
                          <div className="df-sp-meta">
                            <span className="df-sp-track">{masked ? '••••' : track.name}</span>
                            <span className="df-sp-artist">
                              {masked ? 'Hidden' : track.artists.join(', ')}
                            </span>
                          </div>
                          <div className="df-sp-row__actions">
                            <button
                              type="button"
                              className="df-sp-ctrl-btn"
                              aria-label={`Add ${masked ? 'track' : track.name} to queue`}
                              disabled={busy}
                              onClick={() =>
                                void runAction(() => addSpotifyToQueue(accessToken, track.uri), {
                                  toastOk: 'Added to queue',
                                })
                              }
                            >
                              <Icon name="plus" size={14} />
                            </button>
                            <button
                              type="button"
                              className="df-sp-ctrl-btn"
                              aria-label={`Play ${masked ? 'track' : track.name}`}
                              disabled={busy}
                              onClick={() => void playContextOrTrack({ uris: [track.uri] })}
                            >
                              <Icon name="play" size={14} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </>
            )}
          </div>
        ) : null}

        {tab === 'search' ? (
          <div className="df-sp-studio__body">
            <form className="df-sp-search-form" onSubmit={(ev) => void handleSearch(ev)}>
              <input
                type="search"
                className="df-sp-search-input"
                placeholder="Search tracks or playlists on Spotify…"
                aria-label="Search Spotify tracks and playlists"
                value={query}
                onChange={(ev) => setQuery(ev.target.value)}
              />
              <button
                type="submit"
                className="df-bento-pill-btn"
                disabled={searchLoading || !query.trim()}
              >
                <Icon name="search" size={13} />
                <span>{searchLoading ? 'Searching…' : 'Search'}</span>
              </button>
            </form>

            {searchResult ? (
              <>
                {searchResult.tracks.length > 0 ? (
                  <div>
                    <h4 className="df-sp-section-title">Tracks</h4>
                    <div className="df-sp-list">
                      {searchResult.tracks.map((track) => (
                        <div key={track.uri} className="df-sp-row">
                          <div className="df-sp-thumb">
                            {!masked && track.albumArtUrl ? (
                              <img src={track.albumArtUrl} alt="" />
                            ) : (
                              <Icon name="music-2" size={15} />
                            )}
                          </div>
                          <div className="df-sp-meta">
                            <span className="df-sp-track">{masked ? '••••' : track.name}</span>
                            <span className="df-sp-artist">
                              {masked ? 'Hidden' : track.artists.join(', ')} ·{' '}
                              {formatSpotifyDuration(track.durationMs)}
                            </span>
                          </div>
                          <div className="df-sp-row__actions">
                            <button
                              type="button"
                              className="df-sp-ctrl-btn"
                              aria-label={`Add ${masked ? 'track' : track.name} to queue`}
                              disabled={busy}
                              onClick={() =>
                                void runAction(() => addSpotifyToQueue(accessToken, track.uri), {
                                  toastOk: 'Added to queue',
                                })
                              }
                            >
                              <Icon name="plus" size={14} />
                            </button>
                            <button
                              type="button"
                              className="df-sp-ctrl-btn"
                              aria-label={`Play ${masked ? 'track' : track.name}`}
                              disabled={busy}
                              onClick={() => void playContextOrTrack({ uris: [track.uri] })}
                            >
                              <Icon name="play" size={14} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                {searchResult.playlists.length > 0 ? (
                  <div>
                    <h4 className="df-sp-section-title">Playlists</h4>
                    <div className="df-sp-playlist-grid">
                      {searchResult.playlists.map((pl) => (
                        <div key={pl.uri} className="df-sp-playlist-card">
                          <div className="df-sp-thumb">
                            {!masked && pl.imageUrl ? (
                              <img src={pl.imageUrl} alt="" />
                            ) : (
                              <Icon name="list-music" size={16} />
                            )}
                          </div>
                          <div className="df-sp-meta">
                            <span className="df-sp-track">{masked ? '••••' : pl.name}</span>
                            <span className="df-sp-artist">
                              {!masked && pl.ownerName ? pl.ownerName : 'Playlist'}
                            </span>
                          </div>
                          <button
                            type="button"
                            className="df-sp-ctrl-btn"
                            aria-label={`Play ${masked ? 'playlist' : pl.name}`}
                            disabled={busy}
                            onClick={() =>
                              void playContextOrTrack(
                                { contextUri: pl.uri },
                                `Playing ${masked ? 'playlist' : pl.name}`,
                              )
                            }
                          >
                            <Icon name="play" size={14} />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                {searchResult.tracks.length === 0 && searchResult.playlists.length === 0 ? (
                  <p className="df-bento-muted">No matching tracks or playlists found.</p>
                ) : null}
              </>
            ) : (
              <p className="df-bento-muted">
                Search songs, artists, or playlists to play or queue immediately.
              </p>
            )}
          </div>
        ) : null}

        <div className="df-sp-studio__footer">
          <a
            href={item?.externalUrl ?? 'https://open.spotify.com'}
            target="_blank"
            rel="noopener noreferrer"
            className="df-bento-pill-btn df-bento-pill-btn--compact"
          >
            <span>Open in Spotify</span>
            <ServiceLogo id="spotify" size={14} />
          </a>
          <button
            type="button"
            className="df-bento-pill-btn df-bento-pill-btn--compact"
            disabled={busy}
            onClick={() => void handleDisconnect()}
          >
            <span>Disconnect Spotify</span>
            <ServiceLogo id="spotify" size={14} />
          </button>
        </div>
      </div>
    </Dialog>
  );
}
