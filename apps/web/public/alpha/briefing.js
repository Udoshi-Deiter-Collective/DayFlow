window.alphaBriefing = (() => {
  const cities = {
    nyc: ['New York City', 40.7128, -74.006, 'https://new.mta.info/', 'https://www.nycgo.com/'],
    chicago: [
      'Chicago',
      41.8781,
      -87.6298,
      'https://www.transitchicago.com/',
      'https://www.choosechicago.com/',
    ],
    sf: [
      'San Francisco',
      37.7749,
      -122.4194,
      'https://www.sfmta.com/',
      'https://www.sftravel.com/',
    ],
  };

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
      kinds[name] = [symbol, 'Sample', 'city.jpg', 'WidgetHub', beat, headline, dek, dek, 0];
    }
  }

  function deskWatches() {
    return Object.entries(desks).map(([id, [name]]) => ({
      id,
      name,
      kind: name,
      source: 'WidgetHub',
      mode: 'Daily brief',
      skip: '',
      desk: id,
      original: true,
    }));
  }

  const briefing = {
    city: 'nyc',
    news: [],
    weather: null,
    social: [],
    market: null,
    loading: false,
    attempted: false,
  };
  const lastDeskResponse = new Map();
  let briefingRequest;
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
    return [
      `Feels like ${degree(current.apparent_temperature)}`,
      `High ${degree(daily.temperature_2m_max[0])} / low ${degree(daily.temperature_2m_min[0])}`,
      Number.isFinite(daily.precipitation_probability_max[0])
        ? `${daily.precipitation_probability_max[0]}% rain`
        : '',
      Number.isFinite(current.wind_speed_10m)
        ? `${Math.round(current.wind_speed_10m)} mph wind`
        : '',
    ]
      .filter(Boolean)
      .join(' · ');
  }

  function deskStories(watch) {
    const desk = watch.desk;
    const samples = desks[desk][4].map(([headline, dek], index) => ({
      headline,
      dek,
      source: 'WidgetHub',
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
      live.push({
        id: 'forecast-' + briefing.city,
        headline: `${degree(briefing.weather.current.temperature_2m)}F · ${weatherName(briefing.weather.current.weather_code)}`,
        dek: weatherSummary(briefing.weather),
        source: 'Open-Meteo',
        origin: 'Live',
        date: briefing.weather.current.time * 1000,
        link: 'https://open-meteo.com/',
      });
    }
    const stories = desk === 'weather' && live.length ? live : [...live, ...samples];
    return stories.map((story) => ({ ...watch, ...story, parent: watch.id }));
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
    const group = story.topic ? 'news' : story.desk === 'weather' ? 'weather' : 'social';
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

  async function publisherFeeds(signal, city) {
    if (location.protocol !== 'file:') {
      try {
        const data = await publicData(new URL('news?city=' + city, location.href), signal);
        if (Array.isArray(data) && data.some((feed) => feed.entries.length)) return data;
      } catch {}
    }
    const catalog = window.alphaPublishers ?? (await publicData('publishers.json', signal));
    return Promise.all(
      catalog
        .filter(([, , , , local, direct]) => direct && (!local || local === city))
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

  async function loadNews(signal, city) {
    const feeds = await publisherFeeds(signal, city);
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

  async function loadWeather(signal, city) {
    const [, latitude, longitude] = cities[city];
    const params = new URLSearchParams({
      latitude,
      longitude,
      timezone: 'auto',
      temperature_unit: 'fahrenheit',
      wind_speed_unit: 'mph',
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
    return data;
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
    const city = briefing.city;
    briefing.loading = true;
    briefing.attempted = true;
    updateBriefingViews();
    const tasks = [
      ['weather', loadWeather(signal, city)],
      ['news', loadNews(signal, city)],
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

  function changeCity() {
    modal(
      'Choose your city',
      `<div class="city-options">${Object.entries(cities)
        .map(([id, [name]]) =>
          button('city:' + id, esc(name) + (briefing.city === id ? I('check') : ''), 'soft'),
        )
        .join('')}</div>`,
    );
  }

  function setBriefingCity(city) {
    if (!Object.hasOwn(cities, city)) return;
    if (city !== briefing.city) {
      briefing.city = city;
      briefing.weather = null;
      briefing.news = briefing.news.filter((item) => item.topic !== 'local');
      lastDeskResponse.delete('weather');
      state.city = city;
      persist();
    }
    sheet.close();
    refreshBriefing();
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
      <h3>${button('read:' + story.id, esc(title(story)), 'desk-headline')}</h3>
      <p>${esc(summary(story))}</p>
    </div>
    ${icon('save:' + story.id, 'bookmark', saved(story) ? 'Unsave' : 'Save', saved(story) ? 'saved' : '')}
  </article>`;
  }

  function deskExtras(watch) {
    if (watch.desk === 'weather') return forecast();
    if (watch.desk === 'fintech') return marketQuotes();
    if (watch.desk !== 'local') return '';
    const [name, , , transit, travel] = cities[briefing.city];
    return `<div class="local-links">
    ${button('cityPicker', esc(name) + I('chevron-right'), 'soft')}
    <a href="${transit}" target="_blank" rel="noreferrer">Transit status ↗</a>
    <a href="${travel}" target="_blank" rel="noreferrer">Things to do ↗</a>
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
    desks,
    briefing,
    addDeskKinds,
    deskWatches,
    deskStories,
    httpsUrl,
    storyLabel,
    storyTime,
    refreshBriefing,
    changeCity,
    setBriefingCity,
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
