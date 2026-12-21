import type { JSX } from 'react';

/**
 * Pure-React crisp SVG brand & app icons for orbiting satellites (zero raw colors — uses `currentColor`).
 * Matches Alpha's `satellites.js` visual polish while covering Work & School suite portals.
 */
export function SatelliteIcon({ name }: { readonly name: string }): JSX.Element {
  const key = name.trim().toLowerCase();

  switch (key) {
    case 'x':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M3 3h5.6L21 21h-5.6zM20 3L13 11M11 13L4 21"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.1"
          />
        </svg>
      );
    case 'instagram':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect
            x="2.5"
            y="2.5"
            width="19"
            height="19"
            rx="5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          />
          <circle cx="12" cy="12" r="4.5" fill="none" stroke="currentColor" strokeWidth="2" />
          <circle cx="17.5" cy="6.5" r="1.4" fill="currentColor" />
        </svg>
      );
    case 'paypal':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 2h9q7 0 4 7-2 5-10 4l-1.5 6H3z" fill="currentColor" />
          <path opacity="0.55" d="M11 7h6q7 0 4 6-1 5-8 5l-1 4H8z" fill="currentColor" />
        </svg>
      );
    case 'youtube':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            fillRule="evenodd"
            d="M1 12Q1 5 5 5H19Q23 5 23 12T19 19H5Q1 19 1 12M10 8v8l6-4z"
            fill="currentColor"
          />
        </svg>
      );
    case 'feedly':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            fillRule="evenodd"
            d="M1 13L12 2l11 11-8 8H9zM6 13l2 2 4-4 4 4 2-2-6-6zM10 17l2 2 2-2-2-2z"
            fill="currentColor"
          />
        </svg>
      );
    case 'facebook':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M14 23v-9h3.5l.6-4H14V7q0-2 2-2h2V1h-3q-6 0-6 6v3H6v4h3v9z"
            fill="currentColor"
          />
        </svg>
      );
    case 'venmo':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M16 2h5c3 5-2 13-8 20H6L3 4l6-1 2 13c4-6 7-10 5-14" fill="currentColor" />
        </svg>
      );
    case 'chase':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M9 2h8l5 5H9zM22 9v8l-5 5V9zM15 22H7l-5-5h13zM2 15V7l5-5v13z"
            fill="currentColor"
          />
        </svg>
      );
    case 'coinbase':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            fillRule="evenodd"
            d="M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M8 8v8h8V8z"
            fill="currentColor"
          />
        </svg>
      );
    case 'linkedin':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="5" cy="5" r="2.3" fill="currentColor" />
          <path d="M3 9h4v12H3zM10 9h4v2c2-4 8-3 8 2v8h-4v-7q-2-4-4 0v7h-4z" fill="currentColor" />
        </svg>
      );
    case 'reddit':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            fillRule="evenodd"
            d="M2 14a10 7 0 1 1 20 0 10 7 0 1 1-20 0M7 13a1.4 1.4 0 1 0 2.8 0 1.4 1.4 0 1 0-2.8 0M14 13a1.4 1.4 0 1 0 2.8 0 1.4 1.4 0 1 0-2.8 0"
            fill="currentColor"
          />
          <path
            d="M12 9l2-6 5 1"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'substack':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 2h18v3H3zm0 5h18v3H3zm0 5h18v10l-9-5-9 5z" fill="currentColor" />
        </svg>
      );
    case 'slack':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M9 4v16M15 4v16M4 9h16M4 15h16"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.3"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'github':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M8 7l-4 5 4 5M16 7l4 5-4 5M13.5 5l-3 14"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'gmail':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect
            x="2.5"
            y="4.5"
            width="19"
            height="15"
            rx="2.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          />
          <path
            d="M3.5 6l8.5 6.5L20.5 6"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'calendar':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect
            x="3"
            y="4.5"
            width="18"
            height="16.5"
            rx="2.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          />
          <path
            d="M8 2.5v4M16 2.5v4M3 9.5h18"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'canvas':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle
            cx="12"
            cy="12"
            r="7.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeDasharray="3 3"
          />
          <circle cx="12" cy="12" r="3" fill="currentColor" />
        </svg>
      );
    case 'google docs':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M6 3h8l4 4v14H6z"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <path
            d="M9 12h6M9 16h6"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'google scholar':
    case 'khan academy':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M2 9.5L12 4.5l10 5-10 5-10-5z"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <path
            d="M6 12v5.5c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5V12"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          />
        </svg>
      );
    case 'wikipedia':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M3 6l4.2 12L12 8.5 16.8 18 21 6"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'workday':
    case 'adp':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect
            x="3"
            y="7"
            width="18"
            height="13"
            rx="2.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          />
          <path
            d="M8.5 7V5.5A2.5 2.5 0 0 1 11 3h2a2.5 2.5 0 0 1 2.5 2.5V7"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" strokeWidth="2" />
          <path
            d="M3.8 12h16.4M12 3.5a12 12 0 0 1 0 17M12 3.5a12 12 0 0 0 0 17"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
          />
        </svg>
      );
  }
}
