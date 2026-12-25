import { type JSX, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../../../ui/Icon';
import { MIC_FAILED, MIC_REFUSED, timeText } from './fileText';
import {
  createVoiceRecorder,
  type VoiceBrowser,
  type VoiceState,
  voiceName,
  voiceTypeOf,
} from './voiceRecorder';
import './files.css';

/** Null: this browser cannot record, so nothing offers it. */
function thisBrowser(): VoiceBrowser<MediaStream> | null {
  const media = navigator.mediaDevices as MediaDevices | undefined;
  if (typeof MediaRecorder === 'undefined' || media?.getUserMedia === undefined) return null;
  const browser: VoiceBrowser<MediaStream> = {
    // Sound only, and only now.
    getMedia: () => media.getUserMedia({ audio: true }),
    newTape: (stream, mimeType) => new MediaRecorder(stream, { mimeType }),
    isSupported: (type) => MediaRecorder.isTypeSupported(type),
    now: () => Date.now(),
    setTimer: (run, ms) => window.setTimeout(run, ms),
    clearTimer: (timer) => window.clearTimeout(timer as number),
  };
  return voiceTypeOf(browser.isSupported) === null ? null : browser;
}

export interface Voice {
  readonly state: VoiceState;
  /** The recording is running, or the browser is asking for the microphone. */
  readonly isOn: boolean;
  start(): void;
  stop(): void;
  cancel(): void;
}

/**
 * A voice note for the chat that is open. Whatever ends the chat ends the recording: another chat,
 * another page, a closed tab. `onRecorded` gets the file, which then goes the way of every file.
 */
export function useVoice(onRecorded: (file: File) => void): Voice | null {
  const [state, setState] = useState<VoiceState>({ kind: 'idle' });
  const recorded = useRef(onRecorded);
  recorded.current = onRecorded;
  const recorder = useMemo(() => {
    const browser = thisBrowser();
    if (browser === null) return null;
    return createVoiceRecorder(browser, {
      onState: setState,
      recorded: (blob) => {
        recorded.current(new File([blob], voiceName(blob.type), { type: blob.type }));
      },
    });
  }, []);
  useEffect(() => {
    if (recorder === null) return;
    const leave = (): void => recorder.cancel();
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      recorder.cancel();
    };
  }, [recorder]);
  if (recorder === null) return null;
  const isOn = state.kind === 'asking' || state.kind === 'recording';
  return { state, isOn, start: recorder.start, stop: recorder.stop, cancel: recorder.cancel };
}

function Running({ startedAt, voice }: { readonly startedAt: number; readonly voice: Voice }) {
  const [now, setNow] = useState(() => Date.now());
  const stop = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // The way to end it is where the keyboard is.
    stop.current?.focus();
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <div className="df-file df-file--draft df-voice">
      <p className="df-file__name">
        <span className="df-voice__dot" aria-hidden="true" />
        {/* Said once. The time is there to be read, and is not read out every second. */}
        <span role="status">Recording</span>
        <span role="timer" aria-label="Length so far">
          {timeText(now - startedAt)}
        </span>
      </p>
      <div className="df-file__actions">
        <button
          ref={stop}
          type="button"
          className="df-auth-btn df-auth-btn--primary"
          onClick={voice.stop}
        >
          Stop recording
        </button>
        <button type="button" className="df-auth-btn df-auth-btn--soft" onClick={voice.cancel}>
          Delete
        </button>
      </div>
      <p className="df-file__note">The microphone is on. You can listen before you send.</p>
    </div>
  );
}

/** Above the writing field, while the microphone is asked for or on, and when it could not be used. */
export function VoiceRecording({ voice }: { readonly voice: Voice }): JSX.Element | null {
  const { state } = voice;
  if (state.kind === 'recording') return <Running startedAt={state.startedAt} voice={voice} />;
  if (state.kind === 'asking') {
    return (
      <div className="df-file df-file--draft df-voice">
        <p className="df-file__name">
          <Icon name="mic" size={16} />
          <span role="status">Waiting for the microphone</span>
          <button type="button" className="df-auth-btn df-auth-btn--soft" onClick={voice.cancel}>
            Cancel
          </button>
        </p>
      </div>
    );
  }
  if (state.kind === 'idle') return null;
  return (
    <p role="alert" className="df-file__problem">
      <Icon name="triangle-alert" size={16} /> {state.kind === 'refused' ? MIC_REFUSED : MIC_FAILED}
    </p>
  );
}
