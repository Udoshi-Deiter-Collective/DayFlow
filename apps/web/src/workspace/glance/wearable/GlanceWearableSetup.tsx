import type { JSX } from 'react';
import { showToast } from '../../ui/Toast';
import { clearSpokenCheckpoint } from './wearableCheckpoints';
import type { WearableSettings } from './wearableContract';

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
}: {
  readonly accountScope: string;
  readonly settings: WearableSettings;
  readonly onChange: (patch: Partial<WearableSettings>) => void;
  /** The confirmed headset, or null. */
  readonly headset: string | null;
  readonly onConfirmHeadset: () => void;
  readonly onTestSound: () => void;
}): JSX.Element {
  return (
    <section className="df-glance-card" aria-label="Voice and glasses controls">
      <h3>Controls</h3>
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
        <button type="button" className="df-glance-chip" onClick={onTestSound}>
          Play a test
        </button>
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
