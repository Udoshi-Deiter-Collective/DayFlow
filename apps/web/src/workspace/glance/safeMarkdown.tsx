import { Fragment, type JSX, type ReactNode, useState } from 'react';

function parseSafeHttpsUrl(raw: string): { readonly href: string; readonly host: string } | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
    return { href: parsed.toString(), host };
  } catch {
    return null;
  }
}

function FencedCodeBlock({
  code,
  lang,
}: {
  readonly code: string;
  readonly lang: string;
}): JSX.Element {
  const [copied, setCopied] = useState(false);
  return (
    <div className="df-glance-md-codewrap">
      <div className="df-glance-md-codehead">
        <span>{lang || 'code'}</span>
        <button
          type="button"
          className="df-glance-chip"
          aria-label="Copy code snippet"
          onClick={() => {
            void navigator.clipboard?.writeText(code).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1600);
            });
          }}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="df-glance-md-pre">
        <code>{code}</code>
      </pre>
    </div>
  );
}

/**
 * Parses inline markdown (`**bold**`, `*italic*`, `` `code` ``, `[label](https://...)`)
 * into pure React nodes with zero HTML string injection (`dangerouslySetInnerHTML` never used).
 *
 * Security hardening:
 * - Remote markdown images `![alt](url)` are ALWAYS blocked (rendered as inert text) to prevent
 *   exfiltration via tracking pixels or crafted query strings.
 * - Links must use `https:` and visibly display the real destination host when the label does not
 *   already include it.
 */
export function renderInlineMarkdown(text: string): ReactNode[] {
  const tokenRegex = /(!\[[^\]]*\]\([^)]+\)|\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
  const parts: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null = tokenRegex.exec(text);
  let seq = 0;

  while (match !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    seq += 1;
    const key = `tok-${seq}-${match.index}`;

    if (token.startsWith('![')) {
      const imgMatch = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(token);
      const alt = imgMatch?.[1]?.trim() ?? '';
      parts.push(
        <span key={key} className="df-glance-md-blocked-img">
          {alt ? `[Image blocked: ${alt}]` : '[Image blocked]'}
        </span>,
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('*') && token.endsWith('*')) {
      parts.push(<em key={key}>{token.slice(1, -1)}</em>);
    } else if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <code key={key} className="df-glance-code">
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('[')) {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (linkMatch) {
        const label = linkMatch[1] ?? '';
        const href = linkMatch[2] ?? '';
        const safe = parseSafeHttpsUrl(href);
        if (safe) {
          const showHost = !label.toLowerCase().includes(safe.host);
          parts.push(
            <span key={key} className="df-glance-md-linkwrap">
              <a href={safe.href} target="_blank" rel="noopener noreferrer">
                {label}
              </a>
              {showHost ? <span className="df-glance-md-domain"> ({safe.host})</span> : null}
            </span>,
          );
        } else {
          parts.push(label);
        }
      } else {
        parts.push(token);
      }
    } else {
      parts.push(token);
    }

    lastIndex = match.index + token.length;
    match = tokenRegex.exec(text);
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  return /^\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/.test(trimmed);
}

export interface SafeMarkdownProps {
  readonly content: string;
}

/**
 * Pure React AST Markdown renderer for Glance messages.
 * Supports headings, paragraphs, ordered/unordered lists, fenced code blocks (with copy),
 * blockquotes, simple tables, bold/italic/code, HTTPS-only links with visible hostnames,
 * and blocks all remote images and raw HTML.
 */
export function SafeMarkdown({ content }: SafeMarkdownProps): JSX.Element {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let listItems: { id: number; text: string }[] = [];
  let listOrdered = false;
  let quoteLines: string[] = [];
  let blockSeq = 0;
  let itemSeq = 0;

  const flushList = (): void => {
    if (listItems.length === 0) return;
    blockSeq += 1;
    const items = listItems;
    const ordered = listOrdered;
    listItems = [];
    listOrdered = false;
    blocks.push(
      ordered ? (
        <ol key={`ol-${blockSeq}`} className="df-glance-md-list">
          {items.map((item) => (
            <li key={`li-${blockSeq}-${item.id}`}>{renderInlineMarkdown(item.text)}</li>
          ))}
        </ol>
      ) : (
        <ul key={`ul-${blockSeq}`} className="df-glance-md-list">
          {items.map((item) => (
            <li key={`li-${blockSeq}-${item.id}`}>{renderInlineMarkdown(item.text)}</li>
          ))}
        </ul>
      ),
    );
  };

  const flushQuote = (): void => {
    if (quoteLines.length === 0) return;
    blockSeq += 1;
    const text = quoteLines.join(' ');
    quoteLines = [];
    blocks.push(
      <blockquote key={`bq-${blockSeq}`} className="df-glance-md-quote">
        {renderInlineMarkdown(text)}
      </blockquote>,
    );
  };

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? '';
    const line = rawLine.trim();

    if (line.startsWith('```')) {
      flushList();
      flushQuote();
      const lang = line.slice(3).trim().slice(0, 24);
      const codeLines: string[] = [];
      let j = i + 1;
      while (j < lines.length && !(lines[j] ?? '').trim().startsWith('```')) {
        codeLines.push(lines[j] ?? '');
        j += 1;
      }
      blockSeq += 1;
      blocks.push(
        <FencedCodeBlock key={`code-${blockSeq}`} lang={lang} code={codeLines.join('\n')} />,
      );
      i = j;
      continue;
    }

    if (!line) {
      flushList();
      flushQuote();
      continue;
    }

    // Markdown table: header row followed by separator row
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1] ?? '')) {
      flushList();
      flushQuote();
      const headers = splitTableRow(line).map((text) => {
        itemSeq += 1;
        return { id: itemSeq, text };
      });
      const rows: Array<{ id: number; cells: Array<{ id: number; text: string }> }> = [];
      let j = i + 2;
      while (j < lines.length && (lines[j] ?? '').includes('|') && (lines[j] ?? '').trim() !== '') {
        const rawCells = splitTableRow(lines[j] ?? '');
        itemSeq += 1;
        const rowId = itemSeq;
        rows.push({
          id: rowId,
          cells: headers.map((h, cIdx) => ({ id: h.id, text: rawCells[cIdx] ?? '' })),
        });
        j += 1;
      }
      blockSeq += 1;
      blocks.push(
        <div key={`tbl-${blockSeq}`} className="df-glance-md-table-wrap">
          <table className="df-glance-md-table">
            <thead>
              <tr>
                {headers.map((h) => (
                  <th key={`th-${blockSeq}-${h.id}`}>{renderInlineMarkdown(h.text)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`tr-${blockSeq}-${r.id}`}>
                  {r.cells.map((cell) => (
                    <td key={`td-${blockSeq}-${r.id}-${cell.id}`}>
                      {renderInlineMarkdown(cell.text)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      i = j - 1;
      continue;
    }

    if (line.startsWith('> ')) {
      flushList();
      quoteLines.push(line.slice(2).trim());
      continue;
    }
    flushQuote();

    const orderedMatch = /^\d+\.\s+(.+)$/.exec(line);
    if (orderedMatch?.[1]) {
      if (listItems.length > 0 && !listOrdered) flushList();
      listOrdered = true;
      itemSeq += 1;
      listItems.push({ id: itemSeq, text: orderedMatch[1].trim() });
      continue;
    }

    if (line.startsWith('- ') || line.startsWith('* ') || line.startsWith('• ')) {
      if (listItems.length > 0 && listOrdered) flushList();
      listOrdered = false;
      itemSeq += 1;
      listItems.push({ id: itemSeq, text: line.slice(2).trim() });
      continue;
    }

    flushList();
    blockSeq += 1;
    if (line.startsWith('### ')) {
      blocks.push(
        <h4 key={`h-${blockSeq}`} className="df-glance-md-h">
          {renderInlineMarkdown(line.slice(4))}
        </h4>,
      );
    } else if (line.startsWith('## ') || line.startsWith('# ')) {
      blocks.push(
        <h3 key={`h-${blockSeq}`} className="df-glance-md-h">
          {renderInlineMarkdown(line.replace(/^#+\s+/, ''))}
        </h3>,
      );
    } else {
      blocks.push(
        <p key={`p-${blockSeq}`} className="df-glance-md-p">
          {renderInlineMarkdown(line)}
        </p>,
      );
    }
  }
  flushList();
  flushQuote();

  return <Fragment>{blocks}</Fragment>;
}
