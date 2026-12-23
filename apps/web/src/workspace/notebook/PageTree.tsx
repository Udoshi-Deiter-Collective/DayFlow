import { type JSX, useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Collection,
  Tree,
  TreeItem,
  TreeItemContent,
  useDragAndDrop,
} from 'react-aria-components';
import type { PageRecord } from '../../content-host/page-types';
import { MaskedText } from '../privacy/MaskedText';
import { Icon } from '../ui/Icon';
import { buildTree, type PageNode, pageLabel, pathTo } from './notebookModel';

export interface PageTreeProps {
  readonly pages: readonly PageRecord[];
  readonly openId: string | null;
  readonly masked: boolean;
  readonly onOpen: (id: string) => void;
  readonly onAddInside: (parentId: string) => void;
  readonly onMove: (id: string, targetId: string, position: 'before' | 'after' | 'on') => void;
}

const DRAG_TYPE = 'application/x-dayflow-page';

export function PageTree({
  pages,
  openId,
  masked,
  onOpen,
  onAddInside,
  onMove,
}: PageTreeProps): JSX.Element {
  const nodes = useMemo(() => buildTree(pages), [pages]);
  const latest = useRef(pages);
  latest.current = pages;
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const expanded = pages.map((p) => p.id).filter((id) => !collapsed.has(id));

  // Show where the open page is; the user can still fold it away afterwards.
  useEffect(() => {
    if (openId === null) return;
    const above = pathTo(latest.current, openId).map((p) => p.id);
    setCollapsed((now) => new Set([...now].filter((id) => !above.includes(id))));
  }, [openId]);

  const { dragAndDropHooks } = useDragAndDrop({
    getItems: (keys) => [...keys].map((key) => ({ [DRAG_TYPE]: String(key) })),
    onMove: ({ keys, target }) => {
      const [moved] = keys;
      if (moved !== undefined) onMove(String(moved), String(target.key), target.dropPosition);
    },
  });

  const renderNode = ({ page, children }: PageNode): JSX.Element => {
    const name = masked ? 'hidden page' : pageLabel(page);
    return (
      <TreeItem id={page.id} textValue={name} className="df-page-row">
        <TreeItemContent>
          {({ hasChildItems, level }) => (
            <span
              className="df-page-row__inner"
              style={{ paddingInlineStart: `${(level - 1) * 16}px` }}
            >
              {hasChildItems ? (
                <Button slot="chevron" className="df-page-row__chevron">
                  <Icon name="chevron-right" size={16} />
                </Button>
              ) : (
                <span className="df-page-row__chevron" aria-hidden="true" />
              )}
              <span
                className="df-page-row__title"
                {...(page.id === openId ? { 'aria-current': 'page' as const } : {})}
              >
                <MaskedText text={pageLabel(page)} masked={masked} />
              </span>
              <Button
                className="df-page-row__action"
                aria-label={`Add a page inside ${name}`}
                onPress={() => onAddInside(page.id)}
              >
                <Icon name="plus" size={16} />
              </Button>
              <Button slot="drag" className="df-page-row__action" aria-label={`Move ${name}`}>
                <Icon name="ellipsis" size={16} />
              </Button>
            </span>
          )}
        </TreeItemContent>
        <Collection items={children} dependencies={[openId, masked]}>
          {renderNode}
        </Collection>
      </TreeItem>
    );
  };

  return (
    <Tree
      aria-label="Pages"
      className="df-notebook__tree"
      items={nodes}
      dependencies={[openId, masked]}
      expandedKeys={expanded}
      onExpandedChange={(keys) =>
        setCollapsed(new Set(pages.map((p) => p.id).filter((id) => !keys.has(id))))
      }
      onAction={(key) => onOpen(String(key))}
      dragAndDropHooks={dragAndDropHooks}
    >
      {renderNode}
    </Tree>
  );
}
