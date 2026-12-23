import { mergeAttributes, Node } from '@tiptap/core';
import { type NodeViewProps, NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';
import type { JSX } from 'react';
import { pageLabel } from '../notebookModel';
import { usePages } from '../pagesStore';
import type { NotebookContext } from './notebookContext';

/** A link to a page by id, so it survives renames. The title is looked up each time it shows. */
export const pageLinkNode = (ctx: NotebookContext): Node =>
  Node.create({
    name: 'pageLink',
    group: 'inline',
    inline: true,
    atom: true,
    addAttributes: () => ({
      pageId: {
        default: null,
        parseHTML: (el: HTMLElement) => el.getAttribute('data-page-id'),
        renderHTML: ({ pageId }: { readonly pageId?: unknown }) => ({ 'data-page-id': pageId }),
      },
    }),
    parseHTML: () => [{ tag: 'span[data-page-id]' }],
    renderHTML: ({ HTMLAttributes }) => ['span', mergeAttributes(HTMLAttributes)],
    renderText: ({ node }) => {
      const page = ctx.pages().find((p) => p.id === node.attrs['pageId']);
      return page === undefined ? '' : pageLabel(page);
    },
    addNodeView: () =>
      ReactNodeViewRenderer((props: NodeViewProps) => <PageLinkView {...props} ctx={ctx} />, {
        as: 'span',
      }),
  });

function PageLinkView({
  node,
  ctx,
}: NodeViewProps & { readonly ctx: NotebookContext }): JSX.Element {
  const { status, pages } = usePages(ctx.scope);
  const page = pages.find((p) => p.id === node.attrs['pageId']);
  return (
    <NodeViewWrapper as="span" className="df-page-link">
      {page !== undefined && page.deletedAt === null ? (
        <button type="button" className="df-page-link__open" onClick={() => ctx.openPage(page.id)}>
          {pageLabel(page)}
        </button>
      ) : (
        <span className="df-page-link__gone">
          {page !== undefined
            ? `${pageLabel(page)} (in trash)`
            : status === 'loading'
              ? 'Loading…'
              : 'Missing page'}
        </span>
      )}
    </NodeViewWrapper>
  );
}
