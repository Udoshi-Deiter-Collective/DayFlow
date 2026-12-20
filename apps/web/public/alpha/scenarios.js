window.alphaScenarios = (() => {
  const STORAGE_KEY = 'df_alpha_scenarios_v1';
  const PER_SCENARIO_SERVICE_LIMIT = 16;

  const SCENARIOS = [
    {
      id: 'personal',
      label: 'Personal',
      icon: 'user',
      description: 'Lifestyle, local updates, personal interests, and bills & finance.',
    },
    {
      id: 'work',
      label: 'Work',
      icon: 'briefcase',
      description: 'Payroll, work email & calendar, collaboration, and career tools.',
    },
    {
      id: 'school',
      label: 'School',
      icon: 'graduation-cap',
      description: 'Campus & LMS portals, research databases, and area-of-study tools.',
    },
    {
      id: 'all',
      label: 'ALL',
      icon: 'layers',
      description: 'Every orbit and service from Personal, Work, and School in one view.',
    },
  ];
  const EDITABLE_IDS = ['personal', 'work', 'school'];
  const VALID_IDS = new Set(['personal', 'work', 'school', 'all']);

  const palette = window.orbitTokens;

  // Fallback geometric SVG marks by group so every service renders an icon with
  // zero stray visible text (required for WCAG 2.5.3 label-content-name-mismatch).
  const GROUP_ICONS = {
    'Payroll, HR & benefits':
      '<rect x="3" y="5" width="18" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M7 12h4m-2-2v4m5-1h3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    'Email & calendar':
      '<rect x="2.5" y="4.5" width="19" height="15" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3.5 6.5 12 13l8.5-6.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
    'Collaboration & dev':
      '<rect x="3" y="4" width="18" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 20h8M12 18v2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    'LMS & campus portals':
      '<path d="M2 9.5 12 4.5l10 5-10 5-10-5Zm4 2.5v4.5c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5V12" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/>',
    'Research & area of study':
      '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 0 4 22V5.5Z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/><path d="M8 8h8M8 12h6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    'Study & reference':
      '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.9"/><path d="M3.6 9h16.8M3.6 15h16.8M12 3a13 13 0 0 1 0 18M12 3a13 13 0 0 0 0 18" fill="none" stroke="currentColor" stroke-width="1.6"/>',
  };

  // Expanded Work & School service catalog (kept outside catalog-data.js so the
  // workbook-generated 47-area / 287-site catalog stays immutable).
  const EXTRA_SERVICES = [
    // ── Work: Payroll, HR & Benefits ──
    {
      id: 'work:adp',
      name: 'ADP',
      url: 'https://my.adp.com/',
      scenario: 'work',
      group: 'Payroll, HR & benefits',
      category: 'Work & productivity',
      color: palette.fintech,
      svg: '<rect x="3" y="5" width="18" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M7 12h4m-2-2v4m5-1h3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    },
    {
      id: 'work:workday',
      name: 'Workday',
      url: 'https://www.workday.com/',
      scenario: 'work',
      group: 'Payroll, HR & benefits',
      category: 'Work & productivity',
      color: palette.local,
      svg: '<path d="M4 15a8 8 0 0 1 16 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="8" r="2.2"/>',
    },
    {
      id: 'work:gusto',
      name: 'Gusto',
      url: 'https://app.gusto.com/',
      scenario: 'work',
      group: 'Payroll, HR & benefits',
      category: 'Work & productivity',
      color: palette.social,
    },
    {
      id: 'work:rippling',
      name: 'Rippling',
      url: 'https://app.rippling.com/',
      scenario: 'work',
      group: 'Payroll, HR & benefits',
      category: 'Work & productivity',
      color: palette.fintech,
    },
    {
      id: 'work:paychex',
      name: 'Paychex',
      url: 'https://myapps.paychex.com/',
      scenario: 'work',
      group: 'Payroll, HR & benefits',
      category: 'Work & productivity',
      color: palette.local,
    },
    {
      id: 'work:ukg',
      name: 'UKG',
      url: 'https://www.ukg.com/',
      scenario: 'work',
      group: 'Payroll, HR & benefits',
      category: 'Work & productivity',
      color: palette.world,
    },
    {
      id: 'work:bamboohr',
      name: 'BambooHR',
      url: 'https://www.bamboohr.com/',
      scenario: 'work',
      group: 'Payroll, HR & benefits',
      category: 'Work & productivity',
      color: palette.world,
    },

    // ── Work: Email & Calendar ──
    {
      id: 'work:gmail',
      name: 'Gmail',
      url: 'https://mail.google.com/',
      scenario: 'work',
      group: 'Email & calendar',
      category: 'Work & productivity',
      color: palette.tech,
      svg: '<rect x="2.5" y="4.5" width="19" height="15" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3.5 6.5 12 13l8.5-6.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
    },
    {
      id: 'work:outlook',
      name: 'Outlook',
      url: 'https://outlook.office.com/',
      scenario: 'work',
      group: 'Email & calendar',
      category: 'Work & productivity',
      color: palette.local,
      svg: '<rect x="2.5" y="4.5" width="19" height="15" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3.5 6.5 12 13l8.5-6.5" fill="none" stroke="currentColor" stroke-width="2"/>',
    },
    {
      id: 'work:gcal',
      name: 'Calendar',
      url: 'https://calendar.google.com/',
      scenario: 'work',
      group: 'Email & calendar',
      category: 'Work & productivity',
      color: palette.local,
      svg: '<rect x="3" y="4" width="18" height="17" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 2v4M16 2v4M3 9h18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    },
    {
      id: 'work:fastmail',
      name: 'Fastmail',
      url: 'https://app.fastmail.com/',
      scenario: 'work',
      group: 'Email & calendar',
      category: 'Work & productivity',
      color: palette.local,
    },

    // ── Work: Collaboration & Dev ──
    {
      id: 'work:slack',
      name: 'Slack',
      url: 'https://app.slack.com/',
      scenario: 'work',
      group: 'Collaboration & dev',
      category: 'Work & productivity',
      color: palette.culture,
      svg: '<path d="M9 3v18M15 3v18M3 9h18M3 15h18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    },
    {
      id: 'work:teams',
      name: 'Teams',
      url: 'https://teams.microsoft.com/',
      scenario: 'work',
      group: 'Collaboration & dev',
      category: 'Work & productivity',
      color: palette.culture,
    },
    {
      id: 'work:zoom',
      name: 'Zoom',
      url: 'https://zoom.us/',
      scenario: 'work',
      group: 'Collaboration & dev',
      category: 'Work & productivity',
      color: palette.local,
    },
    {
      id: 'work:gdrive',
      name: 'Google Drive',
      url: 'https://drive.google.com/',
      scenario: 'work',
      group: 'Collaboration & dev',
      category: 'Work & productivity',
      color: palette.world,
    },
    {
      id: 'work:notion',
      name: 'Notion',
      url: 'https://www.notion.so/',
      scenario: 'work',
      group: 'Collaboration & dev',
      category: 'Work & productivity',
      color: palette.paper || 'currentColor',
    },
    {
      id: 'work:jira',
      name: 'Jira',
      url: 'https://www.atlassian.com/software/jira',
      scenario: 'work',
      group: 'Collaboration & dev',
      category: 'Work & productivity',
      color: palette.local,
    },
    {
      id: 'work:linear',
      name: 'Linear',
      url: 'https://linear.app/',
      scenario: 'work',
      group: 'Collaboration & dev',
      category: 'Work & productivity',
      color: palette.culture,
    },
    {
      id: 'work:confluence',
      name: 'Confluence',
      url: 'https://www.atlassian.com/software/confluence',
      scenario: 'work',
      group: 'Collaboration & dev',
      category: 'Work & productivity',
      color: palette.local,
    },
    {
      id: 'work:figma',
      name: 'Figma',
      url: 'https://www.figma.com/',
      scenario: 'work',
      group: 'Collaboration & dev',
      category: 'Work & productivity',
      color: palette.culture,
    },
    {
      id: 'work:github',
      name: 'GitHub',
      url: 'https://github.com',
      scenario: 'work',
      group: 'Collaboration & dev',
      category: 'Work & productivity',
      color: palette.tech,
      svg: '<path d="M8 9 4 12l4 3M16 9l4 3-4 3M13.5 6l-3 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    },
    {
      id: 'work:m365',
      name: 'Microsoft 365',
      url: 'https://www.office.com/',
      scenario: 'work',
      group: 'Collaboration & dev',
      category: 'Work & productivity',
      color: palette.social,
    },

    // ── School: LMS & Campus ──
    {
      id: 'school:canvas',
      name: 'Canvas',
      url: 'https://www.instructure.com/',
      scenario: 'school',
      group: 'LMS & campus portals',
      category: 'Education',
      color: palette.tech,
      svg: '<circle cx="12" cy="12" r="7.5" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="3.5 3"/>',
    },
    {
      id: 'school:blackboard',
      name: 'Blackboard',
      url: 'https://www.blackboard.com/',
      scenario: 'school',
      group: 'LMS & campus portals',
      category: 'Education',
      color: palette.culture,
    },
    {
      id: 'school:classroom',
      name: 'Classroom',
      url: 'https://classroom.google.com/',
      scenario: 'school',
      group: 'LMS & campus portals',
      category: 'Education',
      color: palette.world,
    },
    {
      id: 'school:schoology',
      name: 'Schoology',
      url: 'https://app.schoology.com/',
      scenario: 'school',
      group: 'LMS & campus portals',
      category: 'Education',
      color: palette.local,
    },
    {
      id: 'school:brightspace',
      name: 'Brightspace',
      url: 'https://www.d2l.com/',
      scenario: 'school',
      group: 'LMS & campus portals',
      category: 'Education',
      color: palette.social,
    },
    {
      id: 'school:piazza',
      name: 'Piazza',
      url: 'https://piazza.com/',
      scenario: 'school',
      group: 'LMS & campus portals',
      category: 'Education',
      color: palette.local,
    },
    {
      id: 'school:gradescope',
      name: 'Gradescope',
      url: 'https://www.gradescope.com/',
      scenario: 'school',
      group: 'LMS & campus portals',
      category: 'Education',
      color: palette.world,
    },
    {
      id: 'school:studentaid',
      name: 'StudentAid',
      url: 'https://studentaid.gov/',
      scenario: 'school',
      group: 'LMS & campus portals',
      category: 'Education',
      color: palette.fintech,
    },

    // ── School: Research & Area of Study ──
    {
      id: 'school:scholar',
      name: 'Scholar',
      url: 'https://scholar.google.com/',
      scenario: 'school',
      group: 'Research & area of study',
      category: 'Education',
      color: palette.local,
      svg: '<path d="M2 9.5 12 4.5l10 5-10 5-10-5Zm4 2.5v4.5c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5V12" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/>',
    },
    {
      id: 'school:arxiv',
      name: 'arXiv',
      url: 'https://arxiv.org/',
      scenario: 'school',
      group: 'Research & area of study',
      category: 'Education',
      color: palette.tech,
    },
    {
      id: 'school:jstor',
      name: 'JSTOR',
      url: 'https://www.jstor.org/',
      scenario: 'school',
      group: 'Research & area of study',
      category: 'Education',
      color: palette.tech,
    },
    {
      id: 'school:pubmed',
      name: 'PubMed',
      url: 'https://pubmed.ncbi.nlm.nih.gov/',
      scenario: 'school',
      group: 'Research & area of study',
      category: 'Education',
      color: palette.local,
    },
    {
      id: 'school:ieee',
      name: 'IEEE Xplore',
      url: 'https://ieeexplore.ieee.org/',
      scenario: 'school',
      group: 'Research & area of study',
      category: 'Education',
      color: palette.local,
    },
    {
      id: 'school:overleaf',
      name: 'Overleaf',
      url: 'https://www.overleaf.com/',
      scenario: 'school',
      group: 'Research & area of study',
      category: 'Education',
      color: palette.world,
    },
    {
      id: 'school:wolfram',
      name: 'WolframAlpha',
      url: 'https://www.wolframalpha.com/',
      scenario: 'school',
      group: 'Research & area of study',
      category: 'Education',
      color: palette.social,
    },
    {
      id: 'school:desmos',
      name: 'Desmos',
      url: 'https://www.desmos.com/calculator',
      scenario: 'school',
      group: 'Research & area of study',
      category: 'Education',
      color: palette.world,
    },

    // ── School: Study & Reference ──
    {
      id: 'school:quizlet',
      name: 'Quizlet',
      url: 'https://quizlet.com/',
      scenario: 'school',
      group: 'Study & reference',
      category: 'Education',
      color: palette.local,
    },
    {
      id: 'school:anki',
      name: 'AnkiWeb',
      url: 'https://ankiweb.net/',
      scenario: 'school',
      group: 'Study & reference',
      category: 'Education',
      color: palette.local,
    },
    {
      id: 'school:khan',
      name: 'Khan Academy',
      url: 'https://www.khanacademy.org/',
      scenario: 'school',
      group: 'Study & reference',
      category: 'Education',
      color: palette.world,
    },
    {
      id: 'school:coursera',
      name: 'Coursera',
      url: 'https://www.coursera.org/',
      scenario: 'school',
      group: 'Study & reference',
      category: 'Education',
      color: palette.local,
    },
    {
      id: 'school:wikipedia',
      name: 'Wikipedia',
      url: 'https://www.wikipedia.org/',
      scenario: 'school',
      group: 'Study & reference',
      category: 'AI & discovery',
      color: palette.world,
    },
    {
      id: 'school:gdocs',
      name: 'Google Docs',
      url: 'https://docs.google.com/',
      scenario: 'school',
      group: 'Study & reference',
      category: 'Education',
      color: palette.local,
      svg: '<path d="M6 3h8l4 4v14H6V3Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M9 11h6M9 15h6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    },
    {
      id: 'school:zotero',
      name: 'Zotero',
      url: 'https://www.zotero.org/',
      scenario: 'school',
      group: 'Study & reference',
      category: 'Education',
      color: palette.tech,
    },
  ];
  for (const svc of EXTRA_SERVICES) {
    if (!svc.svg) svc.svg = GROUP_ICONS[svc.group] || GROUP_ICONS['Study & reference'];
  }

  const EXTRA_BY_ID = new Map(EXTRA_SERVICES.map((item) => [item.id, item]));

  // Recommended catalog interest areas surfaced per scenario inside the editor.
  const RECOMMENDED_AREAS = {
    personal: [13, 14, 15, 16, 18, 23, 24, 26, 27, 32, 33, 35, 37, 38, 40, 42],
    work: [46, 17, 9, 14, 34, 47],
    school: [45, 39, 9, 46, 47, 29],
  };

  // Curated quick-pick personal preset groups (mirroring satellites.js).
  const PERSONAL_SHELVES = [
    ['Social & video', ['preset:X', 'preset:Instagram', 'preset:Facebook', 'preset:YouTube']],
    [
      'Banking & finance',
      [
        'preset:Venmo',
        'preset:Chase',
        'preset:PayPal',
        'preset:Coinbase',
        'domain:capitalone.com',
        'domain:schwab.com',
      ],
    ],
    [
      'Lifestyle & feeds',
      [
        'preset:Feedly',
        'preset:Reddit',
        'preset:Substack',
        'domain:amazon.com',
        'domain:spotify.com',
        'domain:netflix.com',
        'domain:espn.com',
      ],
    ],
  ];

  function defaultData() {
    return {
      version: 1,
      active: ['all'],
      dismissedOrbits: [],
      scenarios: {
        personal: {
          orbits: ['local', 'weather', 'culture', 'fintech', 'social', '0', '3', '4'],
          services: [
            'preset:X',
            'preset:Instagram',
            'preset:Facebook',
            'preset:YouTube',
            'preset:Venmo',
            'preset:Chase',
            'preset:PayPal',
            'preset:Coinbase',
            'preset:Feedly',
            'preset:Reddit',
            'preset:Substack',
          ],
        },
        work: {
          orbits: ['area-46', 'tech', 'world', 'fintech', 'weather', 'local', '1', '2'],
          services: [
            'preset:LinkedIn',
            'work:gmail',
            'work:gcal',
            'work:slack',
            'work:workday',
            'work:adp',
            'work:github',
          ],
        },
        school: {
          orbits: ['area-45', 'tech', 'world', 'weather', 'local', '4'],
          services: [
            'school:canvas',
            'school:scholar',
            'school:gdocs',
            'school:wikipedia',
            'school:khan',
          ],
        },
      },
      customServices: [],
    };
  }

  function urlKey(rawUrl) {
    try {
      const u = new URL(rawUrl);
      const host = u.hostname.toLowerCase().replace(/^www\./, '');
      const path = u.pathname.replace(/\/+$/, '');
      return `${host}${path}${u.search}`;
    } catch {
      return String(rawUrl || '').toLowerCase();
    }
  }

  function normalizeCustomService(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 24) : '';
    const rawUrl = typeof raw.url === 'string' ? raw.url.trim() : '';
    if (!name || !rawUrl) return null;
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
      const id =
        typeof raw.id === 'string' && raw.id.startsWith('custom:')
          ? raw.id
          : `custom:${urlKey(parsed.href)}`;
      const scenarioHint = EDITABLE_IDS.includes(raw.scenarioHint) ? raw.scenarioHint : 'personal';
      const category =
        scenarioHint === 'work'
          ? 'Work & productivity'
          : scenarioHint === 'school'
            ? 'Education'
            : 'Custom';
      return {
        id,
        name,
        url: parsed.href,
        scenarioHint,
        category,
        svg: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
      };
    } catch {
      return null;
    }
  }

  function normalizeActive(raw) {
    if (raw === 'all' || raw == null) return ['all'];
    if (typeof raw === 'string') {
      return EDITABLE_IDS.includes(raw) ? [raw] : ['all'];
    }
    if (Array.isArray(raw)) {
      if (raw.includes('all')) return ['all'];
      const picked = EDITABLE_IDS.filter((id) => raw.includes(id));
      if (picked.length === 0 || picked.length === EDITABLE_IDS.length) return ['all'];
      return picked;
    }
    return ['all'];
  }

  function normalizeData(raw) {
    const base = defaultData();
    if (!raw || typeof raw !== 'object') return base;
    const active = normalizeActive(raw.active);
    const customServices = Array.isArray(raw.customServices)
      ? raw.customServices.map(normalizeCustomService).filter(Boolean)
      : [];
    const scenarios = {};
    for (const sid of EDITABLE_IDS) {
      const src = raw.scenarios?.[sid];
      const orbits = Array.isArray(src?.orbits)
        ? [...new Set(src.orbits.filter((id) => typeof id === 'string' && id.trim()))]
        : [...base.scenarios[sid].orbits];
      const services = Array.isArray(src?.services)
        ? [...new Set(src.services.filter((id) => typeof id === 'string' && id.trim()))].slice(
            0,
            PER_SCENARIO_SERVICE_LIMIT,
          )
        : [...base.scenarios[sid].services];
      scenarios[sid] = { orbits, services };
    }
    return {
      version: 1,
      active,
      dismissedOrbits: Array.isArray(raw.dismissedOrbits)
        ? [...new Set(raw.dismissedOrbits.filter((id) => typeof id === 'string'))]
        : [],
      scenarios,
      customServices,
    };
  }

  function load() {
    try {
      const raw = JSON.parse(localStorage.getItem(window.alphaWorkspace.key(STORAGE_KEY)));
      return normalizeData(raw);
    } catch {
      return defaultData();
    }
  }

  let data = load();
  let deps = null;

  function save() {
    try {
      localStorage.setItem(window.alphaWorkspace.key(STORAGE_KEY), JSON.stringify(data));
      return true;
    } catch {
      return false;
    }
  }

  function init(d) {
    deps = d;
  }

  function resolveService(ref, customList = data.customServices) {
    if (typeof ref !== 'string') return null;
    if (EXTRA_BY_ID.has(ref)) return EXTRA_BY_ID.get(ref);
    if (ref.startsWith('preset:')) {
      const name = ref.slice('preset:'.length);
      return window.alphaSatellites?.preset?.(name) || null;
    }
    if (ref.startsWith('domain:')) {
      const domain = ref.slice('domain:'.length);
      return window.alphaSatellites?.directory?.get(domain)?.site || null;
    }
    if (ref.startsWith('custom:')) {
      return customList.find((c) => c.id === ref) || null;
    }
    // Fallback for bare preset name or bare domain
    return (
      window.alphaSatellites?.preset?.(ref) ||
      window.alphaSatellites?.directory?.get(ref)?.site ||
      null
    );
  }

  function dedupeSites(list) {
    const seen = new Set();
    const out = [];
    for (const site of list) {
      if (!site?.url) continue;
      const k = urlKey(site.url);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(site);
    }
    return out;
  }

  function servicesFor(scenarioId, sourceData = data, globalLinks = null) {
    if (scenarioId === 'all') {
      const globals = globalLinks || window.alphaSatellites?.current?.() || [];
      const combined = [...globals];
      for (const sid of EDITABLE_IDS) {
        for (const ref of sourceData.scenarios[sid].services) {
          const site = resolveService(ref, sourceData.customServices);
          if (site) combined.push(site);
        }
      }
      return dedupeSites(combined);
    }
    const cfg = sourceData.scenarios[scenarioId];
    if (!cfg) return [];
    const list = [];
    for (const ref of cfg.services) {
      const site = resolveService(ref, sourceData.customServices);
      if (site) list.push(site);
    }
    return dedupeSites(list);
  }

  function makePermanentCatalogWatch(areaId) {
    const area = (window.orbitAreas || []).find((a) => a.id === areaId);
    if (!area) return null;
    const kind =
      area.group === 'Money'
        ? 'Fintech'
        : area.group === 'Entertainment'
          ? 'Music'
          : area.id === 10
            ? 'Creators'
            : 'Tech & work';
    return {
      id: `area-${area.id}`,
      name: area.name,
      kind,
      desk: 'catalog',
      area: area.id,
      mode: 'Daily brief',
      skip: '',
      source: 'DayFlow',
      original: true,
    };
  }

  function ensureSeededWatches(watches) {
    if (!Array.isArray(watches)) return false;
    const dismissed = new Set(data.dismissedOrbits || []);
    let added = false;
    const assignedCatalogIds = new Set(
      EDITABLE_IDS.flatMap((sid) => data.scenarios[sid].orbits).filter((id) =>
        id.startsWith('area-'),
      ),
    );
    for (const id of assignedCatalogIds) {
      if (dismissed.has(id) || watches.some((w) => w.id === id)) continue;
      const areaId = Number(id.slice('area-'.length));
      const w = makePermanentCatalogWatch(areaId);
      if (w) {
        watches.push(w);
        added = true;
      }
    }
    return added;
  }

  function isAll(sourceData = data) {
    return !Array.isArray(sourceData.active) || sourceData.active.includes('all');
  }

  function isActive(id, sourceData = data) {
    if (id === 'all') return isAll(sourceData);
    return !isAll(sourceData) && sourceData.active.includes(id);
  }

  function activeLabel(sourceData = data) {
    if (isAll(sourceData)) return 'ALL';
    return sourceData.active
      .map((sid) => SCENARIOS.find((s) => s.id === sid)?.label || sid)
      .join(' + ');
  }

  function filterWatches(entries) {
    if (isAll()) return entries;
    const allowed = new Set();
    for (const sid of data.active) {
      for (const id of data.scenarios[sid]?.orbits || []) allowed.add(id);
    }
    return entries.filter((entry) => allowed.has(entry.w.id));
  }

  function activeSatellites(globalLinks) {
    if (isAll()) return servicesFor('all', data, globalLinks);
    const combined = [];
    for (const sid of data.active) {
      for (const ref of data.scenarios[sid]?.services || []) {
        const site = resolveService(ref, data.customServices);
        if (site) combined.push(site);
      }
    }
    return dedupeSites(combined);
  }

  function toggleScenario(id) {
    if (!VALID_IDS.has(id)) return false;
    if (id === 'all') {
      data.active = ['all'];
    } else if (isAll()) {
      // From ALL, clicking one scenario focuses directly on it.
      data.active = [id];
    } else if (data.active.includes(id)) {
      // Turning off an active scenario keeps the remaining one(s), or falls back to ALL.
      const remaining = data.active.filter((x) => x !== id);
      data.active = remaining.length ? remaining : ['all'];
    } else {
      // Adding another scenario combines them; selecting all 3 snaps cleanly to ALL.
      const combined = EDITABLE_IDS.filter((sid) => sid === id || data.active.includes(sid));
      data.active = combined.length === EDITABLE_IDS.length ? ['all'] : combined;
    }
    save();
    return true;
  }

  function setActive(id) {
    if (!VALID_IDS.has(id)) return false;
    data.active = id === 'all' ? ['all'] : [id];
    save();
    return true;
  }

  function onGlobalSatellitesChanged(prevLinks, nextLinks) {
    const nextUrls = new Set(nextLinks.map((site) => urlKey(site.url)));
    const removedUrls = new Set(
      prevLinks.map((site) => urlKey(site.url)).filter((k) => !nextUrls.has(k)),
    );
    if (!removedUrls.size) return;
    let changed = false;
    for (const sid of EDITABLE_IDS) {
      const before = data.scenarios[sid].services.length;
      data.scenarios[sid].services = data.scenarios[sid].services.filter((ref) => {
        const site = resolveService(ref);
        return !site || !removedUrls.has(urlKey(site.url));
      });
      if (data.scenarios[sid].services.length !== before) changed = true;
    }
    if (changed) save();
  }

  function onWatchDeleted(watchId) {
    let changed = false;
    for (const sid of EDITABLE_IDS) {
      const before = data.scenarios[sid].orbits.length;
      data.scenarios[sid].orbits = data.scenarios[sid].orbits.filter((id) => id !== watchId);
      if (data.scenarios[sid].orbits.length !== before) changed = true;
    }
    if (!data.dismissedOrbits.includes(watchId)) {
      data.dismissedOrbits.push(watchId);
      changed = true;
    }
    if (changed) save();
  }

  function addOrbitToActive(watchId) {
    if (!watchId || isAll()) return false;
    let changed = false;
    for (const sid of data.active) {
      const cfg = data.scenarios[sid];
      if (cfg && !cfg.orbits.includes(watchId)) {
        cfg.orbits.push(watchId);
        changed = true;
      }
    }
    data.dismissedOrbits = data.dismissedOrbits.filter((id) => id !== watchId);
    if (changed) save();
    return changed;
  }

  function counts(scenarioId, sourceData = data, watches = null) {
    const list = watches || deps?.getState?.()?.w || [];
    const activeIds = new Set(list.filter((w) => !w.paused).map((w) => w.id));
    if (scenarioId === 'all') {
      return {
        orbits: activeIds.size,
        services: servicesFor('all', sourceData).length,
      };
    }
    const cfg = sourceData.scenarios[scenarioId];
    return {
      orbits: (cfg?.orbits || []).filter((id) => activeIds.has(id) || id.startsWith('area-'))
        .length,
      services: servicesFor(scenarioId, sourceData).length,
    };
  }

  function renderSwitcher() {
    const iconSvg = (k) => window.icons?.[k] || '';
    return `<div class="scenario-bar">
      <div class="scenario-switcher" role="group" aria-label="Orbit scenarios (select one or more, or ALL)">
        ${SCENARIOS.map((s) => {
          const on = isActive(s.id);
          const hint =
            s.id === 'all'
              ? s.description
              : `${s.description} Click multiple scenarios to combine them.`;
          return `<button type="button" class="scenario-btn${on ? ' active' : ''}" data-action="scenario:${s.id}" aria-pressed="${on}" title="${hint}">${s.label}</button>`;
        }).join('')}
      </div>
      <button type="button" class="icon scenario-config-btn" data-action="scenarios" aria-label="Configure scenarios" title="Configure Personal, Work &amp; School scenarios">${iconSvg('settings-2')}</button>
    </div>`;
  }

  function buildSearchDirectory(customServices) {
    const entries = [];
    const seenUrls = new Set();

    const addEntry = (ref, site, group, tags = '') => {
      if (!site?.url) return;
      const k = urlKey(site.url);
      if (seenUrls.has(k)) return;
      seenUrls.add(k);
      entries.push({
        ref,
        site,
        group,
        search: `${site.name} ${site.url} ${group} ${tags}`.toLowerCase(),
      });
    };

    for (const c of customServices) {
      addEntry(c.id, c, 'Custom portals', c.scenarioHint);
    }
    for (const extra of EXTRA_SERVICES) {
      addEntry(
        extra.id,
        extra,
        `${extra.scenario === 'work' ? 'Work' : 'School'} · ${extra.group}`,
        extra.scenario,
      );
    }
    if (window.alphaSatellites?.presets) {
      for (const p of window.alphaSatellites.presets) {
        addEntry(`preset:${p.name}`, p, 'Featured presets', 'personal');
      }
    }
    if (window.alphaSatellites?.directory) {
      for (const [domain, { site, areas }] of window.alphaSatellites.directory) {
        addEntry(
          `domain:${domain}`,
          site,
          site.category || 'Catalog',
          areas.map((a) => a.area.name).join(' '),
        );
      }
    }
    return entries;
  }

  function edit(initialTab = null) {
    if (!deps) return;
    const { getState, persist, render, modal, sheet, esc, I, toast, closeSheetAndRestoreFocus } =
      deps;
    const state = getState();
    const draft = structuredClone(data);
    let currentTab =
      initialTab && VALID_IDS.has(initialTab) ? initialTab : isAll() ? 'personal' : data.active[0];
    let orbitQuery = '';
    let serviceQuery = '';
    let showAllCatalogAreas = false;
    let statusMessage = '';

    const catalogAreas = (window.orbitAreas || []).filter((a) => a.type !== 'Sites');
    const existingMap = {
      1: 'world',
      2: 'local',
      3: 'weather',
      4: 'tech',
      8: 'social',
      14: 'fintech',
    };
    const areaToWatchId = (area) => existingMap[area.id] || `area-${area.id}`;

    function allOrbitCandidates(scenarioId) {
      const byId = new Map();
      for (const w of state.w) {
        byId.set(w.id, {
          id: w.id,
          name: w.name,
          sub: w.desk === 'catalog' ? 'Catalog orbit' : w.desk ? 'Live desk' : w.kind,
          recommended: true,
        });
      }
      const recSet = new Set(RECOMMENDED_AREAS[scenarioId] || []);
      for (const area of catalogAreas) {
        const id = areaToWatchId(area);
        if (byId.has(id)) continue;
        byId.set(id, {
          id,
          areaId: area.id,
          name: area.name,
          sub: area.group,
          recommended: recSet.has(area.id),
        });
      }
      const list = [...byId.values()];
      list.sort((a, b) => {
        const aSel = draft.scenarios[scenarioId]?.orbits.includes(a.id) ? 0 : 1;
        const bSel = draft.scenarios[scenarioId]?.orbits.includes(b.id) ? 0 : 1;
        if (aSel !== bSel) return aSel - bSel;
        const aRec = a.recommended ? 0 : 1;
        const bRec = b.recommended ? 0 : 1;
        if (aRec !== bRec) return aRec - bRec;
        return a.name.localeCompare(b.name);
      });
      return list;
    }

    function markIcon(site) {
      return site.svg
        ? `<svg viewBox="0 0 24 24" aria-hidden="true">${site.svg}</svg>`
        : `<strong aria-hidden="true">${esc(Array.from(site.name)[0])}</strong>`;
    }

    function quickShelvesFor(scenarioId) {
      if (scenarioId === 'personal') return PERSONAL_SHELVES;
      const groups = new Map();
      for (const item of EXTRA_SERVICES) {
        if (item.scenario !== scenarioId) continue;
        if (!groups.has(item.group)) groups.set(item.group, []);
        groups.get(item.group).push(item.id);
      }
      if (scenarioId === 'work') {
        const collab = groups.get('Collaboration & dev') || [];
        if (!collab.includes('preset:LinkedIn')) collab.unshift('preset:LinkedIn');
        groups.set('Collaboration & dev', collab);
      }
      return [...groups.entries()];
    }

    function renderDialog(focusSelector = null) {
      const tabButtons = SCENARIOS.map((s) => {
        const c = counts(s.id, draft, state.w);
        const label =
          s.id === 'all' ? `${s.label} overview` : `${s.label} (${c.orbits} · ${c.services})`;
        return `<button type="button" class="mode${currentTab === s.id ? ' active' : ''}" data-sc-tab="${s.id}" aria-pressed="${currentTab === s.id}">${I(s.icon)}<span>${esc(label)}</span></button>`;
      }).join('');

      let bodyContent = '';
      if (currentTab === 'all') {
        const allOrbitIds = new Map();
        for (const w of state.w) {
          if (w.paused) continue;
          const tags = EDITABLE_IDS.filter((sid) => draft.scenarios[sid].orbits.includes(w.id));
          allOrbitIds.set(w.id, { name: w.name, tags });
        }
        for (const sid of EDITABLE_IDS) {
          for (const id of draft.scenarios[sid].orbits) {
            if (allOrbitIds.has(id)) continue;
            const area = catalogAreas.find((a) => areaToWatchId(a) === id);
            if (!area) continue;
            const tags = EDITABLE_IDS.filter((s) => draft.scenarios[s].orbits.includes(id));
            allOrbitIds.set(id, { name: area.name, tags });
          }
        }
        const allServices = servicesFor('all', draft);
        const serviceTags = (site) => {
          const k = urlKey(site.url);
          return EDITABLE_IDS.filter((sid) =>
            draft.scenarios[sid].services.some((ref) => {
              const resolved = resolveService(ref, draft.customServices);
              return resolved && urlKey(resolved.url) === k;
            }),
          );
        };
        const badge = (sid) =>
          `<span class="sc-badge sc-badge--${sid}" title="${sid}">${sid[0].toUpperCase()}</span>`;

        bodyContent = `<div class="sc-all-overview">
          <div class="sc-all-cards">
            ${EDITABLE_IDS.map((sid) => {
              const meta = SCENARIOS.find((s) => s.id === sid);
              const c = counts(sid, draft, state.w);
              return `<section class="sc-card">
                <div class="between">
                  <h3>${I(meta.icon)} ${esc(meta.label)}</h3>
                  <button type="button" class="soft" data-sc-tab="${sid}">Edit ${esc(meta.label)}</button>
                </div>
                <p>${esc(meta.description)}</p>
                <small>${c.orbits} orbits · ${c.services} services</small>
              </section>`;
            }).join('')}
          </div>
          <div class="sc-columns">
            <section class="sc-col">
              <h3>Combined orbits in ALL (${allOrbitIds.size})</h3>
              <div class="sc-overview-list" tabindex="0" role="region" aria-label="Combined orbits in ALL">
                ${[...allOrbitIds.values()]
                  .map(
                    (o) =>
                      `<div class="sc-overview-row"><span>${esc(o.name)}</span><span class="sc-badges">${o.tags.map(badge).join('') || '<span class="sc-badge">Global</span>'}</span></div>`,
                  )
                  .join('')}
              </div>
            </section>
            <section class="sc-col">
              <h3>Combined services in ALL (${allServices.length})</h3>
              <div class="sc-overview-list" tabindex="0" role="region" aria-label="Combined services in ALL">
                ${allServices
                  .map((site) => {
                    const tags = serviceTags(site);
                    return `<div class="sc-overview-row"><span>${esc(site.name)}</span><span class="sc-badges">${tags.map(badge).join('') || '<span class="sc-badge">Global</span>'}</span></div>`;
                  })
                  .join('')}
              </div>
            </section>
          </div>
        </div>`;
      } else {
        const meta = SCENARIOS.find((s) => s.id === currentTab);
        const cfg = draft.scenarios[currentTab];
        const selectedOrbitSet = new Set(cfg.orbits);
        const selectedServiceUrls = new Set(
          cfg.services
            .map((ref) => resolveService(ref, draft.customServices))
            .filter(Boolean)
            .map((site) => urlKey(site.url)),
        );

        const qOrbit = orbitQuery.trim().toLowerCase();
        const orbitList = allOrbitCandidates(currentTab).filter((item) => {
          if (qOrbit) {
            return `${item.name} ${item.sub}`.toLowerCase().includes(qOrbit);
          }
          return showAllCatalogAreas || selectedOrbitSet.has(item.id) || item.recommended;
        });

        const selectedServiceObjects = cfg.services
          .map((ref) => ({ ref, site: resolveService(ref, draft.customServices) }))
          .filter((x) => x.site);

        const shelves = quickShelvesFor(currentTab);
        const qSvc = serviceQuery.trim().toLowerCase();
        const directoryMatches = qSvc
          ? buildSearchDirectory(draft.customServices)
              .filter((e) => e.search.includes(qSvc))
              .slice(0, 36)
          : [];

        const customForTab = draft.customServices;

        bodyContent = `<p class="sc-lead">${esc(meta.description)}</p>
          <div class="sc-columns">
            <section class="sc-col" aria-label="Orbits for ${esc(meta.label)}">
              <div class="between sc-col-head">
                <h3>Orbits (${selectedOrbitSet.size})</h3>
                <button type="button" class="text sc-toggle-all" data-sc-more-orbits>${showAllCatalogAreas ? 'Show recommended' : 'Browse all 47 areas'}</button>
              </div>
              <input type="search" id="sc-orbit-search" class="sc-search" aria-label="Search orbits for ${esc(meta.label)}" placeholder="Search orbits and interest areas" value="${esc(orbitQuery)}" />
              <div class="sc-orbit-list">
                ${
                  orbitList
                    .map(
                      (item) => `<label class="sc-orbit-row">
                        <input type="checkbox" data-sc-orbit="${esc(item.id)}" ${selectedOrbitSet.has(item.id) ? 'checked' : ''} />
                        <span><strong>${esc(item.name)}</strong><small>${esc(item.sub)}</small></span>
                      </label>`,
                    )
                    .join('') || '<p class="sc-empty">No matching orbits.</p>'
                }
              </div>
            </section>

            <section class="sc-col" aria-label="Services for ${esc(meta.label)}">
              <div class="between sc-col-head">
                <h3>Services (${selectedServiceObjects.length} / ${PER_SCENARIO_SERVICE_LIMIT})</h3>
              </div>
              <div class="sc-chips" aria-label="Selected services">
                ${
                  selectedServiceObjects
                    .map(
                      ({ ref, site }) =>
                        `<button type="button" class="sc-chip" data-sc-remove-svc="${esc(ref)}" aria-label="Remove ${esc(site.name)} from ${esc(meta.label)}">${esc(site.name)} ${I('x')}</button>`,
                    )
                    .join('') ||
                  `<small class="sc-empty-hint">No services pinned in ${esc(meta.label)} yet. Pick from below or add a custom portal.</small>`
                }
              </div>

              <input type="search" id="sc-service-search" class="sc-search" aria-label="Search services for ${esc(meta.label)}" placeholder="Search ADP, Canvas, Gmail, Scholar, or 300+ sites" value="${esc(serviceQuery)}" />

              ${
                qSvc
                  ? `<div class="sc-shelf">
                      <h4>Search results (${directoryMatches.length})</h4>
                      <div class="sc-service-grid">
                        ${
                          directoryMatches
                            .map(({ ref, site }) => {
                              const on = selectedServiceUrls.has(urlKey(site.url));
                              const disabled =
                                !on && selectedServiceObjects.length >= PER_SCENARIO_SERVICE_LIMIT;
                              return `<button type="button" class="sc-svc-btn" data-sc-toggle-svc="${esc(ref)}" aria-pressed="${on}" ${disabled ? 'disabled' : ''}><i>${markIcon(site)}</i><span>${esc(site.name)}</span></button>`;
                            })
                            .join('') ||
                          '<small class="sc-empty-hint">No matching services. Add a custom portal URL below.</small>'
                        }
                      </div>
                    </div>`
                  : `<div class="sc-shelves">
                      ${shelves
                        .map(
                          ([title, refs]) => `<div class="sc-shelf">
                            <h4>${esc(title)}</h4>
                            <div class="sc-service-grid">
                              ${refs
                                .map((ref) => {
                                  const site = resolveService(ref, draft.customServices);
                                  if (!site) return '';
                                  const on = selectedServiceUrls.has(urlKey(site.url));
                                  const disabled =
                                    !on &&
                                    selectedServiceObjects.length >= PER_SCENARIO_SERVICE_LIMIT;
                                  return `<button type="button" class="sc-svc-btn" data-sc-toggle-svc="${esc(ref)}" aria-pressed="${on}" ${disabled ? 'disabled' : ''}><i>${markIcon(site)}</i><span>${esc(site.name)}</span></button>`;
                                })
                                .join('')}
                            </div>
                          </div>`,
                        )
                        .join('')}
                      ${
                        customForTab.length
                          ? `<div class="sc-shelf">
                              <h4>Your custom portals</h4>
                              <div class="sc-service-grid">
                                ${customForTab
                                  .map((site) => {
                                    const on = selectedServiceUrls.has(urlKey(site.url));
                                    const disabled =
                                      !on &&
                                      selectedServiceObjects.length >= PER_SCENARIO_SERVICE_LIMIT;
                                    return `<button type="button" class="sc-svc-btn" data-sc-toggle-svc="${esc(site.id)}" aria-pressed="${on}" ${disabled ? 'disabled' : ''}><i>${markIcon(site)}</i><span>${esc(site.name)}</span></button>`;
                                  })
                                  .join('')}
                              </div>
                            </div>`
                          : ''
                      }
                    </div>`
              }

              <form id="sc-custom-form" class="sc-custom-form">
                <h4>Add custom institution, work, or personal portal</h4>
                <div class="sc-custom-fields">
                  <label>Name<input name="name" type="text" required maxlength="24" placeholder="${currentTab === 'school' ? 'My University Portal' : currentTab === 'work' ? 'Company SSO' : 'Local Credit Union'}" /></label>
                  <label>HTTPS URL<input name="url" type="url" required placeholder="https://portal.example.edu" /></label>
                  <button type="submit" class="soft">Add</button>
                </div>
                <div class="sc-custom-assign" role="group" aria-label="Assign custom portal to scenarios">
                  ${EDITABLE_IDS.map((sid) => {
                    const label = SCENARIOS.find((s) => s.id === sid).label;
                    return `<label><input type="checkbox" name="assign" value="${sid}" ${sid === currentTab ? 'checked' : ''} />${esc(label)}</label>`;
                  }).join('')}
                </div>
              </form>
            </section>
          </div>`;
      }

      modal(
        'Scenarios',
        `<div class="sc-dialog-body">
          <p class="sc-subtitle">Assign orbits and services to Personal, Work, and School. <strong>ALL</strong> combines every selection into one view.</p>
          <div class="sc-tabs" role="group" aria-label="Choose scenario to configure">${tabButtons}</div>
          ${bodyContent}
          <div class="sc-status" role="status" aria-live="polite">${esc(statusMessage)}</div>
          <footer class="sc-footer">
            <button type="button" class="text" data-sc-reset>${currentTab === 'all' ? 'Reset all scenarios' : `Reset ${SCENARIOS.find((s) => s.id === currentTab).label} defaults`}</button>
            <div class="actions">
              <button type="button" class="soft" data-action="close">Cancel</button>
              <button type="button" class="primary" data-sc-save>Save scenarios</button>
            </div>
          </footer>
        </div>`,
        'sheet-scenarios',
      );

      wireDialogEvents();
      if (focusSelector) {
        const el = sheet.querySelector(focusSelector);
        if (el) {
          el.focus();
          if ('selectionStart' in el && typeof el.value === 'string') {
            el.setSelectionRange(el.value.length, el.value.length);
          }
        }
      }
    }

    function toggleServiceInDraft(scenarioId, ref) {
      const cfg = draft.scenarios[scenarioId];
      const site = resolveService(ref, draft.customServices);
      if (!cfg || !site) return;
      const targetUrl = urlKey(site.url);
      const idx = cfg.services.findIndex((existingRef) => {
        const existingSite = resolveService(existingRef, draft.customServices);
        return existingSite && urlKey(existingSite.url) === targetUrl;
      });
      if (idx >= 0) {
        cfg.services.splice(idx, 1);
      } else if (cfg.services.length < PER_SCENARIO_SERVICE_LIMIT) {
        cfg.services.push(ref);
      } else {
        statusMessage = `Up to ${PER_SCENARIO_SERVICE_LIMIT} services per scenario.`;
        return;
      }
      statusMessage = '';
    }

    function wireDialogEvents() {
      for (const btn of sheet.querySelectorAll('[data-sc-tab]')) {
        btn.onclick = () => {
          currentTab = btn.dataset.scTab;
          orbitQuery = '';
          serviceQuery = '';
          showAllCatalogAreas = false;
          statusMessage = '';
          renderDialog(`[data-sc-tab="${currentTab}"]`);
        };
      }

      const moreBtn = sheet.querySelector('[data-sc-more-orbits]');
      if (moreBtn) {
        moreBtn.onclick = () => {
          showAllCatalogAreas = !showAllCatalogAreas;
          renderDialog('[data-sc-more-orbits]');
        };
      }

      const orbitInput = sheet.querySelector('#sc-orbit-search');
      if (orbitInput) {
        orbitInput.oninput = (e) => {
          orbitQuery = e.target.value;
          renderDialog('#sc-orbit-search');
        };
      }

      const svcInput = sheet.querySelector('#sc-service-search');
      if (svcInput) {
        svcInput.oninput = (e) => {
          serviceQuery = e.target.value;
          renderDialog('#sc-service-search');
        };
      }

      for (const box of sheet.querySelectorAll('[data-sc-orbit]')) {
        box.onchange = () => {
          const id = box.dataset.scOrbit;
          const list = draft.scenarios[currentTab].orbits;
          if (box.checked) {
            if (!list.includes(id)) list.push(id);
          } else {
            draft.scenarios[currentTab].orbits = list.filter((x) => x !== id);
          }
          statusMessage = '';
          renderDialog(`[data-sc-orbit="${CSS.escape(id)}"]`);
        };
      }

      for (const btn of sheet.querySelectorAll('[data-sc-remove-svc]')) {
        btn.onclick = () => {
          toggleServiceInDraft(currentTab, btn.dataset.scRemoveSvc);
          renderDialog('#sc-service-search');
        };
      }

      for (const btn of sheet.querySelectorAll('[data-sc-toggle-svc]')) {
        btn.onclick = () => {
          const ref = btn.dataset.scToggleSvc;
          toggleServiceInDraft(currentTab, ref);
          renderDialog(`[data-sc-toggle-svc="${CSS.escape(ref)}"]`);
        };
      }

      const customForm = sheet.querySelector('#sc-custom-form');
      if (customForm) {
        customForm.onsubmit = (e) => {
          e.preventDefault();
          const name = customForm.elements.name.value.trim();
          const rawUrl = customForm.elements.url.value.trim();
          const assigned = [...customForm.querySelectorAll('input[name="assign"]:checked')].map(
            (el) => el.value,
          );
          if (!assigned.length) {
            statusMessage = 'Select at least one scenario for the custom portal.';
            renderDialog('#sc-custom-form input[name="name"]');
            return;
          }
          const created = normalizeCustomService({
            name,
            url: rawUrl,
            scenarioHint: assigned[0],
          });
          if (!created) {
            statusMessage =
              'Enter a name (max 24 chars) and a valid HTTPS URL without embedded credentials.';
            renderDialog('#sc-custom-form input[name="url"]');
            return;
          }
          const dup = draft.customServices.find(
            (c) =>
              urlKey(c.url) === urlKey(created.url) ||
              c.name.toLowerCase() === created.name.toLowerCase(),
          );
          const item = dup || created;
          if (!dup) draft.customServices.push(item);
          for (const sid of assigned) {
            const cfg = draft.scenarios[sid];
            const k = urlKey(item.url);
            const exists = cfg.services.some((ref) => {
              const s = resolveService(ref, draft.customServices);
              return s && urlKey(s.url) === k;
            });
            if (!exists && cfg.services.length < PER_SCENARIO_SERVICE_LIMIT) {
              cfg.services.push(item.id);
            }
          }
          statusMessage = `Added "${item.name}" — click Save scenarios to apply.`;
          renderDialog('#sc-custom-form input[name="name"]');
        };
      }

      const resetBtn = sheet.querySelector('[data-sc-reset]');
      if (resetBtn) {
        resetBtn.onclick = () => {
          const fresh = defaultData();
          if (currentTab === 'all') {
            draft.scenarios = fresh.scenarios;
            draft.customServices = [];
            statusMessage = 'Restored defaults for all scenarios — click Save scenarios to apply.';
          } else {
            draft.scenarios[currentTab] = fresh.scenarios[currentTab];
            statusMessage = `Restored ${SCENARIOS.find((s) => s.id === currentTab).label} defaults — click Save scenarios to apply.`;
          }
          renderDialog('[data-sc-reset]');
        };
      }

      const saveBtn = sheet.querySelector('[data-sc-save]');
      if (saveBtn) {
        saveBtn.onclick = () => {
          // Ensure every orbit selected in any scenario exists and is unpaused in state.w.
          const neededOrbitIds = new Set(
            EDITABLE_IDS.flatMap((sid) => draft.scenarios[sid].orbits),
          );
          let watchesMutated = false;
          for (const id of neededOrbitIds) {
            const existing = state.w.find((w) => w.id === id);
            if (existing) {
              if (existing.paused) {
                existing.paused = false;
                watchesMutated = true;
              }
            } else if (id.startsWith('area-')) {
              const areaId = Number(id.slice('area-'.length));
              const created = makePermanentCatalogWatch(areaId);
              if (created) {
                state.w.push(created);
                watchesMutated = true;
              }
            }
          }
          draft.dismissedOrbits = (draft.dismissedOrbits || []).filter(
            (id) => !neededOrbitIds.has(id),
          );
          data = draft;
          if (!save()) {
            statusMessage = 'Browser storage is unavailable. Changes could not be saved.';
            renderDialog('[data-sc-save]');
            return;
          }
          if (watchesMutated) persist();
          closeSheetAndRestoreFocus();
          document.querySelector('.instrument satellite-links')?.render();
          render();
          toast('Scenarios saved');
        };
      }
    }

    renderDialog(`[data-sc-tab="${currentTab}"]`);
  }

  function reload() {
    data = load();
  }

  function reset() {
    data = defaultData();
    try {
      localStorage.removeItem(window.alphaWorkspace.key(STORAGE_KEY));
    } catch {}
  }

  return {
    SCENARIOS,
    EDITABLE_IDS,
    STORAGE_KEY,
    init,
    active: () => (isAll() ? 'all' : data.active.join('+')),
    activeList: () => [...data.active],
    activeLabel: () => activeLabel(),
    isAll: () => isAll(),
    isActive: (id) => isActive(id),
    toggleScenario,
    setActive,
    ensureSeededWatches,
    filterWatches,
    activeSatellites,
    onGlobalSatellitesChanged,
    onWatchDeleted,
    addOrbitToActive,
    counts,
    renderSwitcher,
    edit,
    reload,
    reset,
    extraServices: EXTRA_SERVICES,
  };
})();
