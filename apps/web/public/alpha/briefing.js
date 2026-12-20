window.alphaBriefing = (() => {
  const PRESET_LOCALES = {
    nyc: {
      id: 'nyc',
      presetKey: 'nyc',
      name: 'New York City',
      admin1: 'New York',
      country: 'United States',
      countryCode: 'US',
      postalCode: '10001',
      latitude: 40.71,
      longitude: -74.01,
      timezone: 'America/New_York',
      transit: 'https://new.mta.info/',
      travel: 'https://www.nycgo.com/',
    },
    chicago: {
      id: 'chicago',
      presetKey: 'chicago',
      name: 'Chicago',
      admin1: 'Illinois',
      country: 'United States',
      countryCode: 'US',
      postalCode: '60601',
      latitude: 41.88,
      longitude: -87.63,
      timezone: 'America/Chicago',
      transit: 'https://www.transitchicago.com/',
      travel: 'https://www.choosechicago.com/',
    },
    sf: {
      id: 'sf',
      presetKey: 'sf',
      name: 'San Francisco',
      admin1: 'California',
      country: 'United States',
      countryCode: 'US',
      postalCode: '94102',
      latitude: 37.77,
      longitude: -122.42,
      timezone: 'America/Los_Angeles',
      transit: 'https://www.sfmta.com/',
      travel: 'https://www.sftravel.com/',
    },
  };

  const cities = {
    nyc: [
      PRESET_LOCALES.nyc.name,
      PRESET_LOCALES.nyc.latitude,
      PRESET_LOCALES.nyc.longitude,
      PRESET_LOCALES.nyc.transit,
      PRESET_LOCALES.nyc.travel,
    ],
    chicago: [
      PRESET_LOCALES.chicago.name,
      PRESET_LOCALES.chicago.latitude,
      PRESET_LOCALES.chicago.longitude,
      PRESET_LOCALES.chicago.transit,
      PRESET_LOCALES.chicago.travel,
    ],
    sf: [
      PRESET_LOCALES.sf.name,
      PRESET_LOCALES.sf.latitude,
      PRESET_LOCALES.sf.longitude,
      PRESET_LOCALES.sf.transit,
      PRESET_LOCALES.sf.travel,
    ],
  };

  // Built-in offline fallback directory so search stays useful even offline or from file://.
  const OFFLINE_LOCALES = [
    PRESET_LOCALES.nyc,
    PRESET_LOCALES.chicago,
    PRESET_LOCALES.sf,
    {
      id: 'geo:40.44,-80',
      presetKey: null,
      name: 'Pittsburgh',
      admin1: 'Pennsylvania',
      country: 'United States',
      countryCode: 'US',
      postalCode: '15213',
      latitude: 40.44,
      longitude: -80.0,
      timezone: 'America/New_York',
    },
    {
      id: 'geo:12.97,77.59',
      presetKey: null,
      name: 'Bengaluru',
      aliases: ['Bangalore'],
      admin1: 'Karnataka',
      country: 'India',
      countryCode: 'IN',
      postalCode: '560001',
      latitude: 12.97,
      longitude: 77.59,
      timezone: 'Asia/Kolkata',
    },
    {
      id: 'geo:51.51,-0.13',
      presetKey: null,
      name: 'London',
      admin1: 'England',
      country: 'United Kingdom',
      countryCode: 'GB',
      postalCode: 'SW1A',
      latitude: 51.51,
      longitude: -0.13,
      timezone: 'Europe/London',
    },
    {
      id: 'geo:43.65,-79.38',
      presetKey: null,
      name: 'Toronto',
      admin1: 'Ontario',
      country: 'Canada',
      countryCode: 'CA',
      postalCode: 'M5V',
      latitude: 43.65,
      longitude: -79.38,
      timezone: 'America/Toronto',
    },
    {
      id: 'geo:30.27,-97.74',
      presetKey: null,
      name: 'Austin',
      admin1: 'Texas',
      country: 'United States',
      countryCode: 'US',
      postalCode: '78701',
      latitude: 30.27,
      longitude: -97.74,
      timezone: 'America/Chicago',
    },
    {
      id: 'geo:47.61,-122.33',
      presetKey: null,
      name: 'Seattle',
      admin1: 'Washington',
      country: 'United States',
      countryCode: 'US',
      postalCode: '98101',
      latitude: 47.61,
      longitude: -122.33,
      timezone: 'America/Los_Angeles',
    },
    {
      id: 'geo:35.68,139.69',
      presetKey: null,
      name: 'Tokyo',
      admin1: 'Tokyo',
      country: 'Japan',
      countryCode: 'JP',
      postalCode: '100-0001',
      latitude: 35.68,
      longitude: 139.69,
      timezone: 'Asia/Tokyo',
    },
  ];

  const IMPERIAL_COUNTRIES = new Set(['US', 'BS', 'BZ', 'KY', 'LR', 'PW', 'FM', 'MH']);

  function roundCoord(value) {
    return Math.round(Number(value) * 100) / 100;
  }

  function normalizeLocale(raw) {
    if (typeof raw === 'string' && Object.hasOwn(PRESET_LOCALES, raw)) {
      return { ...PRESET_LOCALES[raw] };
    }
    if (!raw || typeof raw !== 'object') return { ...PRESET_LOCALES.nyc };
    if (typeof raw.presetKey === 'string' && Object.hasOwn(PRESET_LOCALES, raw.presetKey)) {
      return { ...PRESET_LOCALES[raw.presetKey] };
    }
    const lat = Number(raw.latitude);
    const lon = Number(raw.longitude);
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 60) : '';
    if (
      !name ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      lat < -90 ||
      lat > 90 ||
      lon < -180 ||
      lon > 180
    ) {
      return { ...PRESET_LOCALES.nyc };
    }
    const rLat = roundCoord(lat);
    const rLon = roundCoord(lon);
    const cc =
      typeof raw.countryCode === 'string' && /^[A-Za-z]{2}$/.test(raw.countryCode.trim())
        ? raw.countryCode.trim().toUpperCase()
        : '';
    const admin1 = typeof raw.admin1 === 'string' ? raw.admin1.trim().slice(0, 60) : '';
    const country = typeof raw.country === 'string' ? raw.country.trim().slice(0, 60) : '';
    const postalCode =
      typeof raw.postalCode === 'string'
        ? raw.postalCode
            .trim()
            .replace(/[^\w\s-]/g, '')
            .slice(0, 16)
        : '';
    const timezone = typeof raw.timezone === 'string' ? raw.timezone.trim().slice(0, 64) : '';
    const id =
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id.trim().slice(0, 48)
        : `geo:${rLat},${rLon}`;
    return {
      id,
      presetKey: null,
      name,
      admin1,
      country,
      countryCode: cc,
      postalCode,
      latitude: rLat,
      longitude: rLon,
      timezone,
      transit: httpsUrl(raw.transit) || '',
      travel: httpsUrl(raw.travel) || '',
    };
  }

  function localeSubtitle(loc) {
    if (!loc) return '';
    return [loc.admin1, loc.country, loc.postalCode].filter(Boolean).join(' · ');
  }

  function effectiveUnits(loc = briefing.locale, pref = briefing.units) {
    if (pref === 'metric' || pref === 'imperial') return pref;
    return IMPERIAL_COUNTRIES.has(loc?.countryCode || 'US') ? 'imperial' : 'metric';
  }

  const desks = {
    weather: [
      'Weather',
      'cloud-sun',
      'sky',
      'Forecast & day planner',
      [
        [
          'Pack for a cool evening',
          'Sample forecast · 54°F now, 41°F overnight, with a 35% chance of rain.',
        ],
        [
          'The best outdoor window is before 4 PM',
          'Sample forecast · Light winds in the afternoon, then a chance of showers.',
        ],
      ],
    ],
    local: [
      'Around town',
      'landmark',
      'mint',
      'Local news & plans',
      [
        [
          'What to check before heading downtown',
          'Sample commute · Look up service changes and allow extra travel time for weekend work.',
        ],
        [
          'A weekend under $30',
          'Sample lineup · Free gallery hours, a neighborhood market, and a community listening party.',
        ],
        [
          'What a zoning vote could mean for renters',
          'Sample city brief · Look for proposed changes to housing supply and the dates for public comment.',
        ],
      ],
    ],
    world: [
      'World news',
      'orbit',
      'blue',
      'Headlines & explainers',
      [
        [
          'A quick guide to the global climate talks',
          'Sample explainer · Follow the next round of talks, who is negotiating, and what funding is on the table.',
        ],
        [
          'Why Red Sea shipping routes matter',
          'Sample explainer · Longer routes can raise shipping costs and delay deliveries.',
        ],
        [
          'An election to follow this week',
          'Sample world brief · Track the vote timetable, turnout, and what changes once results are certified.',
        ],
      ],
    ],
    culture: [
      'Culture',
      'music-2',
      'rose',
      'Music, style, games & more',
      [
        [
          'Five Friday releases for the group chat',
          'Sample culture brief · A playlist spanning dance, indie, rap, R&B, and a debut EP.',
        ],
        [
          'The resale-first guide to festival fits',
          'Sample style guide · A capsule wardrobe built around secondhand layers and shoes you can stand in.',
        ],
        [
          'Co-op games for a group of four',
          'Sample gaming guide · Check cross-play support and session length before buying together.',
        ],
      ],
    ],
    fintech: [
      'Fintech & money',
      'wallet',
      'gold',
      'Payments, banking & personal finance',
      [
        [
          'What to compare before moving your savings',
          'Sample money brief · Compare the rate, fees, withdrawal rules, and deposit insurance.',
        ],
        [
          'The checkout change that matters for instant payments',
          'Sample industry brief · Faster settlement changes how quickly merchants can access funds.',
        ],
        [
          'A quiet week to review subscriptions',
          'Sample budgeting prompt · Check annual renewals and free trials before your next pay cycle.',
        ],
      ],
    ],
    social: [
      'Social',
      'radio',
      'lilac',
      'Public conversations',
      [
        [
          'The group chat is comparing hybrid work routines',
          'Sample community pulse · The discussion centers on commute time, focus, and getting to know the team.',
        ],
        [
          'The weekend thread is full of low-cost plans',
          'Sample community pulse · People are trading gallery, pickup sports, and library-event ideas.',
        ],
      ],
    ],
    tech: [
      'Tech & work',
      'layers',
      'aqua',
      'Products, work & early career',
      [
        [
          'Three questions to ask about an AI tool at work',
          'Sample work brief · Check what data it retains, who can see outputs, and who reviews errors.',
        ],
        [
          'Make one project pull double duty',
          'Sample career prompt · Write up a problem, your tradeoffs, and the result for a portfolio or interview.',
        ],
        [
          'What a repairability score actually measures',
          'Sample tech explainer · Look at replacement parts, instructions, and how difficult a device is to open.',
        ],
      ],
    ],
  };

  function addDeskKinds() {
    for (const [name, symbol, , beat, samples] of Object.values(desks)) {
      const [headline, dek] = samples[0];
      kinds[name] = [symbol, 'Sample', 'city.jpg', 'DayFlow', beat, headline, dek, dek, 0];
    }
  }

  function deskWatches() {
    return Object.entries(desks).map(([id, [name]]) => ({
      id,
      name,
      kind: name,
      source: 'DayFlow',
      mode: 'Daily brief',
      skip: '',
      desk: id,
      original: true,
    }));
  }

  const briefing = {
    city: 'nyc',
    locale: { ...PRESET_LOCALES.nyc },
    units: 'auto',
    news: [],
    weather: null,
    social: [],
    market: null,
    loading: false,
    attempted: false,
  };
  const lastDeskResponse = new Map();
  let briefingRequest;
  let searchRequest;
  let deskSource = 'All sources';
  let mindfulLimit = 4;

  function httpsUrl(value) {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
    } catch {
      return '';
    }
  }

  // Stories open at their original source in a new tab — DayFlow never interposes a reader view.
  function storyHref(story) {
    return story ? httpsUrl(story.link) : '';
  }

  // A real link (middle-click, copy-link and screen readers all work) or '' when there is no source.
  function sourceLink(story, inner, className = '') {
    const href = storyHref(story);
    if (!href) return '';
    const cls = className ? ` class="${className}"` : '';
    return `<a${cls} href="${esc(href)}" target="_blank" rel="noopener noreferrer">${inner}<span class="visually-hidden"> (opens in a new tab)</span></a>`;
  }

  function storyKey(value) {
    let hash = 2166136261;
    for (const char of value) hash = Math.imul(hash ^ char.codePointAt(0), 16777619);
    return (hash >>> 0).toString(36);
  }

  const degree = (value) => (Number.isFinite(value) ? Math.round(value) + '°' : '—');
  const weatherName = (code) => {
    if (code === 0) return 'Clear';
    if (code <= 3) return ['Clear', 'Mostly clear', 'Partly cloudy', 'Overcast'][code];
    if (code <= 48) return 'Fog';
    if (code <= 57) return 'Drizzle';
    if (code <= 67) return 'Rain';
    if (code <= 77) return 'Snow';
    if (code <= 82) return 'Showers';
    if (code <= 86) return 'Snow showers';
    return 'Thunderstorms';
  };
  const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

  function weatherSummary(data) {
    const { current, daily } = data;
    const windUnit = data._units === 'metric' ? 'km/h' : 'mph';
    return [
      `Feels like ${degree(current.apparent_temperature)}`,
      `High ${degree(daily.temperature_2m_max[0])} / low ${degree(daily.temperature_2m_min[0])}`,
      Number.isFinite(daily.precipitation_probability_max[0])
        ? `${daily.precipitation_probability_max[0]}% rain`
        : '',
      Number.isFinite(current.wind_speed_10m)
        ? `${Math.round(current.wind_speed_10m)} ${windUnit} wind`
        : '',
    ]
      .filter(Boolean)
      .join(' · ');
  }

  function deskStories(watch) {
    if (watch.desk === 'catalog') return window.alphaCatalog.stories(watch);
    const desk = watch.desk;
    const samples = desks[desk][4].map(([headline, dek], index) => ({
      headline,
      dek,
      source: 'DayFlow',
      origin: 'Sample',
      id: `sample-${desk}-${index}`,
    }));
    const syndicated = briefing.news.filter((entry) => entry.topic === desk);
    const live = desk === 'social' ? [...briefing.social, ...syndicated] : syndicated;
    if (desk === 'tech')
      live.push(
        ...briefing.social
          .filter((item) => item.source === 'Hacker News')
          .slice(0, 3)
          .map((item) => ({ ...item, id: 'tech-' + item.id })),
      );
    if (desk === 'weather' && briefing.weather) {
      const unitChar = briefing.weather._units === 'metric' ? 'C' : 'F';
      live.push({
        id: 'forecast-' + briefing.locale.id,
        headline: `${degree(briefing.weather.current.temperature_2m)}${unitChar} · ${weatherName(briefing.weather.current.weather_code)}`,
        dek: weatherSummary(briefing.weather),
        source: 'Open-Meteo',
        origin: 'Live',
        date: briefing.weather.current.time * 1000,
        link: 'https://open-meteo.com/',
      });
    }
    const stories = desk === 'weather' && live.length ? live : [...live, ...samples];
    return stories
      .filter(
        (story) => story.origin === 'Sample' || window.alphaCatalog.allowed(watch.id, story.source),
      )
      .map((story) => ({ ...watch, ...story, parent: watch.id }));
  }

  const stale = new Set();
  function sourceStatus(group, label) {
    const last = lastDeskResponse.get(group);
    if (!last || (!stale.has(group) && Date.now() - last < 20 * 60_000)) return label;
    return (
      'Stale · last updated ' +
      new Date(last).toLocaleString('en-US', { dateStyle: 'short', timeStyle: 'short' })
    );
  }

  function storyLabel(story) {
    if (!story.origin || story.origin === 'Sample') return 'Sample';
    const group =
      story.source === 'Coinbase'
        ? 'market'
        : story.topic
          ? 'news'
          : story.desk === 'weather'
            ? 'weather'
            : 'social';
    return sourceStatus(group, story.origin);
  }

  function storyTime(story) {
    if (!Number.isFinite(story.date)) return story.age || '';
    const hours = Math.floor((Date.now() - story.date) / 3600000);
    if (hours < 0)
      return new Date(story.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    if (!hours) return 'This hour';
    if (hours < 24) return hours + 'h ago';
    if (hours < 168) return Math.floor(hours / 24) + 'd ago';
    return new Date(story.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }

  async function publicData(url, signal, json = true) {
    const response = await fetch(url, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.any([signal, AbortSignal.timeout(8500)]),
    });
    if (!response.ok) throw new Error(`Source returned ${response.status}`);
    return json ? response.json() : response.text();
  }

  function rssEntries(xml) {
    const feed = new DOMParser().parseFromString(xml, 'text/xml');
    return [...feed.querySelectorAll('item, entry')].slice(0, 4).map((item) => {
      const link = item.querySelector('link[rel="alternate"], link:not([rel])');
      return {
        title: item.querySelector('title')?.textContent,
        image:
          item.getElementsByTagNameNS('*', 'thumbnail')[0]?.getAttribute('url') ||
          item.getElementsByTagNameNS('*', 'content')[0]?.getAttribute('url') ||
          item.querySelector('enclosure[type^="image"]')?.getAttribute('url'),
        url: link?.getAttribute('href') || link?.textContent,
        date: Date.parse(item.querySelector('pubDate, published, updated, date')?.textContent),
      };
    });
  }

  async function publisherFeeds(signal, locale) {
    const presetKey = locale.presetKey || '';
    if (location.protocol !== 'file:') {
      try {
        const params = new URLSearchParams();
        if (presetKey) params.set('city', presetKey);
        else {
          params.set('city', locale.id);
          const q = [locale.name, locale.admin1].filter(Boolean).join(', ');
          if (q) params.set('q', q);
          if (locale.countryCode) params.set('cc', locale.countryCode);
        }
        const data = await publicData(new URL('news?' + params, location.href), signal);
        if (Array.isArray(data) && data.some((feed) => feed.entries.length)) return data;
      } catch {}
    }
    const catalog = window.alphaPublishers ?? (await publicData('publishers.json', signal));
    return Promise.all(
      catalog
        .filter(([, , , , local, direct]) => direct && (!local || local === presetKey))
        .map(async ([topic, source, beat, url]) => {
          try {
            return {
              topic,
              source,
              beat,
              entries: rssEntries(await publicData(url, signal, false)),
            };
          } catch {
            return { topic, source, beat, entries: [] };
          }
        }),
    );
  }

  async function loadNews(signal, locale) {
    const feeds = await publisherFeeds(signal, locale);
    const byLink = new Set();
    return feeds
      .flatMap(({ topic, source, beat, entries }) =>
        entries.map((entry) => ({ ...entry, topic, source, beat })),
      )
      .sort((a, b) => (b.date || 0) - (a.date || 0))
      .flatMap(({ topic, source, beat, title, date, url, image, excerpt }) => {
        const link = httpsUrl(url);
        if (!link || !title?.trim()) return [];
        const stable = new URL(link);
        stable.search = '';
        stable.hash = '';
        if (stable.hostname === 'www.youtube.com')
          stable.searchParams.set('v', new URL(link).searchParams.get('v'));
        const unique = topic + stable.href;
        if (byLink.has(unique)) return [];
        byLink.add(unique);
        return [
          {
            id: 'news-' + storyKey(unique),
            topic,
            source,
            date,
            headline: title.trim().slice(0, 320),
            image: image ? httpsUrl(image) : '',
            dek: excerpt || beat,
            link,
            origin: topic === 'social' ? 'Live' : 'News',
          },
        ];
      });
  }

  async function loadWeather(signal, locale) {
    const units = effectiveUnits(locale, briefing.units);
    const params = new URLSearchParams({
      latitude: String(locale.latitude),
      longitude: String(locale.longitude),
      timezone: 'auto',
      temperature_unit: units === 'metric' ? 'celsius' : 'fahrenheit',
      wind_speed_unit: units === 'metric' ? 'kmh' : 'mph',
      timeformat: 'unixtime',
      forecast_days: '3',
      hourly: 'temperature_2m,precipitation_probability',
      current: 'temperature_2m,apparent_temperature,weather_code,wind_speed_10m',
      daily:
        'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset',
    });
    const data = await publicData('https://api.open-meteo.com/v1/forecast?' + params, signal);
    if (!Number.isFinite(data.current?.temperature_2m) || !data.daily?.time?.length)
      throw new Error('Incomplete forecast');
    data._units = units;
    return data;
  }

  function matchOfflineLocales(rawQuery) {
    const q = rawQuery.trim().toLowerCase();
    if (q.length < 2) return [];
    const tokens = q.split(/[\s,]+/).filter(Boolean);
    return OFFLINE_LOCALES.filter((loc) => {
      const hay = [
        loc.name,
        ...(loc.aliases || []),
        loc.admin1,
        loc.country,
        loc.countryCode,
        loc.postalCode,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return tokens.every((tok) => hay.includes(tok));
    }).map((loc) => normalizeLocale(loc));
  }

  async function zippopotamFallback(primary, countryHint, signal) {
    const clean = primary.trim();
    if (!/\d/.test(clean) || clean.length < 3 || clean.length > 10) return [];
    const tries = [];
    if (countryHint && /^[A-Z]{2}$/.test(countryHint)) {
      tries.push([countryHint.toLowerCase(), clean.replace(/\s+/g, '')]);
    } else if (/^\d{5}$/.test(clean)) {
      tries.push(['us', clean]);
    } else if (/^\d{6}$/.test(clean)) {
      tries.push(['in', clean]);
    } else if (/^[A-Za-z]{1,2}\d[A-Za-z\d]?(\s*\d[A-Za-z]{2})?$/.test(clean)) {
      tries.push(['gb', clean.split(/\s+/)[0].toUpperCase()]);
    } else if (/^[A-Za-z]\d[A-Za-z](\s*\d[A-Za-z]\d)?$/.test(clean)) {
      tries.push(['ca', clean.replace(/\s+/g, '').slice(0, 3).toUpperCase()]);
    }
    for (const [cc, code] of tries) {
      try {
        const data = await publicData(
          `https://api.zippopotam.us/${encodeURIComponent(cc)}/${encodeURIComponent(code)}`,
          signal,
        );
        const places = Array.isArray(data?.places) ? data.places : [];
        const mapped = places
          .map((place) => {
            const lat = Number(place.latitude);
            const lon = Number(place.longitude);
            if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
            return normalizeLocale({
              name: String(place['place name'] || clean),
              admin1: String(place.state || ''),
              country: String(data.country || ''),
              countryCode: String(data['country abbreviation'] || cc).toUpperCase(),
              postalCode: String(data['post code'] || clean),
              latitude: lat,
              longitude: lon,
            });
          })
          .filter(Boolean);
        if (mapped.length) return mapped.slice(0, 6);
      } catch {}
    }
    return [];
  }

  async function searchLocales(rawQuery, externalSignal) {
    const trimmed = String(rawQuery || '').trim();
    if (trimmed.length < 2) return { results: [], offline: false };
    searchRequest?.abort();
    const ctrl = new AbortController();
    searchRequest = ctrl;
    const signal = externalSignal ? AbortSignal.any([ctrl.signal, externalSignal]) : ctrl.signal;

    const parts = trimmed
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const primary = parts[0] || trimmed;
    const hint = parts.slice(1).join(' ').trim();
    const countryHint = /^[A-Za-z]{2}$/.test(hint) ? hint.toUpperCase() : '';

    if (location.protocol === 'file:') {
      return { results: matchOfflineLocales(trimmed), offline: true };
    }

    let remoteFailed = false;
    let results = [];
    try {
      const params = new URLSearchParams({
        name: primary,
        count: '10',
        language: 'en',
        format: 'json',
      });
      if (countryHint) params.set('countryCode', countryHint);
      const data = await publicData(
        'https://geocoding-api.open-meteo.com/v1/search?' + params,
        signal,
      );
      const rawList = Array.isArray(data?.results) ? data.results : [];
      results = rawList
        .map((r) => {
          const postcodes = Array.isArray(r.postcodes) ? r.postcodes : [];
          const matchedPostal =
            postcodes.find((p) => String(p).toLowerCase() === primary.toLowerCase()) ||
            postcodes[0] ||
            '';
          return normalizeLocale({
            id: Number.isFinite(r.id) ? `om:${r.id}` : undefined,
            name: r.name,
            admin1: r.admin1 || '',
            country: r.country || '',
            countryCode: r.country_code || '',
            postalCode: matchedPostal,
            latitude: r.latitude,
            longitude: r.longitude,
            timezone: r.timezone || '',
          });
        })
        .filter((loc) => loc.name);
      if (hint && !countryHint) {
        const needle = hint.toLowerCase();
        const filtered = results.filter((loc) =>
          [loc.admin1, loc.country, loc.countryCode].join(' ').toLowerCase().includes(needle),
        );
        if (filtered.length) results = filtered;
      }
    } catch {
      remoteFailed = true;
    }

    if (!results.length && !signal.aborted) {
      const zipResults = await zippopotamFallback(primary, countryHint, signal);
      if (zipResults.length) {
        results = zipResults;
        remoteFailed = false;
      }
    }

    if (!results.length && remoteFailed) {
      return { results: matchOfflineLocales(trimmed), offline: true };
    }

    const deduped = [];
    const seen = new Set();
    for (const loc of results) {
      const key = `${loc.name.toLowerCase()}|${loc.admin1.toLowerCase()}|${loc.countryCode}`;
      if (seen.has(key)) continue;
      seen.add(key);
      deduped.push(loc);
    }
    return { results: deduped.slice(0, 8), offline: false };
  }

  async function detectCurrentLocale() {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      throw new Error('Geolocation is unavailable in this browser.');
    }
    const pos = await new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: false,
        timeout: 10_000,
        maximumAge: 300_000,
      });
    });
    const lat = roundCoord(pos.coords.latitude);
    const lon = roundCoord(pos.coords.longitude);
    const ctrl = new AbortController();
    try {
      const data = await publicData(
        `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`,
        ctrl.signal,
      );
      const city = data.city || data.locality || data.principalSubdivision || 'Your area';
      return normalizeLocale({
        name: city,
        admin1: data.principalSubdivision || '',
        country: data.countryName || '',
        countryCode: data.countryCode || '',
        postalCode: data.postcode || '',
        latitude: lat,
        longitude: lon,
      });
    } catch {
      return normalizeLocale({
        name: `Local area (${lat}, ${lon})`,
        latitude: lat,
        longitude: lon,
      });
    }
  }

  async function loadSocial(signal) {
    const hn = async () => {
      const data = await publicData(
        'https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=8',
        signal,
      );
      return data.hits
        .filter((item) => item.title && /^\d+$/.test(item.objectID))
        .map((item) => ({
          id: 'hn-' + item.objectID,
          headline: item.title,
          source: 'Hacker News',
          dek: `${item.points || 0} points · ${item.num_comments || 0} comments`,
          date: Date.parse(item.created_at),
          origin: 'Live',
          link: 'https://news.ycombinator.com/item?id=' + item.objectID,
        }));
    };
    const bluesky = async (actor) => {
      const data = await publicData(
        'https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?' +
          new URLSearchParams({ actor, limit: '5', filter: 'posts_no_replies' }),
        signal,
      );
      return data.feed
        .filter(({ post, reason }) => !reason && post.record?.text?.trim())
        .slice(0, 3)
        .map(({ post }) => {
          const text = post.record.text.trim();
          return {
            id: 'bsky-' + storyKey(post.uri),
            headline: text.replace(/\s+/g, ' ').slice(0, 125) + (text.length > 125 ? '…' : ''),
            detail: text,
            source: 'Bluesky',
            date: Date.parse(post.indexedAt),
            origin: 'Live',
            dek: `@${post.author.handle} · ${post.likeCount || 0} likes · ${post.replyCount || 0} replies`,
            link:
              'https://bsky.app/profile/' +
              encodeURIComponent(post.author.did) +
              '/post/' +
              encodeURIComponent(post.uri.split('/').at(-1)),
          };
        });
    };
    const results = await Promise.allSettled([
      hn(),
      bluesky('theverge.com'),
      bluesky('wired.com'),
      bluesky('404media.co'),
    ]);
    const groups = results.flatMap((result) =>
      result.status === 'fulfilled' ? [result.value] : [],
    );
    return Array.from({ length: 8 }, (_, index) =>
      groups.flatMap((group) => group[index] || []),
    ).flat();
  }

  async function loadMarket(signal) {
    const results = await Promise.allSettled(
      ['BTC', 'ETH', 'SOL'].map(async (asset) => {
        const stats = await publicData(
          'https://api.exchange.coinbase.com/products/' + asset + '-USD/stats',
          signal,
        );
        const price = Number(stats.last);
        const open = Number(stats.open);
        if (!Number.isFinite(price) || !Number.isFinite(open) || price <= 0 || open <= 0)
          throw Error('Missing price');
        return [asset, price, (price / open - 1) * 100];
      }),
    );
    const quotes = results.flatMap((result) =>
      result.status === 'fulfilled' ? [result.value] : [],
    );
    if (!quotes.length) throw new Error('Missing rates');
    return { quotes, date: Date.now() };
  }

  function refreshBriefing() {
    briefingRequest?.abort();
    const request = new AbortController();
    briefingRequest = request;
    const { signal } = request;
    const locale = briefing.locale;
    briefing.loading = true;
    briefing.attempted = true;
    updateBriefingViews();
    const tasks = [
      ['weather', loadWeather(signal, locale)],
      ['news', loadNews(signal, locale)],
      ['social', loadSocial(signal)],
      ['market', loadMarket(signal)],
    ];
    return Promise.allSettled(
      tasks.map(async ([key, pending]) => {
        const result = await pending.catch(() => null);
        if (signal.aborted) return;
        if (!result || (Array.isArray(result) && !result.length)) {
          stale.add(key);
          return;
        }
        stale.delete(key);
        briefing[key] = result;
        lastDeskResponse.set(key, Date.now());
        updateBriefingViews();
      }),
    ).finally(() => {
      if (signal.aborted) return;
      briefing.loading = false;
      updateBriefingViews();
    });
  }

  function recentLocales() {
    const list = Array.isArray(state.recentLocales) ? state.recentLocales : [];
    return list
      .map((item) => normalizeLocale(item))
      .filter((loc) => !loc.presetKey)
      .slice(0, 5);
  }

  function rememberLocale(loc) {
    if (!loc || loc.presetKey) return;
    const existing = recentLocales().filter((item) => item.id !== loc.id);
    state.recentLocales = [loc, ...existing].slice(0, 5);
  }

  let pickerCandidates = [];

  function changeCity() {
    const current = briefing.locale;
    const sub = localeSubtitle(current);
    const activeUnit = briefing.units || 'auto';
    const effUnit = effectiveUnits(current, activeUnit);
    const recents = recentLocales();
    pickerCandidates = [];

    const unitButtons = [
      ['auto', `Auto (${effUnit === 'metric' ? '°C' : '°F'})`],
      ['imperial', '°F · mph'],
      ['metric', '°C · km/h'],
    ]
      .map(
        ([mode, label]) =>
          `<button type="button" data-action="units:${mode}" class="mode${activeUnit === mode ? ' active' : ''}" aria-pressed="${activeUnit === mode}">${esc(label)}</button>`,
      )
      .join('');

    modal(
      'Choose your location',
      `<div class="locale-picker">
        <div class="locale-current">
          <div>
            <strong>${esc(current.name)}</strong>
            ${sub ? `<small>${esc(sub)}</small>` : ''}
          </div>
          <span class="tag">${effUnit === 'metric' ? '°C · km/h' : '°F · mph'}</span>
        </div>

        <form id="locale-search-form" class="locale-search-form">
          <label for="locale-search">Search any city, town, or ZIP / postal code</label>
          <div class="locale-search-row">
            <input id="locale-search" type="search" autocomplete="off" placeholder="Try Pittsburgh, 15213, Bangalore, 560001…">
            <button type="submit" class="primary">Search</button>
          </div>
        </form>

        <div id="locale-status" class="locale-status" aria-live="polite"></div>
        <div id="locale-results" class="locale-results"></div>

        <div class="locale-detect-row">
          <button type="button" id="locale-detect" class="soft">${I('compass')}Use my current location</button>
          <small>Coarse city-level only (~1 km). Stays on this device.</small>
        </div>

        <div class="locale-section">
          <div class="between">
            <h3>Temperature &amp; wind units</h3>
            <div class="tune-pills" role="group" aria-label="Weather units">${unitButtons}</div>
          </div>
        </div>

        ${
          recents.length
            ? `<div class="locale-section">
                <h3>Recent locations</h3>
                <div class="city-options">
                  ${recents
                    .map(
                      (loc, idx) =>
                        `<button type="button" data-action="recent-locale:${idx}" class="soft">${esc(loc.name)}${loc.countryCode ? ` · ${esc(loc.countryCode)}` : ''}${current.id === loc.id ? I('check') : ''}</button>`,
                    )
                    .join('')}
                </div>
              </div>`
            : ''
        }

        <div class="locale-section">
          <h3>Featured cities</h3>
          <div class="city-options">
            ${Object.entries(PRESET_LOCALES)
              .map(([id, loc]) =>
                button(
                  'city:' + id,
                  esc(loc.name) + (current.presetKey === id ? I('check') : ''),
                  'soft',
                ),
              )
              .join('')}
          </div>
        </div>
      </div>`,
    );

    const input = $('#locale-search');
    const form = $('#locale-search-form');
    const resultsEl = $('#locale-results');
    const statusEl = $('#locale-status');
    const detectBtn = $('#locale-detect');
    let debounceTimer;

    const runSearch = async () => {
      const q = input.value.trim();
      if (q.length < 2) {
        pickerCandidates = [];
        resultsEl.innerHTML = '';
        statusEl.textContent = '';
        return;
      }
      statusEl.textContent = 'Searching locations…';
      const { results, offline } = await searchLocales(q);
      if (!resultsEl.isConnected) return;
      pickerCandidates = results;
      if (!results.length) {
        statusEl.textContent = offline
          ? 'Offline mode — showing built-in cities only. Try Pittsburgh, Bengaluru, London, or connect to search worldwide.'
          : `No matches found for “${q}”. Try a city name or include a country code (e.g. 560001, IN).`;
        resultsEl.innerHTML = '';
        return;
      }
      statusEl.textContent = offline
        ? `${results.length} offline match${results.length === 1 ? '' : 'es'}`
        : `${results.length} location${results.length === 1 ? '' : 's'} found`;
      resultsEl.innerHTML = results
        .map(
          (loc, idx) =>
            `<button type="button" data-action="pick-locale:${idx}" class="locale-result"><span><strong>${esc(loc.name)}</strong><small>${esc(localeSubtitle(loc) || `${loc.latitude}, ${loc.longitude}`)}</small></span>${I('chevron-right')}</button>`,
        )
        .join('');
    };

    input?.addEventListener('input', () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(runSearch, 260);
    });
    form?.addEventListener('submit', (e) => {
      e.preventDefault();
      clearTimeout(debounceTimer);
      void runSearch();
    });
    detectBtn?.addEventListener('click', async () => {
      detectBtn.disabled = true;
      statusEl.textContent = 'Detecting coarse city location…';
      try {
        const loc = await detectCurrentLocale();
        setBriefingLocale(loc);
        toast(`Location set to ${loc.name}`);
      } catch {
        if (statusEl.isConnected)
          statusEl.textContent =
            'Couldn’t read device location. You can search by city or postal code above.';
        if (detectBtn.isConnected) detectBtn.disabled = false;
      }
    });
    input?.focus();
  }

  function pickSearchCandidate(index) {
    const chosen = pickerCandidates[Number(index)];
    if (!chosen) return;
    setBriefingLocale(chosen);
    toast(`Location set to ${chosen.name}`);
  }

  function pickRecentLocale(index) {
    const chosen = recentLocales()[Number(index)];
    if (!chosen) return;
    setBriefingLocale(chosen);
    toast(`Location set to ${chosen.name}`);
  }

  function setBriefingLocale(rawLocale, closeSheet = true) {
    const next = normalizeLocale(rawLocale);
    const changed =
      next.id !== briefing.locale.id ||
      next.latitude !== briefing.locale.latitude ||
      next.longitude !== briefing.locale.longitude ||
      next.name !== briefing.locale.name;
    briefing.locale = next;
    briefing.city = next.presetKey || next.id;
    state.locale = next;
    state.city = briefing.city;
    rememberLocale(next);
    if (changed) {
      briefing.weather = null;
      briefing.news = briefing.news.filter((item) => item.topic !== 'local');
      lastDeskResponse.delete('weather');
      lastDeskResponse.delete('news');
    }
    persist();
    if (closeSheet && sheet.open) sheet.close();
    if (location.protocol !== 'file:') refreshBriefing();
    else updateBriefingViews();
  }

  function setBriefingCity(city) {
    setBriefingLocale(city, true);
  }

  function setWeatherUnits(mode) {
    if (!['auto', 'imperial', 'metric'].includes(mode)) return;
    briefing.units = mode;
    state.units = mode;
    briefing.weather = null;
    lastDeskResponse.delete('weather');
    persist();
    if (sheet.open && $('#dialog-title')?.textContent === 'Choose your location') {
      changeCity();
      sheet.querySelector(`[data-action="units:${mode}"]`)?.focus({ preventScroll: true });
    }
    if (location.protocol !== 'file:') refreshBriefing();
    else updateBriefingViews();
  }

  function liveBadge(label) {
    return `<span class="data-badge" data-origin="${label}">${label}</span>`;
  }

  function formatLocalTime(timestamp, timezone) {
    return Number.isFinite(timestamp)
      ? new Date(timestamp * 1000).toLocaleTimeString('en-US', {
          timeZone: timezone,
          hour: 'numeric',
          minute: '2-digit',
        })
      : '—';
  }

  function forecast() {
    const { weather } = briefing;
    if (!weather) return '';
    const { daily, hourly } = weather;
    const upcoming =
      hourly?.time
        ?.flatMap((timestamp, index) => {
          if (timestamp < weather.current.time) return [];
          const rain = hourly.precipitation_probability[index];
          return [
            `<div><small>${formatLocalTime(timestamp, weather.timezone)}</small><strong>${degree(hourly.temperature_2m[index])}</strong><small>${Number.isFinite(rain) ? rain + '% rain' : '—'}</small></div>`,
          ];
        })
        .slice(0, 6) ?? [];
    return `<div class="forecast-days">${daily.time
      .map((timestamp, index) => {
        const weekday =
          index === 0
            ? 'Today'
            : new Date((timestamp + 43200) * 1000).toLocaleDateString('en-US', {
                weekday: 'short',
                timeZone: weather.timezone,
              });
        const rain = daily.precipitation_probability_max[index];
        return `<div><strong>${weekday}</strong><span>${degree(daily.temperature_2m_max[index])} / ${degree(daily.temperature_2m_min[index])}</span><small>${Number.isFinite(rain) ? rain + '% rain' : '—'}</small></div>`;
      })
      .join(
        '',
      )}</div><small>Sunrise ${formatLocalTime(daily.sunrise[0], weather.timezone)} · Sunset ${formatLocalTime(daily.sunset[0], weather.timezone)} · <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo</a></small>${upcoming.length ? `<h3 class="hourly-title">Six-hour forecast</h3><div class="forecast-days forecast-hourly">${upcoming.join('')}</div>` : ''}`;
  }

  function changeLabel(value) {
    return (
      value.toLocaleString('en-US', {
        signDisplay: 'always',
        maximumFractionDigits: 2,
        minimumFractionDigits: 2,
      }) + '%'
    );
  }
  function marketQuotes() {
    const snapshot = briefing.market;
    if (!snapshot) return '';
    const masked = Boolean(window.alphaTuning?.get?.().privacy);
    return `<div class="live-quotes">${snapshot.quotes
      .map(
        ([asset, price, delta]) =>
          `<div><small>${asset} / USD</small>${
            masked
              ? '<strong aria-label="Masked while Privacy Curtain is active">••••</strong><small>Masked</small>'
              : `<strong>${money.format(price)}</strong><small>${changeLabel(delta)} · 24h</small>`
          }</div>`,
      )
      .join(
        '',
      )}</div><small>Coinbase Exchange · vs 24h open · ${esc(sourceStatus('market', storyTime({ date: snapshot.date })))}</small>`;
  }

  function storyScore(item, halfLifeHours, nowMs) {
    const ageHours = Number.isFinite(item.date)
      ? Math.max(0, (nowMs - item.date) / 3600000)
      : item.origin === 'Sample'
        ? 48
        : 12;
    const freshness = Math.exp((-ageHours * Math.LN2) / Math.max(12, halfLifeHours));
    const depthSignal = Math.min(1, ((item.detail || item.dek || '').length || 40) / 220);
    const durableBias = Math.max(0, Math.min(1, (halfLifeHours - 24) / 144));
    const liveBonus = item.origin === 'Sample' ? 0 : 0.25;
    return freshness * (1 - durableBias * 0.55) + depthSignal * durableBias * 0.55 + liveBonus;
  }

  function rankedDeskItems(stories, limit) {
    const tuning = window.alphaTuning?.get?.();
    const halfLife = tuning?.halfLife ?? 72;
    const diversity = tuning?.diversity ?? 50;
    const nowMs = Date.now();
    const pool =
      halfLife === 72
        ? stories
        : [...stories].sort(
            (a, b) => storyScore(b, halfLife, nowMs) - storyScore(a, halfLife, nowMs),
          );
    const seen = new Set();
    const unique = [];
    const repeats = [];
    for (const item of pool) {
      const key = item.source === 'Bluesky' ? item.dek.split(' · ')[0] : item.source;
      if (seen.has(key)) repeats.push(item);
      else {
        seen.add(key);
        unique.push(item);
      }
    }
    if (diversity <= 0) return pool.slice(0, limit);
    const minDistinct = Math.min(unique.length, Math.ceil((limit * diversity) / 100));
    const head = unique.slice(0, minDistinct);
    const headSet = new Set(head);
    const tail =
      diversity >= 50
        ? [...unique.slice(minDistinct), ...repeats]
        : pool.filter((item) => !headSet.has(item));
    return [...head, ...tail].slice(0, limit);
  }

  function weatherGlyph() {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v2m7 1-1.5 1.5M22 12h-2M5 5l1.5 1.5M2 12h2m5-4a5 5 0 0 1 8 5m-9 7a3 3 0 0 1-.4-6 4 4 0 0 1 7.6-1 3.5 3.5 0 1 1 1.3 7Z"/></svg>';
  }

  function deskIcon(symbol) {
    return symbol === 'cloud-sun' ? weatherGlyph() : I(symbol);
  }

  function deskItem(story) {
    const label = storyLabel(story);
    const time = storyTime(story);
    return `<article class="desk-item">
    <div class="desk-item-copy">
      <div class="desk-byline">${liveBadge(label)}<span>${esc(story.source)}</span>${time ? `<time>${esc(time)}</time>` : ''}</div>
      <h3>${sourceLink(story, esc(title(story)) + I('arrow-up-right'), 'desk-headline') || button('read:' + story.id, esc(title(story)), 'desk-headline')}</h3>
      <p>${esc(summary(story))}</p>
    </div>
    ${icon('save:' + story.id, 'bookmark', saved(story) ? 'Unsave' : 'Save', saved(story) ? 'saved' : '')}
  </article>`;
  }

  function deskExtras(watch) {
    if (watch.desk === 'weather') return forecast();
    if (watch.desk === 'fintech') return marketQuotes();
    if (watch.desk !== 'local') return '';
    const loc = briefing.locale;
    const osmUrl = `https://www.openstreetmap.org/?mlat=${loc.latitude}&mlon=${loc.longitude}#map=12/${loc.latitude}/${loc.longitude}`;
    return `<div class="local-links">
    ${button('cityPicker', esc(loc.name) + I('chevron-right'), 'soft')}
    ${loc.transit ? `<a href="${esc(loc.transit)}" target="_blank" rel="noreferrer">Transit status ↗</a>` : ''}
    ${loc.travel ? `<a href="${esc(loc.travel)}" target="_blank" rel="noreferrer">Things to do ↗</a>` : ''}
    ${!loc.transit && !loc.travel ? `<a href="${esc(osmUrl)}" target="_blank" rel="noreferrer">Area map ↗</a>` : ''}
  </div>`;
  }

  function deskContents(watch, stories, full = false) {
    const tuning = window.alphaTuning?.get?.();
    const cap = tuning?.dropCap ?? 4;
    const mindful = Boolean(full && tuning?.mindfulGate);
    const options = ['All sources', ...new Set(stories.map((story) => story.source))];
    const source = options.includes(deskSource) ? deskSource : options[0];
    const selected = stories.filter((story) => source === options[0] || story.source === source);
    const ranked =
      source === options[0]
        ? rankedDeskItems(selected, full ? selected.length : cap >= 99 ? selected.length : cap)
        : selected;
    const ordered = mindful ? ranked.slice(0, mindfulLimit) : ranked;
    const remaining = Math.max(0, ranked.length - ordered.length);
    return `${deskExtras(watch)}
    ${options.length > 2 ? `<div class="desk-filter"><label for="desk-source">Source</label><select id="desk-source">${options.map((option) => `<option ${source === option ? 'selected' : ''}>${esc(option)}</option>`).join('')}</select><small>${selected.length} updates</small></div>` : ''}
    <div class="desk-items">${ordered.map(deskItem).join('') || '<p>No matching updates.</p>'}</div>
    ${
      mindful && remaining > 0
        ? button(
            'mindful-more:' + watch.id,
            `Load ${Math.min(4, remaining)} more (${remaining} remaining)`,
            'soft desk-open',
          )
        : !full && selected.length > ordered.length
          ? button(
              'phone:' + watch.id,
              'See all ' + selected.length + ' updates ' + I('arrow-right'),
              'soft desk-open',
            )
          : ''
    }`;
  }

  function refreshControl() {
    const hasLive =
      briefing.weather || briefing.news.length || briefing.social.length || briefing.market;
    const label = briefing.loading
      ? 'Updating…'
      : hasLive && [...stale].some((key) => lastDeskResponse.has(key))
        ? 'Stale · retry'
        : hasLive
          ? 'Live + sample'
          : briefing.attempted
            ? 'Retry live'
            : 'Load live';
    const lastSuccess = Math.max(0, ...lastDeskResponse.values());
    const status = briefing.loading
      ? 'Updating live sources'
      : lastSuccess
        ? 'Last updated ' +
          new Date(lastSuccess).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
        : briefing.attempted
          ? 'Live sources unavailable. Showing sample data.'
          : 'Sample data available';
    return `<span title="${esc(status)}">${button('refreshDesk', I('refresh-cw') + label, 'demo briefing-refresh', label + ' · Refresh live sources')}</span>`;
  }

  function updateBriefingViews() {
    if (!$('#board').children.length) return;
    if (window.phoneUI?.isBusy?.()) return;
    if (document.body.matches('.mobile, .orbit-desktop')) {
      window.phoneUI.refresh();
      return;
    }
    if (!sheet.open && !$('#board').contains(document.activeElement)) render();
  }

  document.addEventListener('change', (event) => {
    if (event.target.id !== 'desk-source') return;
    deskSource = event.target.value;
    if (sheet.open && sheet.dataset.parent) runAction('phone:' + sheet.dataset.parent);
    else window.phoneUI.refresh(true);
    $('#desk-source')?.focus();
  });

  return {
    cities,
    presets: PRESET_LOCALES,
    desks,
    briefing,
    normalizeLocale,
    localeSubtitle,
    effectiveUnits,
    searchLocales,
    detectCurrentLocale,
    addDeskKinds,
    deskWatches,
    deskStories,
    httpsUrl,
    storyHref,
    sourceLink,
    storyLabel,
    storyTime,
    refreshBriefing,
    changeCity,
    setBriefingCity,
    setBriefingLocale,
    setWeatherUnits,
    pickSearchCandidate,
    pickRecentLocale,
    liveBadge,
    forecast,
    marketQuotes,
    changeLabel,
    rankedDeskItems,
    deskIcon,
    deskExtras,
    sourceStatus,
    deskItem,
    deskContents,

    refreshControl,
    resetDeskSource: () => {
      deskSource = 'All sources';
      mindfulLimit = 4;
    },
    advanceMindful: () => {
      mindfulLimit += 4;
    },
    resetMindful: () => {
      mindfulLimit = 4;
    },
  };
})();
