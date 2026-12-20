window.alphaGlanceMd = (() => {
  function escHtml(v) {
    return String(v ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  function safeUrl(raw) {
    const trimmed = String(raw || '').trim();
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return null;
  }

  function formatInline(escaped) {
    let out = escaped;
    // Inline code first (protect inner characters)
    const codeSlots = [];
    out = out.replace(/`([^`]+)`/g, (_m, code) => {
      const idx = codeSlots.length;
      codeSlots.push(`<code class="glance-md-code">${code}</code>`);
      return `\uE000CODE${idx}\uE001`;
    });
    // Markdown links [label](https://...)
    out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label, url) => {
      const clean = safeUrl(url.replaceAll('&amp;', '&'));
      if (!clean) return label;
      return `<a class="glance-md-link" href="${escHtml(clean)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    });
    // Bold & italic
    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>');
    // Restore inline code slots
    out = out.replace(/\uE000CODE(\d+)\uE001/g, (_m, idx) => codeSlots[Number(idx)] || '');
    return out;
  }

  function renderMarkdown(raw) {
    const src = String(raw ?? '').replace(/\r\n?/g, '\n');
    if (!src.trim()) return '';

    // Extract fenced code blocks before line-level parsing.
    const fences = [];
    const tokenized = src.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (_m, lang, code) => {
      const idx = fences.length;
      const cleanCode = code.replace(/\n$/, '');
      const langLabel = lang
        ? `<span class="glance-code-lang">${escHtml(lang)}</span>`
        : '<span>code</span>';
      fences.push(
        `<div class="glance-code-block"><div class="glance-code-head">${langLabel}<button type="button" class="glance-code-copy" data-glance="copy-code">Copy</button></div><pre><code>${escHtml(cleanCode)}</code></pre></div>`,
      );
      return `\n\uE000FENCE${idx}\uE001\n`;
    });

    const lines = tokenized.split('\n');
    const html = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed) {
        i += 1;
        continue;
      }

      const fenceMatch = trimmed.match(/^\uE000FENCE(\d+)\uE001$/);
      if (fenceMatch) {
        html.push(fences[Number(fenceMatch[1])] || '');
        i += 1;
        continue;
      }

      // Headings
      const hMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
      if (hMatch) {
        const lvl = Math.min(4, hMatch[1].length + 2); // h3..h5 inside dialog
        html.push(`<h${lvl} class="glance-md-h">${formatInline(escHtml(hMatch[2]))}</h${lvl}>`);
        i += 1;
        continue;
      }

      // Blockquote
      if (trimmed.startsWith('> ')) {
        const quoteLines = [];
        while (i < lines.length && lines[i].trim().startsWith('> ')) {
          quoteLines.push(formatInline(escHtml(lines[i].trim().slice(2))));
          i += 1;
        }
        html.push(`<blockquote class="glance-md-quote">${quoteLines.join('<br />')}</blockquote>`);
        continue;
      }

      // Markdown table
      if (
        trimmed.includes('|') &&
        i + 1 < lines.length &&
        /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
      ) {
        const parseRow = (r) =>
          r
            .trim()
            .replace(/^\||\|$/g, '')
            .split('|')
            .map((c) => formatInline(escHtml(c.trim())));
        const headers = parseRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim().includes('|')) {
          rows.push(parseRow(lines[i]));
          i += 1;
        }
        const th = headers.map((c) => `<th>${c}</th>`).join('');
        const tb = rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('');
        html.push(
          `<div class="glance-md-table-wrap"><table class="glance-md-table"><thead><tr>${th}</tr></thead><tbody>${tb}</tbody></table></div>`,
        );
        continue;
      }

      // Unordered list
      if (/^[-*+]\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
          items.push(`<li>${formatInline(escHtml(lines[i].trim().replace(/^[-*+]\s+/, '')))}</li>`);
          i += 1;
        }
        html.push(`<ul class="glance-md-list">${items.join('')}</ul>`);
        continue;
      }

      // Ordered list
      if (/^\d+\.\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
          items.push(`<li>${formatInline(escHtml(lines[i].trim().replace(/^\d+\.\s+/, '')))}</li>`);
          i += 1;
        }
        html.push(`<ol class="glance-md-list">${items.join('')}</ol>`);
        continue;
      }

      // Paragraph (accumulate consecutive plain lines)
      const para = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^(#{1,3}\s+|[-*+]\s+|\d+\.\s+|>\s+|\uE000FENCE)/.test(lines[i].trim())
      ) {
        para.push(formatInline(escHtml(lines[i].trim())));
        i += 1;
      }
      html.push(`<p class="glance-md-p">${para.join('<br />')}</p>`);
    }

    return html.join('');
  }

  // ── Natural date/time parser for Tasks & Agenda ───────────────────────────

  function parseDateTimeHint(raw, fallbackMinutesFromNow = 60) {
    const s = String(raw || '').trim();
    if (!s) return null;
    const direct = Date.parse(s);
    if (Number.isFinite(direct) && /^\d{4}-\d{2}-\d{2}/.test(s)) {
      return new Date(direct).toISOString();
    }
    const now = new Date();
    const lower = s.toLowerCase();

    // Relative: "in 2 hours", "in 30 minutes"
    const rel = lower.match(
      /^in\s+(\d+(?:\.\d+)?)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)\b/,
    );
    if (rel) {
      const n = Number(rel[1]);
      const unit = rel[2];
      const mult = unit.startsWith('d') ? 86_400_000 : unit.startsWith('h') ? 3_600_000 : 60_000;
      return new Date(Date.now() + Math.round(n * mult)).toISOString();
    }

    const target = new Date(now.getTime());
    let dayMatched = false;
    if (/\btomorrow\b/.test(lower)) {
      target.setDate(target.getDate() + 1);
      dayMatched = true;
    } else if (/\btoday\b/.test(lower)) {
      dayMatched = true;
    } else {
      const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
      const dayIdx = days.findIndex((d) => lower.includes(d) || lower.includes(d.slice(0, 3)));
      if (dayIdx >= 0) {
        let diff = (dayIdx - target.getDay() + 7) % 7;
        if (diff === 0) diff = 7;
        target.setDate(target.getDate() + diff);
        dayMatched = true;
      }
    }

    const timeMatch = lower.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/);
    if (timeMatch && (timeMatch[2] !== undefined || timeMatch[3])) {
      let h = Number(timeMatch[1]);
      const m = Number(timeMatch[2] || 0);
      const ap = timeMatch[3] || '';
      if (ap === 'pm' && h < 12) h += 12;
      if (ap === 'am' && h === 12) h = 0;
      if (h >= 0 && h < 24 && m >= 0 && m < 60) {
        target.setHours(h, m, 0, 0);
        if (!dayMatched && target.getTime() <= Date.now()) {
          target.setDate(target.getDate() + 1);
        }
        return target.toISOString();
      }
    }

    if (dayMatched) {
      target.setHours(9, 0, 0, 0);
      return target.toISOString();
    }

    if (Number.isFinite(direct)) return new Date(direct).toISOString();
    if (fallbackMinutesFromNow > 0) {
      return new Date(Date.now() + fallbackMinutesFromNow * 60_000).toISOString();
    }
    return null;
  }

  // ── RFC 5545 .ics import / export ─────────────────────────────────────────

  function parseIcsDate(raw) {
    const val = String(raw || '').trim();
    const m = val.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/);
    if (!m) {
      const parsed = Date.parse(val);
      return Number.isFinite(parsed) ? new Date(parsed).toISOString() : '';
    }
    const [, y, mo, d, h = '09', mi = '00', sc = '00', z] = m;
    if (z) return new Date(`${y}-${mo}-${d}T${h}:${mi}:${sc}Z`).toISOString();
    return new Date(
      Number(y),
      Number(mo) - 1,
      Number(d),
      Number(h),
      Number(mi),
      Number(sc),
    ).toISOString();
  }

  function parseIcs(icsText) {
    const unfolded = String(icsText || '').replace(/\r\n?[ \t]/g, '');
    const blocks = unfolded.split(/BEGIN:VEVENT/i).slice(1);
    const out = [];
    for (const block of blocks) {
      const body = block.split(/END:VEVENT/i)[0] || '';
      const getField = (name) => {
        const m = body.match(new RegExp(`^${name}(?:;[^:]*)?:(.*)$`, 'im'));
        return m ? m[1].replace(/\\n/g, ' ').replace(/\\,/g, ',').trim() : '';
      };
      const title = getField('SUMMARY');
      const start = parseIcsDate(getField('DTSTART'));
      if (!title || !start) continue;
      const endRaw = getField('DTEND');
      const end = endRaw
        ? parseIcsDate(endRaw)
        : new Date(Date.parse(start) + 60 * 60_000).toISOString();
      out.push({
        id: `ics-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        title: title.slice(0, 140),
        start,
        end,
        location: getField('LOCATION').slice(0, 140),
        source: 'ics',
      });
    }
    return out.slice(0, 80);
  }

  function toIcsStamp(iso) {
    const d = new Date(iso);
    if (!Number.isFinite(d.getTime())) return '';
    return d
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d{3}Z$/, 'Z');
  }

  function escIcs(v) {
    return String(v || '')
      .replaceAll('\\', '\\\\')
      .replaceAll(',', '\\,')
      .replaceAll(';', '\\;')
      .replace(/\r?\n/g, '\\n');
  }

  function exportIcs(events) {
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//DayFlow//Glance Personal Assistant//EN',
    ];
    const nowStamp = toIcsStamp(new Date().toISOString());
    for (const ev of events || []) {
      const dtStart = toIcsStamp(ev.start);
      if (!dtStart) continue;
      const dtEnd =
        toIcsStamp(ev.end) || toIcsStamp(new Date(Date.parse(ev.start) + 3600_000).toISOString());
      lines.push(
        'BEGIN:VEVENT',
        `UID:${escIcs(ev.id || `${Date.now()}@dayflow`)}`,
        `DTSTAMP:${nowStamp}`,
        `DTSTART:${dtStart}`,
        `DTEND:${dtEnd}`,
        `SUMMARY:${escIcs(ev.title)}`,
      );
      if (ev.location) lines.push(`LOCATION:${escIcs(ev.location)}`);
      lines.push('END:VEVENT');
    }
    lines.push('END:VCALENDAR');
    return `${lines.join('\r\n')}\r\n`;
  }

  return {
    escHtml,
    renderMarkdown,
    parseDateTimeHint,
    parseIcs,
    exportIcs,
  };
})();
