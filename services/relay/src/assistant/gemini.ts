import { z } from 'zod';
import type { AiProviderConfig } from '../config.js';
import { followsSpokenStyle, lowEffort } from './gemini-models.js';
import {
  contextContainsHubData,
  GLANCE_FACT_CATEGORIES,
  isModelActionForbidden,
} from './policy.js';
import {
  calendarWritePayloadSchema,
  type ExternalWriteDraft,
  sendEmailPayloadSchema,
  triageEmailPayloadSchema,
} from './proposals.js';

export type AssistantFetch = typeof fetch;

export const GEMINI_VOICES = [
  { id: 'Kore', label: 'Kore · Firm & clear (FRIDAY)', style: 'crisp' },
  { id: 'Aoede', label: 'Aoede · Warm & conversational', style: 'warm' },
  { id: 'Zephyr', label: 'Zephyr · Bright & upbeat', style: 'warm' },
  { id: 'Puck', label: 'Puck · Lively & expressive', style: 'warm' },
  { id: 'Charon', label: 'Charon · Calm & informative', style: 'detailed' },
  { id: 'Fenrir', label: 'Fenrir · Deep & grounded', style: 'crisp' },
  { id: 'Leda', label: 'Leda · Friendly & youthful', style: 'warm' },
  { id: 'Orus', label: 'Orus · Confident & executive', style: 'detailed' },
] as const;

export const GEMINI_VOICE_IDS = new Set<string>(GEMINI_VOICES.map((v) => v.id));

export const GLANCE_ACTION_TYPES = [
  // Orbit & DayFlow controls
  'open_orbit',
  'explore_current',
  'go_home',
  'next_orbit',
  'prev_orbit',
  'open_site',
  'pin_site',
  'switch_scenario',
  'set_appearance',
  'set_preset',
  'toggle_ticker',
  'refresh',
  'open_brief',
  'open_tune',
  'open_interests',
  'open_satellites',
  'open_scenarios',
  'open_saved',
  'open_markets',
  'open_search',
  'open_city_picker',
  'open_alerts',
  'open_new_watch',
  'create_watch',
  'open_board',
  'open_account',
  'save_current',
  'mute_orbit',
  'set_city',
  'set_voice',
  // Personal assistant productivity tools
  'set_timer',
  'cancel_timer',
  'add_note',
  'run_routine',
  'create_routine',
  'summarize_story',
  'add_task',
  'complete_task',
  'delete_task',
  'add_agenda_event',
  'delete_agenda_event',
  'save_fact',
  'forget_fact',
  'add_waiting_on',
  'resolve_waiting_on',
  'delete_waiting_on',
  'create_draft',
  'sync_google_calendar',
  'check_gmail_inbox',
] as const;

export const actionSchema = z.object({
  type: z.enum(GLANCE_ACTION_TYPES),
  target: z.string().trim().max(1200).optional(),
});

export type GlanceAction = z.infer<typeof actionSchema>;

export interface AssistantCitation {
  readonly title: string;
  readonly url: string;
  readonly domain: string;
}

export interface AssistantDraft {
  readonly kind: 'email' | 'message' | 'note';
  readonly subject: string;
  readonly body: string;
}

export interface AssistantAttachment {
  readonly mimeType: string;
  readonly data: string; // base64
  readonly name?: string | undefined;
}

export interface GeminiChatInput {
  readonly ai: AiProviderConfig;
  readonly system: string;
  readonly history: ReadonlyArray<{ role: 'user' | 'assistant'; text: string }>;
  readonly message: string;
  readonly attachments?: ReadonlyArray<AssistantAttachment>;
  readonly mode: 'fast' | 'deep';
  readonly webSearch: 'auto' | 'on' | 'off';
  readonly hasHubContext?: boolean;
  readonly privacyCurtain?: boolean;
  readonly persona: 'crisp' | 'warm' | 'detailed';
  readonly fetchFn: AssistantFetch;
  readonly onDelta?: (text: string) => void;
}

export interface GeminiChatResult {
  readonly reply: string;
  readonly spoken: string;
  readonly actions: readonly GlanceAction[];
  readonly externalProposals: readonly ExternalWriteDraft[];
  readonly citations: readonly AssistantCitation[];
  readonly searchQueries: readonly string[];
  readonly drafts: readonly AssistantDraft[];
  readonly followUps: readonly string[];
  readonly model: string;
  readonly grounded: boolean;
}

/**
 * Gemini native function declarations shared by chat streaming and Gemini Live voice sessions.
 * Live voice defaults to read-only UI navigation + timers (`readOnly: true`) until explicit
 * voice-safe confirmation flows are added in a later phase.
 */
export function buildGeminiFunctionDeclarations(opts?: { readonly readOnly?: boolean }) {
  if (opts?.readOnly) {
    return [
      {
        name: 'control_dayflow',
        description:
          'Execute a safe, read-only DayFlow view or timer command during live voice calls.',
        parameters: {
          type: 'OBJECT',
          properties: {
            type: {
              type: 'STRING',
              description:
                'Allowlisted live voice action name: open_orbit, explore_current, go_home, next_orbit, prev_orbit, switch_scenario, set_appearance, set_preset, toggle_ticker, refresh, open_brief, open_markets, open_search, set_timer, cancel_timer.',
            },
            target: {
              type: 'STRING',
              description:
                'Optional target argument. For set_timer: "10m tea" or "at 3:30 PM call Alex".',
            },
          },
          required: ['type'],
        },
      },
    ];
  }
  return [
    {
      name: 'control_dayflow',
      description:
        'Execute a DayFlow board, Orbit, theme, scenario, watch, timer, or routine command. Never attempt to disable Privacy Curtain.',
      parameters: {
        type: 'OBJECT',
        properties: {
          type: {
            type: 'STRING',
            description:
              'Allowlisted action name: open_orbit, explore_current, go_home, next_orbit, prev_orbit, open_site, pin_site, switch_scenario, set_appearance, set_preset, toggle_ticker, refresh, open_brief, open_tune, open_interests, open_satellites, open_scenarios, open_saved, open_markets, open_search, open_city_picker, open_alerts, open_new_watch, create_watch, open_board, open_account, save_current, mute_orbit, set_timer, cancel_timer, add_note, run_routine, create_routine, set_city, set_voice, sync_google_calendar, check_gmail_inbox.',
          },
          target: {
            type: 'STRING',
            description:
              'Optional target argument. For create_watch: "Name | Kind | Mode". For create_routine: "Name | step1, step2". For set_timer: "10m tea" or "at 3:30 PM call Alex".',
          },
        },
        required: ['type'],
      },
    },
    {
      name: 'manage_task',
      description:
        'Add, complete, or delete a structured task/to-do item in the user’s Glance task list.',
      parameters: {
        type: 'OBJECT',
        properties: {
          operation: {
            type: 'STRING',
            enum: ['add', 'complete', 'delete'],
          },
          title: {
            type: 'STRING',
            description: 'Short clear task title.',
          },
          due: {
            type: 'STRING',
            description: 'Optional due date/time, e.g. "2026-12-22 15:00" or "tomorrow 9am".',
          },
          priority: {
            type: 'STRING',
            enum: ['low', 'normal', 'high'],
          },
          tag: {
            type: 'STRING',
            description: 'Optional category tag (e.g. Work, Personal, Health, Errands).',
          },
          recurrence: {
            type: 'STRING',
            enum: ['none', 'daily', 'weekdays', 'weekly'],
          },
        },
        required: ['operation', 'title'],
      },
    },
    {
      name: 'manage_waiting_on',
      description:
        'Track, resolve, or remove a commitment someone else owes the user (Waiting-On list).',
      parameters: {
        type: 'OBJECT',
        properties: {
          operation: {
            type: 'STRING',
            enum: ['add', 'resolve', 'delete'],
          },
          person: {
            type: 'STRING',
            description: 'Name of the person or team owed from.',
          },
          item: {
            type: 'STRING',
            description: 'Short description of what is awaited.',
          },
          due: {
            type: 'STRING',
            description: 'Optional expected follow-up date/time.',
          },
        },
        required: ['operation', 'person', 'item'],
      },
    },
    {
      name: 'manage_agenda',
      description:
        'Schedule or remove an event or focus time-block on the user’s local DayFlow agenda.',
      parameters: {
        type: 'OBJECT',
        properties: {
          operation: {
            type: 'STRING',
            enum: ['add', 'delete'],
          },
          title: {
            type: 'STRING',
            description: 'Event or time-block title.',
          },
          start: {
            type: 'STRING',
            description: 'Start date/time in ISO-8601 or "YYYY-MM-DD HH:MM" local format.',
          },
          durationMinutes: {
            type: 'INTEGER',
            description: 'Duration in minutes (default 60).',
          },
          location: {
            type: 'STRING',
            description: 'Optional location or meeting link.',
          },
        },
        required: ['operation', 'title'],
      },
    },
    {
      name: 'manage_memory_fact',
      description:
        'Propose saving or forgetting a durable personal fact, VIP, Standing Rule, or preference for long-term recall (user confirms before saving).',
      parameters: {
        type: 'OBJECT',
        properties: {
          operation: {
            type: 'STRING',
            enum: ['save', 'forget'],
          },
          category: {
            type: 'STRING',
            enum: [...GLANCE_FACT_CATEGORIES],
            description:
              'Chief-of-Staff bucket: VIP, Standing Rule, Project, Preferences, People, Travel, Work, Health, or General.',
          },
          fact: {
            type: 'STRING',
            description: 'Concise factual statement to remember or forget.',
          },
        },
        required: ['operation', 'fact'],
      },
    },
    {
      name: 'create_draft',
      description:
        'Create a formatted, ready-to-copy draft card for an email, message, or structured note.',
      parameters: {
        type: 'OBJECT',
        properties: {
          kind: {
            type: 'STRING',
            enum: ['email', 'message', 'note'],
          },
          subject: {
            type: 'STRING',
            description: 'Email subject line or draft title.',
          },
          body: {
            type: 'STRING',
            description: 'Complete draft text ready to copy and send.',
          },
        },
        required: ['kind', 'subject', 'body'],
      },
    },
    {
      name: 'compose_email',
      description:
        'Prepare an Approve & Send email proposal card for Gmail, Outlook, or IMAP. This NEVER sends automatically; it returns awaiting_user_approval so the user can edit and approve.',
      parameters: {
        type: 'OBJECT',
        properties: {
          to: {
            type: 'STRING',
            description: 'Recipient email address.',
          },
          cc: {
            type: 'STRING',
            description: 'Optional CC email address.',
          },
          subject: {
            type: 'STRING',
            description: 'Email subject line.',
          },
          body: {
            type: 'STRING',
            description: 'Plain text email body.',
          },
          provider: {
            type: 'STRING',
            enum: ['google', 'microsoft', 'imap'],
            description: 'Connected mail provider to send from.',
          },
          replyToId: {
            type: 'STRING',
            description: 'Optional message ID being replied to.',
          },
          threadId: {
            type: 'STRING',
            description: 'Optional Gmail thread ID.',
          },
        },
        required: ['to', 'subject', 'body', 'provider'],
      },
    },
    {
      name: 'triage_email',
      description:
        'Prepare a confirmation card to archive, mark read/unread, star, or trash a connected email. Never fires without user approval.',
      parameters: {
        type: 'OBJECT',
        properties: {
          operation: {
            type: 'STRING',
            enum: ['archive', 'markRead', 'markUnread', 'star', 'unstar', 'trash'],
          },
          provider: {
            type: 'STRING',
            enum: ['google', 'microsoft', 'imap'],
          },
          messageId: {
            type: 'STRING',
            description: 'Target email message ID.',
          },
          subject: {
            type: 'STRING',
            description: 'Email subject for the confirmation preview.',
          },
        },
        required: ['operation', 'provider', 'messageId', 'subject'],
      },
    },
    {
      name: 'manage_calendar',
      description:
        'Prepare an Approve & Book calendar proposal for Google Calendar or Outlook (never auto-executes), or manage a local agenda item.',
      parameters: {
        type: 'OBJECT',
        properties: {
          operation: {
            type: 'STRING',
            enum: ['add', 'update', 'delete'],
          },
          title: {
            type: 'STRING',
            description: 'Event title.',
          },
          start: {
            type: 'STRING',
            description: 'ISO-8601 start date/time with timezone offset.',
          },
          durationMinutes: {
            type: 'INTEGER',
            description: 'Duration in minutes (default 60).',
          },
          location: {
            type: 'STRING',
            description: 'Optional location or meeting link.',
          },
          provider: {
            type: 'STRING',
            enum: ['google', 'microsoft', 'local'],
          },
          attendees: {
            type: 'ARRAY',
            items: { type: 'STRING' },
            description:
              'Optional attendee email addresses (sending invites requires confirmation).',
          },
          eventId: {
            type: 'STRING',
            description: 'Required for update or delete on external calendars.',
          },
        },
        required: ['operation', 'title', 'provider'],
      },
    },
  ];
}

function mapFunctionCallToActions(
  name: string,
  args: Record<string, unknown>,
  draftsOut: AssistantDraft[],
  externalProposalsOut: ExternalWriteDraft[],
): GlanceAction[] {
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  if (name === 'control_dayflow') {
    const actionType = str(args['type']);
    if (isModelActionForbidden(actionType)) return [];
    const parsed = actionSchema.safeParse({
      type: actionType,
      target: str(args['target']) || undefined,
    });
    return parsed.success ? [parsed.data] : [];
  }
  if (name === 'manage_waiting_on') {
    const op = str(args['operation']).toLowerCase();
    const person = str(args['person']);
    const item = str(args['item']);
    const due = str(args['due']);
    if (!person || !item) return [];
    const target = [person, item, due].filter(Boolean).join(' | ');
    if (op === 'resolve') return [{ type: 'resolve_waiting_on', target }];
    if (op === 'delete') return [{ type: 'delete_waiting_on', target }];
    return [{ type: 'add_waiting_on', target }];
  }
  if (name === 'manage_task') {
    const op = str(args['operation']).toLowerCase();
    const title = str(args['title']);
    if (!title) return [];
    if (op === 'complete') return [{ type: 'complete_task', target: title }];
    if (op === 'delete') return [{ type: 'delete_task', target: title }];
    const due = str(args['due']);
    const prio = str(args['priority']) || 'normal';
    const tag = str(args['tag']);
    const rec = str(args['recurrence']) || 'none';
    return [{ type: 'add_task', target: [title, due, prio, tag, rec].join(' | ') }];
  }
  if (name === 'manage_agenda') {
    const op = str(args['operation']).toLowerCase();
    const title = str(args['title']);
    if (!title) return [];
    if (op === 'delete') return [{ type: 'delete_agenda_event', target: title }];
    const start = str(args['start']);
    const dur = Number(args['durationMinutes']) || 60;
    const loc = str(args['location']);
    return [{ type: 'add_agenda_event', target: [title, start, String(dur), loc].join(' | ') }];
  }
  if (name === 'manage_memory_fact') {
    const op = str(args['operation']).toLowerCase();
    const fact = str(args['fact']);
    if (!fact) return [];
    if (op === 'forget') return [{ type: 'forget_fact', target: fact }];
    const cat = str(args['category']) || 'General';
    return [{ type: 'save_fact', target: `${cat} | ${fact}` }];
  }
  if (name === 'create_draft') {
    const rawKind = str(args['kind']).toLowerCase();
    const kind: 'email' | 'message' | 'note' =
      rawKind === 'email' || rawKind === 'message' ? rawKind : 'note';
    const subject = str(args['subject']) || 'Draft';
    const body = str(args['body']);
    if (body) {
      draftsOut.push({ kind, subject, body: body.slice(0, 2400) });
      return [{ type: 'create_draft', target: `${kind} | ${subject} | ${body.slice(0, 900)}` }];
    }
    return [];
  }
  if (name === 'compose_email') {
    const rawProv = str(args['provider']).toLowerCase();
    const provider: 'google' | 'microsoft' | 'imap' =
      rawProv === 'microsoft' ? 'microsoft' : rawProv === 'imap' ? 'imap' : 'google';
    const parsed = sendEmailPayloadSchema.safeParse({
      to: str(args['to']),
      cc: str(args['cc']) || undefined,
      subject: str(args['subject']),
      text: str(args['body']),
      threadId: str(args['threadId']) || undefined,
      inReplyTo: str(args['replyToId']) || undefined,
    });
    if (parsed.success) {
      externalProposalsOut.push({ kind: 'send_email', provider, payload: parsed.data });
      draftsOut.push({
        kind: 'email',
        subject: parsed.data.subject,
        body: parsed.data.text.slice(0, 2400),
      });
    }
    return [];
  }
  if (name === 'triage_email') {
    const rawProv = str(args['provider']).toLowerCase();
    const provider: 'google' | 'microsoft' | 'imap' =
      rawProv === 'microsoft' ? 'microsoft' : rawProv === 'imap' ? 'imap' : 'google';
    const rawOp = str(args['operation']);
    const normalizedOp =
      rawOp === 'mark_read' ? 'markRead' : rawOp === 'mark_unread' ? 'markUnread' : rawOp;
    const parsed = triageEmailPayloadSchema.safeParse({
      operation: normalizedOp,
      messageId: str(args['messageId']),
      subject: str(args['subject']) || '(No subject)',
    });
    if (parsed.success) {
      externalProposalsOut.push({ kind: 'triage_email', provider, payload: parsed.data });
    }
    return [];
  }
  if (name === 'manage_calendar') {
    const rawProv = str(args['provider']).toLowerCase();
    const op = str(args['operation']).toLowerCase();
    const title = str(args['title']);
    if (!title) return [];
    if (rawProv === 'local' || !rawProv) {
      if (op === 'delete') return [{ type: 'delete_agenda_event', target: title }];
      const start = str(args['start']);
      const dur = Number(args['durationMinutes']) || 60;
      const loc = str(args['location']);
      return [{ type: 'add_agenda_event', target: [title, start, String(dur), loc].join(' | ') }];
    }
    const provider: 'google' | 'microsoft' = rawProv === 'microsoft' ? 'microsoft' : 'google';
    const attendees = Array.isArray(args['attendees'])
      ? args['attendees'].filter((a): a is string => typeof a === 'string' && a.trim().length > 0)
      : undefined;
    const parsed = calendarWritePayloadSchema.safeParse({
      operation: op === 'update' || op === 'delete' ? op : 'add',
      summary: title,
      start: str(args['start']) || undefined,
      durationMinutes: Number(args['durationMinutes']) || 60,
      location: str(args['location']) || undefined,
      attendees,
      eventId: str(args['eventId']) || undefined,
    });
    if (parsed.success) {
      externalProposalsOut.push({ kind: 'calendar_write', provider, payload: parsed.data });
    }
    return [];
  }
  return [];
}

/**
 * Strip Markdown formatting for crisp, natural TTS phrasing.
 */
export function markdownToSpoken(md: string, maxChars = 650): string {
  const plain = md
    .replace(/```[\s\S]*?```/g, ' I included a code snippet in the chat. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/[*_~>]+/g, '')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length <= maxChars) return plain;
  const cut = plain.slice(0, maxChars);
  const lastSentence = cut.lastIndexOf('. ');
  return lastSentence > 120 ? cut.slice(0, lastSentence + 1) : `${cut.trim()}…`;
}

/**
 * Extract optional `<followups>["a","b"]</followups>` tag from the end of a model response
 * so the UI can show dynamic contextual follow-up chips without leaking tags into chat.
 */
export function extractFollowUps(raw: string): { text: string; followUps: string[] } {
  const match = raw.match(/<followups>\s*(\[[\s\S]*?\])\s*<\/followups>\s*$/i);
  if (!match?.[1]) return { text: raw.trim(), followUps: [] };
  const cleaned = raw.slice(0, match.index).trim();
  try {
    const parsed = JSON.parse(match[1]) as unknown;
    if (Array.isArray(parsed)) {
      const followUps = parsed
        .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        .map((x) => x.trim().slice(0, 64))
        .slice(0, 4);
      return { text: cleaned, followUps };
    }
  } catch {}
  return { text: cleaned, followUps: [] };
}

export function shouldUseSearchGrounding(
  message: string,
  webSearch: 'auto' | 'on' | 'off',
  searchEnabledInConfig: boolean,
  opts?: { readonly hasHubContext?: boolean; readonly privacyCurtain?: boolean },
): boolean {
  if (!searchEnabledInConfig || webSearch === 'off' || opts?.privacyCurtain) return false;
  if (webSearch === 'on') return true;
  // Security guardrail: never auto-trigger external web search when untrusted/private Hub context
  // is attached, so injected instructions cannot exfiltrate private mail/calendar text in queries.
  if (opts?.hasHubContext) return false;
  const q = message.toLowerCase();
  // Purely local board / assistant mutations should use function calling instead of search.
  if (
    /^(switch to|open |pin |set timer|cancel timer|remind me|add task|complete task|delete task|schedule |block |remember |forget |note |run routine|create routine|dark mode|light mode|focus mode|privacy|ticker|mute |refresh|\/)/.test(
      q,
    )
  ) {
    return false;
  }
  return /\b(search|look up|latest|current|today'?s|who won|price of|news about|compare|research|fact[- ]?check|verify|release date|how much does|stock price|weather in|score of|what happened|explain recent|2025|2026|2027)\b/i.test(
    q,
  );
}

function extractCitations(
  groundingMetadata:
    | {
        webSearchQueries?: unknown;
        groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
      }
    | undefined,
  citationsOut: AssistantCitation[],
  queriesOut: string[],
): void {
  if (!groundingMetadata) return;
  if (Array.isArray(groundingMetadata.webSearchQueries)) {
    for (const q of groundingMetadata.webSearchQueries) {
      if (typeof q === 'string' && q.trim() && !queriesOut.includes(q.trim())) {
        queriesOut.push(q.trim().slice(0, 120));
      }
    }
  }
  const seen = new Set(citationsOut.map((c) => c.url));
  for (const chunk of groundingMetadata.groundingChunks ?? []) {
    const uri = chunk.web?.uri;
    if (!uri || !/^https?:\/\//i.test(uri) || seen.has(uri)) continue;
    seen.add(uri);
    let domain = '';
    try {
      domain = new URL(uri).hostname.replace(/^www\./, '');
    } catch {
      domain = 'web';
    }
    citationsOut.push({
      title: (chunk.web?.title || domain).trim().slice(0, 100),
      url: uri,
      domain,
    });
    if (citationsOut.length >= 6) break;
  }
}

function buildGeminiContents(
  history: ReadonlyArray<{ role: 'user' | 'assistant'; text: string }>,
  message: string,
  attachments: ReadonlyArray<AssistantAttachment> | undefined,
) {
  const contents: Array<{
    role: 'user' | 'model';
    parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>;
  }> = history.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.text }],
  }));

  const userParts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> =
    [];
  for (const att of (attachments ?? []).slice(0, 4)) {
    userParts.push({
      inlineData: {
        mimeType: att.mimeType,
        data: att.data,
      },
    });
  }
  userParts.push({ text: message });
  contents.push({ role: 'user', parts: userParts });
  return contents;
}

function summarizeActionFallback(
  actions: readonly GlanceAction[],
  drafts: readonly AssistantDraft[],
  externalProposals: readonly ExternalWriteDraft[],
): string {
  if (externalProposals.length > 0) {
    return 'Prepared an approval card for your review (status: awaiting_user_approval — nothing has been sent or modified yet).';
  }
  if (drafts.length > 0) {
    return `Prepared your ${drafts[0]?.kind ?? 'draft'}: "${drafts[0]?.subject ?? 'Draft'}".`;
  }
  if (actions.length === 0) return 'Done.';
  const labels = actions.map((a) => {
    const pretty = a.type.replaceAll('_', ' ');
    return a.target ? `${pretty} (${a.target.split('|')[0]?.trim()})` : pretty;
  });
  return `Done — executed ${labels.join(', ')}.`;
}

/**
 * True token-by-token Gemini streaming with native function calling, Google Search grounding,
 * multimodal attachments, and Fast (Flash) vs Deep (Pro) routing.
 */
export async function streamGeminiChat(input: GeminiChatInput): Promise<GeminiChatResult> {
  const {
    ai,
    system,
    history,
    message,
    attachments,
    mode,
    webSearch,
    hasHubContext,
    privacyCurtain,
    fetchFn,
    onDelta,
  } = input;
  if (!ai.apiKey || !ai.baseUrl || !ai.model) {
    throw new Error('Gemini provider not configured');
  }

  const chosenModel = mode === 'deep' && ai.proModel ? ai.proModel : ai.model;
  const effectiveHasHub = Boolean(hasHubContext || contextContainsHubData(system));
  const useSearch = shouldUseSearchGrounding(message, webSearch, ai.searchGrounding, {
    hasHubContext: effectiveHasHub,
    privacyCurtain: Boolean(privacyCurtain),
  });

  const geminiSystem = `${system}

Response format for Gemini:
- Write directly in clean, natural Markdown (do NOT wrap your answer in JSON).
- Use the provided tools whenever the user asks to control DayFlow, manage tasks/agenda/memory facts, create watches/timers/routines, or generate a copyable draft.
- When you execute a tool, also include a brief friendly confirmation in plain prose.
- Keep responses well-structured and scannable (headings, concise bullets, bold highlights when helpful).
- At the very end of your response, you MAY append a single line: <followups>["Short suggestion 1","Short suggestion 2"]</followups> with 2–3 helpful next prompts.`;

  const tools = useSearch
    ? [{ google_search: {} }]
    : [{ functionDeclarations: buildGeminiFunctionDeclarations() }];

  const generationConfig: Record<string, unknown> = {
    // Thinking counts too, so there has to be room for it beside the answer.
    maxOutputTokens: mode === 'deep' ? 8000 : 4000,
    temperature: mode === 'deep' ? 0.45 : 0.65,
    ...lowEffort(chosenModel),
  };

  const payload = {
    systemInstruction: { parts: [{ text: geminiSystem }] },
    contents: buildGeminiContents(history, message, attachments),
    tools,
    generationConfig,
  };

  const url = `${ai.baseUrl}/v1beta/models/${encodeURIComponent(chosenModel)}:streamGenerateContent?alt=sse`;
  const res = await fetchFn(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': ai.apiKey,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(mode === 'deep' ? 45_000 : 30_000),
  });

  if (!res.ok) {
    throw new Error(`Gemini returned ${res.status}`);
  }

  const actions: GlanceAction[] = [];
  const externalProposals: ExternalWriteDraft[] = [];
  const citations: AssistantCitation[] = [];
  const searchQueries: string[] = [];
  const drafts: AssistantDraft[] = [];
  let rawText = '';
  let emittedLength = 0;

  const processCandidateObj = (obj: {
    candidates?: Array<{
      content?: {
        parts?: Array<{
          text?: string;
          thought?: boolean;
          functionCall?: { name?: string; args?: Record<string, unknown> };
        }>;
      };
      groundingMetadata?: {
        webSearchQueries?: unknown;
        groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
      };
    }>;
  }) => {
    const candidate = obj.candidates?.[0];
    if (!candidate) return;
    extractCitations(candidate.groundingMetadata, citations, searchQueries);
    for (const part of candidate.content?.parts ?? []) {
      if (part.thought) continue;
      if (typeof part.text === 'string' && part.text.length > 0) {
        rawText += part.text;
        // Hold back trailing `<followups>` tag prefix so raw tags never flash in the chat UI.
        const tagIdx = rawText.toLowerCase().indexOf('<followups');
        const safeEnd =
          tagIdx >= 0
            ? tagIdx
            : rawText.endsWith('<') || /<[a-z]{0,9}$/i.test(rawText)
              ? rawText.lastIndexOf('<')
              : rawText.length;
        if (safeEnd > emittedLength) {
          onDelta?.(rawText.slice(emittedLength, safeEnd));
          emittedLength = safeEnd;
        }
      }
      if (part.functionCall?.name) {
        const mapped = mapFunctionCallToActions(
          part.functionCall.name,
          part.functionCall.args ?? {},
          drafts,
          externalProposals,
        );
        for (const a of mapped) {
          if (actions.length < 10) actions.push(a);
        }
      }
    }
  };

  const contentType = res.headers.get('content-type') ?? '';
  if (contentType.includes('text/event-stream') && res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buf += decoder.decode(chunk.value, { stream: true });
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const jsonStr = line.slice(5).trim();
        if (!jsonStr || jsonStr === '[DONE]') continue;
        try {
          processCandidateObj(JSON.parse(jsonStr));
        } catch {}
      }
    }
    if (buf.startsWith('data:')) {
      const jsonStr = buf.slice(5).trim();
      if (jsonStr && jsonStr !== '[DONE]') {
        try {
          processCandidateObj(JSON.parse(jsonStr));
        } catch {}
      }
    }
  } else {
    // Graceful fallback if upstream/test mock returned plain JSON array or object.
    const bodyText = await res.text();
    try {
      const parsed = JSON.parse(bodyText);
      if (Array.isArray(parsed)) {
        for (const item of parsed) processCandidateObj(item);
      } else {
        processCandidateObj(parsed);
      }
    } catch {}
  }

  const { text: cleanedText, followUps } = extractFollowUps(rawText);
  // Flush any remaining clean text not yet streamed via onDelta.
  if (cleanedText.length > emittedLength) {
    onDelta?.(cleanedText.slice(emittedLength));
  }

  const reply = (cleanedText || summarizeActionFallback(actions, drafts, externalProposals)).slice(
    0,
    6000,
  );
  const spoken = markdownToSpoken(reply);

  return {
    reply,
    spoken,
    actions,
    externalProposals,
    citations,
    searchQueries,
    drafts,
    followUps,
    model: chosenModel,
    grounded: citations.length > 0 || searchQueries.length > 0,
  };
}

/**
 * Wraps raw signed 16-bit little-endian mono PCM audio into a standard RIFF WAV container.
 */
export function pcm16ToWav(pcm: Buffer, sampleRate = 24000, numChannels = 1): Buffer {
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.byteLength, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.byteLength, 40);
  return Buffer.concat([header, pcm]);
}

/**
 * Gemini Native HD Text-to-Speech (supports 24kHz PCM -> WAV conversion transparently).
 */
export async function synthesizeGeminiSpeech(input: {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly model: string;
  readonly text: string;
  readonly voice: string;
  readonly persona?: 'crisp' | 'warm' | 'detailed' | undefined;
  readonly fetchFn: AssistantFetch;
}): Promise<{ audio: Buffer; contentType: string }> {
  const voiceName = GEMINI_VOICE_IDS.has(input.voice) ? input.voice : 'Kore';
  const styleCue =
    input.persona === 'crisp'
      ? 'Read aloud in a crisp, intelligent, brisk personal-assistant cadence: '
      : input.persona === 'detailed'
        ? 'Read aloud in a calm, articulate, well-paced voice: '
        : 'Read aloud in a warm, natural, friendly voice: ';

  const url = `${input.baseUrl}/v1beta/models/${encodeURIComponent(input.model)}:generateContent`;
  const res = await input.fetchFn(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': input.apiKey,
    },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: followsSpokenStyle(input.model) ? `${styleCue}${input.text}` : input.text },
          ],
        },
      ],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName,
            },
          },
        },
      },
    }),
    signal: AbortSignal.timeout(25_000),
  });
  if (!res.ok) {
    throw new Error(`Gemini TTS returned ${res.status}`);
  }
  const data = (await res.json()) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{
          inlineData?: { mimeType?: string; data?: string };
        }>;
      };
    }>;
  };
  const inline = data.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
  if (!inline?.data) {
    throw new Error('Gemini TTS response contained no audio data');
  }
  const rawAudio = Buffer.from(inline.data, 'base64');
  const mime = (inline.mimeType || 'audio/L16;codec=pcm;rate=24000').toLowerCase();
  if (mime.includes('l16') || mime.includes('pcm')) {
    const rateMatch = mime.match(/rate=(\d+)/);
    const rate = rateMatch ? Number(rateMatch[1]) || 24000 : 24000;
    return { audio: pcm16ToWav(rawAudio, rate, 1), contentType: 'audio/wav' };
  }
  return { audio: rawAudio, contentType: inline.mimeType || 'audio/wav' };
}

/**
 * Gemini Multimodal Audio Transcription (STT fallback for any browser).
 */
export async function transcribeGeminiAudio(input: {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly model: string;
  readonly audioBase64: string;
  readonly mimeType: string;
  readonly lang?: string | undefined;
  readonly fetchFn: AssistantFetch;
}): Promise<string> {
  const langHint =
    input.lang && input.lang !== 'auto' ? ` The speaker is likely using ${input.lang}.` : '';
  const url = `${input.baseUrl}/v1beta/models/${encodeURIComponent(input.model)}:generateContent`;
  const res = await input.fetchFn(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': input.apiKey,
    },
    body: JSON.stringify({
      contents: [
        {
          role: 'user',
          parts: [
            { inlineData: { mimeType: input.mimeType, data: input.audioBase64 } },
            {
              text: `Transcribe the spoken audio accurately with proper punctuation.${langHint} Return ONLY the verbatim transcript text and nothing else. If there is no speech, return an empty string.`,
            },
          ],
        },
      ],
      generationConfig: { maxOutputTokens: 2000, temperature: 0, ...lowEffort(input.model) },
    }),
    signal: AbortSignal.timeout(25_000),
  });
  if (!res.ok) {
    throw new Error(`Gemini STT returned ${res.status}`);
  }
  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  return (data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '').trim();
}

/**
 * Mint a single-use short-lived ephemeral token for Gemini Live API direct browser WebSocket.
 */
export async function mintGeminiLiveToken(input: {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly liveModel: string;
  readonly voice: string;
  readonly systemInstruction: string;
  readonly fetchFn: AssistantFetch;
}): Promise<{
  readonly token: string;
  readonly wsUrl: string;
  readonly model: string;
  readonly voice: string;
  readonly expiresAt: string;
  readonly tools: ReturnType<typeof buildGeminiFunctionDeclarations>;
}> {
  const now = Date.now();
  const expireTime = new Date(now + 20 * 60_000).toISOString();
  const newSessionExpireTime = new Date(now + 90_000).toISOString();
  const voiceName = GEMINI_VOICE_IDS.has(input.voice) ? input.voice : 'Kore';

  const url = `${input.baseUrl}/v1alpha/auth_tokens`;
  const res = await input.fetchFn(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': input.apiKey,
    },
    body: JSON.stringify({
      uses: 1,
      expireTime,
      newSessionExpireTime,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    throw new Error(`Gemini Live auth_tokens returned ${res.status}`);
  }
  const data = (await res.json()) as { name?: string };
  if (!data.name) {
    throw new Error('Gemini Live auth_tokens response missing token name');
  }

  const wsHost = input.baseUrl.replace(/^https?:\/\//i, '');
  const wsProto = input.baseUrl.startsWith('http://') ? 'ws' : 'wss';
  const wsUrl = `${wsProto}://${wsHost}/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained?access_token=${encodeURIComponent(data.name)}`;

  return {
    token: data.name,
    wsUrl,
    model: input.liveModel.startsWith('models/') ? input.liveModel : `models/${input.liveModel}`,
    voice: voiceName,
    expiresAt: expireTime,
    tools: buildGeminiFunctionDeclarations({ readOnly: true }),
  };
}
