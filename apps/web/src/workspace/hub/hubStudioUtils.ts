import { THEMES } from '@dayflow/tokens';
import type { HubCalendarEvent, HubEmailItem } from './hubApi';

export type SmartMailBucket = 'all' | 'priority' | 'meetings' | 'action' | 'updates';

export interface ParsedSender {
  readonly name: string;
  readonly email: string;
  readonly initials: string;
  readonly colorSlot: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
}

export function parseSender(raw: string): ParsedSender {
  const cleaned = raw.trim();
  const angleMatch = cleaned.match(/^(?:"?([^"<]+?)"?\s*)?<([^>]+)>$/);
  let name = '';
  let email = '';
  if (angleMatch) {
    name = (angleMatch[1] ?? '').trim();
    email = (angleMatch[2] ?? '').trim();
  } else if (cleaned.includes('@')) {
    email = cleaned;
    name = cleaned.split('@')[0]?.replace(/[._-]+/g, ' ') ?? cleaned;
  } else {
    name = cleaned || 'Unknown sender';
  }
  if (!name) {
    name = email.split('@')[0] || 'Unknown';
  }
  const words = name
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const initials =
    words.length >= 2
      ? `${words[0]?.[0] ?? ''}${words[words.length - 1]?.[0] ?? ''}`.toUpperCase()
      : (words[0]?.slice(0, 2) ?? 'DF').toUpperCase();

  let hash = 0;
  const seed = (email || name).toLowerCase();
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  const colorSlot = ((hash % 8) + 1) as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  return { name, email, initials, colorSlot };
}

const MEETING_RE =
  /\b(invite|invitation|calendar|meeting|zoom|teams|google meet|accepted:|declined:|tentative:|updated invitation|rsvp)\b/i;
const ACTION_RE =
  /\b(action required|urgent|asap|deadline|due|review|approve|approval|invoice|payment|sign|confirm|verify|security alert|password|pull request|requested your review)\b/i;
const UPDATES_RE =
  /\b(newsletter|digest|unsubscribe|no-?reply|noreply|notifications?@|automated|weekly roundup|receipt|order #|shipped|promotion|sale)\b/i;

export function classifyEmail(msg: HubEmailItem): Exclude<SmartMailBucket, 'all'> {
  const haystack = `${msg.from} ${msg.subject} ${msg.snippet}`;
  const labels = (msg.labels ?? []).map((l) => l.toUpperCase());
  if (MEETING_RE.test(haystack)) return 'meetings';
  if (msg.importance === 'high' || ACTION_RE.test(haystack)) return 'action';
  if (
    msg.hasUnsubscribe ||
    labels.includes('CATEGORY_PROMOTIONS') ||
    labels.includes('CATEGORY_UPDATES') ||
    labels.includes('CATEGORY_FORUMS') ||
    UPDATES_RE.test(haystack)
  ) {
    return 'updates';
  }
  return 'priority';
}

export function formatRelativeEmailTime(dateStr: string, nowMs = Date.now()): string {
  const ts = Date.parse(dateStr);
  if (!Number.isFinite(ts)) return dateStr.slice(0, 16) || 'Recent';
  const diffMin = Math.round((nowMs - ts) / 60_000);
  if (diffMin >= 0 && diffMin < 1) return 'Now';
  if (diffMin > 0 && diffMin < 60) return `${diffMin}m`;
  const d = new Date(ts);
  const now = new Date(nowMs);
  if (isSameLocalDay(d, now)) {
    return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (isSameLocalDay(d, yesterday)) return 'Yesterday';
  if (d.getFullYear() === now.getFullYear()) {
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: '2-digit' });
}

export function extractMeetingLinkFromText(text: string): string {
  const match = text.match(
    /https:\/\/(?:meet\.google\.com\/[a-z0-9-]+|(?:[a-z0-9-]+\.)?zoom\.us\/[jw]\/[^\s<>"']+|teams\.microsoft\.com\/l\/meetup-join\/[^\s<>"']+|webex\.com\/[^\s<>"']+)/i,
  );
  return match?.[0] ?? '';
}

const ALLOWED_TAGS = new Set([
  'A',
  'ABBR',
  'B',
  'BLOCKQUOTE',
  'BR',
  'CAPTION',
  'CODE',
  'DIV',
  'EM',
  'H1',
  'H2',
  'H3',
  'H4',
  'HR',
  'I',
  'IMG',
  'LI',
  'OL',
  'P',
  'PRE',
  'SECTION',
  'SMALL',
  'SPAN',
  'STRONG',
  'SUB',
  'SUP',
  'TABLE',
  'TBODY',
  'TD',
  'TFOOT',
  'TH',
  'THEAD',
  'TR',
  'U',
  'UL',
]);

function isSafeHref(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' || u.protocol === 'http:' || u.protocol === 'mailto:';
  } catch {
    return false;
  }
}

/**
 * Strips scripts, styles, forms, event handlers, tracking pixels, and unsafe URLs
 * from Outlook HTML bodies before rendering in the React-Email preview surface.
 */
export function sanitizeEmailHtml(rawHtml: string): string {
  if (!rawHtml.trim()) return '';
  if (typeof DOMParser === 'undefined') {
    return rawHtml
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<(?:iframe|object|embed|form|meta|link|base)[^>]*>/gi, '')
      .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(
        /\s(?:href|src)\s*=\s*(?:"\s*(?:javascript|vbscript|data):[^"]*"|'\s*(?:javascript|vbscript|data):[^']*')/gi,
        '',
      );
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawHtml, 'text/html');
  const walk = (node: Node): void => {
    const children = Array.from(node.childNodes);
    for (const child of children) {
      if (child.nodeType === Node.COMMENT_NODE) {
        child.parentNode?.removeChild(child);
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const el = child as HTMLElement;
      const tag = el.tagName.toUpperCase();
      if (
        tag === 'SCRIPT' ||
        tag === 'STYLE' ||
        tag === 'IFRAME' ||
        tag === 'OBJECT' ||
        tag === 'EMBED' ||
        tag === 'FORM' ||
        tag === 'META' ||
        tag === 'LINK' ||
        tag === 'BASE'
      ) {
        el.remove();
        continue;
      }
      if (!ALLOWED_TAGS.has(tag)) {
        // Unwrap unknown elements while preserving readable text children.
        while (el.firstChild) {
          el.parentNode?.insertBefore(el.firstChild, el);
        }
        el.remove();
        continue;
      }
      // Drop 1x1 tracking pixels.
      if (tag === 'IMG') {
        const w = Number(el.getAttribute('width') ?? '');
        const h = Number(el.getAttribute('height') ?? '');
        const src = el.getAttribute('src') ?? '';
        if ((w > 0 && w <= 2) || (h > 0 && h <= 2) || !/^https:\/\//i.test(src)) {
          el.remove();
          continue;
        }
      }
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase();
        if (name.startsWith('on') || name === 'style' || name === 'class' || name === 'id') {
          el.removeAttribute(attr.name);
          continue;
        }
        if (name === 'href') {
          if (!isSafeHref(attr.value)) {
            el.removeAttribute('href');
          } else {
            el.setAttribute('target', '_blank');
            el.setAttribute('rel', 'noopener noreferrer');
          }
          continue;
        }
        if (
          name !== 'src' &&
          name !== 'alt' &&
          name !== 'title' &&
          name !== 'colspan' &&
          name !== 'rowspan'
        ) {
          el.removeAttribute(attr.name);
        }
      }
      walk(el);
    }
  };
  walk(doc.body);
  return doc.body.innerHTML;
}

export function htmlToPlainText(raw: string): string {
  if (!raw.trim()) return '';
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(raw, 'text/html');
    for (const el of Array.from(doc.querySelectorAll('script, style'))) {
      el.remove();
    }
    return (doc.body.textContent ?? '')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
  return raw
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export interface RichEmailSanitizeResult {
  readonly html: string;
  readonly styles: string;
  readonly blockedRemoteImages: number;
  readonly strippedTrackers: number;
}

const RICH_DROP_TAGS = new Set([
  'SCRIPT',
  'NOSCRIPT',
  'IFRAME',
  'OBJECT',
  'EMBED',
  'APPLET',
  'FORM',
  'INPUT',
  'TEXTAREA',
  'SELECT',
  'OPTION',
  'META',
  'LINK',
  'BASE',
  'AUDIO',
  'VIDEO',
]);

function sanitizeCssText(css: string, allowRemoteImages: boolean): string {
  let clean = css
    .replace(/@import[^;]*;?/gi, '')
    .replace(/expression\s*\([^)]*\)/gi, '')
    .replace(/behavior\s*:[^;"]*;?/gi, '')
    .replace(/-moz-binding\s*:[^;"]*;?/gi, '')
    .replace(/url\(\s*['"]?\s*(?:javascript|vbscript):[^)]*\)/gi, 'none');
  if (!allowRemoteImages) {
    clean = clean.replace(/url\(\s*['"]?\s*https?:[^)]*\)/gi, 'none');
  }
  return clean;
}

function sanitizeInlineStyle(style: string, allowRemoteImages: boolean): string {
  let clean = sanitizeCssText(style, allowRemoteImages);
  clean = clean.replace(/position\s*:\s*fixed/gi, 'position: static');
  return clean;
}

/**
 * Preserves rich email layouts, tables, brand colors, buttons, and <style> media queries
 * while stripping scripts, forms, event handlers, javascript: URLs, and 1x1 tracking pixels.
 * Designed strictly for rendering inside a sandboxed iframe with script-src 'none'.
 */
export function sanitizeRichEmailHtml(
  rawHtml: string,
  opts: { allowRemoteImages: boolean } = { allowRemoteImages: true },
): RichEmailSanitizeResult {
  if (!rawHtml.trim()) {
    return { html: '', styles: '', blockedRemoteImages: 0, strippedTrackers: 0 };
  }
  let blockedRemoteImages = 0;
  let strippedTrackers = 0;

  if (typeof DOMParser === 'undefined') {
    const styles: string[] = [];
    let body = rawHtml.replace(/<style[^>]*>([\s\S]*?)<\/style>/gi, (_m, css: string) => {
      styles.push(sanitizeCssText(css, opts.allowRemoteImages));
      return '';
    });
    body = body
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<(?:iframe|object|embed|applet|form|meta|link|base)[^>]*>/gi, '')
      .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(
        /\s(?:href|src)\s*=\s*(?:"\s*(?:javascript|vbscript|data:text\/html)[^"]*"|'\s*(?:javascript|vbscript|data:text\/html)[^']*')/gi,
        '',
      );
    if (!opts.allowRemoteImages) {
      body = body.replace(
        /<img\b[^>]*\bsrc\s*=\s*(?:"https?:[^"]*"|'https?:[^']*')[^>]*>/gi,
        () => {
          blockedRemoteImages += 1;
          return '';
        },
      );
    }
    return {
      html: body,
      styles: styles.join('\n'),
      blockedRemoteImages,
      strippedTrackers,
    };
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(rawHtml, 'text/html');
  const styles: string[] = [];

  for (const styleEl of Array.from(doc.querySelectorAll('style'))) {
    const css = styleEl.textContent ?? '';
    if (css.trim()) {
      styles.push(sanitizeCssText(css, opts.allowRemoteImages));
    }
    styleEl.remove();
  }

  const walk = (node: Node): void => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === Node.COMMENT_NODE) {
        child.parentNode?.removeChild(child);
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const el = child as HTMLElement;
      const tag = el.tagName.toUpperCase();
      if (RICH_DROP_TAGS.has(tag)) {
        el.remove();
        continue;
      }

      if (tag === 'IMG') {
        const w = Number(el.getAttribute('width') ?? '');
        const h = Number(el.getAttribute('height') ?? '');
        const src = (el.getAttribute('src') ?? '').trim();
        const isTrackerSize = (w > 0 && w <= 2) || (h > 0 && h <= 2);
        if (isTrackerSize) {
          strippedTrackers += 1;
          el.remove();
          continue;
        }
        const isInlineData = /^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,/i.test(src);
        const isRemoteHttp = /^https?:\/\//i.test(src);
        if (!isInlineData && !isRemoteHttp) {
          el.removeAttribute('src');
        } else if (isRemoteHttp && !opts.allowRemoteImages) {
          blockedRemoteImages += 1;
          el.removeAttribute('src');
          el.setAttribute('data-blocked-img', '1');
        }
      }

      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase();
        if (name.startsWith('on') || name === 'srcdoc' || name === 'formaction') {
          el.removeAttribute(attr.name);
          continue;
        }
        if (name === 'style') {
          el.setAttribute('style', sanitizeInlineStyle(attr.value, opts.allowRemoteImages));
          continue;
        }
        if (name === 'href') {
          if (!isSafeHref(attr.value)) {
            el.removeAttribute('href');
          } else {
            el.setAttribute('target', '_blank');
            el.setAttribute('rel', 'noopener noreferrer');
          }
          continue;
        }
        if (name === 'background' && !opts.allowRemoteImages && /^https?:\/\//i.test(attr.value)) {
          el.removeAttribute('background');
        }
      }

      walk(el);
    }
  };

  walk(doc.body);
  return {
    html: doc.body.innerHTML,
    styles: styles.join('\n'),
    blockedRemoteImages,
    strippedTrackers,
  };
}

/**
 * Builds a complete, CSP-locked HTML5 document for rendering inside a sandboxed
 * `<iframe sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={...} />`.
 * Base palette values come exclusively from `@dayflow/tokens`.
 */
export function buildSandboxedEmailDocument(
  rawHtml: string,
  opts: { allowRemoteImages: boolean; surface: 'paper' | 'glass' },
): {
  readonly srcDoc: string;
  readonly blockedRemoteImages: number;
  readonly strippedTrackers: number;
} {
  const sanitized = sanitizeRichEmailHtml(rawHtml, {
    allowRemoteImages: opts.allowRemoteImages,
  });
  const theme = opts.surface === 'paper' ? THEMES['emberline-light'] : THEMES['emberline-dark'];
  const cspImg = opts.allowRemoteImages ? 'https: http: data:' : 'data:';
  const csp = `default-src 'none'; img-src ${cspImg}; style-src 'unsafe-inline'; font-src https: data:;`;

  const srcDoc = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<base target="_blank" />
<style>
  :root { color-scheme: ${opts.surface === 'paper' ? 'light' : 'dark'}; }
  html, body {
    margin: 0;
    padding: 0;
    background: ${theme.surface.chart};
    color: ${theme.ink.primary};
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Segoe UI", Roboto, sans-serif;
    font-size: 14px;
    line-height: 1.55;
    -webkit-font-smoothing: antialiased;
    overflow-wrap: anywhere;
  }
  body {
    padding: 18px 20px 24px;
    box-sizing: border-box;
  }
  img { max-width: 100%; height: auto; }
  img[data-blocked-img="1"] { display: none; }
  table { max-width: 100%; }
  a { color: ${theme.accent}; }
  pre, code { white-space: pre-wrap; word-break: break-word; }
  blockquote {
    margin: 12px 0;
    padding-left: 12px;
    border-left: 3px solid ${theme.chrome.gridline};
    color: ${theme.ink.secondary};
  }
</style>
${sanitized.styles ? `<style>${sanitized.styles}</style>` : ''}
</head>
<body>${sanitized.html}</body>
</html>`;

  return {
    srcDoc,
    blockedRemoteImages: sanitized.blockedRemoteImages,
    strippedTrackers: sanitized.strippedTrackers,
  };
}

export function formatAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// ---------------------------------------------------------------------------
// React-Email-inspired Compose Templates & Serializer
// ---------------------------------------------------------------------------

export type EmailTemplateId =
  'clean-note' | 'meeting-followup' | 'schedule-proposal' | 'crisp-reply';

export interface EmailTemplateMeta {
  readonly id: EmailTemplateId;
  readonly label: string;
  readonly tagline: string;
  readonly defaultHeading: string;
  readonly defaultBody: string;
  readonly defaultCtaLabel: string;
}

export const EMAIL_TEMPLATES: readonly EmailTemplateMeta[] = [
  {
    id: 'clean-note',
    label: 'Executive Note',
    tagline: 'Clean typography, structured summary, zero fluff',
    defaultHeading: 'Quick update',
    defaultBody:
      'Hi there,\n\nSharing a crisp status update and next steps below.\n\n• Completed: Core review and alignment\n• Next: Finalize rollout timeline by Thursday\n\nLet me know if you have any questions.',
    defaultCtaLabel: 'View details',
  },
  {
    id: 'meeting-followup',
    label: 'Meeting Follow-up',
    tagline: 'Recap decisions, owners, and deadlines cleanly',
    defaultHeading: 'Notes & next steps',
    defaultBody:
      'Thanks for the great conversation today. Here is a quick recap:\n\n1. Key decision — Confirmed scope for this week\n2. Owner action — Share revised draft before EOD\n3. Next check-in — Scheduled on our shared calendar\n\nReply here if anything looks off.',
    defaultCtaLabel: 'Open meeting notes',
  },
  {
    id: 'schedule-proposal',
    label: 'Time Proposal',
    tagline: 'Auto-pulls open slots from your connected calendars',
    defaultHeading: 'Finding a time to connect',
    defaultBody:
      'Would love to connect briefly this week. Here are a few open windows on my calendar:\n\n• Option 1 — Pick a slot below\n• Option 2 — Happy to flex around your timezone\n\nLet me know which works best and I will send the invite.',
    defaultCtaLabel: 'Confirm slot',
  },
  {
    id: 'crisp-reply',
    label: 'Crisp Reply',
    tagline: 'Fast, personal, human reply without visual overhead',
    defaultHeading: '',
    defaultBody: 'Thanks for sending this over — looks great on my end. I will follow up shortly.',
    defaultCtaLabel: '',
  },
];

export interface EmailDraftModel {
  readonly provider: 'gmail' | 'outlook';
  readonly to: string;
  readonly subject: string;
  readonly preheader: string;
  readonly template: EmailTemplateId;
  readonly heading: string;
  readonly body: string;
  readonly ctaLabel: string;
  readonly ctaUrl: string;
  readonly signature: string;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Generates email-client-safe inline HTML modeled on React Email (`@react-email/components`:
 * Container, Section, Heading, Text, Button, Hr, Footer). Uses DayFlow's canonical token registry
 * so zero raw color literals live in component source.
 */
export function renderReactEmailHtml(draft: EmailDraftModel): string {
  const theme = THEMES['emberline-light'];
  const bgPage = theme.surface.page;
  const bgCard = theme.surface.chart;
  const inkPrimary = theme.ink.primary;
  const inkSecondary = theme.ink.secondary;
  const inkMuted = theme.ink.muted;
  const border = theme.chrome.baseline;
  const accent = theme.accent;
  const onAccent = theme.surface.chart;

  const paragraphs = draft.body
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map(
      (block) =>
        `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:${inkPrimary};">${escapeHtml(block).replaceAll('\n', '<br />')}</p>`,
    )
    .join('');

  const safeCtaUrl = draft.ctaUrl.trim() && isSafeHref(draft.ctaUrl) ? draft.ctaUrl.trim() : '';
  const ctaHtml =
    draft.ctaLabel.trim() && safeCtaUrl
      ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:20px 0 8px;"><tr><td style="border-radius:999px;background:${accent};"><a href="${escapeHtml(safeCtaUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:11px 22px;font-size:14px;font-weight:600;color:${onAccent};text-decoration:none;border-radius:999px;">${escapeHtml(draft.ctaLabel.trim())}</a></td></tr></table>`
      : '';

  const headingHtml = draft.heading.trim()
    ? `<h1 style="margin:0 0 14px;font-size:20px;line-height:1.3;font-weight:600;color:${inkPrimary};letter-spacing:-0.02em;">${escapeHtml(draft.heading.trim())}</h1>`
    : '';

  const preheaderHtml = draft.preheader.trim()
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(draft.preheader.trim())}</div>`
    : '';

  const signatureHtml = draft.signature.trim()
    ? `<hr style="border:none;border-top:1px solid ${border};margin:22px 0 14px;" /><p style="margin:0;font-size:13px;line-height:1.5;color:${inkSecondary};">${escapeHtml(draft.signature.trim()).replaceAll('\n', '<br />')}</p>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(draft.subject || 'Message')}</title>
</head>
<body style="margin:0;padding:24px 12px;background:${bgPage};font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','Inter',Segoe UI,Roboto,sans-serif;">
${preheaderHtml}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
  <tr>
    <td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;background:${bgCard};border:1px solid ${border};border-radius:16px;overflow:hidden;">
        <tr>
          <td style="padding:28px 30px;">
            ${headingHtml}
            ${paragraphs}
            ${ctaHtml}
            ${signatureHtml}
          </td>
        </tr>
      </table>
      <p style="margin:14px 0 0;font-size:11px;color:${inkMuted};">Crafted in DayFlow Hub</p>
    </td>
  </tr>
</table>
</body>
</html>`;
}

export function renderReactEmailPlainText(draft: EmailDraftModel): string {
  const parts: string[] = [];
  if (draft.heading.trim()) parts.push(draft.heading.trim());
  if (draft.body.trim()) parts.push(draft.body.trim());
  if (draft.ctaLabel.trim() && draft.ctaUrl.trim()) {
    parts.push(`${draft.ctaLabel.trim()}: ${draft.ctaUrl.trim()}`);
  }
  if (draft.signature.trim()) parts.push(`--\n${draft.signature.trim()}`);
  return parts.join('\n\n');
}

export function buildProviderComposeUrl(
  provider: 'gmail' | 'outlook',
  draft: EmailDraftModel,
): string {
  const plainBody = renderReactEmailPlainText(draft);
  if (provider === 'outlook') {
    const qs = new URLSearchParams();
    if (draft.to.trim()) qs.set('to', draft.to.trim());
    if (draft.subject.trim()) qs.set('subject', draft.subject.trim());
    if (plainBody) qs.set('body', plainBody);
    return `https://outlook.office.com/mail/deeplink/compose?${qs.toString()}`;
  }
  const qs = new URLSearchParams({ view: 'cm', fs: '1' });
  if (draft.to.trim()) qs.set('to', draft.to.trim());
  if (draft.subject.trim()) qs.set('su', draft.subject.trim());
  if (plainBody) qs.set('body', plainBody);
  return `https://mail.google.com/mail/?${qs.toString()}`;
}

// ---------------------------------------------------------------------------
// Calendar Studio Layout & Free-Slot Math (dayflow-js/calendar inspired)
// ---------------------------------------------------------------------------

export function isSameLocalDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function startOfLocalDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
}

export function addLocalDays(d: Date, days: number): Date {
  const next = new Date(d);
  next.setDate(next.getDate() + days);
  return next;
}

export function startOfWeekSunday(d: Date): Date {
  const base = startOfLocalDay(d);
  base.setDate(base.getDate() - base.getDay());
  return base;
}

export function getWeekDays(anchor: Date): readonly Date[] {
  const sun = startOfWeekSunday(anchor);
  return Array.from({ length: 7 }, (_, i) => addLocalDays(sun, i));
}

export function getMonthGridDays(anchor: Date): readonly Date[] {
  const firstOfMonth = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const start = startOfWeekSunday(firstOfMonth);
  return Array.from({ length: 42 }, (_, i) => addLocalDays(start, i));
}

export function parseEventBounds(ev: HubCalendarEvent): {
  startDate: Date;
  endDate: Date;
  durationMinutes: number;
} | null {
  if (!ev.start) return null;
  let startDate: Date;
  if (/^\d{4}-\d{2}-\d{2}$/.test(ev.start)) {
    const [y, m, d] = ev.start.split('-').map(Number);
    startDate = new Date(y ?? 2026, (m ?? 1) - 1, d ?? 1, 0, 0, 0, 0);
  } else {
    const ts = Date.parse(ev.start);
    if (!Number.isFinite(ts)) return null;
    startDate = new Date(ts);
  }
  let endDate: Date;
  if (ev.end && /^\d{4}-\d{2}-\d{2}$/.test(ev.end)) {
    const [y, m, d] = ev.end.split('-').map(Number);
    endDate = new Date(y ?? 2026, (m ?? 1) - 1, d ?? 1, 0, 0, 0, 0);
  } else {
    const endTs = ev.end ? Date.parse(ev.end) : Number.NaN;
    endDate = Number.isFinite(endTs)
      ? new Date(endTs)
      : new Date(startDate.getTime() + 45 * 60_000);
  }
  const durationMinutes = Math.max(
    15,
    Math.round((endDate.getTime() - startDate.getTime()) / 60_000),
  );
  return { startDate, endDate, durationMinutes };
}

export interface PositionedDayEvent {
  readonly event: HubCalendarEvent;
  readonly startMinutes: number;
  readonly endMinutes: number;
  readonly colIndex: number;
  readonly colCount: number;
}

/**
 * Computes non-overlapping horizontal columns for timed events on a single day,
 * matching macOS Calendar / dayflow-js/calendar collision packing.
 */
export function computeOverlappingColumns(
  eventsForDay: readonly HubCalendarEvent[],
  day: Date,
): readonly PositionedDayEvent[] {
  const dayStartMs = startOfLocalDay(day).getTime();
  const dayEndMs = dayStartMs + 24 * 60 * 60_000;

  const items: Array<{ event: HubCalendarEvent; startMinutes: number; endMinutes: number }> = [];
  for (const ev of eventsForDay) {
    if (ev.allDay) continue;
    const bounds = parseEventBounds(ev);
    if (!bounds) continue;
    const sMs = Math.max(dayStartMs, bounds.startDate.getTime());
    const eMs = Math.min(dayEndMs, Math.max(sMs + 20 * 60_000, bounds.endDate.getTime()));
    if (eMs <= dayStartMs || sMs >= dayEndMs) continue;
    items.push({
      event: ev,
      startMinutes: (sMs - dayStartMs) / 60_000,
      endMinutes: (eMs - dayStartMs) / 60_000,
    });
  }
  items.sort((a, b) => a.startMinutes - b.startMinutes || b.endMinutes - a.endMinutes);

  const result: PositionedDayEvent[] = [];
  let cluster: typeof items = [];
  let clusterEnd = -1;

  const flushCluster = (): void => {
    if (cluster.length === 0) return;
    const colEnds: number[] = [];
    const assigned: Array<{ item: (typeof items)[number]; colIndex: number }> = [];
    for (const item of cluster) {
      let col = colEnds.findIndex((end) => end <= item.startMinutes);
      if (col === -1) {
        col = colEnds.length;
        colEnds.push(item.endMinutes);
      } else {
        colEnds[col] = item.endMinutes;
      }
      assigned.push({ item, colIndex: col });
    }
    const colCount = Math.max(1, colEnds.length);
    for (const { item, colIndex } of assigned) {
      result.push({
        event: item.event,
        startMinutes: item.startMinutes,
        endMinutes: item.endMinutes,
        colIndex,
        colCount,
      });
    }
    cluster = [];
    clusterEnd = -1;
  };

  for (const item of items) {
    if (cluster.length > 0 && item.startMinutes >= clusterEnd) {
      flushCluster();
    }
    cluster.push(item);
    clusterEnd = Math.max(clusterEnd, item.endMinutes);
  }
  flushCluster();
  return result;
}

export function formatCountdown(isoStart: string, isoEnd?: string, nowMs = Date.now()): string {
  const startMs = Date.parse(isoStart);
  if (!Number.isFinite(startMs)) return 'Scheduled';
  const endMs = isoEnd ? Date.parse(isoEnd) : startMs + 30 * 60_000;
  if (nowMs >= startMs && Number.isFinite(endMs) && nowMs <= endMs) {
    const leftMin = Math.max(1, Math.round((endMs - nowMs) / 60_000));
    return `Live now · ${leftMin}m left`;
  }
  const diffMin = Math.round((startMs - nowMs) / 60_000);
  if (diffMin <= 0) return 'Started';
  if (diffMin < 60) return `In ${diffMin} min`;
  if (diffMin < 180) {
    const hrs = Math.floor(diffMin / 60);
    const rem = diffMin % 60;
    return rem > 0 ? `In ${hrs}h ${rem}m` : `In ${hrs}h`;
  }
  const d = new Date(startMs);
  const now = new Date(nowMs);
  if (isSameLocalDay(d, now)) {
    return `Today · ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
  }
  const tomorrow = addLocalDays(now, 1);
  if (isSameLocalDay(d, tomorrow)) {
    return `Tomorrow · ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
  }
  return d.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export interface SuggestedTimeSlot {
  readonly label: string;
  readonly startIso: string;
  readonly endIso: string;
}

/**
 * Finds open 45-minute windows across upcoming weekdays (9 AM – 5 PM local time)
 * by checking all merged Google, Outlook, and ICS events.
 */
export function suggestFreeTimeSlots(
  events: readonly HubCalendarEvent[],
  count = 4,
  now = new Date(),
): readonly SuggestedTimeSlot[] {
  const busyRanges: Array<{ start: number; end: number }> = [];
  for (const ev of events) {
    if (ev.allDay) continue;
    const b = parseEventBounds(ev);
    if (!b) continue;
    busyRanges.push({ start: b.startDate.getTime(), end: b.endDate.getTime() });
  }

  const slots: SuggestedTimeSlot[] = [];
  const durationMs = 45 * 60_000;
  const cursorDay = startOfLocalDay(now);

  for (let dayOffset = 0; dayOffset < 10 && slots.length < count; dayOffset += 1) {
    const day = addLocalDays(cursorDay, dayOffset);
    const dow = day.getDay();
    if (dow === 0 || dow === 6) continue;
    for (const hour of [9, 10, 11, 13, 14, 15, 16]) {
      if (slots.length >= count) break;
      const candidateStart = new Date(
        day.getFullYear(),
        day.getMonth(),
        day.getDate(),
        hour,
        0,
        0,
        0,
      );
      if (candidateStart.getTime() < now.getTime() + 30 * 60_000) continue;
      const candidateEnd = new Date(candidateStart.getTime() + durationMs);
      const overlaps = busyRanges.some(
        (r) => r.start < candidateEnd.getTime() && r.end > candidateStart.getTime(),
      );
      if (!overlaps) {
        const dayStr = candidateStart.toLocaleDateString('en-US', {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
        });
        const startStr = candidateStart.toLocaleTimeString('en-US', {
          hour: 'numeric',
          minute: '2-digit',
        });
        const endStr = candidateEnd.toLocaleTimeString('en-US', {
          hour: 'numeric',
          minute: '2-digit',
        });
        slots.push({
          label: `${dayStr}, ${startStr} – ${endStr}`,
          startIso: candidateStart.toISOString(),
          endIso: candidateEnd.toISOString(),
        });
      }
    }
  }
  return slots;
}

export function toLocalDateTimeInputValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
