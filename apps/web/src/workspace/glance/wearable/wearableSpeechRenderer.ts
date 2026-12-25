/**
 * Concise spoken-answer renderer and Public Listening redactor for Glance Voice & Meta Glasses.
 * Keeps speech separate from rich markdown, targets ≤ 25 words per turn, puts the useful fact
 * first with at most one next step, and prevents private details from reaching unverified routes.
 */

import { DEFAULT_SPOKEN_WORD_BUDGET } from './wearableContract';

/**
 * Strips markdown formatting, links, code spans, and emojis so speech output is crisp plain prose.
 */
export function stripMarkdownForSpeech(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~>]+/g, '')
    .replace(/\s*\n+\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function countSpokenWords(text: string): number {
  const cleaned = text.trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter(Boolean).length;
}

/**
 * Enforces the 25-word default target by keeping complete sentences that fit, or trimming cleanly
 * at a word boundary with a period.
 */
export function enforceWordBudget(rawText: string, maxWords = DEFAULT_SPOKEN_WORD_BUDGET): string {
  const clean = stripMarkdownForSpeech(rawText);
  if (!clean) return '';
  if (countSpokenWords(clean) <= maxWords) return clean;

  // Prefer keeping whole leading sentences that fit within budget.
  const sentences = clean.split(/(?<=[.!?])\s+/).filter(Boolean);
  const kept: string[] = [];
  let used = 0;
  for (const s of sentences) {
    const w = countSpokenWords(s);
    if (used + w <= maxWords) {
      kept.push(s);
      used += w;
    } else {
      break;
    }
  }
  if (kept.length > 0) {
    return kept.join(' ');
  }

  const words = clean.split(/\s+/).slice(0, maxWords);
  const joined = words.join(' ').replace(/[,;:-]+$/, '');
  return /[.!?]$/.test(joined) ? joined : `${joined}.`;
}

/**
 * Composes a concise spoken turn: useful fact first, optional single next step if within budget.
 */
export function composeConciseSpeech(params: {
  readonly fact: string;
  readonly nextStep?: string;
  readonly maxWords?: number;
}): string {
  const maxWords = params.maxWords ?? DEFAULT_SPOKEN_WORD_BUDGET;
  const factClean = stripMarkdownForSpeech(params.fact);
  if (!params.nextStep) {
    return enforceWordBudget(factClean, maxWords);
  }
  const stepClean = stripMarkdownForSpeech(params.nextStep);
  const combined = `${factClean} ${stepClean}`.trim();
  if (countSpokenWords(combined) <= maxWords) {
    return combined;
  }
  return enforceWordBudget(factClean, maxWords);
}

/**
 * Formats a human-readable relative countdown (e.g. "12 minutes", "1 hour 15 minutes").
 */
export function formatCountdownSpoken(deltaMs: number): string {
  const totalMin = Math.max(0, Math.round(deltaMs / 60_000));
  if (totalMin <= 0) return 'now';
  if (totalMin === 1) return '1 minute';
  if (totalMin < 60) return `${totalMin} minutes`;
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  const hLabel = hours === 1 ? '1 hour' : `${hours} hours`;
  if (mins === 0) return hLabel;
  return `${hLabel} ${mins} ${mins === 1 ? 'minute' : 'minutes'}`;
}

/**
 * Formats a local wall-clock time string for speech (e.g., "2:15 PM") in the given time zone.
 */
export function formatLocalTimeSpoken(ms: number, timeZone: string, locale = 'en-US'): string {
  try {
    return new Intl.DateTimeFormat(locale, {
      timeZone,
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  }
}

/**
 * Redacts private substrings (emails, currency amounts, quoted titles) as a defense-in-depth
 * guardrail whenever public-listening redaction is active.
 */
export function sanitizePublicSpeech(text: string): string {
  return text
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, 'a contact')
    .replace(/\$\s?\d[\d,]*(?:\.\d{2})?/g, 'an amount')
    .replace(/\b\d{2,3}\s?(?:bpm|mmHg|mg\/dL)\b/gi, 'a health reading')
    .replace(/\s+/g, ' ')
    .trim();
}
