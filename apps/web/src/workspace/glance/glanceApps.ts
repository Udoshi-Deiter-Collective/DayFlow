export type GlanceAppLaunchMode = 'desktop' | 'web';

export interface GlanceAppEntry {
  readonly id: string;
  readonly name: string;
  readonly category: 'AI & Dev' | 'Office' | 'Google' | 'Communication' | 'Media & Tools';
  readonly desktopUri?: string;
  readonly webUrl?: string;
  readonly aliases: readonly string[];
}

/**
 * Strictly allowlisted desktop protocol handlers and web-app fallbacks.
 * Glance NEVER executes arbitrary URI schemes supplied by an LLM or untrusted content —
 * every launch must resolve to an entry in this registry.
 */
export const GLANCE_APPS: readonly GlanceAppEntry[] = [
  // AI & Developer Tools
  {
    id: 'claude',
    name: 'Claude',
    category: 'AI & Dev',
    desktopUri: 'claude://',
    webUrl: 'https://claude.ai/',
    aliases: ['claude', 'claude ai', 'claude desktop', 'claude code', 'anthropic claude'],
  },
  {
    id: 'codex',
    name: 'Codex',
    category: 'AI & Dev',
    desktopUri: 'codex://',
    webUrl: 'https://chatgpt.com/codex',
    aliases: ['codex', 'openai codex', 'chatgpt codex'],
  },
  {
    id: 'antigravity',
    name: 'Antigravity',
    category: 'AI & Dev',
    desktopUri: 'antigravity://',
    webUrl: 'https://antigravity.google/',
    aliases: ['antigravity', 'agy', 'google antigravity'],
  },
  {
    id: 'vscode',
    name: 'VS Code',
    category: 'AI & Dev',
    desktopUri: 'vscode://',
    webUrl: 'https://vscode.dev/',
    aliases: ['vscode', 'vs code', 'visual studio code', 'code'],
  },
  {
    id: 'cursor',
    name: 'Cursor',
    category: 'AI & Dev',
    desktopUri: 'cursor://',
    webUrl: 'https://www.cursor.com/',
    aliases: ['cursor', 'cursor ide'],
  },
  {
    id: 'chatgpt',
    name: 'ChatGPT',
    category: 'AI & Dev',
    desktopUri: 'chatgpt://',
    webUrl: 'https://chatgpt.com/',
    aliases: ['chatgpt', 'chat gpt'],
  },
  {
    id: 'gemini',
    name: 'Gemini',
    category: 'AI & Dev',
    webUrl: 'https://gemini.google.com/',
    aliases: ['gemini', 'google gemini'],
  },
  {
    id: 'obsidian',
    name: 'Obsidian',
    category: 'AI & Dev',
    desktopUri: 'obsidian://open',
    webUrl: 'https://obsidian.md/',
    aliases: ['obsidian', 'obsidian notes'],
  },
  {
    id: 'notion',
    name: 'Notion',
    category: 'AI & Dev',
    desktopUri: 'notion://',
    webUrl: 'https://www.notion.so/',
    aliases: ['notion', 'notion notes'],
  },
  {
    id: 'figma',
    name: 'Figma',
    category: 'AI & Dev',
    desktopUri: 'figma://',
    webUrl: 'https://www.figma.com/',
    aliases: ['figma', 'figma design'],
  },
  {
    id: 'linear',
    name: 'Linear',
    category: 'AI & Dev',
    desktopUri: 'linear://',
    webUrl: 'https://linear.app/',
    aliases: ['linear'],
  },
  {
    id: 'postman',
    name: 'Postman',
    category: 'AI & Dev',
    desktopUri: 'postman://',
    webUrl: 'https://web.postman.co/',
    aliases: ['postman'],
  },

  // Microsoft Office
  {
    id: 'word',
    name: 'Microsoft Word',
    category: 'Office',
    desktopUri: 'ms-word:',
    webUrl: 'https://word.cloud.microsoft/',
    aliases: ['word', 'ms word', 'microsoft word', 'winword'],
  },
  {
    id: 'excel',
    name: 'Microsoft Excel',
    category: 'Office',
    desktopUri: 'ms-excel:',
    webUrl: 'https://excel.cloud.microsoft/',
    aliases: ['excel', 'ms excel', 'microsoft excel', 'spreadsheets'],
  },
  {
    id: 'powerpoint',
    name: 'Microsoft PowerPoint',
    category: 'Office',
    desktopUri: 'ms-powerpoint:',
    webUrl: 'https://powerpoint.cloud.microsoft/',
    aliases: ['powerpoint', 'ms powerpoint', 'microsoft powerpoint', 'ppt'],
  },
  {
    id: 'onenote',
    name: 'Microsoft OneNote',
    category: 'Office',
    desktopUri: 'onenote:',
    webUrl: 'https://www.onenote.com/notebooks',
    aliases: ['onenote', 'one note', 'microsoft onenote'],
  },
  {
    id: 'outlook',
    name: 'Microsoft Outlook',
    category: 'Office',
    desktopUri: 'ms-outlook:',
    webUrl: 'https://outlook.office.com/mail/',
    aliases: ['outlook', 'microsoft outlook', 'ms outlook'],
  },

  // Google Workspace Web Apps
  {
    id: 'google-docs',
    name: 'Google Docs',
    category: 'Google',
    webUrl: 'https://docs.google.com/document/u/0/',
    aliases: ['google docs', 'docs', 'gdocs'],
  },
  {
    id: 'google-sheets',
    name: 'Google Sheets',
    category: 'Google',
    webUrl: 'https://docs.google.com/spreadsheets/u/0/',
    aliases: ['google sheets', 'sheets', 'gsheets'],
  },
  {
    id: 'google-slides',
    name: 'Google Slides',
    category: 'Google',
    webUrl: 'https://docs.google.com/presentation/u/0/',
    aliases: ['google slides', 'slides', 'gslides'],
  },
  {
    id: 'google-drive',
    name: 'Google Drive',
    category: 'Google',
    webUrl: 'https://drive.google.com/',
    aliases: ['google drive', 'drive', 'gdrive'],
  },
  {
    id: 'google-meet',
    name: 'Google Meet',
    category: 'Google',
    webUrl: 'https://meet.google.com/',
    aliases: ['google meet', 'meet', 'gmeet'],
  },

  // Communication
  {
    id: 'teams',
    name: 'Microsoft Teams',
    category: 'Communication',
    desktopUri: 'msteams:',
    webUrl: 'https://teams.microsoft.com/',
    aliases: ['teams', 'ms teams', 'microsoft teams'],
  },
  {
    id: 'slack',
    name: 'Slack',
    category: 'Communication',
    desktopUri: 'slack://open',
    webUrl: 'https://app.slack.com/',
    aliases: ['slack'],
  },
  {
    id: 'discord',
    name: 'Discord',
    category: 'Communication',
    desktopUri: 'discord://',
    webUrl: 'https://discord.com/app',
    aliases: ['discord'],
  },
  {
    id: 'zoom',
    name: 'Zoom',
    category: 'Communication',
    desktopUri: 'zoommtg://',
    webUrl: 'https://app.zoom.us/wc',
    aliases: ['zoom', 'zoom meeting', 'zoom app'],
  },
  {
    id: 'whatsapp',
    name: 'WhatsApp',
    category: 'Communication',
    desktopUri: 'whatsapp://',
    webUrl: 'https://web.whatsapp.com/',
    aliases: ['whatsapp', 'whats app'],
  },
  {
    id: 'telegram',
    name: 'Telegram',
    category: 'Communication',
    desktopUri: 'tg://',
    webUrl: 'https://web.telegram.org/',
    aliases: ['telegram'],
  },
  {
    id: 'mail',
    name: 'Mail',
    category: 'Communication',
    desktopUri: 'mailto:',
    aliases: ['mail', 'apple mail', 'mail app', 'email app'],
  },

  // Media & Utilities
  {
    id: 'spotify',
    name: 'Spotify',
    category: 'Media & Tools',
    desktopUri: 'spotify:',
    webUrl: 'https://open.spotify.com/',
    aliases: ['spotify', 'spotify music'],
  },
  {
    id: 'apple-music',
    name: 'Apple Music',
    category: 'Media & Tools',
    desktopUri: 'music://',
    webUrl: 'https://music.apple.com/',
    aliases: ['apple music', 'music app'],
  },
  {
    id: 'calculator',
    name: 'Calculator',
    category: 'Media & Tools',
    desktopUri: 'calculator:',
    aliases: ['calculator', 'calc'],
  },
  {
    id: 'apple-notes',
    name: 'Apple Notes',
    category: 'Media & Tools',
    desktopUri: 'mobilenotes://',
    aliases: ['apple notes', 'notes app'],
  },
  {
    id: 'system-settings',
    name: 'System Settings',
    category: 'Media & Tools',
    desktopUri: 'ms-settings:',
    aliases: ['system settings', 'windows settings'],
  },
];

const APP_BY_ID = new Map<string, GlanceAppEntry>(GLANCE_APPS.map((a) => [a.id, a]));

export function getGlanceAppById(id: string): GlanceAppEntry | null {
  return APP_BY_ID.get(id.trim().toLowerCase()) ?? null;
}

/**
 * Resolves a spoken or typed app name (e.g. "claude", "codex", "antigravity", "vs code", "word web",
 * "claude on desktop") to an allowlisted app entry plus an explicit mode override if the user stated one.
 */
export function matchGlanceApp(
  rawQuery: string,
): { readonly app: GlanceAppEntry; readonly explicitMode: GlanceAppLaunchMode | null } | null {
  const cleaned = rawQuery
    .trim()
    .toLowerCase()
    .replace(/^(?:the\s+|my\s+)?/, '')
    .replace(/[.?!]+$/, '')
    .trim();
  if (!cleaned) return null;

  let explicitMode: GlanceAppLaunchMode | null = null;
  let query = cleaned;
  if (/\b(on the web|on web|in browser|in the browser|web app|web|online|browser)\b/.test(query)) {
    explicitMode = 'web';
    query = query
      .replace(/\b(on the web|on web|in browser|in the browser|web app|web|online|browser)\b/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  } else if (/\b(on desktop|desktop app|native app|desktop|locally|local app)\b/.test(query)) {
    explicitMode = 'desktop';
    query = query
      .replace(/\b(on desktop|desktop app|native app|desktop|locally|local app)\b/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  query = query
    .replace(/\s+(?:app|application|program)$/, '')
    .replace(/^(?:on|in|for)\s+/, '')
    .trim();
  if (!query) return null;

  const byId = APP_BY_ID.get(query);
  if (byId) return { app: byId, explicitMode };

  for (const app of GLANCE_APPS) {
    if (app.name.toLowerCase() === query || app.aliases.includes(query)) {
      return { app, explicitMode };
    }
  }

  if (query.length >= 3) {
    for (const app of GLANCE_APPS) {
      if (
        app.name.toLowerCase().includes(query) ||
        app.aliases.some((alias) => alias.startsWith(query))
      ) {
        return { app, explicitMode };
      }
    }
  }

  return null;
}

/**
 * Safely invokes an allowlisted desktop protocol handler without navigating away from DayFlow,
 * or opens the HTTPS web fallback when `mode === 'web'` or no desktop URI exists.
 */
export function launchGlanceApp(
  app: GlanceAppEntry,
  mode: GlanceAppLaunchMode,
): { readonly mode: GlanceAppLaunchMode; readonly launched: boolean } {
  if (mode === 'desktop' && app.desktopUri) {
    if (typeof document !== 'undefined') {
      const a = document.createElement('a');
      a.href = app.desktopUri;
      a.rel = 'noopener noreferrer';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
      return { mode: 'desktop', launched: true };
    }
    return { mode: 'desktop', launched: false };
  }
  if (app.webUrl && /^https:\/\//i.test(app.webUrl)) {
    if (typeof window !== 'undefined') {
      window.open(app.webUrl, '_blank', 'noopener,noreferrer');
      return { mode: 'web', launched: true };
    }
    return { mode: 'web', launched: false };
  }
  if (app.desktopUri) {
    return launchGlanceApp(app, 'desktop');
  }
  return { mode, launched: false };
}

export function formatSupportedAppsMarkdown(): string {
  const groups = new Map<string, string[]>();
  for (const app of GLANCE_APPS) {
    const list = groups.get(app.category) ?? [];
    const tag = app.desktopUri && app.webUrl ? 'Desktop + Web' : app.desktopUri ? 'Desktop' : 'Web';
    list.push(`${app.name} (${tag})`);
    groups.set(app.category, list);
  }
  const lines = [
    '### Supported Apps (`open <name>` or `/app <name>`)',
    'For apps that support both **Desktop** and **Web** (like **Claude**, **Codex**, **Antigravity**, **VS Code**, and **Word**), Glance will ask your preference the first time and remember it. You can also say `open Claude web` or `always open VS Code on desktop`.',
  ];
  for (const [cat, items] of groups.entries()) {
    lines.push(`- **${cat}:** ${items.join(', ')}`);
  }
  return lines.join('\n');
}
