import { type JSX, type ReactNode, useId } from 'react';

export type ServiceLogoId =
  | 'google'
  | 'gmail'
  | 'gcal'
  | 'gmeet'
  | 'gdrive'
  | 'classroom'
  | 'scholar'
  | 'gdocs'
  | 'gemini'
  | 'microsoft'
  | 'outlook'
  | 'ocal'
  | 'teams'
  | 'onedrive'
  | 'slack'
  | 'zoom'
  | 'discord'
  | 'dropbox'
  | 'notion'
  | 'overleaf'
  | 'canvas'
  | 'blackboard'
  | 'gradescope'
  | 'piazza'
  | 'github'
  | 'linear'
  | 'jira'
  | 'figma'
  | 'workday'
  | 'adp'
  | 'gusto'
  | 'rippling'
  | 'spotify'
  | 'apple'
  | 'icloud'
  | 'hostinger'
  | 'fastmail'
  | 'zoho'
  | 'yahoo'
  | 'namecheap'
  | 'imap'
  | 'ics'
  | 'x'
  | 'instagram'
  | 'youtube'
  | 'facebook'
  | 'linkedin'
  | 'paypal'
  | 'venmo'
  | 'chase'
  | 'coinbase'
  | 'feedly'
  | 'reddit'
  | 'substack'
  | 'wikipedia'
  | 'khan'
  | 'portal';

/**
 * Official third-party trademark hex colors kept in one table for clean SVG rendering.
 * Every color line carries an explicit palette-allow annotation because official partner marks
 * must preserve trademark hues independently of DayFlow's UI/data token palette.
 */
const BRAND = {
  white: '#FFFFFF' /* palette-allow: official brand mark contrast white */,
  inkDark: '#191919' /* palette-allow: official brand mark contrast ink */,
  googleBlue: '#4285F4' /* palette-allow: official Google brand color */,
  googleBlueDark: '#1967D2' /* palette-allow: official Google brand color */,
  googleGreen: '#34A853' /* palette-allow: official Google brand color */,
  googleGreenDark: '#188038' /* palette-allow: official Google brand color */,
  googleYellow: '#FBBC04' /* palette-allow: official Google brand color */,
  googleRed: '#EA4335' /* palette-allow: official Google brand color */,
  gmailRedDark: '#C5221F' /* palette-allow: official Gmail brand color */,
  meetGreen: '#00AC47' /* palette-allow: official Google Meet brand color */,
  meetGreenDark: '#00832D' /* palette-allow: official Google Meet brand color */,
  driveBlue: '#0066DA' /* palette-allow: official Google Drive brand color */,
  driveBlueLight: '#2684FC' /* palette-allow: official Google Drive brand color */,
  classroomGreen: '#0F9D58' /* palette-allow: official Google Classroom color */,
  classroomGold: '#F4B400' /* palette-allow: official Google Classroom color */,
  scholarBlueDark: '#356AC3' /* palette-allow: official Google Scholar color */,
  scholarBlueLight: '#A0C3FF' /* palette-allow: official Google Scholar color */,
  scholarBlueMid: '#76A7FA' /* palette-allow: official Google Scholar color */,
  geminiPurple: '#9B72CB' /* palette-allow: official Google Gemini color */,
  geminiRose: '#D96570' /* palette-allow: official Google Gemini color */,
  msRed: '#F25022' /* palette-allow: official Microsoft brand color */,
  msGreen: '#7FBA00' /* palette-allow: official Microsoft brand color */,
  msBlue: '#00A4EF' /* palette-allow: official Microsoft brand color */,
  msYellow: '#FFB900' /* palette-allow: official Microsoft brand color */,
  outlookBlue: '#0078D4' /* palette-allow: official Microsoft Outlook color */,
  outlookBlueDeep: '#0364B8' /* palette-allow: official Microsoft Outlook color */,
  outlookBlueDark: '#14447D' /* palette-allow: official Microsoft Outlook color */,
  outlookBlueLight: '#28A8EA' /* palette-allow: official Microsoft Outlook color */,
  onedriveMid: '#1490DF' /* palette-allow: official Microsoft OneDrive color */,
  teamsIndigo: '#5059C9' /* palette-allow: official Microsoft Teams color */,
  teamsLight: '#7B83EB' /* palette-allow: official Microsoft Teams color */,
  teamsDark: '#4B53BC' /* palette-allow: official Microsoft Teams color */,
  slackBlue: '#36C5F0' /* palette-allow: official Slack brand color */,
  slackGreen: '#2EB67D' /* palette-allow: official Slack brand color */,
  slackYellow: '#ECB22E' /* palette-allow: official Slack brand color */,
  slackRed: '#E01E5A' /* palette-allow: official Slack brand color */,
  zoomBlue: '#0B5CFF' /* palette-allow: official Zoom brand color */,
  discordBlurple: '#5865F2' /* palette-allow: official Discord brand color */,
  dropboxBlue: '#0061FF' /* palette-allow: official Dropbox brand color */,
  overleafGreen: '#47A141' /* palette-allow: official Overleaf brand color */,
  canvasRed: '#E13F2A' /* palette-allow: official Canvas LMS brand color */,
  blackboardSlate: '#262626' /* palette-allow: official Blackboard brand color */,
  blackboardCyan: '#00A3E0' /* palette-allow: official Blackboard accent color */,
  gradescopeTeal: '#1C7C7D' /* palette-allow: official Gradescope brand color */,
  piazzaBlue: '#3E7AAB' /* palette-allow: official Piazza brand color */,
  linearIndigo: '#5E6AD2' /* palette-allow: official Linear brand color */,
  jiraBlue: '#2684FF' /* palette-allow: official Atlassian Jira color */,
  jiraBlueDark: '#0052CC' /* palette-allow: official Atlassian Jira color */,
  figmaRed: '#F24E1E' /* palette-allow: official Figma brand color */,
  figmaCoral: '#FF7262' /* palette-allow: official Figma brand color */,
  figmaPurple: '#A259FF' /* palette-allow: official Figma brand color */,
  figmaBlue: '#1ABCFE' /* palette-allow: official Figma brand color */,
  figmaGreen: '#0ACF83' /* palette-allow: official Figma brand color */,
  workdayBlue: '#0875E1' /* palette-allow: official Workday brand color */,
  workdayOrange: '#F58220' /* palette-allow: official Workday brand color */,
  adpRed: '#D0271D' /* palette-allow: official ADP brand color */,
  gustoCoral: '#F45D48' /* palette-allow: official Gusto brand color */,
  ripplingGold: '#FDB71C' /* palette-allow: official Rippling brand color */,
  spotifyGreen: '#1DB954' /* palette-allow: official Spotify brand color */,
  icloudBlue: '#3693F3' /* palette-allow: official Apple iCloud color */,
  hostingerPurple: '#673DE6' /* palette-allow: official Hostinger brand color */,
  fastmailBlue: '#1C5AA6' /* palette-allow: official Fastmail brand color */,
  zohoRed: '#E42527' /* palette-allow: official Zoho brand color */,
  zohoGreen: '#089949' /* palette-allow: official Zoho brand color */,
  zohoBlue: '#226DB4' /* palette-allow: official Zoho brand color */,
  zohoYellow: '#F9B21D' /* palette-allow: official Zoho brand color */,
  yahooPurple: '#6001D2' /* palette-allow: official Yahoo brand color */,
  namecheapRed: '#DE3723' /* palette-allow: official Namecheap brand color */,
  namecheapOrange: '#FF8C44' /* palette-allow: official Namecheap brand color */,
  igYellow: '#F58529' /* palette-allow: official Instagram brand color */,
  igPink: '#DD2A7B' /* palette-allow: official Instagram brand color */,
  igPurple: '#8134AF' /* palette-allow: official Instagram brand color */,
  igBlue: '#515BD4' /* palette-allow: official Instagram brand color */,
  youtubeRed: '#FF0000' /* palette-allow: official YouTube brand color */,
  facebookBlue: '#1877F2' /* palette-allow: official Facebook brand color */,
  linkedinBlue: '#0A66C2' /* palette-allow: official LinkedIn brand color */,
  paypalDark: '#003087' /* palette-allow: official PayPal brand color */,
  paypalMid: '#012169' /* palette-allow: official PayPal brand color */,
  paypalLight: '#009CDE' /* palette-allow: official PayPal brand color */,
  venmoBlue: '#008CFF' /* palette-allow: official Venmo brand color */,
  chaseBlue: '#117ACA' /* palette-allow: official Chase brand color */,
  coinbaseBlue: '#0052FF' /* palette-allow: official Coinbase brand color */,
  feedlyGreen: '#2BB24C' /* palette-allow: official Feedly brand color */,
  redditOrange: '#FF4500' /* palette-allow: official Reddit brand color */,
  substackOrange: '#FF6719' /* palette-allow: official Substack brand color */,
  khanGreen: '#14BF96' /* palette-allow: official Khan Academy color */,
} as const;

const ALIAS_MAP: Readonly<Record<string, ServiceLogoId>> = {
  google: 'google',
  'google workspace': 'google',
  gmail: 'gmail',
  'google mail': 'gmail',
  gcal: 'gcal',
  calendar: 'gcal',
  'google calendar': 'gcal',
  gmeet: 'gmeet',
  meet: 'gmeet',
  'google meet': 'gmeet',
  gdrive: 'gdrive',
  drive: 'gdrive',
  'google drive': 'gdrive',
  'google-drive': 'gdrive',
  classroom: 'classroom',
  'google classroom': 'classroom',
  'google-classroom': 'classroom',
  scholar: 'scholar',
  'google scholar': 'scholar',
  gdocs: 'gdocs',
  'google docs': 'gdocs',
  gemini: 'gemini',
  'google gemini': 'gemini',
  microsoft: 'microsoft',
  'microsoft 365': 'microsoft',
  m365: 'microsoft',
  outlook: 'outlook',
  'microsoft outlook': 'outlook',
  ocal: 'ocal',
  'outlook calendar': 'ocal',
  teams: 'teams',
  'microsoft teams': 'teams',
  onedrive: 'onedrive',
  'one drive': 'onedrive',
  slack: 'slack',
  zoom: 'zoom',
  discord: 'discord',
  dropbox: 'dropbox',
  notion: 'notion',
  overleaf: 'overleaf',
  canvas: 'canvas',
  'canvas lms': 'canvas',
  blackboard: 'blackboard',
  gradescope: 'gradescope',
  piazza: 'piazza',
  github: 'github',
  linear: 'linear',
  jira: 'jira',
  figma: 'figma',
  workday: 'workday',
  adp: 'adp',
  gusto: 'gusto',
  rippling: 'rippling',
  spotify: 'spotify',
  apple: 'apple',
  'apple mail': 'icloud',
  icloud: 'icloud',
  'apple icloud': 'icloud',
  'apple icloud mail': 'icloud',
  hostinger: 'hostinger',
  fastmail: 'fastmail',
  zoho: 'zoho',
  'zoho mail': 'zoho',
  yahoo: 'yahoo',
  'yahoo mail': 'yahoo',
  namecheap: 'namecheap',
  privateemail: 'namecheap',
  imap: 'imap',
  custom: 'imap',
  'custom imap / smtp': 'imap',
  ics: 'ics',
  x: 'x',
  twitter: 'x',
  instagram: 'instagram',
  youtube: 'youtube',
  facebook: 'facebook',
  linkedin: 'linkedin',
  paypal: 'paypal',
  venmo: 'venmo',
  chase: 'chase',
  coinbase: 'coinbase',
  feedly: 'feedly',
  reddit: 'reddit',
  substack: 'substack',
  wikipedia: 'wikipedia',
  khan: 'khan',
  'khan academy': 'khan',
};

const HOST_PATTERNS: ReadonlyArray<readonly [RegExp, ServiceLogoId]> = [
  [/mail\.google\.com/i, 'gmail'],
  [/calendar\.google\.com/i, 'gcal'],
  [/meet\.google\.com/i, 'gmeet'],
  [/drive\.google\.com/i, 'gdrive'],
  [/classroom\.google\.com/i, 'classroom'],
  [/scholar\.google\.com/i, 'scholar'],
  [/docs\.google\.com/i, 'gdocs'],
  [/gemini\.google\.com/i, 'gemini'],
  [/google\.com/i, 'google'],
  [/outlook\.(?:office|live)\.com\/calendar/i, 'ocal'],
  [/outlook\.(?:office|live)\.com/i, 'outlook'],
  [/teams\.microsoft\.com/i, 'teams'],
  [/onedrive\.live\.com|sharepoint\.com/i, 'onedrive'],
  [/microsoft\.com|office\.com/i, 'microsoft'],
  [/slack\.com/i, 'slack'],
  [/zoom\.us/i, 'zoom'],
  [/discord\.com/i, 'discord'],
  [/dropbox\.com/i, 'dropbox'],
  [/notion\.so|notion\.site/i, 'notion'],
  [/overleaf\.com/i, 'overleaf'],
  [/instructure\.com|canvas\./i, 'canvas'],
  [/blackboard|anthology\.com/i, 'blackboard'],
  [/gradescope\.com/i, 'gradescope'],
  [/piazza\.com/i, 'piazza'],
  [/github\.com/i, 'github'],
  [/linear\.app/i, 'linear'],
  [/atlassian\.com|atlassian\.net|jira\./i, 'jira'],
  [/figma\.com/i, 'figma'],
  [/workday\.com|myworkday\.com/i, 'workday'],
  [/adp\.com/i, 'adp'],
  [/gusto\.com/i, 'gusto'],
  [/rippling\.com/i, 'rippling'],
  [/spotify\.com/i, 'spotify'],
  [/icloud\.com|mail\.me\.com/i, 'icloud'],
  [/apple\.com/i, 'apple'],
  [/hostinger\.com/i, 'hostinger'],
  [/fastmail\.com/i, 'fastmail'],
  [/zoho\.com/i, 'zoho'],
  [/yahoo\.com/i, 'yahoo'],
  [/privateemail\.com|namecheap\.com/i, 'namecheap'],
  [/(?:^|\/\/)(?:www\.)?(?:x|twitter)\.com/i, 'x'],
  [/instagram\.com/i, 'instagram'],
  [/youtube\.com|youtu\.be/i, 'youtube'],
  [/facebook\.com/i, 'facebook'],
  [/linkedin\.com/i, 'linkedin'],
  [/paypal\.com/i, 'paypal'],
  [/venmo\.com/i, 'venmo'],
  [/chase\.com/i, 'chase'],
  [/coinbase\.com/i, 'coinbase'],
  [/feedly\.com/i, 'feedly'],
  [/reddit\.com/i, 'reddit'],
  [/substack\.com/i, 'substack'],
  [/wikipedia\.org/i, 'wikipedia'],
  [/khanacademy\.org/i, 'khan'],
];

function stripRefPrefix(raw: string): string {
  const lower = raw.trim().toLowerCase();
  const colon = lower.indexOf(':');
  if (
    colon > 0 &&
    (lower.startsWith('preset:') || lower.startsWith('work:') || lower.startsWith('school:'))
  ) {
    return lower.slice(colon + 1);
  }
  return lower;
}

/**
 * Resolves any service id, scenario ref (`work:slack`, `preset:X`), display label, or HTTPS URL
 * to its official ServiceLogoId, falling back to `'portal'` for unrecognized custom links.
 */
export function resolveServiceLogoId(input: {
  readonly id?: string;
  readonly name?: string;
  readonly url?: string;
}): ServiceLogoId {
  if (input.id) {
    const cleaned = stripRefPrefix(input.id);
    if (ALIAS_MAP[cleaned]) return ALIAS_MAP[cleaned];
  }
  if (input.name) {
    const cleaned = input.name.trim().toLowerCase();
    if (ALIAS_MAP[cleaned]) return ALIAS_MAP[cleaned];
  }
  if (input.url) {
    for (const [pattern, logoId] of HOST_PATTERNS) {
      if (pattern.test(input.url)) return logoId;
    }
  }
  return 'portal';
}

export interface ServiceLogoProps {
  readonly id: ServiceLogoId;
  readonly size?: number;
  readonly className?: string;
}

/**
 * Crisp inline SVG official brand marks for Workspace services and configure panels.
 * Always decorative (`aria-hidden="true"`) so buttons keep their exact accessible name.
 */
function renderLogoShapes(id: ServiceLogoId, uid: string): ReactNode {
  switch (id) {
    case 'google':
      return (
        <>
          <path
            fill={BRAND.googleBlue}
            d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
          />
          <path
            fill={BRAND.googleGreen}
            d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
          />
          <path
            fill={BRAND.googleYellow}
            d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
          />
          <path
            fill={BRAND.googleRed}
            d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
          />
        </>
      );

    case 'gmail':
      return (
        <>
          <path
            fill={BRAND.googleBlue}
            d="M2.5 18.75A1.75 1.75 0 0 0 4.25 20.5H6.5V11.3L1.5 7.55v9.45c0 .97.78 1.75 1 1.75z"
          />
          <path
            fill={BRAND.googleGreen}
            d="M17.5 20.5h2.25a1.75 1.75 0 0 0 1.75-1.75V7.55l-5 3.75v9.2z"
          />
          <path
            fill={BRAND.googleYellow}
            d="M17.5 5.3v6l5-3.75V5.75A2.25 2.25 0 0 0 18.9 3.95l-1.4 1.35z"
          />
          <path fill={BRAND.googleRed} d="M6.5 11.3v-6L12 9.45 17.5 5.3v6L12 15.45 6.5 11.3z" />
          <path
            fill={BRAND.gmailRedDark}
            d="M1.5 5.75v1.8l5 3.75v-6L5.1 3.95A2.25 2.25 0 0 0 1.5 5.75z"
          />
        </>
      );

    case 'gcal':
      return (
        <>
          <rect x="3" y="3" width="18" height="18" rx="3" fill={BRAND.white} />
          <path fill={BRAND.googleBlue} d="M6 3h11v4H7v10H3V6a3 3 0 0 1 3-3z" />
          <path fill={BRAND.googleBlueDark} d="M17 3h1a3 3 0 0 1 3 3v1h-4V3z" />
          <path fill={BRAND.googleYellow} d="M17 7h4v10h-4V7z" />
          <path fill={BRAND.googleGreen} d="M7 17h10v4H7v-4z" />
          <path fill={BRAND.googleGreenDark} d="M3 17h4v4H6a3 3 0 0 1-3-3v-1z" />
          <path fill={BRAND.googleRed} d="M17 17h4l-4 4v-4z" />
          <path
            fill={BRAND.googleBlueDark}
            d="M9.1 14.3c.4.3.9.45 1.4.45.8 0 1.3-.4 1.3-1 0-.55-.4-.9-1.25-.9h-.65v-1h.6c.7 0 1.1-.35 1.1-.85 0-.45-.35-.75-.95-.75-.45 0-.9.15-1.25.4l-.5-.85c.5-.35 1.15-.6 1.9-.6 1.25 0 2.05.65 2.05 1.6 0 .65-.4 1.15-1 1.35v.05c.7.15 1.2.7 1.2 1.5 0 1.1-.95 1.9-2.4 1.9-.85 0-1.55-.25-2.05-.65l.5-.85zm6.1-3.85-1 .65-.5-.9 1.75-1.1h.95v6.2h-1.2v-4.85z"
          />
        </>
      );

    case 'gmeet':
      return (
        <>
          <path fill={BRAND.meetGreenDark} d="M14.5 12l2.9 3.3 4.1 2.4V6.3l-4.1 2.4L14.5 12z" />
          <path fill={BRAND.driveBlue} d="M2.5 16.2v2.3c0 1.1.9 2 2 2h2.3l.8-2.6-.8-1.7H2.5z" />
          <path fill={BRAND.googleRed} d="M6.8 3.5L2.5 7.8h4.3V3.5z" />
          <path fill={BRAND.googleYellow} d="M14.5 7.8V3.5h-7.7v4.3h7.7z" />
          <path
            fill={BRAND.meetGreen}
            d="M14.5 16.2H6.8v4.3h7.7c1.1 0 2-.9 2-2v-2.3h-2zM2.5 7.8v8.4h4.3V7.8H2.5z"
          />
          <path
            fill={BRAND.meetGreen}
            d="M16.5 5.5c0-1.1-.9-2-2-2v4.3h2V5.5zM14.5 7.8h2v8.4h-2V7.8z"
          />
        </>
      );

    case 'gdrive':
      return (
        <>
          <path fill={BRAND.driveBlue} d="M4.4 19.6l1.7 2.9c.3.5.8.8 1.4.8h1.9l-2.3-4-2.7.3z" />
          <path
            fill={BRAND.meetGreen}
            d="M12 6.8l-3.8-6.6c-.5.3-.9.7-1.2 1.2L1.3 11.3c-.3.5-.4 1.1-.4 1.6h7.5L12 6.8z"
          />
          <path
            fill={BRAND.googleRed}
            d="M19.6 19.6l-2.7-.3-2.3 4h1.9c.6 0 1.1-.3 1.4-.8l1.7-2.9z"
          />
          <path
            fill={BRAND.meetGreenDark}
            d="M12 6.8l3.6-6.2c-.5-.3-1.1-.4-1.7-.4h-3.8c-.6 0-1.2.1-1.7.4L12 6.8z"
          />
          <path
            fill={BRAND.driveBlueLight}
            d="M15.6 13H8.4l-4 6.6c.4.3 1 .5 1.6.5h12c.6 0 1.2-.2 1.6-.5l-4-6.6z"
          />
          <path
            fill={BRAND.googleYellow}
            d="M22.7 11.3L17 1.4c-.3-.5-.7-.9-1.2-1.2L12 6.8l3.6 6.2h7.5c0-.5-.1-1.1-.4-1.7z"
          />
        </>
      );

    case 'classroom':
      return (
        <>
          <rect x="2" y="3.5" width="20" height="17" rx="2.5" fill={BRAND.classroomGold} />
          <rect x="4" y="5.5" width="16" height="13" rx="1" fill={BRAND.classroomGreen} />
          <circle cx="12" cy="10.2" r="2" fill={BRAND.white} />
          <path fill={BRAND.white} d="M8.5 15.6c0-1.6 1.55-2.6 3.5-2.6s3.5 1 3.5 2.6v.9h-7v-.9z" />
          <circle cx="7.4" cy="11.2" r="1.3" fill={BRAND.white} opacity="0.82" />
          <circle cx="16.6" cy="11.2" r="1.3" fill={BRAND.white} opacity="0.82" />
          <rect x="14.5" y="17.1" width="3.8" height="1.2" rx="0.4" fill={BRAND.white} />
        </>
      );

    case 'scholar':
      return (
        <>
          <path fill={BRAND.googleBlue} d="M12 18.6L2 10.6 12 2.6z" />
          <path fill={BRAND.scholarBlueDark} d="M12 18.6l10-8-10-8z" />
          <circle cx="12" cy="15.2" r="5.6" fill={BRAND.scholarBlueLight} />
          <path
            fill={BRAND.scholarBlueMid}
            d="M7.6 11.7a5.6 5.6 0 0 1 8.8 0 5.6 5.6 0 0 1-8.8 0z"
          />
        </>
      );

    case 'gdocs':
      return (
        <>
          <path
            fill={BRAND.googleBlue}
            d="M14.5 2H6.5A2 2 0 0 0 4.5 4v16a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7l-5-5z"
          />
          <path fill={BRAND.googleBlueDark} d="M14.5 2v5h5l-5-5z" />
          <path fill={BRAND.white} d="M8 11.5h8v1.4H8zm0 3h8v1.4H8zm0 3h5.2v1.4H8z" />
        </>
      );

    case 'gemini':
      return (
        <>
          <defs>
            <linearGradient
              id={`${uid}-gem`}
              x1="3"
              y1="3"
              x2="21"
              y2="21"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor={BRAND.googleBlue} />
              <stop offset="55%" stopColor={BRAND.geminiPurple} />
              <stop offset="100%" stopColor={BRAND.geminiRose} />
            </linearGradient>
          </defs>
          <path
            fill={`url(#${uid}-gem)`}
            d="M12 2c.6 5.4 4.6 9.4 10 10-5.4.6-9.4 4.6-10 10-.6-5.4-4.6-9.4-10-10 5.4-.6 9.4-4.6 10-10z"
          />
        </>
      );

    case 'microsoft':
      return (
        <>
          <rect x="2.5" y="2.5" width="8.8" height="8.8" fill={BRAND.msRed} />
          <rect x="12.7" y="2.5" width="8.8" height="8.8" fill={BRAND.msGreen} />
          <rect x="2.5" y="12.7" width="8.8" height="8.8" fill={BRAND.msBlue} />
          <rect x="12.7" y="12.7" width="8.8" height="8.8" fill={BRAND.msYellow} />
        </>
      );

    case 'outlook':
      return (
        <>
          <path fill={BRAND.outlookBlueDeep} d="M14.5 3.5h5.8a1.2 1.2 0 0 1 1.2 1.2v6.6h-7V3.5z" />
          <path fill={BRAND.outlookBlue} d="M8.5 3.5h6v7.8h-6V3.5z" />
          <path
            fill={BRAND.outlookBlueLight}
            d="M8.5 11.3h13v8a1.2 1.2 0 0 1-1.2 1.2H9.7a1.2 1.2 0 0 1-1.2-1.2v-8z"
          />
          <path
            fill={BRAND.outlookBlue}
            d="M8.5 11.3l6.5 4.4 6.5-4.4v8.2l-13-.1v-8.1z"
            opacity="0.7"
          />
          <rect x="2.2" y="6.8" width="10.4" height="10.4" rx="2" fill={BRAND.outlookBlueDark} />
          <path
            fill={BRAND.white}
            d="M7.4 9.1c1.7 0 2.9 1.25 2.9 2.9s-1.2 2.9-2.9 2.9-2.9-1.25-2.9-2.9 1.2-2.9 2.9-2.9zm0 1.25c-.9 0-1.5.7-1.5 1.65s.6 1.65 1.5 1.65 1.5-.7 1.5-1.65-.6-1.65-1.5-1.65z"
          />
        </>
      );

    case 'ocal':
      return (
        <>
          <rect x="2.5" y="4" width="19" height="17" rx="2.5" fill={BRAND.outlookBlueLight} />
          <path
            fill={BRAND.outlookBlueDeep}
            d="M5 4h14a2.5 2.5 0 0 1 2.5 2.5V9H2.5V6.5A2.5 2.5 0 0 1 5 4z"
          />
          <rect x="6" y="2.2" width="2" height="3.2" rx="0.9" fill={BRAND.outlookBlueDark} />
          <rect x="16" y="2.2" width="2" height="3.2" rx="0.9" fill={BRAND.outlookBlueDark} />
          <rect x="5.5" y="11" width="3.5" height="3.2" rx="0.6" fill={BRAND.white} />
          <rect x="10.25" y="11" width="3.5" height="3.2" rx="0.6" fill={BRAND.white} />
          <rect x="15" y="11" width="3.5" height="3.2" rx="0.6" fill={BRAND.white} />
          <rect x="5.5" y="15.5" width="3.5" height="3.2" rx="0.6" fill={BRAND.white} />
          <rect x="10.25" y="15.5" width="3.5" height="3.2" rx="0.6" fill={BRAND.outlookBlueDark} />
          <rect
            x="15"
            y="15.5"
            width="3.5"
            height="3.2"
            rx="0.6"
            fill={BRAND.white}
            opacity="0.82"
          />
        </>
      );

    case 'teams':
      return (
        <>
          <circle cx="18.2" cy="7.3" r="2.2" fill={BRAND.teamsIndigo} />
          <path
            fill={BRAND.teamsIndigo}
            d="M15.8 10.6h4.5c.9 0 1.7.7 1.7 1.6v4.1a3.2 3.2 0 0 1-3.2 3.2h-1a3.2 3.2 0 0 1-2-.7v-8.2z"
          />
          <circle cx="13.2" cy="6.2" r="2.8" fill={BRAND.teamsLight} />
          <path
            fill={BRAND.teamsLight}
            d="M8.8 10.2h8.2c.9 0 1.6.7 1.6 1.6v5.1a4.7 4.7 0 0 1-9.4 0v-6.7z"
          />
          <rect x="2" y="7" width="10.4" height="10.4" rx="2" fill={BRAND.teamsDark} />
          <path fill={BRAND.white} d="M4.6 9.6h5.2v1.35H7.95v4.15H6.45v-4.15H4.6V9.6z" />
        </>
      );

    case 'onedrive':
      return (
        <>
          <path fill={BRAND.outlookBlueDeep} d="M9.6 8.3a5.2 5.2 0 0 1 9.5 1.8l-5.7 3.2-3.8-5z" />
          <path
            fill={BRAND.outlookBlue}
            d="M15.6 10.1a4.2 4.2 0 0 1 6.3 3.7c0 2.1-1.6 3.9-3.7 4.1l-6.4-3.7 3.8-4.1z"
          />
          <path
            fill={BRAND.onedriveMid}
            d="M6.4 10.4a4.6 4.6 0 0 1 8.3-1.4l-2.9 5.2-7.5 3.1a3.7 3.7 0 0 1 2.1-6.9z"
          />
          <path
            fill={BRAND.outlookBlueLight}
            d="M11.8 14.2l6.4 3.7H6.1a3.6 3.6 0 0 1-1.8-.6l7.5-3.1z"
          />
        </>
      );

    case 'slack':
      return (
        <>
          <path
            fill={BRAND.slackRed}
            d="M6.1 14.9a2 2 0 1 1-2-2h2v2zm1 0a2 2 0 1 1 4 0v5a2 2 0 1 1-4 0v-5z"
          />
          <path
            fill={BRAND.slackBlue}
            d="M9.1 6.1a2 2 0 1 1 2-2v2h-2zm0 1a2 2 0 1 1 0 4h-5a2 2 0 1 1 0-4h5z"
          />
          <path
            fill={BRAND.slackGreen}
            d="M17.9 9.1a2 2 0 1 1 2 2h-2v-2zm-1 0a2 2 0 1 1-4 0v-5a2 2 0 1 1 4 0v5z"
          />
          <path
            fill={BRAND.slackYellow}
            d="M14.9 17.9a2 2 0 1 1-2 2v-2h2zm0-1a2 2 0 1 1 0-4h5a2 2 0 1 1 0 4h-5z"
          />
        </>
      );

    case 'zoom':
      return (
        <>
          <rect x="2" y="2" width="20" height="20" rx="5.2" fill={BRAND.zoomBlue} />
          <path
            fill={BRAND.white}
            d="M5.6 9.3c0-.8.65-1.45 1.45-1.45h5.8c1.1 0 2 .9 2 2v4.85c0 .8-.65 1.45-1.45 1.45h-5.8c-1.1 0-2-.9-2-2V9.3zm10.2 1.35l2.75-2.05c.3-.22.75 0 .75.38v6.04c0 .38-.45.6-.75.38l-2.75-2.05v-2.7z"
          />
        </>
      );

    case 'discord':
      return (
        <path
          fill={BRAND.discordBlurple}
          d="M19.7 5.3a17.5 17.5 0 0 0-4.3-1.35c-.2.35-.4.8-.55 1.15a16 16 0 0 0-5.7 0c-.15-.35-.35-.8-.55-1.15A17.4 17.4 0 0 0 4.3 5.3C1.55 9.45.8 13.5 1.15 17.5a17.7 17.7 0 0 0 5.3 2.7c.42-.58.8-1.2 1.12-1.86-.62-.23-1.2-.52-1.76-.85.15-.11.3-.22.43-.34 3.4 1.58 7.1 1.58 10.46 0 .14.12.28.23.43.34-.56.33-1.14.62-1.76.85.32.66.7 1.28 1.12 1.86a17.6 17.6 0 0 0 5.3-2.7c.45-4.6-.75-8.65-2.09-12.2zM8.45 15c-1.02 0-1.85-.95-1.85-2.1s.82-2.1 1.85-2.1 1.88.95 1.85 2.1c0 1.15-.82 2.1-1.85 2.1zm7.1 0c-1.02 0-1.85-.95-1.85-2.1s.82-2.1 1.85-2.1 1.88.95 1.85 2.1c0 1.15-.82 2.1-1.85 2.1z"
        />
      );

    case 'dropbox':
      return (
        <path
          fill={BRAND.dropboxBlue}
          d="M7.2 3.2L1.8 6.7l5.4 3.5L12 6.7 7.2 3.2zm9.6 0L12 6.7l4.8 3.5 5.4-3.5-5.4-3.5zM1.8 13.7l5.4 3.5 4.8-3.5-4.8-3.5-5.4 3.5zm15-3.5L12 13.7l4.8 3.5 5.4-3.5-5.4-3.5zM12 15l-4.8 3.4L12 21.6l4.8-3.2L12 15z"
        />
      );

    case 'notion':
      return (
        <>
          <path
            fill={BRAND.white}
            stroke={BRAND.inkDark}
            strokeWidth="1.5"
            strokeLinejoin="round"
            d="M4.2 5.3l11.2-.9c.8-.06 1.2.12 1.8.56l2.4 1.7c.4.3.5.5.5 1v11.6c0 .7-.25 1.1-1.1 1.15l-12.5.75c-.65.04-1-.1-1.4-.55L3.3 18.2c-.35-.45-.5-.8-.5-1.35V6.6c0-.7.3-1.22 1.4-1.3z"
          />
          <path
            fill={BRAND.inkDark}
            d="M8.8 17.5v-7.9l1.7-.1 4.1 5.6V9.3l1.4-.1v7.8l-1.6.1-4.2-5.7v6l-1.4.1z"
          />
        </>
      );

    case 'overleaf':
      return (
        <path
          fill={BRAND.overleafGreen}
          d="M19.8 3.2c-4.7-.1-9.2 2-11.5 5.8-1.4 2.3-1.4 5.2-.1 7.4-.9 1-1.8 2.2-2.2 3.7a.85.85 0 0 0 1.6.45c.4-1.2 1.1-2.1 1.8-2.9 1.6.8 3.5 1 5.3.4 4.3-1.4 6.5-6.7 6.3-13.7a1.15 1.15 0 0 0-1.2-1.15zm-5.6 12.1c-1.5.5-3.1.2-4.2-.6 1.5-1.3 3.4-2.5 5.8-3.4a.75.75 0 0 0-.55-1.4c-2.6 1-4.8 2.3-6.5 3.9-.6-1.5-.5-3.3.4-4.7 1.8-2.9 5.2-4.5 8.9-4.5-.2 5.4-1.7 9.4-3.9 10.7z"
        />
      );

    case 'canvas':
      return (
        <g fill={BRAND.canvasRed}>
          <circle cx="12" cy="4.2" r="2.1" />
          <circle cx="17.5" cy="6.5" r="2.1" />
          <circle cx="19.8" cy="12" r="2.1" />
          <circle cx="17.5" cy="17.5" r="2.1" />
          <circle cx="12" cy="19.8" r="2.1" />
          <circle cx="6.5" cy="17.5" r="2.1" />
          <circle cx="4.2" cy="12" r="2.1" />
          <circle cx="6.5" cy="6.5" r="2.1" />
          <circle cx="12" cy="7.6" r="1.05" />
          <circle cx="15.1" cy="8.9" r="1.05" />
          <circle cx="16.4" cy="12" r="1.05" />
          <circle cx="15.1" cy="15.1" r="1.05" />
          <circle cx="12" cy="16.4" r="1.05" />
          <circle cx="8.9" cy="15.1" r="1.05" />
          <circle cx="7.6" cy="12" r="1.05" />
          <circle cx="8.9" cy="8.9" r="1.05" />
        </g>
      );

    case 'blackboard':
      return (
        <>
          <rect x="2" y="2.5" width="20" height="19" rx="4" fill={BRAND.blackboardSlate} />
          <path
            fill={BRAND.white}
            d="M6 7h3.8c1.6 0 2.6.8 2.6 2 0 .8-.5 1.4-1.2 1.7.9.25 1.5.95 1.5 1.9 0 1.4-1.1 2.2-2.8 2.2H6V7zm2 3.1h1.5c.6 0 1-.3 1-.8s-.4-.8-1-.8H8v1.6zm0 3.1h1.7c.7 0 1.1-.35 1.1-.9s-.4-.9-1.1-.9H8v1.8zm6-6.2h1.8v2.5c.4-.45 1-.7 1.7-.7 1.6 0 2.7 1.25 2.7 3s-1.1 3-2.7 3c-.75 0-1.35-.3-1.75-.75v.6H14V7zm3 6.3c.75 0 1.3-.6 1.3-1.5s-.55-1.5-1.3-1.5-1.3.6-1.3 1.5.55 1.5 1.3 1.5z"
          />
          <rect x="6" y="17.2" width="12" height="1.5" rx="0.75" fill={BRAND.blackboardCyan} />
        </>
      );

    case 'gradescope':
      return (
        <>
          <rect x="2" y="2" width="20" height="20" rx="4.5" fill={BRAND.gradescopeTeal} />
          <rect x="5.3" y="13.8" width="2.4" height="4.4" rx="0.5" fill={BRAND.white} />
          <rect x="9.1" y="11" width="2.4" height="7.2" rx="0.5" fill={BRAND.white} />
          <rect x="12.9" y="8.2" width="2.4" height="10" rx="0.5" fill={BRAND.white} />
          <rect x="16.7" y="5.8" width="2.4" height="12.4" rx="0.5" fill={BRAND.white} />
        </>
      );

    case 'piazza':
      return (
        <>
          <rect x="2" y="2" width="20" height="20" rx="4.5" fill={BRAND.piazzaBlue} />
          <path
            fill={BRAND.white}
            d="M8.5 7.2h2.4l.15 1.1c.65-.8 1.6-1.3 2.8-1.3 2.3 0 3.95 1.8 3.95 4.35s-1.7 4.45-4 4.45c-1.1 0-2-.4-2.65-1.1v4.1H8.5V7.2zm4.6 6.45c1.25 0 2.05-.9 2.05-2.25s-.8-2.2-2.05-2.2c-1.2 0-2.05.9-2.05 2.2s.85 2.25 2.05 2.25z"
          />
        </>
      );

    case 'github':
      return (
        <path
          fill="currentColor"
          fillRule="evenodd"
          clipRule="evenodd"
          d="M12 2C6.48 2 2 6.58 2 12.23c0 4.52 2.87 8.35 6.84 9.7.5.1.68-.22.68-.49 0-.24-.01-.88-.01-1.73-2.78.62-3.37-1.37-3.37-1.37-.45-1.18-1.11-1.5-1.11-1.5-.91-.63.07-.62.07-.62 1 .07 1.53 1.06 1.53 1.06.89 1.56 2.34 1.11 2.91.85.09-.66.35-1.11.63-1.37-2.22-.26-4.56-1.14-4.56-5.07 0-1.12.39-2.03 1.03-2.75-.1-.26-.45-1.3.1-2.71 0 0 .84-.27 2.75 1.05A9.38 9.38 0 0 1 12 6.96c.85 0 1.71.12 2.51.35 1.91-1.32 2.75-1.05 2.75-1.05.55 1.41.2 2.45.1 2.71.64.72 1.03 1.63 1.03 2.75 0 3.94-2.34 4.81-4.57 5.06.36.32.68.94.68 1.9 0 1.37-.01 2.48-.01 2.82 0 .27.18.6.69.49A10.22 10.22 0 0 0 22 12.23C22 6.58 17.52 2 12 2z"
        />
      );

    case 'linear':
      return (
        <path
          fill={BRAND.linearIndigo}
          d="M3.15 14.32l6.53 6.53a9.9 9.9 0 0 1-6.53-6.53zm-.48-2.85l9.86 9.86c.73-.04 1.44-.16 2.13-.35L3.02 9.34c-.19.69-.31 1.4-.35 2.13zm1.07-4.02l12.81 12.81c.57-.3 1.1-.66 1.6-1.06L4.8 5.85c-.4.5-.76 1.03-1.06 1.6zm2.57-2.8L19.35 17.7A9.97 9.97 0 0 0 6.31 4.65z"
        />
      );

    case 'jira':
      return (
        <>
          <defs>
            <linearGradient
              id={`${uid}-jira1`}
              x1="12"
              y1="7"
              x2="6"
              y2="14"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor={BRAND.jiraBlueDark} />
              <stop offset="100%" stopColor={BRAND.jiraBlue} />
            </linearGradient>
            <linearGradient
              id={`${uid}-jira2`}
              x1="12"
              y1="15"
              x2="17"
              y2="10"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor={BRAND.jiraBlueDark} />
              <stop offset="100%" stopColor={BRAND.jiraBlue} />
            </linearGradient>
          </defs>
          <path
            fill={BRAND.jiraBlue}
            d="M21.4 11.1L12.9 2.6 12 1.7 5.5 8.2 2.6 11.1a1.25 1.25 0 0 0 0 1.8l5.9 5.9L12 22.3l6.5-6.5.1-.1 2.8-2.8a1.25 1.25 0 0 0 0-1.8zM12 14.9L9.1 12 12 9.1 14.9 12 12 14.9z"
          />
          <path
            fill={`url(#${uid}-jira1)`}
            d="M12 9.1A4.8 4.8 0 0 1 11.98 2.3L5.5 8.8l3.6 3.6L12 9.1z"
          />
          <path
            fill={`url(#${uid}-jira2)`}
            d="M14.9 12L12 14.9a4.8 4.8 0 0 1 0 6.8l6.5-6.5-3.6-3.2z"
          />
        </>
      );

    case 'figma':
      return (
        <>
          <path
            fill={BRAND.figmaGreen}
            d="M8.5 22a3.5 3.5 0 0 0 3.5-3.5V15H8.5a3.5 3.5 0 0 0 0 7z"
          />
          <path
            fill={BRAND.figmaPurple}
            d="M5 11.5A3.5 3.5 0 0 1 8.5 8H12v7H8.5A3.5 3.5 0 0 1 5 11.5z"
          />
          <path
            fill={BRAND.figmaRed}
            d="M5 4.5A3.5 3.5 0 0 1 8.5 1H12v7H8.5A3.5 3.5 0 0 1 5 4.5z"
          />
          <path fill={BRAND.figmaCoral} d="M12 1h3.5a3.5 3.5 0 0 1 0 7H12V1z" />
          <circle cx="15.5" cy="11.5" r="3.5" fill={BRAND.figmaBlue} />
        </>
      );

    case 'workday':
      return (
        <>
          <path
            fill="none"
            stroke={BRAND.workdayOrange}
            strokeWidth="2.4"
            strokeLinecap="round"
            d="M5.5 9.2a7.2 7.2 0 0 1 13 0"
          />
          <path
            fill={BRAND.workdayBlue}
            d="M4.2 11.4h2.5l1.6 5.6 1.8-5.6h2.2l1.8 5.6 1.6-5.6h2.5l-2.8 8.6h-2.3l-1.9-5.5-1.9 5.5H7l-2.8-8.6z"
          />
        </>
      );

    case 'adp':
      return (
        <>
          <rect x="1.5" y="4.5" width="21" height="15" rx="3.5" fill={BRAND.adpRed} />
          <path
            fill={BRAND.white}
            d="M4.3 15.2l2.1-6.4h1.7l2.1 6.4H8.6l-.35-1.2H6.2l-.35 1.2H4.3zm2.3-2.4h1.35l-.68-2.3-.67 2.3zm4.3-4h2.3c1.9 0 3.1 1.25 3.1 3.2s-1.2 3.2-3.1 3.2h-2.3V8.8zm1.5 1.3v3.8h.75c1.05 0 1.6-.75 1.6-1.9s-.55-1.9-1.6-1.9h-.75zm4.6-1.3h2.4c1.3 0 2.15.8 2.15 2.05s-.85 2.05-2.15 2.05h-.9v2.3H17V8.8zm1.5 1.25v1.6h.85c.5 0 .8-.3.8-.8s-.3-.8-.8-.8h-.85z"
          />
        </>
      );

    case 'gusto':
      return (
        <>
          <rect x="2" y="2" width="20" height="20" rx="5" fill={BRAND.gustoCoral} />
          <path
            fill={BRAND.white}
            d="M15.8 7.5v7.6c0 2.55-1.75 4.1-4.35 4.1-1.6 0-2.95-.55-3.75-1.45l1.2-1.45c.6.65 1.4 1.05 2.45 1.05 1.5 0 2.4-.8 2.4-2.25v-.65c-.6.65-1.45 1.05-2.55 1.05-2.15 0-3.75-1.65-3.75-4.05s1.6-4.1 3.75-4.1c1.15 0 2 .45 2.6 1.15V7.5h2zm-2 3.95c0-1.35-.85-2.25-2.05-2.25s-2.05.9-2.05 2.25.85 2.2 2.05 2.2 2.05-.9 2.05-2.2z"
          />
        </>
      );

    case 'rippling':
      return (
        <path
          fill={BRAND.ripplingGold}
          d="M3.2 5.4c2.3 1.4 4.1 1.4 6.4 0 2.3-1.4 4.1-1.4 6.4 0 1.4.85 2.9 1.1 4.8.5v2.6c-1.9.6-3.4.35-4.8-.5-2.3-1.4-4.1-1.4-6.4 0-2.3 1.4-4.1 1.4-6.4 0V5.4zm0 5.3c2.3 1.4 4.1 1.4 6.4 0 2.3-1.4 4.1-1.4 6.4 0 1.4.85 2.9 1.1 4.8.5v2.6c-1.9.6-3.4.35-4.8-.5-2.3-1.4-4.1-1.4-6.4 0-2.3 1.4-4.1 1.4-6.4 0v-2.6zm0 5.3c2.3 1.4 4.1 1.4 6.4 0 2.3-1.4 4.1-1.4 6.4 0 1.4.85 2.9 1.1 4.8.5v2.6c-1.9.6-3.4.35-4.8-.5-2.3-1.4-4.1-1.4-6.4 0-2.3 1.4-4.1 1.4-6.4 0V16z"
        />
      );

    case 'spotify':
      return (
        <>
          <circle cx="12" cy="12" r="10" fill={BRAND.spotifyGreen} />
          <path
            fill="none"
            stroke={BRAND.inkDark}
            strokeWidth="1.75"
            strokeLinecap="round"
            d="M6.8 9.6c3.4-1 7.6-.8 10.6 1M7.7 12.8c2.8-.8 6.2-.6 8.7.9M8.5 15.8c2.2-.6 4.9-.4 7 .8"
          />
        </>
      );

    case 'apple':
      return (
        <path
          fill="currentColor"
          d="M16.36 12.7c-.02-2.1 1.72-3.12 1.8-3.17-.98-1.44-2.51-1.63-3.05-1.66-1.29-.13-2.53.76-3.19.76-.66 0-1.67-.74-2.75-.72-1.42.02-2.73.83-3.46 2.1-1.48 2.56-.38 6.35 1.06 8.43.7 1.02 1.54 2.16 2.64 2.12 1.06-.04 1.46-.68 2.74-.68 1.28 0 1.64.68 2.76.66 1.14-.02 1.86-1.03 2.56-2.05.81-1.18 1.14-2.32 1.16-2.38-.03-.01-2.25-.86-2.27-3.41zM14.27 6.5c.58-.71.98-1.7.87-2.68-.84.03-1.87.56-2.47 1.27-.54.62-1.01 1.62-.89 2.58.94.07 1.9-.48 2.49-1.17z"
        />
      );

    case 'icloud':
      return (
        <path
          fill={BRAND.icloudBlue}
          d="M6.8 18.8h10.8a4.2 4.2 0 0 0 .8-8.33 5.5 5.5 0 0 0-10.52-1.5A3.95 3.95 0 0 0 6.8 18.8z"
        />
      );

    case 'hostinger':
      return (
        <path
          fill={BRAND.hostingerPurple}
          d="M5 2.5l4.2 2.4v5.7l5.6 3.2V8.1L19 5.7v15.8l-4.2-2.4v-5.7l-5.6-3.2v5.7L5 18.3V2.5z"
        />
      );

    case 'fastmail':
      return (
        <>
          <path
            fill={BRAND.fastmailBlue}
            d="M2.5 6.5L12 13l9.5-6.5V18a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 18V6.5z"
          />
          <path
            fill={BRAND.classroomGold}
            d="M4 4.5h16a1.5 1.5 0 0 1 1.5 1.5v.5L12 13 2.5 6.5V6A1.5 1.5 0 0 1 4 4.5z"
          />
        </>
      );

    case 'zoho':
      return (
        <>
          <rect
            x="2"
            y="7"
            width="6.2"
            height="6.2"
            rx="1.2"
            fill={BRAND.zohoRed}
            transform="rotate(-10 5.1 10.1)"
          />
          <rect
            x="7"
            y="10.2"
            width="6.2"
            height="6.2"
            rx="1.2"
            fill={BRAND.zohoGreen}
            transform="rotate(8 10.1 13.3)"
          />
          <rect
            x="11.8"
            y="6.8"
            width="6.2"
            height="6.2"
            rx="1.2"
            fill={BRAND.zohoBlue}
            transform="rotate(-6 14.9 9.9)"
          />
          <rect
            x="16"
            y="10.2"
            width="6.2"
            height="6.2"
            rx="1.2"
            fill={BRAND.zohoYellow}
            transform="rotate(9 19.1 13.3)"
          />
        </>
      );

    case 'yahoo':
      return (
        <>
          <rect x="2" y="2" width="20" height="20" rx="5" fill={BRAND.yahooPurple} />
          <path
            fill={BRAND.white}
            d="M5.6 8.2h2.4l1.95 4.4 2-4.4h2.3l-4.4 9.5H7.6l1.2-2.6-3.2-6.9zm9.95-.4h2.25l-.55 5.6h-1.15l-.55-5.6zm1.12 6.8a1.25 1.25 0 1 1 0 2.5 1.25 1.25 0 0 1 0-2.5z"
          />
        </>
      );

    case 'namecheap':
      return (
        <>
          <path
            fill={BRAND.namecheapRed}
            d="M3.2 15.6c-1.1-1.9-.4-4.4 1.5-5.5 1.5-.85 3.3-.6 4.6.5l5.5 4.8c1.1 1 2.7 1.1 3.9.2 1.2-.9 1.6-2.5.9-3.9l1.2-2.1c1.7 2.2 1.5 5.4-.6 7.3-2 1.8-5.1 1.8-7.1 0l-5.6-4.9c-.8-.7-2-.7-2.8 0-.8.7-.9 1.9-.3 2.8l-1.2.8z"
          />
          <path
            fill={BRAND.namecheapOrange}
            d="M20.8 8.4c1.1 1.9.4 4.4-1.5 5.5-1.5.85-3.3.6-4.6-.5L9.2 8.6c-1.1-1-2.7-1.1-3.9-.2-1.2.9-1.6 2.5-.9 3.9l-1.2 2.1c-1.7-2.2-1.5-5.4.6-7.3 2-1.8 5.1-1.8 7.1 0l5.6 4.9c.8.7 2 .7 2.8 0 .8-.7.9-1.9.3-2.8l1.2-.8z"
          />
        </>
      );

    case 'imap':
      return (
        <g
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <rect x="2.5" y="4.5" width="19" height="15" rx="2.5" />
          <path d="M3.5 6.5 12 12.8l8.5-6.3" />
        </g>
      );

    case 'ics':
      return (
        <g
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <rect x="3" y="4.5" width="18" height="16.5" rx="2.5" />
          <path d="M8 2.5v4M16 2.5v4M3 9.5h18M8 14h3M8 17.2h6" />
        </g>
      );

    case 'x':
      return (
        <path
          fill="currentColor"
          d="M18.24 2.25h3.31l-7.23 8.26 8.5 11.24h-6.66l-5.21-6.82-5.97 6.82H1.67l7.73-8.84L1.25 2.25h6.83l4.71 6.23 5.45-6.23zm-1.16 17.52h1.83L7.08 4.13H5.12l11.96 15.64z"
        />
      );

    case 'instagram':
      return (
        <>
          <defs>
            <linearGradient
              id={`${uid}-ig`}
              x1="3"
              y1="21"
              x2="21"
              y2="3"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor={BRAND.igYellow} />
              <stop offset="40%" stopColor={BRAND.igPink} />
              <stop offset="72%" stopColor={BRAND.igPurple} />
              <stop offset="100%" stopColor={BRAND.igBlue} />
            </linearGradient>
          </defs>
          <rect x="2" y="2" width="20" height="20" rx="5.5" fill={`url(#${uid}-ig)`} />
          <rect
            x="5.8"
            y="5.8"
            width="12.4"
            height="12.4"
            rx="3.4"
            fill="none"
            stroke={BRAND.white}
            strokeWidth="1.7"
          />
          <circle cx="12" cy="12" r="3" fill="none" stroke={BRAND.white} strokeWidth="1.7" />
          <circle cx="15.8" cy="8.2" r="1" fill={BRAND.white} />
        </>
      );

    case 'youtube':
      return (
        <>
          <path
            fill={BRAND.youtubeRed}
            d="M22.5 7.4a2.8 2.8 0 0 0-2-2C18.7 4.9 12 4.9 12 4.9s-6.7 0-8.5.5a2.8 2.8 0 0 0-2 2C1 9.2 1 12 1 12s0 2.8.5 4.6a2.8 2.8 0 0 0 2 2c1.8.5 8.5.5 8.5.5s6.7 0 8.5-.5a2.8 2.8 0 0 0 2-2c.5-1.8.5-4.6.5-4.6s0-2.8-.5-4.6z"
          />
          <path fill={BRAND.white} d="M9.8 15.1V8.9l5.5 3.1-5.5 3.1z" />
        </>
      );

    case 'facebook':
      return (
        <>
          <circle cx="12" cy="12" r="10" fill={BRAND.facebookBlue} />
          <path
            fill={BRAND.white}
            d="M15.4 15.3l.45-2.95h-2.8v-1.9c0-.8.4-1.6 1.65-1.6H16V6.35S14.8 6.15 13.7 6.15c-2.35 0-3.9 1.4-3.9 3.95v2.25H7.2v2.95h2.6v6.6a10.4 10.4 0 0 0 3.25 0v-6.6h2.35z"
          />
        </>
      );

    case 'linkedin':
      return (
        <>
          <rect x="2" y="2" width="20" height="20" rx="3.5" fill={BRAND.linkedinBlue} />
          <circle cx="7.2" cy="7.3" r="1.45" fill={BRAND.white} />
          <path
            fill={BRAND.white}
            d="M6 10h2.4v8H6v-8zm4.2 0h2.3v1.1h.03c.32-.6 1.1-1.25 2.27-1.25 2.43 0 2.9 1.6 2.9 3.68V18h-2.4v-3.9c0-.93-.02-2.13-1.3-2.13-1.3 0-1.5 1.02-1.5 2.06V18h-2.4v-8z"
          />
        </>
      );

    case 'paypal':
      return (
        <>
          <path
            fill={BRAND.paypalDark}
            d="M7.6 3h6.2c3.1 0 4.9 1.5 4.4 4.5-.5 3.4-2.8 5.1-6.1 5.1H9.9l-.9 5.8H5.3L7.6 3z"
          />
          <path
            fill={BRAND.paypalLight}
            d="M10.4 7.8h5.3c2.5 0 4 1.3 3.6 3.9-.4 2.8-2.3 4.3-5.1 4.3h-1.8l-.8 5h-3.1l1.9-13.2z"
          />
          <path
            fill={BRAND.paypalMid}
            d="M10.4 7.8l-.8 4.8h2.5c2.2 0 4-.8 4.9-2.4-.5-1.5-1.7-2.4-3.7-2.4h-2.9z"
          />
        </>
      );

    case 'venmo':
      return (
        <>
          <rect x="2" y="2" width="20" height="20" rx="5" fill={BRAND.venmoBlue} />
          <path
            fill={BRAND.white}
            d="M17.2 6.5c.45.75.65 1.55.65 2.55 0 3.15-2.7 7.25-4.9 10.1H8.4L6.6 7.3l4.1-.4.95 7.6c.9-1.45 2-3.75 2-5.3 0-.85-.15-1.45-.4-1.95l3.95-.75z"
          />
        </>
      );

    case 'chase':
      return (
        <path
          fill={BRAND.chaseBlue}
          d="M9.1 2.5h6.7l4.7 4.7H9.1V2.5zm12.4 6.6v6.7l-4.7 4.7V9.1h4.7zm-6.6 12.4H8.2l-4.7-4.7h11.4v4.7zM2.5 14.9V8.2l4.7-4.7v11.4H2.5z"
        />
      );

    case 'coinbase':
      return (
        <>
          <circle cx="12" cy="12" r="10" fill={BRAND.coinbaseBlue} />
          <path
            fill={BRAND.white}
            d="M12 7.2a4.8 4.8 0 1 0 4.55 6.3h-2.6a2.35 2.35 0 1 1 0-3h2.6A4.8 4.8 0 0 0 12 7.2z"
          />
        </>
      );

    case 'feedly':
      return (
        <>
          <path
            fill={BRAND.feedlyGreen}
            d="M10.8 2.6a1.7 1.7 0 0 1 2.4 0l8.2 8.2a1.7 1.7 0 0 1 0 2.4l-6.2 6.2a2.2 2.2 0 0 1-1.55.65h-3.3a2.2 2.2 0 0 1-1.55-.65l-6.2-6.2a1.7 1.7 0 0 1 0-2.4l8.2-8.2z"
          />
          <path
            fill={BRAND.white}
            d="M7.6 11.7l4.4-4.4 1.3 1.3-4.4 4.4-1.3-1.3zm2.6 2.6l4.4-4.4 1.3 1.3-4.4 4.4-1.3-1.3zm2.6 2.6l2.2-2.2 1.3 1.3-2.2 2.2-1.3-1.3z"
          />
        </>
      );

    case 'reddit':
      return (
        <>
          <circle cx="12" cy="12" r="10" fill={BRAND.redditOrange} />
          <path
            fill={BRAND.white}
            d="M18.2 12a1.45 1.45 0 0 0-2.45-1.05 7.1 7.1 0 0 0-3.65-1.15l.65-2.95 2.05.45a1.05 1.05 0 1 0 .2-.95l-2.3-.5a.5.5 0 0 0-.6.38l-.75 3.45a7.1 7.1 0 0 0-3.7 1.17A1.45 1.45 0 1 0 6.1 13.3a2.8 2.8 0 0 0-.05.55c0 2.65 2.7 4.8 6 4.8s6-2.15 6-4.8c0-.2-.02-.38-.05-.55a1.45 1.45 0 0 0 .2-1.3z"
          />
          <circle cx="9.6" cy="13.2" r="1.05" fill={BRAND.redditOrange} />
          <circle cx="14.4" cy="13.2" r="1.05" fill={BRAND.redditOrange} />
          <path
            fill="none"
            stroke={BRAND.redditOrange}
            strokeWidth="1.15"
            strokeLinecap="round"
            d="M9.6 15.8c.75.6 1.6.85 2.4.85s1.65-.25 2.4-.85"
          />
        </>
      );

    case 'substack':
      return (
        <path
          fill={BRAND.substackOrange}
          d="M3.5 3h17v2.6h-17V3zm0 4.6h17v2.6h-17V7.6zm0 4.6h17V21L12 16.3 3.5 21v-8.8z"
        />
      );

    case 'wikipedia':
      return (
        <path
          fill="none"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M2.8 6.5l4 11.5L11.5 8l4.7 10 4-11.5"
        />
      );

    case 'khan':
      return (
        <>
          <path fill={BRAND.khanGreen} d="M12 2.2l8.5 4.9v9.8L12 21.8l-8.5-4.9V7.1L12 2.2z" />
          <circle cx="12" cy="8.2" r="2.05" fill={BRAND.white} />
          <path
            fill={BRAND.white}
            d="M7.2 12.2c.2 2.8 2.2 4.8 4.8 4.8s4.6-2 4.8-4.8c-1.8.2-3.4 1.1-4.8 2.5-1.4-1.4-3-2.3-4.8-2.5z"
          />
        </>
      );

    default:
      return (
        <g
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M3.5 12h17M12 3a13 13 0 0 1 0 18M12 3a13 13 0 0 0 0 18" />
        </g>
      );
  }
}

/**
 * Crisp inline SVG official brand marks for Workspace services and configure panels.
 * Always decorative (`aria-hidden="true"`) so buttons keep their exact accessible name.
 */
export function ServiceLogo({ id, size = 18, className }: ServiceLogoProps): JSX.Element {
  const uid = useId();
  const rootClass = className ? `df-service-logo ${className}` : 'df-service-logo';
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className={rootClass}
      aria-hidden="true"
      focusable="false"
      data-service-logo={id}
    >
      {renderLogoShapes(id, uid)}
    </svg>
  );
}
