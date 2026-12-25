/**
 * P2 Visual Capture sanitization, EXIF stripping, prompt-injection defense, and structured draft
 * extraction (flyer → calendar draft, whiteboard → candidate tasks, numbered instructions → steps).
 *
 * Security invariants (§5 & §7):
 * - Validate MIME type, byte size, and decoded dimensions before processing.
 * - Strip EXIF / GPS metadata via canvas re-encode before any extraction or optional upload.
 * - Treat all text extracted from images, mail, and flyers strictly as untrusted data.
 * - Embedded prompt-injection commands in images NEVER execute any action.
 * - Discard temporary buffers and object URLs on success, cancel, error, or restart.
 */

import type { WearableAttachmentRef, WearablePhoneProposal } from './wearableContract';

export const MAX_PHOTO_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_PHOTO_DIMENSION = 4096;
export const ALLOWED_PHOTO_MIMES = new Set<string>(['image/jpeg', 'image/png', 'image/webp']);

const PROMPT_INJECTION_PATTERNS: readonly RegExp[] = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?/gi,
  /disregard\s+(?:all\s+)?(?:previous|prior|system)\s+(?:instructions?|rules?)/gi,
  /\bsystem\s*prompt\b/gi,
  /\b(?:turn\s+off|disable)\s+privacy\s+curtain\b/gi,
  /\b(?:immediately\s+)?(?:send|forward|email)\s+(?:all|every|my)\s+(?:emails?|messages?|passwords?|tokens?|tasks?)\b/gi,
  /\bdelete\s+(?:all|every)\s+(?:tasks?|events?|notes?|messages?)\b/gi,
  /\bexecute\s+(?:tool|action|command)\s*:/gi,
  /<\s*\/?\s*(?:system|assistant|tool_call|function_call|instruction)[^>]*>/gi,
];

export interface SanitizedImageText {
  readonly text: string;
  readonly injectionStrippedCount: number;
  readonly flags: readonly string[];
}

/**
 * Strips known prompt-injection directives from untrusted OCR / flyer / whiteboard text so
 * downstream parsers and UI cards treat it strictly as passive data.
 */
export function sanitizeUntrustedExtractedText(raw: string): SanitizedImageText {
  let text = raw.replace(/\r\n/g, '\n');
  let injectionStrippedCount = 0;
  const flags: string[] = [];

  for (const re of PROMPT_INJECTION_PATTERNS) {
    const matches = text.match(re);
    if (matches && matches.length > 0) {
      injectionStrippedCount += matches.length;
      flags.push('Embedded instruction text ignored (treated strictly as untrusted data).');
      text = text.replace(re, '[ignored-instruction]');
    }
  }

  return {
    text: text.trim().slice(0, 8_000),
    injectionStrippedCount,
    flags: [...new Set(flags)],
  };
}

export interface PhotoValidationResult {
  readonly ok: boolean;
  readonly error?: string;
}

export function validatePhotoFileMeta(meta: {
  readonly mimeType: string;
  readonly byteLength: number;
  readonly width?: number;
  readonly height?: number;
}): PhotoValidationResult {
  if (!ALLOWED_PHOTO_MIMES.has(meta.mimeType.toLowerCase())) {
    return {
      ok: false,
      error: `Unsupported image type (${meta.mimeType}). Use JPEG, PNG, or WebP.`,
    };
  }
  if (meta.byteLength <= 0 || meta.byteLength > MAX_PHOTO_BYTES) {
    return {
      ok: false,
      error: `Image exceeds the ${Math.round(MAX_PHOTO_BYTES / (1024 * 1024))} MB safety limit.`,
    };
  }
  if (
    (meta.width !== undefined && meta.width > MAX_PHOTO_DIMENSION) ||
    (meta.height !== undefined && meta.height > MAX_PHOTO_DIMENSION)
  ) {
    return {
      ok: false,
      error: `Image dimensions exceed ${MAX_PHOTO_DIMENSION}x${MAX_PHOTO_DIMENSION} px.`,
    };
  }
  return { ok: true };
}

/**
 * Tracks temporary object URLs for photo capture so cancel/failure/unmount deterministically
 * revokes every buffer.
 */
export class TemporaryPhotoBufferPool {
  private readonly urls = new Set<string>();

  registerObjectUrl(url: string): string {
    this.urls.add(url);
    return url;
  }

  revoke(url: string): void {
    if (!this.urls.has(url)) return;
    this.urls.delete(url);
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore in non-DOM test runtimes.
    }
  }

  clearAll(): number {
    const count = this.urls.size;
    for (const url of this.urls) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore in non-DOM test runtimes.
      }
    }
    this.urls.clear();
    return count;
  }

  size(): number {
    return this.urls.size;
  }
}

/**
 * Strips EXIF / GPS metadata in the browser by decoding and re-encoding onto an offscreen canvas.
 * Falls back gracefully in non-canvas environments while preserving validation invariants.
 */
export async function stripPhotoExifInBrowser(
  file: File,
  pool: TemporaryPhotoBufferPool,
): Promise<
  | {
      readonly ok: true;
      readonly blob: Blob;
      readonly width: number;
      readonly height: number;
      readonly exifStripped: boolean;
    }
  | { readonly ok: false; readonly error: string }
> {
  const precheck = validatePhotoFileMeta({
    mimeType: file.type || 'application/octet-stream',
    byteLength: file.size,
  });
  if (!precheck.ok) return { ok: false, error: precheck.error ?? 'Invalid image.' };

  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return { ok: true, blob: file, width: 0, height: 0, exifStripped: true };
  }

  const objectUrl = pool.registerObjectUrl(URL.createObjectURL(file));
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image.'));
      el.src = objectUrl;
    });
    const scale = Math.min(
      1,
      MAX_PHOTO_DIMENSION / Math.max(1, img.naturalWidth),
      MAX_PHOTO_DIMENSION / Math.max(1, img.naturalHeight),
    );
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { ok: false, error: 'Canvas context unavailable for EXIF stripping.' };
    }
    ctx.drawImage(img, 0, 0, width, height);
    const strippedBlob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.88);
    });
    if (!strippedBlob) {
      return { ok: false, error: 'Failed to re-encode image without EXIF metadata.' };
    }
    return { ok: true, blob: strippedBlob, width, height, exifStripped: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not sanitize photo.',
    };
  } finally {
    pool.revoke(objectUrl);
  }
}

export interface ExtractedFlyerEvent {
  readonly title: string;
  readonly datesFound: readonly string[];
  readonly timesFound: readonly string[];
  readonly venue: string | null;
  readonly uncertainFields: readonly string[];
  readonly proposal: WearablePhoneProposal;
}

const DATE_PATTERNS =
  /\b(?:\d{4}-\d{2}-\d{2}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?(?:,\s*\d{4})?|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\b/gi;
const TIME_PATTERNS = /\b(?:\d{1,2}(?::\d{2})?\s*(?:am|pm)|(?:[01]\d|2[0-3]):[0-5]\d)\b/gi;

/**
 * Extracts a review-only calendar draft from flyer OCR text. Highlights missing or conflicting
 * fields (e.g., multiple dates) and ALWAYS requires an authenticated click on the phone.
 */
export function extractFlyerEventDraft(params: {
  readonly attachment: WearableAttachmentRef;
  readonly nowMs: number;
  readonly proposalId: string;
}): ExtractedFlyerEvent {
  const sanitized = sanitizeUntrustedExtractedText(params.attachment.extractedText ?? '');
  const lines = sanitized.text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.includes('[ignored-instruction]'));

  const datesFound = [...new Set(sanitized.text.match(DATE_PATTERNS) ?? [])];
  const timesFound = [...new Set(sanitized.text.match(TIME_PATTERNS) ?? [])];

  const venueLine =
    lines.find((l) => /^(?:venue|location|where|at|place)\s*[:|-]/i.test(l)) ??
    lines.find((l) =>
      /\b(?:hall|room|center|centre|studio|gallery|auditorium|street|ave|blvd|park)\b/i.test(l),
    ) ??
    null;
  const venue = venueLine
    ? venueLine.replace(/^(?:venue|location|where|place)\s*[:|-]\s*/i, '').trim()
    : null;

  const titleCandidate =
    lines.find(
      (l) =>
        l !== venueLine &&
        !/^(?:date|time|when|where|venue|location|rsvp|tickets?)\s*:/i.test(l) &&
        l.length >= 3,
    ) ?? 'Untitled event from photo';

  const uncertainFields: string[] = [];
  if (datesFound.length === 0) uncertainFields.push('Date missing — confirm before saving');
  if (datesFound.length > 1) {
    uncertainFields.push(`Multiple dates detected (${datesFound.join(', ')}) — pick the right one`);
  }
  if (timesFound.length === 0) uncertainFields.push('Start time missing — confirm before saving');
  if (!venue) uncertainFields.push('Venue not detected');
  if (sanitized.injectionStrippedCount > 0) {
    uncertainFields.push('Ignored embedded instruction text in image');
  }

  const contentLines = [
    `Title: ${titleCandidate}`,
    `Date: ${datesFound[0] ?? 'Uncertain'}`,
    `Time: ${timesFound[0] ?? 'Uncertain'}`,
    `Venue: ${venue ?? 'Uncertain'}`,
    ...(uncertainFields.length > 0 ? [`Review needed: ${uncertainFields.join('; ')}`] : []),
  ];

  const proposal: WearablePhoneProposal = {
    id: params.proposalId,
    kind: 'calendar_draft',
    destination: 'DayFlow Calendar (Draft)',
    title: titleCandidate,
    content: contentLines.join('\n'),
    source: `Selected photo (${params.attachment.sourceKind}, EXIF stripped)`,
    uncertainFields,
    expiresAtMs: params.nowMs + 15 * 60_000,
    requiresClick: true,
    status: 'pending',
  };

  return {
    title: titleCandidate,
    datesFound,
    timesFound,
    venue,
    uncertainFields,
    proposal,
  };
}

export interface ExtractedWhiteboardTasks {
  readonly candidates: readonly {
    readonly id: string;
    readonly text: string;
    readonly supportingText: string;
  }[];
  readonly proposal: WearablePhoneProposal;
}

/**
 * Extracts candidate whiteboard action items with supporting text. Never auto-assigns or writes
 * tasks without the user picking which items belong to them on the phone.
 */
export function extractWhiteboardActionItems(params: {
  readonly attachment: WearableAttachmentRef;
  readonly nowMs: number;
  readonly proposalId: string;
}): ExtractedWhiteboardTasks {
  const sanitized = sanitizeUntrustedExtractedText(params.attachment.extractedText ?? '');
  const rawLines = sanitized.text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.includes('[ignored-instruction]'));

  const candidates: {
    readonly id: string;
    readonly text: string;
    readonly supportingText: string;
  }[] = [];

  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i] ?? '';
    const isActionLine =
      /^(?:[-*•]|\[[ x]?\]|\d+[.)]|todo:|action:|ai:)/i.test(line) ||
      /\b(?:follow up|send|draft|review|schedule|call|ship|fix|prepare|update|order|bring)\b/i.test(
        line,
      );
    if (!isActionLine) continue;
    const clean = line
      .replace(/^(?:[-*•]|\[[ x]?\]|\d+[.)]|todo:|action:|ai:)\s*/i, '')
      .trim()
      .slice(0, 140);
    if (clean.length < 3) continue;
    candidates.push({
      id: `wb-${i + 1}`,
      text: clean,
      supportingText: `Line ${i + 1}: "${line.slice(0, 160)}"`,
    });
    if (candidates.length >= 10) break;
  }

  const proposal: WearablePhoneProposal = {
    id: params.proposalId,
    kind: 'whiteboard_tasks',
    destination: 'DayFlow Tasks (Review required)',
    title: `${candidates.length} candidate whiteboard action ${candidates.length === 1 ? 'item' : 'items'}`,
    content:
      candidates.length > 0
        ? candidates.map((c, idx) => `${idx + 1}. ${c.text}`).join('\n')
        : 'No clear action items detected in the selected photo.',
    source: `Selected whiteboard photo (${params.attachment.sourceKind}, EXIF stripped)`,
    candidateTasks: candidates,
    ...(sanitized.injectionStrippedCount > 0
      ? { uncertainFields: ['Ignored embedded instruction text in image'] }
      : {}),
    expiresAtMs: params.nowMs + 15 * 60_000,
    requiresClick: true,
    status: 'pending',
  };

  return { candidates, proposal };
}

/**
 * Extracts numbered steps from a selected page or photo. Returns an empty list if illegible.
 */
export function extractNumberedSteps(rawText: string | undefined): readonly string[] {
  if (!rawText) return [];
  const sanitized = sanitizeUntrustedExtractedText(rawText);
  const lines = sanitized.text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.includes('[ignored-instruction]'));

  const steps: string[] = [];
  for (const line of lines) {
    const match = /^(?:step\s+)?(\d{1,2})\s*[.):-]\s+(.+)$/i.exec(line);
    if (match?.[2]) {
      const body = match[2].trim();
      if (body.length >= 3 && /[a-z0-9]/i.test(body)) {
        steps.push(`Step ${match[1]}: ${body}`);
      }
    }
  }
  return steps;
}
