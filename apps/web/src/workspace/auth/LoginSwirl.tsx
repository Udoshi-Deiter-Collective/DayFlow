import { type JSX, memo, useEffect, useState } from 'react';

export interface LoginSwirlProps {
  readonly paused?: boolean;
}

/**
 * Pure GPU-composited 3-layer SVG swirl backdrop ported verbatim from `login-video.js`.
 * Zero `feTurbulence`, zero `feDisplacementMap`, zero `feGaussianBlur` — all soft ghostly
 * blue/white/silver-grey glows come from native radial/linear gradients so Chromium composites
 * smoothly at 60fps with zero stuttering or flashing under `backdrop-filter`.
 */
export const LoginSwirl = memo(function LoginSwirl({
  paused = false,
}: LoginSwirlProps): JSX.Element {
  const [hidden, setHidden] = useState(typeof document !== 'undefined' ? document.hidden : false);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVis = (): void => setHidden(document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  const isPaused = paused || hidden;

  return (
    <div
      className={isPaused ? 'df-auth-backdrop is-paused' : 'df-auth-backdrop'}
      aria-hidden="true"
    >
      <svg
        className="df-auth-swirl-layer df-auth-swirl--base"
        viewBox="0 0 1600 1000"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
      >
        <defs>
          <radialGradient id="df-ws-nb-blue-1" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="var(--df-ui-primary)" stopOpacity="0.30" />
            <stop offset="40%" stopColor="var(--df-ui-cta-top)" stopOpacity="0.16" />
            <stop offset="72%" stopColor="var(--df-ui-primary-container)" stopOpacity="0.06" />
            <stop offset="100%" stopColor="var(--df-ui-primary-container)" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="df-ws-nb-white-1" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="var(--df-ui-on-background)" stopOpacity="0.16" />
            <stop offset="38%" stopColor="var(--df-ui-secondary)" stopOpacity="0.09" />
            <stop offset="70%" stopColor="var(--df-ui-on-surface-variant)" stopOpacity="0.03" />
            <stop offset="100%" stopColor="var(--df-ui-on-surface-variant)" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="df-ws-nb-grey-1" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="var(--df-ui-on-surface-variant)" stopOpacity="0.22" />
            <stop offset="45%" stopColor="var(--df-ui-outline)" stopOpacity="0.11" />
            <stop offset="100%" stopColor="var(--df-ui-outline)" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="df-ws-wash-a" x1="0%" y1="10%" x2="100%" y2="90%">
            <stop offset="0%" stopColor="var(--df-ui-cta-top)" stopOpacity="0" />
            <stop offset="28%" stopColor="var(--df-ui-primary)" stopOpacity="0.18" />
            <stop offset="52%" stopColor="var(--df-ui-on-background)" stopOpacity="0.11" />
            <stop offset="76%" stopColor="var(--df-ui-on-surface-variant)" stopOpacity="0.12" />
            <stop offset="100%" stopColor="var(--df-ui-cta-bottom)" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="df-ws-wash-b" x1="100%" y1="15%" x2="0%" y2="85%">
            <stop offset="0%" stopColor="var(--df-ui-outline)" stopOpacity="0" />
            <stop offset="28%" stopColor="var(--df-ui-secondary)" stopOpacity="0.13" />
            <stop offset="56%" stopColor="var(--df-ui-tertiary)" stopOpacity="0.18" />
            <stop offset="100%" stopColor="var(--df-ui-primary-container)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <ellipse cx="280" cy="220" rx="560" ry="380" fill="url(#df-ws-nb-blue-1)" />
        <ellipse cx="1280" cy="760" rx="600" ry="390" fill="url(#df-ws-nb-grey-1)" />
        <ellipse cx="980" cy="190" rx="460" ry="300" fill="url(#df-ws-nb-white-1)" />
        <ellipse cx="1340" cy="270" rx="500" ry="340" fill="url(#df-ws-nb-blue-1)" opacity="0.7" />
        <ellipse cx="380" cy="800" rx="520" ry="320" fill="url(#df-ws-nb-white-1)" opacity="0.85" />
        <path
          d="M -180 760 C 200 520, 460 190, 860 360 C 1220 510, 1380 220, 1780 120"
          fill="none"
          stroke="url(#df-ws-wash-a)"
          strokeWidth="210"
          strokeLinecap="round"
        />
        <path
          d="M -140 200 C 280 140, 560 660, 960 540 C 1300 440, 1460 790, 1780 680"
          fill="none"
          stroke="url(#df-ws-wash-b)"
          strokeWidth="190"
          strokeLinecap="round"
        />
      </svg>

      <svg
        className="df-auth-swirl-layer df-auth-swirl--silk-a"
        viewBox="0 0 1600 1000"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="df-ws-silk-a1" x1="0%" y1="50%" x2="100%" y2="50%">
            <stop offset="0%" stopColor="var(--df-ui-primary)" stopOpacity="0" />
            <stop offset="22%" stopColor="var(--df-ui-tertiary)" stopOpacity="0.28" />
            <stop offset="50%" stopColor="var(--df-ui-on-background)" stopOpacity="0.38" />
            <stop offset="78%" stopColor="var(--df-ui-on-surface-variant)" stopOpacity="0.22" />
            <stop offset="100%" stopColor="var(--df-ui-cta-top)" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="df-ws-silk-a2" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="var(--df-ui-outline)" stopOpacity="0" />
            <stop offset="28%" stopColor="var(--df-ui-secondary)" stopOpacity="0.24" />
            <stop offset="58%" stopColor="var(--df-ui-primary)" stopOpacity="0.30" />
            <stop offset="100%" stopColor="var(--df-ui-on-tertiary-container)" stopOpacity="0" />
          </linearGradient>
          <radialGradient id="df-ws-mote-w" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="var(--df-ui-on-background)" stopOpacity="0.55" />
            <stop offset="45%" stopColor="var(--df-ui-secondary)" stopOpacity="0.18" />
            <stop offset="100%" stopColor="var(--df-ui-secondary)" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="df-ws-mote-b" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="var(--df-ui-tertiary)" stopOpacity="0.58" />
            <stop offset="48%" stopColor="var(--df-ui-primary)" stopOpacity="0.20" />
            <stop offset="100%" stopColor="var(--df-ui-primary)" stopOpacity="0" />
          </radialGradient>
        </defs>
        <g fill="none" strokeLinecap="round">
          <path
            d="M -160 760 C 210 580, 440 200, 840 350 C 1190 480, 1360 220, 1760 120"
            stroke="url(#df-ws-silk-a1)"
            strokeWidth="48"
            opacity="0.22"
          />
          <path
            d="M -160 760 C 210 580, 440 200, 840 350 C 1190 480, 1360 220, 1760 120"
            stroke="url(#df-ws-silk-a1)"
            strokeWidth="18"
            opacity="0.28"
          />
          <path
            d="M -120 730 C 230 560, 450 205, 840 355 C 1185 488, 1365 230, 1740 145"
            stroke="url(#df-ws-silk-a1)"
            strokeWidth="2.4"
            opacity="0.88"
          />
          <path
            d="M -120 758 C 242 584, 466 232, 852 380 C 1191 510, 1377 258, 1740 178"
            stroke="url(#df-ws-silk-a1)"
            strokeWidth="1.7"
            opacity="0.72"
          />
          <path
            d="M -120 788 C 254 608, 482 262, 864 406 C 1197 534, 1389 286, 1740 212"
            stroke="url(#df-ws-silk-a2)"
            strokeWidth="1.4"
            opacity="0.64"
          />
          <path
            d="M -120 820 C 266 634, 498 294, 876 434 C 1203 560, 1401 316, 1740 248"
            stroke="url(#df-ws-silk-a1)"
            strokeWidth="1.1"
            opacity="0.50"
          />
          <path
            d="M -120 700 C 218 536, 434 180, 828 330 C 1177 464, 1353 202, 1740 112"
            stroke="url(#df-ws-silk-a2)"
            strokeWidth="1.35"
            opacity="0.62"
          />
          <path
            d="M -120 670 C 206 512, 418 156, 816 306 C 1169 440, 1341 174, 1740 80"
            stroke="url(#df-ws-silk-a1)"
            strokeWidth="1.05"
            opacity="0.46"
          />
          <path
            d="M -120 638 C 194 488, 402 132, 804 282 C 1161 416, 1329 146, 1740 48"
            stroke="url(#df-ws-silk-a2)"
            strokeWidth="0.9"
            opacity="0.34"
          />
        </g>
        <g>
          <circle cx="150" cy="180" r="22" fill="url(#df-ws-mote-w)" />
          <circle cx="320" cy="410" r="16" fill="url(#df-ws-mote-b)" />
          <circle cx="670" cy="840" r="20" fill="url(#df-ws-mote-w)" />
          <circle cx="830" cy="240" r="28" fill="url(#df-ws-mote-b)" />
          <circle cx="1180" cy="170" r="24" fill="url(#df-ws-mote-w)" />
          <circle cx="1390" cy="390" r="18" fill="url(#df-ws-mote-b)" />
          <circle cx="1480" cy="720" r="26" fill="url(#df-ws-mote-w)" />
        </g>
      </svg>

      <svg
        className="df-auth-swirl-layer df-auth-swirl--silk-b"
        viewBox="0 0 1600 1000"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="df-ws-silk-b1" x1="100%" y1="10%" x2="0%" y2="90%">
            <stop offset="0%" stopColor="var(--df-ui-outline)" stopOpacity="0" />
            <stop offset="28%" stopColor="var(--df-ui-on-surface-variant)" stopOpacity="0.24" />
            <stop offset="56%" stopColor="var(--df-ui-tertiary)" stopOpacity="0.34" />
            <stop offset="82%" stopColor="var(--df-ui-on-background)" stopOpacity="0.24" />
            <stop offset="100%" stopColor="var(--df-ui-primary-container)" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="df-ws-arc-h" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="var(--df-ui-on-background)" stopOpacity="0.22" />
            <stop offset="50%" stopColor="var(--df-ui-primary)" stopOpacity="0.16" />
            <stop offset="100%" stopColor="var(--df-ui-outline)" stopOpacity="0.03" />
          </linearGradient>
          <radialGradient id="df-ws-mote-s" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="var(--df-ui-secondary)" stopOpacity="0.48" />
            <stop offset="50%" stopColor="var(--df-ui-on-surface-variant)" stopOpacity="0.16" />
            <stop offset="100%" stopColor="var(--df-ui-on-surface-variant)" stopOpacity="0" />
          </radialGradient>
        </defs>
        <g fill="none" strokeLinecap="round">
          <path
            d="M -140 230 C 275 168, 515 625, 920 522 C 1265 434, 1425 745, 1760 642"
            stroke="url(#df-ws-silk-b1)"
            strokeWidth="44"
            opacity="0.20"
          />
          <path
            d="M -140 230 C 275 168, 515 625, 920 522 C 1265 434, 1425 745, 1760 642"
            stroke="url(#df-ws-silk-b1)"
            strokeWidth="14"
            opacity="0.24"
          />
          <path
            d="M -140 230 C 275 168, 515 625, 920 522 C 1265 434, 1425 745, 1760 642"
            stroke="url(#df-ws-silk-b1)"
            strokeWidth="2.2"
            opacity="0.82"
          />
          <path
            d="M -140 258 C 287 194, 529 651, 932 546 C 1273 458, 1437 771, 1760 674"
            stroke="url(#df-ws-silk-b1)"
            strokeWidth="1.6"
            opacity="0.68"
          />
          <path
            d="M -140 286 C 299 222, 543 677, 944 570 C 1281 482, 1449 797, 1760 706"
            stroke="url(#df-ws-silk-b1)"
            strokeWidth="1.25"
            opacity="0.54"
          />
          <path
            d="M -140 202 C 263 142, 501 599, 908 498 C 1257 410, 1413 719, 1760 610"
            stroke="url(#df-ws-silk-b1)"
            strokeWidth="1.35"
            opacity="0.60"
          />
          <path
            d="M -140 174 C 251 116, 487 573, 896 474 C 1249 386, 1401 693, 1760 578"
            stroke="url(#df-ws-silk-b1)"
            strokeWidth="0.95"
            opacity="0.42"
          />
          <ellipse
            cx="1040"
            cy="490"
            rx="540"
            ry="260"
            transform="rotate(-18 1040 490)"
            stroke="url(#df-ws-arc-h)"
            strokeWidth="1.5"
            strokeDasharray="18 12"
            opacity="0.56"
          />
          <ellipse
            cx="1040"
            cy="490"
            rx="700"
            ry="340"
            transform="rotate(-18 1040 490)"
            stroke="url(#df-ws-arc-h)"
            strokeWidth="1.1"
            opacity="0.40"
          />
          <ellipse
            cx="460"
            cy="520"
            rx="620"
            ry="295"
            transform="rotate(14 460 520)"
            stroke="url(#df-ws-arc-h)"
            strokeWidth="1.1"
            strokeDasharray="10 16"
            opacity="0.34"
          />
        </g>
        <g>
          <circle cx="520" cy="130" r="24" fill="url(#df-ws-mote-s)" />
          <circle cx="960" cy="760" r="18" fill="url(#df-ws-mote-s)" />
          <circle cx="1240" cy="870" r="16" fill="url(#df-ws-mote-s)" />
          <circle cx="210" cy="830" r="22" fill="url(#df-ws-mote-s)" />
          <circle cx="1070" cy="95" r="16" fill="url(#df-ws-mote-s)" />
          <circle cx="90" cy="540" r="18" fill="url(#df-ws-mote-s)" />
          <circle cx="1510" cy="210" r="20" fill="url(#df-ws-mote-s)" />
        </g>
      </svg>
    </div>
  );
});
