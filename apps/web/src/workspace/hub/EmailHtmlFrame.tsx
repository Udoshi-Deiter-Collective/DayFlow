import { type JSX, useMemo } from 'react';
import { Icon } from '../ui/Icon';
import { buildSandboxedEmailDocument } from './hubStudioUtils';

export interface EmailHtmlFrameProps {
  readonly html: string;
  readonly title: string;
  readonly viewport: 'desktop' | 'mobile';
  readonly surface: 'paper' | 'glass';
  readonly allowRemoteImages: boolean;
  readonly onEnableRemoteImages?: () => void;
}

/**
 * Isolated Rich HTML email renderer using a strict null-origin sandboxed `<iframe>`
 * (no scripts, no forms, no parent DOM access, no referrer leakage) with full support
 * for email `<style>` blocks, inline layout CSS, responsive `@media` queries, and inline `cid:` images.
 */
export function EmailHtmlFrame({
  html,
  title,
  viewport,
  surface,
  allowRemoteImages,
  onEnableRemoteImages,
}: EmailHtmlFrameProps): JSX.Element {
  const rendered = useMemo(
    () => buildSandboxedEmailDocument(html, { allowRemoteImages, surface }),
    [html, allowRemoteImages, surface],
  );

  return (
    <div
      className={[
        'df-email-iframe-shell',
        viewport === 'mobile' ? 'df-email-iframe-shell--mobile' : 'df-email-iframe-shell--desktop',
      ].join(' ')}
    >
      {rendered.blockedRemoteImages > 0 && !allowRemoteImages ? (
        <div className="df-email-img-banner">
          <span>
            <Icon name="shield-check" size={13} /> {rendered.blockedRemoteImages} remote{' '}
            {rendered.blockedRemoteImages === 1 ? 'image' : 'images'} paused for privacy
          </span>
          {onEnableRemoteImages ? (
            <button
              type="button"
              className="df-bento-pill-btn df-bento-pill-btn--compact"
              onClick={onEnableRemoteImages}
            >
              Load images
            </button>
          ) : null}
        </div>
      ) : null}
      <iframe
        title={title}
        className="df-email-iframe"
        sandbox="allow-popups allow-popups-to-escape-sandbox"
        referrerPolicy="no-referrer"
        srcDoc={rendered.srcDoc}
      />
    </div>
  );
}
