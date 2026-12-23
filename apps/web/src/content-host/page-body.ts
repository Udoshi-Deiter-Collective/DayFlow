/**
 * Reads a page body straight from its Yjs document, so the worker can index and export pages without
 * loading the editor. The output is the editor's own JSON.
 */

import type { PageLink } from '@dayflow/store';
import * as Y from 'yjs';

export const BODY_FIELD = 'body';

export interface BodyNode {
  readonly type: string;
  readonly text?: string;
  readonly attrs?: Readonly<Record<string, unknown>>;
  readonly marks?: readonly { readonly type: string; readonly attrs?: object }[];
  readonly content?: readonly BodyNode[];
}

/** y-tiptap adds `--` and an 8-character hash to a mark that may overlap itself. */
const markName = (key: string): string => key.replace(/--[a-zA-Z0-9+/=]{8}$/, '');
const hasKeys = (v: object): boolean => Object.keys(v).length > 0;

interface Delta {
  readonly insert: string;
  readonly attributes?: Readonly<Record<string, object | null>>;
}

const toNodes = (node: unknown): readonly BodyNode[] => {
  if (node instanceof Y.XmlText) {
    return (node.toDelta() as readonly Delta[]).map(({ insert, attributes }) => ({
      type: 'text',
      text: insert,
      ...(attributes === undefined
        ? {}
        : {
            marks: Object.entries(attributes).map(([key, attrs]) => ({
              type: markName(key),
              ...(attrs !== null && hasKeys(attrs) ? { attrs } : {}),
            })),
          }),
    }));
  }
  if (!(node instanceof Y.XmlElement)) return [];
  const attrs = node.getAttributes() as Readonly<Record<string, unknown>>;
  const content = node.toArray().flatMap(toNodes);
  return [
    {
      type: node.nodeName,
      ...(hasKeys(attrs) ? { attrs } : {}),
      ...(content.length > 0 ? { content } : {}),
    },
  ];
};

export const bodyToJson = (doc: Y.Doc): BodyNode => ({
  type: 'doc',
  content: doc.getXmlFragment(BODY_FIELD).toArray().flatMap(toNodes),
});

const isInline = (node: BodyNode): boolean =>
  node.type === 'text' || node.type === 'pageLink' || node.type === 'hardBreak';

const isText = (v: unknown): v is string => typeof v === 'string' && v !== '';

/** Plain text for search: inline runs join, blocks are separated. */
export const bodyText = (node: BodyNode): string => {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return '\n';
  if (node.type === 'attachment') {
    return [node.attrs?.['name'], node.attrs?.['alt']].filter(isText).join('\n');
  }
  const parts = node.content ?? [];
  return parts.map(bodyText).join(parts.every(isInline) ? '' : '\n');
};

export const bodyLinks = (root: BodyNode): readonly PageLink[] => {
  const found = new Map<string, PageLink>();
  const visit = (node: BodyNode): void => {
    const kind = node.type === 'pageLink' ? 'page' : node.type === 'taskRef' ? 'task' : null;
    const id = node.attrs?.[kind === 'page' ? 'pageId' : 'taskId'];
    if (kind !== null && typeof id === 'string') found.set(`${kind}:${id}`, { kind, id });
    node.content?.forEach(visit);
  };
  visit(root);
  return [...found.values()];
};

/**
 * Ids of the files on a page. Any node with a `fileId` counts, whatever its type, so files used in a
 * way only a newer version knows are not mistaken for unused ones.
 */
export const bodyFiles = (node: BodyNode): readonly string[] => {
  const id = node.attrs?.['fileId'];
  return [...(isText(id) ? [id] : []), ...(node.content ?? []).flatMap(bodyFiles)];
};

/** The files a page shows, each once, with the name it shows them under. */
export const bodyFileList = (
  root: BodyNode,
): readonly { readonly id: string; readonly name: string }[] => {
  const found = new Map<string, { readonly id: string; readonly name: string }>();
  const visit = (node: BodyNode): void => {
    const { fileId, name } = node.attrs ?? {};
    if (node.type === 'attachment' && isText(fileId)) {
      if (!found.has(fileId)) found.set(fileId, { id: fileId, name: isText(name) ? name : 'File' });
    }
    node.content?.forEach(visit);
  };
  visit(root);
  return [...found.values()];
};
