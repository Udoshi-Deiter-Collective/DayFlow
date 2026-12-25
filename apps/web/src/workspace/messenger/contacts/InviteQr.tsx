import { type JSX, useMemo } from 'react';
import { qrCode } from '../../auth/authenticatorCodes';

/**
 * The link of an invite as a QR code, for someone who is in the room: their phone's own camera
 * opens it. It holds exactly the link and is made on this device. Whoever can't see it has the link
 * beside it. Under the curtain it is not drawn, because a camera reads it from across a room.
 */
export function InviteQr({
  link,
  masked,
}: {
  readonly link: string;
  readonly masked: boolean;
}): JSX.Element {
  const qr = useMemo(() => (masked ? null : qrCode(link)), [link, masked]);
  if (qr === null) {
    return <p className="df-msg-small">Turn off Privacy Curtain to show the QR code.</p>;
  }
  return (
    <figure className="df-contacts__scan">
      <svg
        className="df-contacts__qr"
        viewBox={`0 0 ${qr.size} ${qr.size}`}
        role="img"
        aria-label="QR code of this invite. It opens the same as the link above."
      >
        <path d={qr.path} />
      </svg>
      <figcaption>
        Are you together? The other person can scan this with their phone’s camera. It is the same
        link.
      </figcaption>
    </figure>
  );
}
