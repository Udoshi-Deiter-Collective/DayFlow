import type { JSX } from 'react';
import { showToast } from '../../ui/Toast';
import { clearSpokenCheckpoint } from './wearableCheckpoints';
import type { WearableSettings } from './wearableContract';
import type { DetectedAudioRouteInfo } from './wearableStore';

type Switch = Exclude<keyof WearableSettings, 'enabled'>;

const SWITCHES: readonly (readonly [key: Switch, label: string, about: string])[] = [
  [
    'publicListening',
    'Never say names aloud',
    'Titles and names stay on the screen, even with a confirmed headset.',
  ],
  [
    'cloudSpeechEnabled',
    'Cloud speech',
    'Off: only voices and speech recognition on this device. Where there are none, you type and read. On: what you say and hear may be sent to your browser maker and to the DayFlow relay.',
  ],
  ['meetingPrepMailOptIn', 'Use mail', 'For meeting preparation and the count of new mail.'],
  ['photoCaptureEnabled', 'Photo to draft', 'Turns the text on a photo into a draft or tasks.'],
  ['syntheticMaiEnabled', 'Mai rehearsal', 'Made-up messages only (ADR-0016).'],
];

export function GlanceWearableSetup({
  accountScope,
  settings,
  onChange,
  headset,
  onConfirmHeadset,
  onTestSound,
  route,
  inputId,
  onSelectInput,
  onCheckDevices,
  onTestMic,
  testingDisabled,
  testResult,
}: {
  readonly accountScope: string;
  readonly settings: WearableSettings;
  readonly onChange: (patch: Partial<WearableSettings>) => void;
  /** The confirmed headset, or null. */
  readonly headset: string | null;
  readonly onConfirmHeadset: () => void;
  readonly onTestSound: () => void;
  readonly route: DetectedAudioRouteInfo;
  readonly inputId: string;
  readonly onSelectInput: (id: string) => void;
  readonly onCheckDevices: () => void;
  readonly onTestMic: () => void;
  readonly testingDisabled: boolean;
  readonly testResult: string;
}): JSX.Element {
  // Older engines silently ignore the track passed to SpeechRecognition.start().
  const chrome = navigator.userAgent.match(/(?:Headless)?Chrome\/(\d+)/);
  const canSelect = Number(chrome?.[1]) >= 135 && !/Android/.test(navigator.userAgent);
  const missing = inputId !== '' && !route.inputs?.some((d) => d.deviceId === inputId);
  return (
    <section className="df-glance-card" aria-label="Voice and glasses controls">
      <h3>Controls</h3>
      <div className="df-wearable__phone-card">
        <strong>Ray-Ban Meta · Desktop audio</strong>
        <span>
          Pair your glasses in Bluetooth settings. In your computer’s sound settings, choose them as
          the default output for this browser.
        </span>
        <span>Default output: {route.deviceLabel}</span>
        <div className="df-glance-toolbar__group">
          <button type="button" className="df-glance-chip" onClick={onCheckDevices}>
            Check devices
          </button>
          <button type="button" className="df-glance-chip" onClick={onTestSound}>
            Play a test
          </button>
        </div>
        {canSelect ? (
          <label>
            Microphone
            <select
              className="df-glance-input"
              value={inputId}
              onChange={(event) => onSelectInput(event.target.value)}
            >
              <option value="">Browser default</option>
              {missing ? (
                <option value={inputId} disabled>
                  Microphone disconnected
                </option>
              ) : null}
              {route.inputs?.map((d) => (
                <option value={d.deviceId} key={d.deviceId}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <span>Choose your microphone in browser settings.</span>
        )}
        <small>
          Check devices asks for microphone access. If the glasses offer playback only, use your
          computer’s mic. Say “Hello Glance” during the mic test. It runs no commands.
        </small>
        <button
          type="button"
          className="df-glance-chip"
          disabled={testingDisabled || missing}
          onClick={onTestMic}
        >
          Test microphone
        </button>
        <span role="status">{testResult}</span>
      </div>
      {SWITCHES.map(([key, label, about]) => (
        <div key={key} className="df-glance-row">
          <span>
            {label}
            <small id={`df-wearable-${key}`} className="df-bento-muted df-wearable__about">
              {about}
            </small>
          </span>
          <button
            type="button"
            className="df-cat-chip"
            aria-label={label}
            aria-describedby={`df-wearable-${key}`}
            aria-pressed={settings[key]}
            onClick={() => onChange({ [key]: !settings[key] })}
          >
            {settings[key] ? 'On' : 'Off'}
          </button>
        </div>
      ))}
      <div className="df-glance-row">
        <span>
          Headset for private answers
          <small id="df-wearable-headset" className="df-bento-muted df-wearable__about">
            {headset === null
              ? 'Play the test first. Confirming asks for the microphone, because browsers name headsets only then. It ends when any audio device changes or you leave this tab.'
              : `Confirmed: ${headset}`}
          </small>
        </span>
        <button
          type="button"
          className="df-cat-chip"
          aria-label="Confirm headset"
          aria-describedby="df-wearable-headset"
          aria-pressed={headset !== null}
          onClick={onConfirmHeadset}
        >
          {headset === null ? 'Confirm' : 'Confirmed'}
        </button>
      </div>
      <div className="df-glance-toolbar__group">
        <button
          type="button"
          className="df-glance-chip"
          onClick={() => {
            clearSpokenCheckpoint(accountScope);
            showToast('“What changed?” starts afresh.');
          }}
        >
          Forget what I last heard
        </button>
      </div>
    </section>
  );
}
