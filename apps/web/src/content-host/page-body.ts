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

/** Plain text for search: inline runs join, blocks are separated. */
export const bodyText = (node: BodyNode): string => {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return '\n';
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
