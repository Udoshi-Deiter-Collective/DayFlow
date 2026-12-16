/**
 * Pure tree-walking utilities (shared by builders' tests and the Plan-03 renderer).
 *
 * A FormTree is a serializable node tree; these helpers flatten it so a test (or the renderer) can
 * find every node of a kind, collect all text, or read the effective opacity along a path — without
 * reaching into React or the DOM.
 */

import type { FormNode, GroupNode, TextNode } from '../tree/node.js';

/** Depth-first flatten of every node in the tree (groups included). */
export const walk = (node: FormNode): readonly FormNode[] => {
  if (node.kind === 'group') {
    return [node, ...node.children.flatMap(walk)];
  }
  return [node];
};

/** Every node of a given kind, in document order. */
export const nodesOfKind = <K extends FormNode['kind']>(
  node: FormNode,
  kind: K,
): readonly Extract<FormNode, { kind: K }>[] =>
  walk(node).filter((n): n is Extract<FormNode, { kind: K }> => n.kind === kind);

/** Every text node's content, in document order. */
export const allText = (node: FormNode): readonly string[] =>
  nodesOfKind(node, 'text').map((t: TextNode) => t.content);

/** The concatenation of all text content (handy for substring assertions). */
export const textBlob = (node: FormNode): string => allText(node).join(' ');

/** Whether the root group dims the whole form (the FORM-05 stale/error 60%-opacity treatment). */
export const rootOpacity = (node: FormNode): number | undefined =>
  node.kind === 'group' ? (node as GroupNode).opacity : undefined;

/** Every color token that appears as a fill or stroke anywhere in the tree. */
export const allColorTokens = (node: FormNode): readonly string[] => {
  const tokens: string[] = [];
  for (const n of walk(node)) {
    if ('fill' in n && typeof n.fill === 'string') tokens.push(n.fill);
    if ('stroke' in n && typeof n.stroke === 'string') tokens.push(n.stroke);
  }
  return tokens;
};
