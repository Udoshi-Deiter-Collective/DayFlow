import type { LiveWeatherSnapshot } from '../api/newsApi';
import { formatWeatherTemp } from '../api/newsApi';
import type { RankedWatchEntry } from '../state/boardModel';
import type { SatelliteLink } from '../state/satellitesStore';
import { parseTimerTarget } from './glanceActions';
import type { GlanceActionPayload } from './glanceApi';
import {
  formatSupportedAppsMarkdown,
  type GlanceAppEntry,
  type GlanceAppLaunchMode,
  matchGlanceApp,
} from './glanceApps';
import type { GlanceHubSnapshot } from './glanceHubEngine';
import { formatShortDateTime } from './glanceIcs';
import { summarizePatterns } from './glancePatterns';
import type {
  GlanceAppChoice,
  GlanceDraft,
  GlancePersistedStore,
  GlanceRoutine,
  GlanceTask,
} from './glanceStore';
import { makeGlanceId } from './glanceStore';
import type { GlanceHubSurfaceContext } from './glanceSurfaceContext';

export const GLANCE_SLASH_COMMANDS = [
  { cmd: '/brief', desc: 'Chief-of-Staff briefing across Hub, tasks & watches' },
  { cmd: '/prep', desc: '60-second Meeting Prep Dossier for your next meeting' },
  { cmd: '/live', desc: 'Start Gemini Live real-time voice conversation' },
  { cmd: '/deep ', desc: 'Ask Gemini Pro (deep reasoning mode)' },
  { cmd: '/search ', desc: 'Live web-grounded answer' },
  { cmd: '/inbox', desc: 'Triage live unread Gmail & Outlook email headers' },
  { cmd: '/next', desc: 'Show up-next meeting, Join link & 14-day schedule' },
  { cmd: '/due', desc: 'List upcoming Canvas LMS & Google Classroom deadlines' },
  { cmd: '/prs', desc: 'Inspect GitHub PR review requests & notifications' },
  { cmd: '/task ', desc: 'Add task (e.g. /task Renew passport tomorrow high)' },
  { cmd: '/tasks', desc: 'Open Tasks & Reminders' },
  { cmd: '/wait ', desc: 'Track a Waiting-On item (e.g. /wait Alex | Q3 deck)' },
  { cmd: '/schedule ', desc: 'Schedule agenda event (e.g. /schedule Deep work 2pm)' },
  { cmd: '/agenda', desc: 'Open Daily Agenda & Calendar' },
  { cmd: '/remember ', desc: 'Save a long-term personal fact' },
  { cmd: '/facts', desc: 'View your saved memory facts' },
  { cmd: '/draft ', desc: 'Draft an email or message' },
  { cmd: '/weather', desc: 'Current local weather & forecast' },
  { cmd: '/markets', desc: 'Latest live market snapshot' },
  { cmd: '/anomalies', desc: 'Check anything unusual right now' },
  { cmd: '/summarize', desc: 'Summarize focused story' },
  { cmd: '/work', desc: 'Switch to Work scenario' },
  { cmd: '/personal', desc: 'Switch to Personal scenario' },
  { cmd: '/school', desc: 'Switch to School scenario' },
  { cmd: '/all', desc: 'Show ALL scenarios' },
  { cmd: '/timer ', desc: 'Start timer (e.g. /timer 10m tea or /timer at 3pm standup)' },
  { cmd: '/note ', desc: 'Save a note (also writes to Hub Notebook when in Hub)' },
  {
    cmd: '/notebook ',
    desc: 'Create a Hub Notebook page (e.g. /notebook Q4 Plan | Key milestones)',
  },
  { cmd: '/notes', desc: 'Open notes, tasks & routines' },
  { cmd: '/routine ', desc: 'Run a routine (e.g. /routine workday)' },
  { cmd: '/watch ', desc: 'Create a watch from text' },
  { cmd: '/app ', desc: 'Launch desktop or web app (e.g. /app Word, /app VS Code)' },
  { cmd: '/apps', desc: 'List supported desktop & web apps' },
  { cmd: '/open ', desc: 'Open an orbit, desktop app, or website' },
  { cmd: '/focus', desc: 'Apply Focus tuning preset' },
  { cmd: '/privacy', desc: 'Toggle Privacy Curtain (P)' },
  { cmd: '/ticker', desc: 'Toggle top ticker' },
  { cmd: '/dark', desc: 'Switch to dark mode' },
  { cmd: '/light', desc: 'Switch to light mode' },
  { cmd: '/patterns', desc: 'View your usage patterns' },
  { cmd: '/new', desc: 'Start a fresh chat thread' },
  { cmd: '/export', desc: 'Download current chat as Markdown' },
  { cmd: '/help', desc: 'List Glance capabilities & commands' },
] as const;

export interface LocalBrainContext {
  readonly store: GlancePersistedStore;
  readonly tasks: readonly GlanceTask[];
  readonly ownerName: string;
  readonly localeName: string;
  readonly weather: LiveWeatherSnapshot;
  readonly entries: readonly RankedWatchEntry[];
  readonly focusedEntry: RankedWatchEntry | null;
  readonly satellites: readonly SatelliteLink[];
  readonly anomalies: readonly string[];
  readonly hubSnapshot: GlanceHubSnapshot | null;
  readonly hubSurface?: GlanceHubSurfaceContext | null;
  readonly privacyCurtain: boolean;
  readonly relayEnabled: boolean;
  readonly liveVoiceReady: boolean;
  readonly googleConnected: boolean;
  readonly nowMs?: number;
}

export interface LocalBrainResult {
  readonly reply: string;
  readonly spoken: string;
  readonly actions: readonly GlanceActionPayload[];
  readonly drafts?: readonly GlanceDraft[];
  readonly appChoice?: GlanceAppChoice;
  readonly createdRoutine?: GlanceRoutine;
  readonly switchView?: {
    readonly view: 'chat' | 'tools' | 'memory' | 'threads';
    readonly toolsTab?: 'overview' | 'tasks' | 'agenda';
  };
  readonly specialCommand?: 'new_thread' | 'export_thread' | 'start_live' | 'brief' | 'markets';
  readonly matched: boolean;
}

export function greetingWord(nowMs = Date.now()): string {
  const h = new Date(nowMs).getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

export function firstName(raw: string): string {
  return raw.trim().split(/\s+/)[0] ?? '';
}

function tone(
  persona: GlancePersistedStore['prefs']['persona'],
  crisp: string,
  warm: string,
  detailed?: string,
): string {
  if (persona === 'crisp') return crisp;
  if (persona === 'detailed' && detailed) return detailed;
  return warm;
}

export function matchOrbitEntry(
  query: string,
  entries: readonly RankedWatchEntry[],
): RankedWatchEntry | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  return (
    entries.find((e) => e.watch.id.toLowerCase() === q) ??
    entries.find((e) => e.watch.name.toLowerCase() === q) ??
    entries.find((e) => e.watch.name.toLowerCase().includes(q)) ??
    entries.find((e) => e.watch.kind.toLowerCase().includes(q)) ??
    null
  );
}

export function matchSatelliteLink(
  query: string,
  satellites: readonly SatelliteLink[],
): SatelliteLink | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  return (
    satellites.find((s) => s.name.toLowerCase() === q) ??
    satellites.find((s) => s.name.toLowerCase().includes(q)) ??
    satellites.find((s) => s.url.toLowerCase().includes(q)) ??
    null
  );
}

export function normalizeSlashInput(raw: string): string {
  const t = raw.trim();
  if (!t.startsWith('/')) return t;
  const parts = t.split(/\s+/);
  const low = (parts[0] ?? '').toLowerCase();
  const arg = parts.slice(1).join(' ').trim();
  const map: Record<string, string> = {
    '/brief': 'brief me',
    '/weather': 'weather',
    '/markets': 'markets',
    '/anomalies': 'what is unusual',
    '/summarize': 'summarize this story',
    '/work': 'switch to work',
    '/personal': 'switch to personal',
    '/school': 'switch to school',
    '/all': 'switch to all',
    '/focus': 'focus mode',
    '/privacy': 'toggle privacy',
    '/ticker': 'toggle ticker',
    '/dark': 'dark mode',
    '/light': 'light mode',
    '/patterns': 'my patterns',
    '/help': 'help',
    '/notes': 'my notes',
    '/tasks': 'my tasks',
    '/agenda': 'my agenda',
    '/facts': 'my facts',
    '/gmail': 'check gmail',
    '/live': 'start live voice',
    '/new': 'new thread',
    '/export': 'export chat',
    '/apps': 'list apps',
  };
  const mapped = map[low];
  if (mapped) return mapped;
  if (low === '/timer' && arg) return `set timer for ${arg}`;
  if (low === '/note' && arg) return `note ${arg}`;
  if (low === '/task' && arg) return `add task ${arg}`;
  if (low === '/wait' && arg) return `waiting on ${arg}`;
  if (low === '/schedule' && arg) return `schedule ${arg}`;
  if (low === '/remember' && arg) return `remember that ${arg}`;
  if (low === '/draft' && arg) return `draft ${arg}`;
  if (low === '/routine' && arg) return `run routine ${arg}`;
  if (low === '/watch' && arg) return `watch for ${arg}`;
  if (low === '/app' && arg) return `open app ${arg}`;
  if (low === '/open' && arg) return `open ${arg}`;
  if (low === '/search' && arg) return arg;
  if (low === '/deep' && arg) return arg;
  return t.slice(1);
}

function formatCountdownShort(ms: number): string {
  const rem = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(rem / 3600);
  const m = Math.floor((rem % 3600) / 60);
  const s = rem % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function composeLocalBriefing(ctx: LocalBrainContext): string {
  const now = ctx.nowMs ?? Date.now();
  const name = firstName(ctx.ownerName);
  const persona = ctx.store.prefs.persona;
  const openTasks = ctx.tasks.filter((t) => !t.done);
  const highTasks = openTasks.filter((t) => t.priority === 'high');
  const openWait = ctx.store.waitingOn.filter((w) => w.status === 'open');
  const openNotes = ctx.store.notes.filter((n) => !n.done);
  const pat = summarizePatterns(ctx.store.patterns, {}, now);

  const parts: string[] = [`**${greetingWord(now)}${name ? `, ${name}` : ''}.**`];
  if (ctx.weather.temp !== null) {
    parts.push(
      `**Weather (${ctx.localeName}):** ${formatWeatherTemp(ctx.weather)}, ${ctx.weather.condition}.`,
    );
  }
  if (!ctx.privacyCurtain && ctx.anomalies.length > 0) {
    parts.push(`**Heads up:** ${ctx.anomalies[0]}`);
  }
  if (!ctx.privacyCurtain && ctx.hubSnapshot && ctx.hubSnapshot.events.length > 0) {
    parts.push(
      `**Schedule:** ${ctx.hubSnapshot.events
        .slice(0, 3)
        .map((e) => `${formatShortDateTime(e.start, now)} — ${e.title}`)
        .join('; ')}.`,
    );
  } else if (!ctx.privacyCurtain && ctx.store.agenda.length > 0) {
    parts.push(
      `**Agenda:** ${ctx.store.agenda
        .slice(0, 3)
        .map((e) => `${e.when} — ${e.title}`)
        .join('; ')}.`,
    );
  }
  if (!ctx.privacyCurtain && openTasks.length > 0) {
    parts.push(
      `**Tasks:** ${openTasks.length} open${
        highTasks.length > 0
          ? ` (${highTasks.length} high priority: ${highTasks
              .slice(0, 2)
              .map((t) => t.text)
              .join(', ')})`
          : ''
      }.`,
    );
  }
  if (!ctx.privacyCurtain && openWait.length > 0) {
    parts.push(
      `**Waiting on:** ${openWait
        .slice(0, 2)
        .map((w) => `${w.person} (${w.item})`)
        .join('; ')}.`,
    );
  }
  if (!ctx.privacyCurtain && ctx.hubSnapshot && ctx.hubSnapshot.unreadMailCount > 0) {
    parts.push(`**Inbox:** ${ctx.hubSnapshot.unreadMailCount} unread message(s).`);
  }

  const limit = persona === 'detailed' ? 4 : persona === 'crisp' ? 1 : 2;
  const stories = ctx.entries
    .filter((e) => e.watch.id !== 'weather' && e.leadStory)
    .filter((e) => !ctx.privacyCurtain || e.watch.kind !== 'Fintech')
    .slice(0, limit);
  if (stories.length > 0) {
    parts.push(
      `**Top on orbit:** ${stories
        .map((e) => `${e.watch.name} — "${e.leadStory!.headline}"`)
        .join('; ')}.`,
    );
  }
  if (!ctx.privacyCurtain && openNotes.length > 0) {
    parts.push(`You also have ${openNotes.length} open quick note(s).`);
  }
  if (pat.nudge && !ctx.privacyCurtain && persona !== 'crisp') {
    parts.push(pat.nudge);
  }
  return parts.join('\n\n');
}

function resolveAppLaunchResult(
  app: GlanceAppEntry,
  explicitMode: GlanceAppLaunchMode | null,
  savedPrefs: Readonly<Record<string, GlanceAppLaunchMode>>,
): LocalBrainResult {
  const hasDesktop = Boolean(app.desktopUri);
  const hasWeb = Boolean(app.webUrl);

  if (explicitMode) {
    const mode: GlanceAppLaunchMode =
      explicitMode === 'desktop' && hasDesktop
        ? 'desktop'
        : explicitMode === 'web' && hasWeb
          ? 'web'
          : hasDesktop
            ? 'desktop'
            : 'web';
    return {
      reply:
        mode === 'desktop'
          ? `Launching **${app.name}** on Desktop.${hasWeb ? ' Use the Web button below if it isn’t installed.' : ''}`
          : `Opening **${app.name}** on the Web in a new tab.`,
      spoken: `Opening ${app.name}.`,
      actions: [{ type: 'open_app', target: `${app.id}|${mode}` }],
      matched: true,
    };
  }

  const saved = savedPrefs[app.id];
  if (saved && ((saved === 'desktop' && hasDesktop) || (saved === 'web' && hasWeb))) {
    return {
      reply:
        saved === 'desktop'
          ? `Launching **${app.name}** (Desktop — your saved preference).`
          : `Opening **${app.name}** (Web — your saved preference).`,
      spoken: `Opening ${app.name} on ${saved}.`,
      actions: [{ type: 'open_app', target: `${app.id}|${saved}` }],
      matched: true,
    };
  }

  if (hasDesktop && hasWeb && app.desktopUri && app.webUrl) {
    return {
      reply: `Would you like to open **${app.name}** on **Desktop** or on the **Web**? I'll remember your choice for next time.`,
      spoken: `Should I open ${app.name} on desktop or on the web? I'll remember your preference.`,
      actions: [],
      appChoice: {
        appId: app.id,
        appName: app.name,
        desktopUri: app.desktopUri,
        webUrl: app.webUrl,
      },
      matched: true,
    };
  }

  const singleMode: GlanceAppLaunchMode = hasDesktop ? 'desktop' : 'web';
  return {
    reply:
      singleMode === 'desktop'
        ? `Launching **${app.name}** via your OS protocol handler.`
        : `Opening **${app.name}** on the Web in a new tab.`,
    spoken: `Opening ${app.name}.`,
    actions: [{ type: 'open_app', target: `${app.id}|${singleMode}` }],
    matched: true,
  };
}

/**
 * Persona-aware local conversational engine modeled on Alpha's `localBrain`.
 * Handles natural English and slash commands instantaneously offline and when Relay LLM is unconfigured.
 */
export function runGlanceLocalBrain(rawInput: string, ctx: LocalBrainContext): LocalBrainResult {
  const now = ctx.nowMs ?? Date.now();
  const strippedWake = rawInput.trim().replace(/^hey\s+glance[\s,:-]+/i, '');
  const text = normalizeSlashInput(strippedWake || rawInput);
  const q = text.toLowerCase();
  const name = firstName(ctx.ownerName);
  const persona = ctx.store.prefs.persona;
  const privacy = ctx.privacyCurtain;

  // Thread utilities
  if (/^(new thread|new chat|start new chat)\b/.test(q)) {
    return {
      reply: 'Started a fresh conversation thread.',
      spoken: 'New chat ready.',
      actions: [],
      specialCommand: 'new_thread',
      matched: true,
    };
  }
  if (/^(export chat|export thread|download chat)\b/.test(q)) {
    return {
      reply: 'Downloaded this conversation thread as Markdown.',
      spoken: 'Exported chat.',
      actions: [],
      specialCommand: 'export_thread',
      matched: true,
    };
  }
  if (/^(start live voice|live voice|voice call|call glance)\b/.test(q)) {
    return {
      reply: ctx.liveVoiceReady
        ? 'Starting Gemini Live voice call…'
        : 'Connect Gemini in **Memory & Settings** (or Admin → Integrations) to launch real-time Gemini Live voice.',
      spoken: '',
      actions: [],
      specialCommand: 'start_live',
      matched: true,
    };
  }

  // Voice mute/unmute & volume control
  if (/^(be quiet|shut up|mute voice|stop talking|quiet|silence)\b/.test(q)) {
    return {
      reply: tone(persona, 'Muted.', 'Voice replies muted. I will stay quiet and answer in text.'),
      spoken: '',
      actions: [{ type: 'set_voice', target: 'off' }],
      matched: true,
    };
  }
  if (/^(unmute voice|speak up|turn on voice|enable voice)\b/.test(q)) {
    return {
      reply: 'Voice replies are back on.',
      spoken: 'Voice replies are back on.',
      actions: [{ type: 'set_voice', target: 'on' }],
      matched: true,
    };
  }
  const volSetMatch =
    /^(?:(?:hey\s+glance[\s,-]*)?(?:set\s+)?(?:glance\s+)?volume(?:\s+to)?\s+(\d{1,3})\s*%?|volume\s+(max|full|half|low|mute|off))$/i.exec(
      text,
    );
  if (volSetMatch) {
    let pct: number;
    if (volSetMatch[1]) {
      pct = Math.max(0, Math.min(100, Math.round(Number(volSetMatch[1]))));
    } else {
      const kw = (volSetMatch[2] ?? '').toLowerCase();
      pct = kw === 'max' || kw === 'full' ? 100 : kw === 'half' ? 50 : kw === 'low' ? 25 : 0;
    }
    return {
      reply: `Glance volume set to **${pct}%**.`,
      spoken: pct > 0 ? `Volume set to ${pct} percent.` : '',
      actions: [{ type: 'set_volume', target: String(pct / 100) }],
      matched: true,
    };
  }
  if (
    /^(?:hey\s+glance[\s,-]*)?(?:turn\s+(?:the\s+|your\s+)?)?(?:volume\s+up|louder|increase\s+volume|raise\s+volume)\b/i.test(
      text,
    )
  ) {
    const nextPct = Math.min(100, Math.round((ctx.store.prefs.volume + 0.2) * 100));
    return {
      reply: `Turned Glance volume up to **${nextPct}%**.`,
      spoken: `Volume ${nextPct} percent.`,
      actions: [{ type: 'set_volume', target: '+0.2' }],
      matched: true,
    };
  }
  if (
    /^(?:hey\s+glance[\s,-]*)?(?:turn\s+(?:the\s+|your\s+)?)?(?:volume\s+down|softer|quieter|decrease\s+volume|lower\s+volume)\b/i.test(
      text,
    )
  ) {
    const nextPct = Math.max(0, Math.round((ctx.store.prefs.volume - 0.2) * 100));
    return {
      reply: `Turned Glance volume down to **${nextPct}%**.`,
      spoken: nextPct > 0 ? `Volume ${nextPct} percent.` : '',
      actions: [{ type: 'set_volume', target: '-0.2' }],
      matched: true,
    };
  }

  // Waiting On
  const waitMatch = /^(?:waiting\s+on|wait\s+on)[:\s]+(.+)$/i.exec(text);
  if (waitMatch?.[1]) {
    const body = waitMatch[1].trim();
    const pipe = body.split('|').map((s) => s.trim());
    let person = pipe[0] ?? 'Contact';
    let item = pipe.slice(1).join(' | ');
    if (pipe.length === 1) {
      const forMatch = /^([^:]+?)\s+(?:for|about|on|:)\s+(.+)$/i.exec(body);
      if (forMatch?.[1] && forMatch[2]) {
        person = forMatch[1].trim();
        item = forMatch[2].trim();
      } else {
        person = 'Contact';
        item = body;
      }
    }
    return {
      reply: `Tracking Waiting-On: **${person}** — ${item}.`,
      spoken: `Tracking waiting on ${person}.`,
      actions: [{ type: 'add_waiting_on', target: `${person} | ${item}` }],
      matched: true,
    };
  }

  // Long-term fact memory
  const factMatch = /^(?:remember\s+that|save\s+fact|fact)[:\s]+(.+)$/i.exec(text);
  if (factMatch?.[1]) {
    const body = factMatch[1].trim();
    const cat = /\b(vip|boss|ceo|chair|client)\b/i.test(body)
      ? 'VIP'
      : /\b(rule|always|never|no meetings)\b/i.test(body)
        ? 'Standing Rule'
        : /\b(allergy|vegetarian|diet|doctor|med|workout|sleep)\b/i.test(body)
          ? 'Health'
          : /\b(flights?|passports?|hotels?|seats?|trips?|travel)\b/i.test(body)
            ? 'Travel'
            : /\b(birthday|wife|husband|partner|mom|dad|friend|kids)\b/i.test(body)
              ? 'People'
              : /\b(prefer|like|hate|favorite)\b/i.test(body)
                ? 'Preferences'
                : 'General';
    return {
      reply: `Saved to your long-term memory (**${cat}**): _${body}_.`,
      spoken: 'Got it, I will remember that.',
      actions: [{ type: 'save_fact', target: `${cat} | ${body}` }],
      matched: true,
    };
  }
  if (/^(my facts|show facts|what do you remember|memory facts)\b/.test(q)) {
    const list = ctx.store.facts
      .slice(0, 8)
      .map((f) => `- **${f.category}:** ${f.text}`)
      .join('\n');
    return {
      reply: ctx.store.facts.length
        ? `Here's what I remember:\n${list}`
        : 'No personal facts saved yet. Try `"remember that I prefer window seats"`.',
      spoken: ctx.store.facts.length
        ? `I have ${ctx.store.facts.length} saved facts.`
        : 'No personal facts saved yet.',
      actions: [],
      switchView: { view: 'memory' },
      matched: true,
    };
  }
  const forgetMatch = /^forget(?:\s+fact)?[:\s]+(.+)$/i.exec(text);
  if (forgetMatch?.[1]) {
    const needle = forgetMatch[1].trim();
    return {
      reply: `Removing "${needle}" from your memory facts.`,
      spoken: 'Forgot that fact.',
      actions: [{ type: 'forget_fact', target: needle }],
      matched: true,
    };
  }

  // Tasks & To-Dos
  const addTaskMatch = /^(?:add\s+task|new\s+task|todo|task)[:\s]+(.+)$/i.exec(text);
  if (addTaskMatch?.[1]) {
    const body = addTaskMatch[1].trim();
    const prio = /\b(high|urgent|asap|important)\b/i.test(body)
      ? 'high'
      : /\b(low|later|someday)\b/i.test(body)
        ? 'low'
        : 'normal';
    const rec = /\b(every day|daily)\b/i.test(body)
      ? 'daily'
      : /\b(weekdays|every weekday)\b/i.test(body)
        ? 'weekdays'
        : /\b(weekly|every week)\b/i.test(body)
          ? 'weekly'
          : 'none';
    const dueMatch =
      /\b(tomorrow(?:\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?)?|today(?:\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?)?|in\s+\d+\s*(?:hours?|hrs?|mins?|minutes?|days?)|(?:mon|tue|wed|thu|fri|sat|sun)\w*(?:\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?)?|\d{4}-\d{2}-\d{2}(?:\s+\d{2}:\d{2})?)/i.exec(
        body,
      );
    const due = dueMatch?.[1] ?? '';
    const cleanTitle =
      body
        .replace(/\b(high priority|low priority|high|urgent|low|daily|weekly|weekdays)\b/gi, '')
        .replace(dueMatch ? dueMatch[0] : '', '')
        .replace(/\s+(by|on|at|due)\s*$/i, '')
        .replace(/\s+/g, ' ')
        .trim() || body;
    return {
      reply: `Added task: **${cleanTitle}**${due ? ` (due ${due})` : ''}${prio !== 'normal' ? ` · ${prio} priority` : ''}.`,
      spoken: `Added task ${cleanTitle}.`,
      actions: [{ type: 'add_task', target: `${cleanTitle} | ${due} | ${prio} | | ${rec}` }],
      matched: true,
    };
  }
  const completeTaskMatch = /^(?:complete|finish|check off|done)\s+task[:\s]+(.+)$/i.exec(text);
  if (completeTaskMatch?.[1]) {
    const target = completeTaskMatch[1].trim();
    return {
      reply: `Marked task matching **${target}** complete.`,
      spoken: 'Task updated.',
      actions: [{ type: 'complete_task', target }],
      matched: true,
    };
  }
  if (/^(my tasks|show tasks|list tasks|tasks|to-?do list)\b/.test(q)) {
    const openTasks = ctx.tasks.filter((t) => !t.done);
    const reply = privacy
      ? 'Tasks are hidden while **Privacy Curtain** (`P`) is active.'
      : openTasks.length
        ? `You have **${openTasks.length} open task(s)**:\n${openTasks
            .slice(0, 6)
            .map(
              (t) =>
                `- [${t.priority}] ${t.text}${t.dueAt ? ` (${formatShortDateTime(t.dueAt, now)})` : ''}`,
            )
            .join('\n')}`
        : 'No open tasks right now. Try `/task Review slides tomorrow high`.';
    return {
      reply,
      spoken: privacy
        ? 'Tasks are hidden by Privacy Curtain.'
        : openTasks.length
          ? `You have ${openTasks.length} open tasks.`
          : 'No open tasks.',
      actions: [],
      switchView: { view: 'tools', toolsTab: 'tasks' },
      matched: true,
    };
  }

  // Agenda & Calendar
  const schedMatch = /^(?:schedule|block(?:\s+time)?|calendar\s+add)[:\s]+(.+)$/i.exec(text);
  if (schedMatch?.[1]) {
    const body = schedMatch[1].trim();
    const timeMatch =
      /\b((?:today|tomorrow|mon|tue|wed|thu|fri|sat|sun)\w*\s+(?:at\s+)?\d{1,2}(?::\d{2})?\s*(?:am|pm)?|\d{1,2}(?::\d{2})?\s*(?:am|pm)|in\s+\d+\s*(?:hours?|hrs?|mins?|minutes?)|\d{4}-\d{2}-\d{2}(?:\s+\d{2}:\d{2})?)/i.exec(
        body,
      );
    const startHint = timeMatch?.[1] ? timeMatch[1].replace(/\bat\s+/i, '') : 'in 1 hour';
    const title =
      body
        .replace(timeMatch ? timeMatch[0] : '', '')
        .replace(/\b(for|at|on)\s*$/i, '')
        .replace(/\s+/g, ' ')
        .trim() || 'Focus block';
    return {
      reply: `Scheduled **${title}** (${startHint}).`,
      spoken: `Scheduled ${title}.`,
      actions: [{ type: 'add_agenda_event', target: `${title} | ${startHint} | 60 | ` }],
      matched: true,
    };
  }
  if (
    /^(my agenda|show agenda|my calendar|what'?s my day|schedule today|agenda|calendar)\b/.test(q)
  ) {
    const reply = privacy
      ? 'Your agenda is hidden while **Privacy Curtain** (`P`) is active.'
      : ctx.store.agenda.length > 0
        ? `**Upcoming Agenda:**\n${ctx.store.agenda
            .slice(0, 6)
            .map((e) => `- **${e.when}** — ${e.title}${e.location ? ` (${e.location})` : ''}`)
            .join('\n')}`
        : 'Your local agenda is clear. Try `/schedule Deep work 2pm`, import an `.ics` file in **Tools → Agenda**, or run `/next` for connected calendars.';
    return {
      reply,
      spoken:
        privacy || ctx.store.agenda.length === 0
          ? 'Your agenda is ready to view.'
          : `You have ${ctx.store.agenda.length} scheduled items.`,
      actions: [],
      switchView: { view: 'tools', toolsTab: 'agenda' },
      matched: true,
    };
  }

  // Gmail check
  if (/^(check gmail|my gmail|unread emails|check inbox|inbox)\b/.test(q)) {
    if (privacy) {
      return {
        reply: 'Privacy Curtain is active, so email metadata stays hidden.',
        spoken: 'Privacy Curtain is active.',
        actions: [],
        matched: true,
      };
    }
    if (!ctx.googleConnected) {
      return {
        reply:
          'Gmail is not connected yet. Open **Memory & Settings → Google Workspace** to link your Google account, or run `/inbox` after connecting.',
        spoken: 'Gmail is not connected yet.',
        actions: [],
        switchView: { view: 'memory' },
        matched: true,
      };
    }
    return {
      reply: 'Checking your live inbox…',
      spoken: 'Checking your inbox.',
      actions: [{ type: 'check_gmail_inbox' }],
      matched: true,
    };
  }

  // Offline Draft helper
  const draftMatch = /^draft\s+(?:an?\s+)?(email|message|note)?\s*(?:about|to|for)?\s*(.+)$/i.exec(
    text,
  );
  if (draftMatch?.[2]) {
    const rawKind = (draftMatch[1] ?? 'email').toLowerCase();
    const kind: GlanceDraft['kind'] =
      rawKind === 'message' || rawKind === 'note' ? rawKind : 'email';
    const topic = draftMatch[2].trim();
    const draft: GlanceDraft = {
      kind,
      subject: topic.slice(0, 80),
      body: `Hi,\n\nQuick note regarding ${topic}.\n\nBest,\n${name || 'Me'}`,
    };
    return {
      reply: `Prepared a starting ${draft.kind} draft for **${draft.subject}**.${ctx.relayEnabled ? '' : ' Connect Gemini for tailored full-length drafting.'}`,
      spoken: `Drafted a ${draft.kind} about ${draft.subject}.`,
      actions: [],
      drafts: [draft],
      matched: true,
    };
  }

  // Create custom routine: "create routine Name: step1, step2"
  const createRoutineMatch = /^(?:create|add|new)\s+routine\s+([^:]+):\s*(.+)$/i.exec(text);
  if (createRoutineMatch?.[1] && createRoutineMatch[2]) {
    const rName = createRoutineMatch[1].trim().slice(0, 48);
    const rawSteps = createRoutineMatch[2]
      .split(/,| then /i)
      .map((s) => s.trim())
      .filter(Boolean);
    const steps = rawSteps.flatMap((s) => runGlanceLocalBrain(s, ctx).actions).slice(0, 6);
    if (steps.length > 0) {
      const createdRoutine: GlanceRoutine = {
        id: makeGlanceId('r'),
        name: rName,
        summary: rawSteps.join(' · ').slice(0, 80),
        steps,
      };
      return {
        reply: `Saved custom routine **${rName}** (${steps.length} step${steps.length === 1 ? '' : 's'}). Say \`run ${rName}\` anytime.`,
        spoken: `Saved routine ${rName}.`,
        actions: [],
        createdRoutine,
        matched: true,
      };
    }
  }

  // Run routine
  const routineMatch =
    /^(?:run|start|activate)\s+(?:routine\s+)?(.+)$/i.exec(text) ??
    (ctx.store.routines.some((r) => r.name.toLowerCase() === q) ? ([text, text] as const) : null);
  if (routineMatch?.[1]) {
    const target = routineMatch[1].trim().toLowerCase();
    const found = ctx.store.routines.find(
      (r) =>
        r.name.toLowerCase() === target ||
        r.id.toLowerCase() === target ||
        r.name.toLowerCase().includes(target),
    );
    if (found) {
      return {
        reply: tone(
          persona,
          `Running **${found.name}**.`,
          `Starting your **${found.name}** routine (${found.summary}).`,
        ),
        spoken: `Starting ${found.name}.`,
        actions: [{ type: 'run_routine', target: found.name }],
        matched: true,
      };
    }
  }

  // Natural-language watch creation
  const watchMatch =
    /^(?:create\s+(?:a\s+)?watch|add\s+(?:a\s+)?watch|watch)\s+(?:for\s+|me\s+)?(.+)$/i.exec(text);
  if (watchMatch?.[1] && !/\b(completed|list|manage)\b/i.test(watchMatch[1])) {
    const body = watchMatch[1].trim();
    const modeHint = /\b(alert|immediately|instant)\b/i.test(body)
      ? 'Alert me'
      : /\b(daily|once a day|brief)\b/i.test(body)
        ? 'Daily brief'
        : 'Board only';
    const cleanName = body
      .replace(/\s+and\s+(?:alert|notify|brief).*$/i, '')
      .replace(/\s+(?:daily|once a day|immediately)$/i, '')
      .trim();
    return {
      reply: tone(
        persona,
        `Watching **${cleanName}**.`,
        `Created a new watch for **${cleanName}** (${modeHint}). It's now live on your orbit.`,
      ),
      spoken: `Created a watch for ${cleanName}.`,
      actions: [{ type: 'create_watch', target: `${cleanName} | Custom | ${modeHint}` }],
      matched: true,
    };
  }

  // Hub surface awareness & workspace navigation
  if (
    ctx.hubSurface?.active &&
    /^(where am i|what am i looking at|what'?s on my screen|current screen|hub context)\b/.test(q)
  ) {
    const hs = ctx.hubSurface;
    if (privacy) {
      return {
        reply: `You're on **${hs.screenLabel}**. Detailed email, event, and page titles stay hidden while **Privacy Curtain** is active.`,
        spoken: `You're on ${hs.screenLabel}.`,
        actions: [],
        matched: true,
      };
    }
    const details: string[] = [`You're currently in **${hs.screenLabel}**.`];
    if (hs.selectedEmail) {
      details.push(`- **Email open:** "${hs.selectedEmail.subject}" from ${hs.selectedEmail.from}`);
    }
    if (hs.selectedEvent) {
      details.push(`- **Event selected:** "${hs.selectedEvent.title}" (${hs.selectedEvent.start})`);
    }
    if (hs.activeNotebookPage) {
      details.push(`- **Notebook page:** "${hs.activeNotebookPage.title}"`);
    }
    if (hs.counts) {
      details.push(
        `- **Workspace pulse:** ${hs.counts.openTasks} open tasks (${hs.counts.dueTasks} due today), ${hs.counts.notebookPages} notebook pages, ${hs.counts.unreadMail} unread mail, ${hs.counts.todayEvents} events today.`,
      );
    }
    return {
      reply: details.join('\n'),
      spoken: `You're in ${hs.screenLabel}.`,
      actions: [],
      matched: true,
    };
  }

  // Context-aware actions on the currently viewed email or calendar event in Hub
  if (
    ctx.hubSurface?.active &&
    !privacy &&
    /^(take notes?(?:\s+on\s+this)?|create (?:a )?note (?:for|from) this|notes? on this)\b/i.test(
      text,
    )
  ) {
    if (ctx.hubSurface.selectedEmail) {
      const em = ctx.hubSurface.selectedEmail;
      const body = `From: ${em.from}\nSource: ${em.source}${em.snippet ? `\n\n${em.snippet}` : ''}`;
      return {
        reply: `Created a Hub Notebook page for **"${em.subject}"**.`,
        spoken: `Created a note for ${em.subject}.`,
        actions: [{ type: 'create_notebook_page', target: `${em.subject} | ${body}` }],
        matched: true,
      };
    }
    if (ctx.hubSurface.selectedEvent) {
      const ev = ctx.hubSurface.selectedEvent;
      const body = [
        `When: ${ev.start}`,
        ev.location ? `Where: ${ev.location}` : '',
        ev.attendees?.length ? `Attendees: ${ev.attendees.join(', ')}` : '',
        '',
        '## Notes',
        '- ',
        '',
        '## Action Items',
        '- ',
      ]
        .filter(Boolean)
        .join('\n');
      return {
        reply: `Created a Hub Notebook page for **"${ev.title}"**.`,
        spoken: `Created meeting notes for ${ev.title}.`,
        actions: [{ type: 'create_notebook_page', target: `${ev.title} | ${body}` }],
        matched: true,
      };
    }
  }

  if (
    ctx.hubSurface?.active &&
    !privacy &&
    /^(?:create|add|make)\s+(?:a\s+)?task\s+(?:from|for)\s+(?:this|this email|this meeting|this event)\b/i.test(
      text,
    )
  ) {
    if (ctx.hubSurface.selectedEmail) {
      const title = `Follow up: ${ctx.hubSurface.selectedEmail.subject}`.slice(0, 140);
      return {
        reply: `Added task to Hub Tasks: **${title}**.`,
        spoken: `Added task ${title}.`,
        actions: [{ type: 'add_task', target: `${title} | today | normal | mail | none` }],
        matched: true,
      };
    }
    if (ctx.hubSurface.selectedEvent) {
      const title = `Prep for ${ctx.hubSurface.selectedEvent.title}`.slice(0, 140);
      return {
        reply: `Added task to Hub Tasks: **${title}**.`,
        spoken: `Added task ${title}.`,
        actions: [{ type: 'add_task', target: `${title} | today | normal | calendar | none` }],
        matched: true,
      };
    }
  }

  // Hub tab navigation ("open notebook", "go to mail", "switch to tasks", etc.)
  const hubTabMatch =
    /^(?:open|go to|switch to|show)\s+(?:hub\s+)?(command|mail|calendar|tasks|notebook|workspace)(?:\s+(?:tab|studio|screen))?$/i.exec(
      text,
    );
  if (hubTabMatch?.[1] && ctx.hubSurface?.active) {
    const tab = hubTabMatch[1].toLowerCase() as
      | 'command'
      | 'mail'
      | 'calendar'
      | 'tasks'
      | 'notebook'
      | 'workspace';
    const label = `${tab[0]!.toUpperCase()}${tab.slice(1)}`;
    return {
      reply: `Switched Hub to **${label}**.`,
      spoken: `Opening ${label}.`,
      actions: [{ type: 'switch_hub_tab', target: tab }],
      matched: true,
    };
  }

  // Explicit Hub Notebook page creation ("/notebook Title | Body", "create notebook page ...", "write a note ...")
  const nbPageMatch =
    /^(?:(?:\/notebook|create\s+(?:a\s+)?notebook\s+page|new\s+notebook\s+page|new\s+page|write\s+(?:a\s+)?note(?:\s+about)?|create\s+(?:a\s+)?note(?:\s+about)?|new\s+note(?:\s+about)?))[:\s]+(.+)$/i.exec(
      text,
    );
  if (nbPageMatch?.[1]) {
    const rawBody = nbPageMatch[1].trim();
    const pipeIdx = rawBody.indexOf('|');
    const colonIdx = rawBody.indexOf(':');
    let title = rawBody.slice(0, 64).trim();
    let body = rawBody;
    if (pipeIdx > 0) {
      title = rawBody.slice(0, pipeIdx).trim();
      body = rawBody.slice(pipeIdx + 1).trim();
    } else if (colonIdx > 0 && colonIdx < 64) {
      title = rawBody.slice(0, colonIdx).trim();
      body = rawBody.slice(colonIdx + 1).trim();
    }
    return {
      reply: `Created a Hub Notebook page: **${title}**.`,
      spoken: `Created notebook page ${title}.`,
      actions: [{ type: 'create_notebook_page', target: `${title} | ${body}` }],
      matched: true,
    };
  }

  // Notes & scratchpad
  const noteMatch = /^(?:note(?:\s+that)?|remember\s+to|remember|jot\s+down)[:\s]+(.+)$/i.exec(
    text,
  );
  if (noteMatch?.[1]) {
    const body = noteMatch[1].trim();
    const inHub = Boolean(ctx.hubSurface?.active);
    return {
      reply: tone(
        persona,
        inHub ? 'Saved to Notebook & quick notes.' : 'Saved note.',
        inHub
          ? `Got it — saved to your **Hub Notebook** and quick notes: **${body}**.`
          : `Got it — saved to your quick notes: **${body}**.`,
      ),
      spoken: 'Note saved.',
      actions: [{ type: 'add_note', target: body }],
      matched: true,
    };
  }
  if (/^(my notes|show notes|list notes|notes|routines|my routines)\b/.test(q)) {
    const openNotes = ctx.store.notes.filter((n) => !n.done);
    const reply = openNotes.length
      ? `You have **${openNotes.length} open note(s)**: ${openNotes
          .slice(0, 3)
          .map((n) => n.text)
          .join('; ')}.`
      : `Opening Assistant Tools. You have ${ctx.store.routines.length} routines ready.`;
    return {
      reply,
      spoken: reply,
      actions: [],
      switchView: { view: 'tools', toolsTab: 'overview' },
      matched: true,
    };
  }

  // Cancel / list timers
  if (/^(cancel|stop|clear|delete)\s+(?:all\s+)?(?:my\s+)?timers?\b/i.test(q)) {
    const m = /timers?\s+(.+)$/i.exec(text);
    return {
      reply: 'Updated your active timers.',
      spoken: 'Timer cancelled.',
      actions: [{ type: 'cancel_timer', target: m?.[1]?.trim() ?? '' }],
      matched: true,
    };
  }
  if (/^(my timers|show timers|active timers|timers|reminders)\b/.test(q)) {
    if (ctx.store.timers.length === 0) {
      return {
        reply: 'No active timers right now. Try `/timer 10m tea`.',
        spoken: 'No active timers.',
        actions: [],
        matched: true,
      };
    }
    const list = ctx.store.timers
      .map((t) => `${t.label} (${formatCountdownShort(t.endsAt - now)} left)`)
      .join(', ');
    return {
      reply: `Active timers: ${list}.`,
      spoken: `Active timers: ${list}.`,
      actions: [],
      matched: true,
    };
  }

  // Timer / reminder (relative or clock time)
  const timerRel =
    /\b(?:timer|remind me|alarm)\b.*?\b(\d+(?:\.\d+)?)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours)\b(?:\s*(?:for|to|about)?\s*(.+))?/i.exec(
      text,
    );
  if (timerRel?.[1] && timerRel[2]) {
    const spec = `${timerRel[1]}${timerRel[2]}${timerRel[3] ? ` ${timerRel[3]}` : ''}`;
    const parsed = parseTimerTarget(spec, now);
    if (parsed) {
      const pretty =
        parsed.durationSec >= 3600
          ? `${Math.round(parsed.durationSec / 60)}m`
          : parsed.durationSec >= 60
            ? `${Math.round(parsed.durationSec / 60)} min`
            : `${parsed.durationSec}s`;
      const reply = tone(
        persona,
        `Timer set: ${pretty}.`,
        `Timer set for **${pretty}**${parsed.label !== 'Timer' ? ` — ${parsed.label}` : ''}. It persists across reloads.`,
      );
      return {
        reply,
        spoken: `Timer set for ${pretty}.`,
        actions: [{ type: 'set_timer', target: spec }],
        matched: true,
      };
    }
  }
  const timerClock =
    /\b(?:remind me|timer|alarm)\b.*?\bat\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)(?:\s+(?:to\s+)?(.+))?$/i.exec(
      text,
    );
  if (timerClock?.[1]) {
    const spec = `at ${timerClock[1]}${timerClock[2] ? ` ${timerClock[2]}` : ''}`;
    const parsed = parseTimerTarget(spec, now);
    if (parsed) {
      return {
        reply: `Reminder set for **${timerClock[1]}**: ${parsed.label}.`,
        spoken: `Reminder set for ${timerClock[1]}.`,
        actions: [{ type: 'set_timer', target: spec }],
        matched: true,
      };
    }
  }

  // Story follow-up / summarize
  if (
    /\b(summarize|explain that|explain this|why does this matter|read the top|top headlines|tell me about this story|takeaways)\b/.test(
      q,
    )
  ) {
    if (/\btop\s+\d?\s*headlines\b/.test(q)) {
      const items = ctx.entries
        .filter((e) => e.leadStory && (!privacy || e.watch.kind !== 'Fintech'))
        .slice(0, 4)
        .map((e, i) => `${i + 1}. **${e.watch.name}:** ${e.leadStory!.headline}`);
      const reply = items.length > 0 ? items.join('\n') : 'No headlines are loaded right now.';
      return { reply, spoken: reply, actions: [], matched: true };
    }
    const sel = ctx.focusedEntry;
    if (!sel?.leadStory) {
      return {
        reply: 'No story is focused right now. Pick an orbit first.',
        spoken: 'No story is focused.',
        actions: [],
        matched: true,
      };
    }
    if (privacy && sel.watch.kind === 'Fintech') {
      return {
        reply: 'The focused Fintech story is masked while **Privacy Curtain** is active.',
        spoken: 'That story is masked by Privacy Curtain.',
        actions: [],
        matched: true,
      };
    }
    const s = sel.leadStory;
    const detail = (s.dek || sel.rankItem.whySummary || '').trim();
    const reply = `**"${s.headline}"** (${s.source || sel.watch.name}): ${detail || 'Open it at the source for the full article.'}`;
    return { reply, spoken: reply, actions: [], matched: true };
  }

  // Anomalies
  if (/\b(anomal|unusual|deviat|spike|breaking|abnormal|what changed)/.test(q)) {
    if (ctx.anomalies.length === 0) {
      return {
        reply: 'Everything looks within your normal baselines right now.',
        spoken: 'Nothing unusual right now.',
        actions: [],
        matched: true,
      };
    }
    const reply = `**Flagged deviations:**\n${ctx.anomalies.map((a) => `- ${a}`).join('\n')}`;
    return { reply, spoken: ctx.anomalies.join(' '), actions: [], matched: true };
  }

  // Pin site
  const pinMatch = /^pin\s+(.+)$/i.exec(text);
  if (pinMatch?.[1]) {
    const target = pinMatch[1].trim().replace(/[.?!]+$/, '');
    const site = matchSatelliteLink(target, ctx.satellites);
    if (site) {
      return {
        reply: `Pinning **${site.name}** to your satellites.`,
        spoken: `Pinned ${site.name}.`,
        actions: [{ type: 'pin_site', target: site.name }],
        matched: true,
      };
    }
    return {
      reply: `I couldn't find "${target}" in the satellite directory to pin.`,
      spoken: `Couldn't find ${target}.`,
      actions: [],
      matched: true,
    };
  }

  // Briefing
  if (
    /\b(brief me|briefing|catch me up|what did i miss|what'?s happening|what'?s new|rundown|summary|daily brief)\b/.test(
      q,
    )
  ) {
    const wantModal = /\bopen\b/.test(q) && /\bdaily brief\b/.test(q);
    if (wantModal) {
      return {
        reply: composeLocalBriefing(ctx),
        spoken: 'Opening your Daily Brief.',
        actions: [{ type: 'open_brief' }],
        matched: true,
      };
    }
    return {
      reply: composeLocalBriefing(ctx),
      spoken: 'Here is your briefing.',
      actions: [],
      specialCommand: 'brief',
      matched: true,
    };
  }

  // Patterns & usage
  if (
    /\b(my pattern|my patterns|my habit|my habits|what do you know about me|my stats|usage|most visited|check most|favorite site)\b/.test(
      q,
    )
  ) {
    const pat = summarizePatterns(ctx.store.patterns, {}, now);
    const parts = [
      `I've tracked **${pat.sessions} session${pat.sessions === 1 ? '' : 's'}** across **${pat.activeDays} day${pat.activeDays === 1 ? '' : 's'}**.`,
    ];
    if (pat.peakLabel !== 'Learning…') parts.push(`Peak activity: **${pat.peakLabel}**.`);
    if (pat.topOrbits.length > 0) {
      parts.push(
        `Top orbits: ${pat.topOrbits
          .slice(0, 3)
          .map((o) => o.name)
          .join(', ')}.`,
      );
    }
    if (!privacy && pat.topSatellites.length > 0) {
      parts.push(
        `Most-opened links: ${pat.topSatellites
          .slice(0, 3)
          .map((s) => s.name)
          .join(', ')}.`,
      );
    }
    if (ctx.store.facts.length > 0) parts.push(`Saved memory facts: ${ctx.store.facts.length}.`);
    if (pat.nudge) parts.push(pat.nudge);
    const reply = parts.join(' ');
    return { reply, spoken: reply, actions: [], matched: true };
  }

  // Weather
  if (/\b(weather|temperature|temp|forecast|rain|snow|outside|umbrella)\b/.test(q)) {
    const cityMatch = /\b(?:in|for)\s+([a-zA-Z\s,.-]{2,40})$/.exec(text);
    if (cityMatch?.[1] && !/\b(today|tomorrow|now|here)\b/i.test(cityMatch[1])) {
      const city = cityMatch[1].trim();
      return {
        reply: `Switching your location to **${city}**.`,
        spoken: `Switching location to ${city}.`,
        actions: [
          { type: 'set_city', target: city },
          { type: 'open_orbit', target: 'weather' },
        ],
        matched: true,
      };
    }
    if (ctx.weather.temp === null) {
      return {
        reply: `**${ctx.localeName}:** ${ctx.weather.condition}.`,
        spoken: `Weather in ${ctx.localeName}: ${ctx.weather.condition}.`,
        actions: [{ type: 'open_orbit', target: 'weather' }],
        matched: true,
      };
    }
    const nextSlots = ctx.weather.hourly6
      .slice(0, 4)
      .map((s) => `${s.label} ${s.temp}°`)
      .join(' · ');
    const reply = `**${ctx.localeName}:** ${formatWeatherTemp(ctx.weather)} (feels ${ctx.weather.feelsLike ?? ctx.weather.temp}${ctx.weather.unitSymbol}), ${ctx.weather.condition}.${nextSlots ? `\n- Next hours: ${nextSlots}` : ''}`;
    return {
      reply,
      spoken: `${ctx.localeName}: ${formatWeatherTemp(ctx.weather)}, ${ctx.weather.condition}.`,
      actions: [{ type: 'open_orbit', target: 'weather' }],
      matched: true,
    };
  }

  // Markets
  if (/\b(market|markets|stock|stocks|crypto|bitcoin|btc|eth|ethereum|s&p)\b/.test(q)) {
    if (privacy) {
      return {
        reply: 'Market values are masked while **Privacy Curtain** (`P`) is active.',
        spoken: 'Privacy Curtain is active.',
        actions: [],
        matched: true,
      };
    }
    return {
      reply: 'Fetching live markets…',
      spoken: 'Checking markets.',
      actions: /\bopen\b/.test(q) ? [{ type: 'open_markets' }] : [],
      specialCommand: 'markets',
      matched: true,
    };
  }

  // Scenarios
  if (/\b(work mode|switch to work|go to work|scenario work|open work)\b/.test(q)) {
    return {
      reply: tone(persona, 'Work mode.', 'Switched your orbit to **Work**.'),
      spoken: 'Switching to Work.',
      actions: [{ type: 'switch_scenario', target: 'work' }],
      matched: true,
    };
  }
  if (/\b(school mode|switch to school|go to school|study mode|open school)\b/.test(q)) {
    return {
      reply: tone(persona, 'School mode.', 'Switched your orbit to **School**.'),
      spoken: 'Switching to School.',
      actions: [{ type: 'switch_scenario', target: 'school' }],
      matched: true,
    };
  }
  if (/\b(personal mode|switch to personal|go to personal|open personal)\b/.test(q)) {
    return {
      reply: tone(persona, 'Personal mode.', 'Switched your orbit to **Personal**.'),
      spoken: 'Switching to Personal.',
      actions: [{ type: 'switch_scenario', target: 'personal' }],
      matched: true,
    };
  }
  if (/\b(all mode|switch to all|show all scenarios|show everything)\b/.test(q)) {
    return {
      reply: tone(persona, 'All scenarios.', 'Showing **all scenarios** together.'),
      spoken: 'Showing all scenarios.',
      actions: [{ type: 'switch_scenario', target: 'all' }],
      matched: true,
    };
  }
  if (/\b(manage scenario|edit scenario|scenarios)\b/.test(q)) {
    return {
      reply: 'Opening scenario settings.',
      spoken: 'Opening scenarios.',
      actions: [{ type: 'open_scenarios' }],
      matched: true,
    };
  }

  // Appearance
  if (/\bdark mode\b|\bdark theme\b|\bswitch to dark\b/.test(q)) {
    return {
      reply: 'Switched to **dark** appearance.',
      spoken: 'Dark mode.',
      actions: [{ type: 'set_appearance', target: 'dark' }],
      matched: true,
    };
  }
  if (/\blight mode\b|\blight theme\b|\bswitch to light\b/.test(q)) {
    return {
      reply: 'Switched to **light** appearance.',
      spoken: 'Light mode.',
      actions: [{ type: 'set_appearance', target: 'light' }],
      matched: true,
    };
  }

  // Presets
  if (/\bfocus mode\b/.test(q)) {
    return {
      reply: 'Applied **Focus** preset.',
      spoken: 'Focus mode.',
      actions: [{ type: 'set_preset', target: 'focus' }],
      matched: true,
    };
  }
  if (/\borient mode\b/.test(q)) {
    return {
      reply: 'Applied **Orient** preset.',
      spoken: 'Orient mode.',
      actions: [{ type: 'set_preset', target: 'orient' }],
      matched: true,
    };
  }
  if (/\bessential only\b|\bessential mode\b/.test(q)) {
    return {
      reply: 'Applied **Essential** preset.',
      spoken: 'Essential mode.',
      actions: [{ type: 'set_preset', target: 'essential' }],
      matched: true,
    };
  }

  // Privacy & Ticker
  if (/\bprivacy\b/.test(q)) {
    return {
      reply: `Toggled **Privacy Curtain** (${privacy ? 'Off' : 'On'}).`,
      spoken: 'Privacy Curtain updated.',
      actions: [{ type: 'toggle_privacy', target: 'toggle' }],
      matched: true,
    };
  }
  if (/\bticker\b/.test(q)) {
    const want = /\b(off|hide|disable|stop)\b/.test(q)
      ? 'off'
      : /\b(on|show|enable|start)\b/.test(q)
        ? 'on'
        : 'toggle';
    return {
      reply: want === 'off' ? 'Top ticker hidden.' : 'Top ticker updated.',
      spoken: 'Ticker updated.',
      actions: [{ type: 'toggle_ticker', target: want }],
      matched: true,
    };
  }

  // Location & board controls
  const locMatch = /\b(?:change|set|switch)\s+(?:my\s+)?(?:city|location)\s+to\s+(.+)/i.exec(text);
  if (locMatch?.[1]) {
    const city = locMatch[1].trim();
    return {
      reply: `Updating location to **${city}**.`,
      spoken: `Updating location to ${city}.`,
      actions: [{ type: 'set_city', target: city }],
      matched: true,
    };
  }
  if (/\b(change city|change location|pick location|location picker)\b/.test(q)) {
    return {
      reply: 'Opening location picker.',
      spoken: 'Opening location picker.',
      actions: [{ type: 'open_city_picker' }],
      matched: true,
    };
  }
  if (/\b(refresh|reload|update sources)\b/.test(q)) {
    return {
      reply: 'Refreshing live sources.',
      spoken: 'Refreshing sources.',
      actions: [{ type: 'refresh' }],
      matched: true,
    };
  }
  if (/\b(tune|tuning|settings|preferences)\b/.test(q)) {
    return {
      reply: 'Opening Tune board.',
      spoken: 'Opening settings.',
      actions: [{ type: 'open_tune' }],
      matched: true,
    };
  }
  if (/\b(choose interest|edit interest|manage interest|add topic|interests)\b/.test(q)) {
    return {
      reply: 'Opening interest catalog.',
      spoken: 'Opening interests.',
      actions: [{ type: 'open_interests' }],
      matched: true,
    };
  }
  if (/\b(edit satellite|manage satellite|my satellite|satellites)\b/.test(q)) {
    return {
      reply: 'Opening satellites.',
      spoken: 'Opening satellites.',
      actions: [{ type: 'open_satellites' }],
      matched: true,
    };
  }
  if (/\b(saved|bookmarks|show saved)\b/.test(q)) {
    return {
      reply: 'Opening saved items.',
      spoken: 'Opening saved items.',
      actions: [{ type: 'open_saved' }],
      matched: true,
    };
  }
  if (/\b(save this|bookmark this|save story)\b/.test(q)) {
    return {
      reply: 'Updated bookmark on the focused story.',
      spoken: 'Saved.',
      actions: [{ type: 'save_current' }],
      matched: true,
    };
  }
  if (/\b(alert|alerts|notifications)\b/.test(q)) {
    return {
      reply: 'Opening alerts & tuning.',
      spoken: 'Opening alerts.',
      actions: [{ type: 'open_alerts' }],
      matched: true,
    };
  }
  if (/\b(new watch|open watch)\b/.test(q)) {
    return {
      reply: 'Opening watches.',
      spoken: 'Opening watches.',
      actions: [{ type: 'open_new_watch' }],
      matched: true,
    };
  }
  if (/\b(board view|classic board|grid view)\b/.test(q)) {
    return {
      reply: 'Switched to board grid view.',
      spoken: 'Board view.',
      actions: [{ type: 'open_board' }],
      matched: true,
    };
  }
  if (/\b(account|sign in|profile|devices)\b/.test(q)) {
    return {
      reply: 'Opening account settings.',
      spoken: 'Opening account.',
      actions: [{ type: 'open_account' }],
      matched: true,
    };
  }
  if (/\b(explore|read this|open this|open story|open the story|read more)\b/.test(q)) {
    const story = ctx.focusedEntry?.leadStory;
    return {
      reply: story?.url
        ? `Opening **${story.headline}** (${story.source}) in a new tab.`
        : 'Focusing the current story details.',
      spoken: story?.source ? `Opening at ${story.source}.` : 'Opening details.',
      actions: [{ type: 'explore_current' }],
      matched: true,
    };
  }
  if (/^(next|next orbit|spin right|turn right)\b/.test(q)) {
    return {
      reply: 'Next orbit.',
      spoken: 'Next.',
      actions: [{ type: 'next_orbit' }],
      matched: true,
    };
  }
  if (/^(prev|previous|back|spin left|turn left)\b/.test(q)) {
    return {
      reply: 'Previous orbit.',
      spoken: 'Previous.',
      actions: [{ type: 'prev_orbit' }],
      matched: true,
    };
  }
  if (/^(home|go home|back to orbit)\b/.test(q)) {
    return {
      reply: 'Back to overview.',
      spoken: 'Back to orbit.',
      actions: [{ type: 'go_home' }],
      matched: true,
    };
  }

  const muteMatch = /\bmute\s+(.+)/i.exec(text);
  if (muteMatch?.[1]) {
    const target = muteMatch[1].trim();
    return {
      reply: `Muting **${target}** for 24 hours.`,
      spoken: `Muted ${target}.`,
      actions: [{ type: 'mute_orbit', target }],
      matched: true,
    };
  }

  const searchMatch = /\b(?:search|find|look up)\s+(?:for\s+)?(.+)/i.exec(text);
  if (searchMatch?.[1]) {
    const query = searchMatch[1].trim();
    return {
      reply: `Searching your board for **"${query}"**.`,
      spoken: `Searching for ${query}.`,
      actions: [{ type: 'open_search', target: query }],
      matched: true,
    };
  }

  // List supported desktop & web apps
  if (/^(list apps|supported apps|desktop apps|what apps can you open)\b/.test(q)) {
    return {
      reply: formatSupportedAppsMarkdown(),
      spoken: 'Here are the desktop and web apps I can launch.',
      actions: [],
      matched: true,
    };
  }

  // Save explicit app preference: "always open Claude on desktop" / "prefer web for Codex"
  const prefAppMatch = /^(?:always\s+open|prefer|use)\s+(.+?)\s+(?:on|in|for|as)\s+(.+)$/i.exec(
    text,
  );
  if (prefAppMatch?.[1] && prefAppMatch[2]) {
    const left = prefAppMatch[1].trim();
    const right = prefAppMatch[2].trim();
    const modeFromRight = /\b(web|browser|online)\b/i.test(right)
      ? ('web' as const)
      : /\b(desktop|native|local)\b/i.test(right)
        ? ('desktop' as const)
        : null;
    const modeFromLeft = /\b(web|browser|online)\b/i.test(left)
      ? ('web' as const)
      : /\b(desktop|native|local)\b/i.test(left)
        ? ('desktop' as const)
        : null;
    const mode = modeFromRight ?? modeFromLeft;
    const appCandidate = modeFromRight ? left : right;
    const hit = mode ? matchGlanceApp(appCandidate) : null;
    if (hit && mode) {
      return {
        reply: `Got it — I'll always open **${hit.app.name}** on **${mode === 'desktop' ? 'Desktop' : 'Web'}**.`,
        spoken: `Saved. I'll open ${hit.app.name} on ${mode}.`,
        actions: [{ type: 'set_app_pref', target: `${hit.app.id}|${mode}` }],
        matched: true,
      };
    }
  }

  // Explicit app launch: "open app Word" / "/app Claude"
  const explicitAppMatch = /^(?:open|launch|start)\s+app\s+(.+)$/i.exec(text);
  if (explicitAppMatch?.[1]) {
    const rawTarget = explicitAppMatch[1].trim().replace(/[.?!]+$/, '');
    const appHit = matchGlanceApp(rawTarget);
    if (appHit) {
      return resolveAppLaunchResult(
        appHit.app,
        appHit.explicitMode,
        ctx.store.prefs.appLaunchPrefs,
      );
    }
    return {
      reply: `I don't have a built-in launcher for "${rawTarget}" yet. Run \`/apps\` to see supported desktop & web apps.`,
      spoken: `I don't have a launcher for ${rawTarget} yet.`,
      actions: [],
      matched: true,
    };
  }

  const openMatch =
    /\b(?:open|launch|start|go to|visit|show me|show|focus on|focus|pull up|take me to)\s+(.+)/i.exec(
      text,
    );
  if (openMatch?.[1]) {
    const target = openMatch[1].trim().replace(/[.?!]+$/, '');
    const orbit = matchOrbitEntry(target, ctx.entries);
    if (orbit) {
      return {
        reply: `Focusing on **${orbit.watch.name}**.`,
        spoken: `Opening ${orbit.watch.name}.`,
        actions: [{ type: 'open_orbit', target: orbit.watch.id }],
        matched: true,
      };
    }
    const appHit = matchGlanceApp(target);
    if (appHit) {
      return resolveAppLaunchResult(
        appHit.app,
        appHit.explicitMode,
        ctx.store.prefs.appLaunchPrefs,
      );
    }
    const site = matchSatelliteLink(target, ctx.satellites);
    if (site) {
      return {
        reply: `Opening **${site.name}** in a new tab.`,
        spoken: `Opening ${site.name}.`,
        actions: [{ type: 'open_site', target: site.name }],
        matched: true,
      };
    }
    return {
      reply: `I couldn't find "${target}" in your orbits, supported apps (\`/apps\`), or satellites. Try \`search for ${target}\`.`,
      spoken: `Couldn't find ${target}.`,
      actions: [],
      matched: true,
    };
  }

  if (/\b(what time|current time|time is it)\b/.test(q)) {
    const t = new Date(now).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return { reply: `It's **${t}**.`, spoken: `It's ${t}.`, actions: [], matched: true };
  }
  if (/\b(what date|today'?s date|what day)\b/.test(q)) {
    const d = new Date(now).toLocaleDateString([], {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    });
    return { reply: `Today is **${d}**.`, spoken: `Today is ${d}.`, actions: [], matched: true };
  }

  if (/\b(help|what can you do|commands|capabilities)\b/.test(q)) {
    return {
      reply: [
        '### Glance Capabilities',
        'Type `/` for commands, hold `Alt+G` for push-to-talk, or ask naturally:',
        '- **Briefings & Hub:** `brief me`, `/prep`, `/inbox`, `/next`, `/due`, `/prs`, `summarize this story`',
        '- **Productivity:** `add task ...`, `waiting on Alex for ...`, `schedule Deep work 2pm`, `set timer 10m tea`, `remember that ...`, `note ...`',
        '- **Board control:** `work mode`, `dark mode`, `focus mode`, `open weather`, `pin GitHub`, `create routine Morning: work, focus`',
        '- **AI & Voice:** `/deep <question>`, `/search <question>`, `/live`, drag & drop images/PDFs',
      ].join('\n'),
      spoken:
        'I can deliver briefings, prep meetings, manage tasks and your agenda, remember facts, control your DayFlow board, search the web, and talk live.',
      actions: [],
      matched: true,
    };
  }

  if (/^(hi|hey|hello|yo|good morning|good afternoon|good evening|glance)\b/.test(q)) {
    const pat = summarizePatterns(ctx.store.patterns, {}, now);
    const reply = tone(
      persona,
      `Ready${name ? `, ${name}` : ''}.`,
      `${greetingWord(now)}${name ? `, ${name}` : ''}.${pat.nudge ? ` ${pat.nudge}` : ' What can I pull up for you?'}`,
    );
    return { reply, spoken: reply, actions: [], matched: true };
  }

  if (/\b(who are you|what are you|your name)\b/.test(q)) {
    return {
      reply:
        "I'm **Glance** — your personal DayFlow assistant & chief of staff. Powered by Gemini when connected, with full offline intelligence for briefings, tasks, agenda, memory, routines, and board control.",
      spoken: "I'm Glance, your personal DayFlow assistant.",
      actions: [],
      matched: true,
    };
  }

  if (/\b(thank|thanks|thx|appreciate)\b/.test(q)) {
    return {
      reply: `Anytime${name ? `, ${name}` : ''}.`,
      spoken: 'Anytime.',
      actions: [],
      matched: true,
    };
  }

  const directOrbit = matchOrbitEntry(text, ctx.entries);
  if (directOrbit) {
    return {
      reply: `Focusing on **${directOrbit.watch.name}**.`,
      spoken: `Opening ${directOrbit.watch.name}.`,
      actions: [{ type: 'open_orbit', target: directOrbit.watch.id }],
      matched: true,
    };
  }

  return {
    reply: ctx.relayEnabled
      ? "I'm not sure how to handle that locally — try rephrasing or checking your Relay connection."
      : `I heard "${text}". Try natural commands like \`brief me\`, \`add task ...\`, \`schedule ...\`, \`summarize this story\`, type \`/\` for all commands, or connect **Gemini** in **Memory & Settings** for full AI reasoning, web search, vision, and Live Voice.`,
    spoken: 'Running in local mode. Say help to see what I can do.',
    actions: [],
    matched: false,
  };
}
