import { type JSX, useState } from 'react';
import { showToast } from '../../ui/Toast';
import {
  MAI_UPSTREAM_COMMIT,
  type MaiAdapterResponse,
  type MaiIncomingEnvelope,
  type MaiPairedDevice,
  MaiSyntheticAdapterHost,
} from './maiAdapter';

/** A rehearsal with made-up messages. It ends, and every pairing with it, when it is switched off. */
export function GlanceWearableMai({
  accountScope,
  busy,
  onMessage,
}: {
  readonly accountScope: string;
  readonly busy: boolean;
  /** Null when the turn was stopped meanwhile. */
  readonly onMessage: (
    host: MaiSyntheticAdapterHost,
    envelope: MaiIncomingEnvelope,
  ) => Promise<MaiAdapterResponse | null>;
}): JSX.Element {
  const { origin } = window.location;
  const [host] = useState(() => new MaiSyntheticAdapterHost([origin]));
  const [code, setCode] = useState<string | null>(null);
  const [devices, setDevices] = useState<readonly MaiPairedDevice[]>([]);
  const [text, setText] = useState('When am I due next?');
  const refresh = (): void => setDevices(host.listDevices(accountScope));
  const active = devices.find((d) => !d.revoked);

  const pair = (): void => {
    if (code === null) return;
    const paired = host.redeemPairingCode({
      code,
      adapterInstanceId: `synth-mai-${Date.now().toString(36)}`,
      origin,
      nowMs: Date.now(),
    });
    if (!paired.ok) showToast(paired.error);
    setCode(null);
    refresh();
  };
  const send = async (): Promise<void> => {
    if (active === undefined) return;
    const answer = await onMessage(host, {
      origin: active.origin,
      adapterInstanceId: active.adapterInstanceId,
      capabilityToken: active.capabilityToken,
      action: 'AI_CHAT',
      direction: 'incoming',
      messageId: `synth-msg-${crypto.randomUUID()}`,
      conversationId: active.allowedConversationId,
      senderId: active.expectedSenderId,
      participants: active.expectedParticipants,
      sentAtMs: Date.now(),
      text,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    refresh();
    if (answer !== null && !answer.ok) {
      showToast(`The message was dropped: ${answer.dropReason ?? 'rejected'}`);
    }
  };

  return (
    <div className="df-wearable__mai-box">
      <strong>Mai rehearsal</strong>
      <p className="df-bento-muted">
        Made-up messages inside this page (seam {MAI_UPSTREAM_COMMIT.slice(0, 8)}). It is not
        connected to Messenger or to glasses.
      </p>
      <div className="df-glance-toolbar__group">
        <button
          type="button"
          className="df-glance-chip"
          onClick={() =>
            setCode(
              host.issuePairingCode({
                accountScope,
                allowedConversationId: 'conv-glance-pilot-1',
                expectedSenderId: 'wearer-self',
                expectedParticipants: ['wearer-self', 'glance-assistant'],
                nowMs: Date.now(),
              }).code,
            )
          }
        >
          New pairing code
        </button>
        {code !== null ? (
          <button type="button" className="df-glance-chip df-glance-chip--accent" onClick={pair}>
            Pair with {code}
          </button>
        ) : null}
      </div>
      {devices.map((device) => (
        <div key={device.adapterInstanceId} className="df-glance-row">
          <span>
            {device.adapterInstanceId}{' '}
            <span className="df-glance-badge">{device.revoked ? 'Disconnected' : 'Paired'}</span>
          </span>
          {device.revoked ? null : (
            <button
              type="button"
              className="df-glance-chip"
              onClick={() => {
                host.revokeDevice(device.adapterInstanceId);
                refresh();
              }}
            >
              Disconnect
            </button>
          )}
        </div>
      ))}
      {active !== undefined ? (
        <div className="df-wearable__form">
          <input
            type="text"
            className="df-glance-input"
            aria-label="Made-up Mai message"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button
            type="button"
            className="df-glance-chip"
            disabled={busy || text.trim() === ''}
            onClick={() => void send()}
          >
            Send
          </button>
        </div>
      ) : null}
    </div>
  );
}
