/**
 * MaskedText (TUNE-04, 05-25): a Watch name, headline or figure under the Privacy Curtain.
 *
 * When masked, the real text is not in the DOM at all: the span holds `MASK` and is an image named
 * "Hidden by Privacy Curtain" (a generic span may not carry an aria-label, so `role="img"` names it
 * and makes the dots presentational). Never CSS blur.
 */

import { CURTAIN_LABEL, MASK } from '@dayflow/ui';
import type { JSX } from 'react';

export interface MaskedTextProps {
  readonly text: string;
  readonly masked: boolean;
}

export function MaskedText({ text, masked }: MaskedTextProps): JSX.Element {
  if (!masked) return <>{text}</>;
  return (
    <span className="df-ws-mask" role="img" aria-label={CURTAIN_LABEL} data-masked="true">
      {MASK}
    </span>
  );
}
