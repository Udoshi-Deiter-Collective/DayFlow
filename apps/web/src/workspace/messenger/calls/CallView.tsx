/** The people of the call that goes on, with the controls. */

import { type Participant, type Room, Track } from 'livekit-client';
import { type JSX, useEffect, useRef, useState } from 'react';
import { Dialog } from '../../ui/Dialog';
import type { CallSession } from './callSession';

function Media({
  participant,
  source,
  isOwn,
}: {
  readonly participant: Participant;
  readonly source: Track.Source;
  readonly isOwn: boolean;
}): JSX.Element | null {
  const element = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const publication = participant.getTrackPublication(source);
  const track = publication?.isMuted === true ? undefined : publication?.track;
  const isAudio = source === Track.Source.Microphone;
  useEffect(() => {
    const at = element.current;
    // One's own microphone is never played back.
    if (at === null || track === undefined || (isOwn && isAudio)) return;
    track.attach(at);
    return () => {
      track.detach(at);
    };
  }, [track, isOwn, isAudio]);
  if (track === undefined || (isOwn && isAudio)) return null;
  // biome-ignore lint/a11y/useMediaCaption: a live call has no captions; that gap is stated.
  if (isAudio) return <audio ref={element} autoPlay />;
  return (
    <video
      ref={element}
      autoPlay
      playsInline
      muted
      className={source === Track.Source.ScreenShare ? 'df-call__screen' : 'df-call__video'}
      data-own={isOwn ? '' : undefined}
    />
  );
}

const DEVICE_LABELS: Readonly<Record<MediaDeviceKind, string>> = {
  audioinput: 'Microphone',
  videoinput: 'Camera',
  audiooutput: 'Speaker',
};

function DeviceChoice({
  session,
  kind,
}: {
  readonly session: CallSession;
  readonly kind: MediaDeviceKind;
}): JSX.Element | null {
  const [devices, setDevices] = useState<readonly MediaDeviceInfo[]>([]);
  const [chosen, setChosen] = useState('');
  useEffect(() => {
    const look = (): void => {
      // Only lists what the browser already lets this page see. It starts no capture.
      void navigator.mediaDevices
        .enumerateDevices()
        .then((all) => setDevices(all.filter((d) => d.kind === kind && d.deviceId !== '')));
    };
    look();
    navigator.mediaDevices.addEventListener('devicechange', look);
    return () => navigator.mediaDevices.removeEventListener('devicechange', look);
  }, [kind]);
  if (devices.length < 2) return null;
  return (
    <label className="df-call__device">
      {DEVICE_LABELS[kind]}
      <select
        value={chosen || (session.room.getActiveDevice(kind) ?? '')}
        onChange={(event) => {
          setChosen(event.target.value);
          void session.setDevice(kind, event.target.value);
        }}
      >
        {devices.map((device) => (
          <option key={device.deviceId} value={device.deviceId}>
            {device.label || DEVICE_LABELS[kind]}
          </option>
        ))}
      </select>
    </label>
  );
}

const peopleOf = (room: Room): readonly Participant[] => [
  room.localParticipant,
  ...room.remoteParticipants.values(),
];

export function CallView({
  session,
  title,
  nameOf,
  note,
}: {
  readonly session: CallSession;
  readonly title: string;
  readonly nameOf: (userId: string) => string;
  /** What is happening, for example that it rings. */
  readonly note: string | null;
}): JSX.Element {
  const { room } = session;
  const local = room.localParticipant;
  const isMicOn = local.isMicrophoneEnabled;
  const isCameraOn = local.isCameraEnabled;
  const isSharing = local.isScreenShareEnabled;
  const people = peopleOf(room);
  const speaker = room.activeSpeakers[0]?.identity;
  const nameFor = (participant: Participant): string =>
    participant === local ? 'You' : nameOf(participant.identity.split('|')[0] ?? '');

  // M, V and S work the controls wherever the focus is in the call.
  const onKey = (key: string): boolean => {
    if (key === 'm') void session.setMicrophone(!isMicOn);
    else if (key === 'v') void session.setCamera(!isCameraOn);
    else if (key === 's') void session.setScreen(!isSharing);
    else return false;
    return true;
  };

  return (
    // Escape must not hang up a call by accident.
    <Dialog
      open
      onClose={() => undefined}
      closeOnBackdrop={false}
      title={title}
      className="df-call"
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: shortcuts for the buttons below. */}
      <div
        className="df-call__body"
        onKeyDown={(event) => {
          if (event.ctrlKey || event.metaKey || event.altKey) return;
          if (event.target instanceof HTMLSelectElement) return;
          if (onKey(event.key.toLowerCase())) event.preventDefault();
        }}
      >
        <p role="status" className="df-call__note">
          {room.state === 'reconnecting' ? 'Reconnecting…' : (note ?? `${people.length} in call`)}
        </p>
        {session.problem() === null ? null : (
          <p role="alert" className="df-call__note">
            {session.problem()}
          </p>
        )}
        <ul className="df-call__people" data-count={Math.min(people.length, 12)}>
          {people.map((participant) => {
            const isOwn = participant === local;
            return (
              <li
                key={participant.identity}
                className="df-call__person"
                data-speaking={participant.identity === speaker ? '' : undefined}
              >
                <Media participant={participant} source={Track.Source.ScreenShare} isOwn={isOwn} />
                <Media participant={participant} source={Track.Source.Camera} isOwn={isOwn} />
                <Media participant={participant} source={Track.Source.Microphone} isOwn={isOwn} />
                <span className="df-call__name">
                  {nameFor(participant)}
                  {participant.isMicrophoneEnabled ? '' : ' (muted)'}
                  {participant.identity === speaker ? ' — speaking' : ''}
                </span>
              </li>
            );
          })}
        </ul>
        <p className="df-call__capture">
          {isMicOn || isCameraOn || isSharing
            ? `On: ${[isMicOn && 'microphone', isCameraOn && 'camera', isSharing && 'screen']
                .filter(Boolean)
                .join(', ')}`
            : 'Microphone and camera are off'}
        </p>
        <div className="df-call__controls">
          <button
            type="button"
            className="df-auth-btn df-auth-btn--soft"
            aria-keyshortcuts="m"
            onClick={() => void session.setMicrophone(!isMicOn)}
          >
            {isMicOn ? 'Mute' : 'Unmute'}
          </button>
          <button
            type="button"
            className="df-auth-btn df-auth-btn--soft"
            aria-keyshortcuts="v"
            onClick={() => void session.setCamera(!isCameraOn)}
          >
            {isCameraOn ? 'Camera off' : 'Camera on'}
          </button>
          {typeof navigator.mediaDevices.getDisplayMedia === 'function' ? (
            <button
              type="button"
              className="df-auth-btn df-auth-btn--soft"
              aria-keyshortcuts="s"
              onClick={() => void session.setScreen(!isSharing)}
            >
              {isSharing ? 'Stop sharing' : 'Share screen'}
            </button>
          ) : null}
          <button
            type="button"
            className="df-auth-btn df-call__leave"
            onClick={() => void session.hangUp()}
          >
            Leave call
          </button>
        </div>
        <div className="df-call__devices">
          <DeviceChoice session={session} kind="audioinput" />
          <DeviceChoice session={session} kind="videoinput" />
          <DeviceChoice session={session} kind="audiooutput" />
        </div>
      </div>
    </Dialog>
  );
}
