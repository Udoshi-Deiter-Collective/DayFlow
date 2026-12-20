import { Fragment, type JSX, type ReactNode } from 'react';

function isSafeHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Parses inline markdown (`**bold**`, `*italic*`, `` `code` ``, `[label](https://...)`)
 * into pure React nodes with zero HTML string injection (`dangerouslySetInnerHTML` never used).
 */
export function renderInlineMarkdown(text: string): ReactNode[] {
  const tokenRegex = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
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

    if (token.startsWith('**') && token.endsWith('**')) {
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
        if (isSafeHttpsUrl(href)) {
          parts.push(
            <a key={key} href={href} target="_blank" rel="noopener noreferrer">
              {label}
            </a>,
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

export interface SafeMarkdownProps {
  readonly content: string;
}

/**
 * Pure React AST Markdown renderer for Glance messages.
 * Supports headings, paragraphs, bullet lists, bold/italic/code, and HTTPS-only links.
 */
export function SafeMarkdown({ content }: SafeMarkdownProps): JSX.Element {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let listItems: { id: number; text: string }[] = [];
  let blockSeq = 0;
  let itemSeq = 0;

  const flushList = (): void => {
    if (listItems.length === 0) return;
    blockSeq += 1;
    const items = listItems;
    listItems = [];
    blocks.push(
      <ul key={`ul-${blockSeq}`} className="df-glance-md-list">
        {items.map((item) => (
          <li key={`li-${blockSeq}-${item.id}`}>{renderInlineMarkdown(item.text)}</li>
        ))}
      </ul>,
    );
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushList();
      continue;
    }
    if (line.startsWith('- ') || line.startsWith('* ') || line.startsWith('• ')) {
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

  return <Fragment>{blocks}</Fragment>;
}
