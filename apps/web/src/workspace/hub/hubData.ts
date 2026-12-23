import type { ScenarioId } from '../scenarios/scenariosStore';

export type HubToolCategory =
  | 'Email & calendar'
  | 'Messaging & video'
  | 'Docs & storage'
  | 'LMS & campus'
  | 'Projects & dev'
  | 'Payroll & HR';

export interface HubAppShortcut {
  readonly id: string;
  readonly name: string;
  readonly subtitle: string;
  readonly url: string;
  readonly category: HubToolCategory;
  readonly scenarios: readonly Exclude<ScenarioId, 'all'>[];
}

export const HUB_APP_SHORTCUTS: readonly HubAppShortcut[] = [
  // Email & calendar
  {
    id: 'gmail',
    name: 'Gmail',
    subtitle: 'Google Mail inbox',
    url: 'https://mail.google.com/',
    category: 'Email & calendar',
    scenarios: ['work', 'school', 'personal'],
  },
  {
    id: 'outlook',
    name: 'Outlook',
    subtitle: 'Microsoft 365 Mail',
    url: 'https://outlook.office.com/mail/',
    category: 'Email & calendar',
    scenarios: ['work', 'school'],
  },
  {
    id: 'gcal',
    name: 'Google Calendar',
    subtitle: 'Schedule & Meet',
    url: 'https://calendar.google.com/',
    category: 'Email & calendar',
    scenarios: ['work', 'school', 'personal'],
  },
  {
    id: 'ocal',
    name: 'Outlook Calendar',
    subtitle: 'M365 Calendar',
    url: 'https://outlook.office.com/calendar/',
    category: 'Email & calendar',
    scenarios: ['work', 'school'],
  },

  // Messaging & video
  {
    id: 'slack',
    name: 'Slack',
    subtitle: 'Channels & DMs',
    url: 'https://app.slack.com/',
    category: 'Messaging & video',
    scenarios: ['work'],
  },
  {
    id: 'teams',
    name: 'Microsoft Teams',
    subtitle: 'Chat & meetings',
    url: 'https://teams.microsoft.com/',
    category: 'Messaging & video',
    scenarios: ['work', 'school'],
  },
  {
    id: 'zoom',
    name: 'Zoom',
    subtitle: 'Video meetings',
    url: 'https://zoom.us/join',
    category: 'Messaging & video',
    scenarios: ['work', 'school'],
  },
  {
    id: 'gmeet',
    name: 'Google Meet',
    subtitle: 'Instant calls',
    url: 'https://meet.google.com/',
    category: 'Messaging & video',
    scenarios: ['work', 'school', 'personal'],
  },
  {
    id: 'discord',
    name: 'Discord',
    subtitle: 'Study & team servers',
    url: 'https://discord.com/app',
    category: 'Messaging & video',
    scenarios: ['school', 'personal'],
  },

  // Docs & storage
  {
    id: 'gdrive',
    name: 'Google Drive',
    subtitle: 'Docs, Sheets & Slides',
    url: 'https://drive.google.com/',
    category: 'Docs & storage',
    scenarios: ['work', 'school', 'personal'],
  },
  {
    id: 'onedrive',
    name: 'OneDrive',
    subtitle: 'Office & SharePoint',
    url: 'https://onedrive.live.com/',
    category: 'Docs & storage',
    scenarios: ['work', 'school'],
  },
  {
    id: 'dropbox',
    name: 'Dropbox',
    subtitle: 'Files & sharing',
    url: 'https://www.dropbox.com/home',
    category: 'Docs & storage',
    scenarios: ['work', 'school', 'personal'],
  },
  {
    id: 'notion',
    name: 'Notion',
    subtitle: 'Wiki & notes',
    url: 'https://www.notion.so/',
    category: 'Docs & storage',
    scenarios: ['work', 'school'],
  },
  {
    id: 'overleaf',
    name: 'Overleaf',
    subtitle: 'LaTeX papers',
    url: 'https://www.overleaf.com/',
    category: 'Docs & storage',
    scenarios: ['school'],
  },

  // LMS & campus
  {
    id: 'canvas',
    name: 'Canvas LMS',
    subtitle: 'Courses & grades',
    url: 'https://www.instructure.com/canvas',
    category: 'LMS & campus',
    scenarios: ['school'],
  },
  {
    id: 'classroom',
    name: 'Google Classroom',
    subtitle: 'Classes & coursework',
    url: 'https://classroom.google.com/',
    category: 'LMS & campus',
    scenarios: ['school'],
  },
  {
    id: 'blackboard',
    name: 'Blackboard',
    subtitle: 'Campus LMS',
    url: 'https://www.anthology.com/products/teaching-and-learning/learning-effectiveness/blackboard-learn',
    category: 'LMS & campus',
    scenarios: ['school'],
  },
  {
    id: 'gradescope',
    name: 'Gradescope',
    subtitle: 'Homework & exams',
    url: 'https://www.gradescope.com/',
    category: 'LMS & campus',
    scenarios: ['school'],
  },
  {
    id: 'piazza',
    name: 'Piazza',
    subtitle: 'Class Q&A',
    url: 'https://piazza.com/',
    category: 'LMS & campus',
    scenarios: ['school'],
  },
  {
    id: 'scholar',
    name: 'Google Scholar',
    subtitle: 'Research papers',
    url: 'https://scholar.google.com/',
    category: 'LMS & campus',
    scenarios: ['school'],
  },

  // Projects & dev
  {
    id: 'github',
    name: 'GitHub',
    subtitle: 'PRs, issues & code',
    url: 'https://github.com/',
    category: 'Projects & dev',
    scenarios: ['work', 'school'],
  },
  {
    id: 'linear',
    name: 'Linear',
    subtitle: 'Issues & sprints',
    url: 'https://linear.app/',
    category: 'Projects & dev',
    scenarios: ['work'],
  },
  {
    id: 'jira',
    name: 'Jira',
    subtitle: 'Team boards',
    url: 'https://www.atlassian.com/software/jira',
    category: 'Projects & dev',
    scenarios: ['work'],
  },
  {
    id: 'figma',
    name: 'Figma',
    subtitle: 'Design collaboration',
    url: 'https://www.figma.com/',
    category: 'Projects & dev',
    scenarios: ['work', 'school'],
  },

  // Payroll & HR
  {
    id: 'workday',
    name: 'Workday',
    subtitle: 'HR, PTO & paystubs',
    url: 'https://www.workday.com/',
    category: 'Payroll & HR',
    scenarios: ['work'],
  },
  {
    id: 'adp',
    name: 'ADP',
    subtitle: 'Payroll & tax forms',
    url: 'https://my.adp.com/',
    category: 'Payroll & HR',
    scenarios: ['work'],
  },
];

export function filterHubShortcuts(
  activeScenarios: readonly ScenarioId[],
  shortcuts: readonly HubAppShortcut[] = HUB_APP_SHORTCUTS,
): readonly HubAppShortcut[] {
  if (activeScenarios.includes('all')) return shortcuts;
  return shortcuts.filter((item) => item.scenarios.some((sc) => activeScenarios.includes(sc)));
}
