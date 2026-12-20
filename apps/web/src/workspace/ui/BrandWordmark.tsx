import type { JSX } from 'react';

export interface BrandWordmarkProps {
  readonly showLogo?: boolean;
  readonly size?: 'sm' | 'md' | 'hero';
  readonly className?: string;
}

const LOGO_SIZES: Record<'sm' | 'md' | 'hero', number> = {
  sm: 22,
  md: 26,
  hero: 44,
};

/**
 * Shared two-tone DayFlow wordmark ("Day" bold + "Flow" light ice-azure gradient)
 * paired with the transparent Abyssal Glass Orbit emblem.
 */
export function BrandWordmark({
  showLogo = true,
  size = 'md',
  className,
}: BrandWordmarkProps): JSX.Element {
  const px = LOGO_SIZES[size];
  const rootClass = `df-ws-brand df-ws-brand--${size}${className ? ` ${className}` : ''}`;

  return (
    <span className={rootClass}>
      {showLogo ? (
        <img className="df-ws-brand__logo" src="/dayflow-logo.png" alt="" width={px} height={px} />
      ) : null}
      <span className="df-ws-brand__wordmark">
        <span className="df-ws-brand__day">Day</span>
        <span className="df-ws-brand__flow">Flow</span>
      </span>
    </span>
  );
}
