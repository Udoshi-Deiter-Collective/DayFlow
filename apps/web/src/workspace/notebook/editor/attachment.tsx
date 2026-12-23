import { mergeAttributes, Node } from '@tiptap/core';
import { type NodeViewProps, NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';
import { type JSX, useEffect, useState } from 'react';
import { readAttachment } from '../../../content-host/attachment-files';
import { FILE_ALT_MAX, fileSizeText } from '../../../content-host/attachment-types';
import { contentClient } from '../../../content-host/content-client';
import { downloadFile } from '../../state/contentFiles';
import { DraftInput } from '../../tasks/DraftInput';
import { Icon } from '../../ui/Icon';
import { showToast } from '../../ui/Toast';

const stringAttr = (name: string) => ({
  default: '',
  parseHTML: (el: HTMLElement) => el.getAttribute(`data-${name}`) ?? '',
  renderHTML: (attrs: Readonly<Record<string, unknown>>) => ({ [`data-${name}`]: attrs[name] }),
});
const numberAttr = (name: string) => ({
  default: null,
  parseHTML: (el: HTMLElement) => {
    const value = Number(el.getAttribute(`data-${name}`));
    return Number.isInteger(value) && value > 0 ? value : null;
  },
  renderHTML: (attrs: Readonly<Record<string, unknown>>) =>
    attrs[name] === null ? {} : { [`data-${name}`]: attrs[name] },
});

/** A file on a page. The page holds its id and details; the bytes stay in browser storage. */
export const attachmentNode = Node.create({
  name: 'attachment',
  group: 'block',
  atom: true,
  addAttributes: () => ({
    fileId: {
      default: null,
      parseHTML: (el: HTMLElement) => el.getAttribute('data-file-id'),
      renderHTML: ({ fileId }: { readonly fileId?: unknown }) => ({ 'data-file-id': fileId }),
    },
    name: stringAttr('name'),
    type: stringAttr('type'),
    alt: stringAttr('alt'),
    size: numberAttr('size'),
    width: numberAttr('width'),
    height: numberAttr('height'),
  }),
  parseHTML: () => [{ tag: 'div[data-file-id]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes)],
  renderText: ({ node }) => String(node.attrs['name']),
  addNodeView: () => ReactNodeViewRenderer(AttachmentView),
});

/** Undefined while it is being read; null when this device does not have it. */
const useStoredFile = (id: unknown): File | null | undefined => {
  const [file, setFile] = useState<File | null | undefined>(undefined);
  useEffect(() => {
    let current = true;
    const read = (): void => {
      readAttachment(String(id)).then(
        (found) => current && setFile(found),
        () => current && setFile(null),
      );
    };
    read();
    // Sync can bring the file in while the page is open.
    const stop = contentClient().subscribe((change) => {
      if (change !== 'status' && change.topic === 'file' && change.id === id) read();
    });
    return () => {
      current = false;
      stop();
    };
  }, [id]);
  return file;
};

/** An address for showing a file, released when it is no longer needed. */
const useObjectUrl = (file: File | null): string | null => {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (file === null) return;
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => {
      setUrl(null);
      URL.revokeObjectURL(next);
    };
  }, [file]);
  return url;
};

function AttachmentView({
  node,
  editor,
  deleteNode,
  updateAttributes,
}: NodeViewProps): JSX.Element {
  const name = String(node.attrs['name']);
  const alt = String(node.attrs['alt']);
  const { width, height } = node.attrs as { width: number | null; height: number | null };
  const file = useStoredFile(node.attrs['fileId']);
  const isImage = width !== null && height !== null;
  const url = useObjectUrl(isImage ? (file ?? null) : null);
  const [broken, setBroken] = useState(false);

  const download = async (): Promise<void> => {
    try {
      // Read again: the copy from when the page opened may be out of date.
      const stored = await readAttachment(String(node.attrs['fileId']));
      if (stored === null) throw new Error('missing');
      downloadFile(name, 'application/octet-stream', stored);
    } catch {
      showToast('That file could not be read from this device.');
    }
  };

  return (
    <NodeViewWrapper className="df-file">
      {url !== null && isImage && !broken ? (
        <img
          className="df-file__image"
          src={url}
          alt={alt === '' ? name : alt}
          width={width}
          height={height}
          draggable={false}
          onError={() => setBroken(true)}
        />
      ) : null}
      <div className="df-file__bar">
        <Icon name="paperclip" size={16} />
        <span className="df-file__name">{name}</span>
        <span className="df-task-ref__due">
          {file === null ? 'Not on this device' : fileSizeText(Number(node.attrs['size']))}
        </span>
        {file ? (
          <button
            type="button"
            className="df-task__check"
            aria-label={`Download ${name}`}
            onClick={() => void download()}
          >
            <Icon name="download" size={16} />
          </button>
        ) : null}
        {editor.isEditable ? (
          <button
            type="button"
            className="df-task__check"
            aria-label={`Remove ${name} from this page`}
            onClick={() => {
              deleteNode();
              editor.view.focus();
            }}
          >
            <Icon name="x" size={16} />
          </button>
        ) : null}
      </div>
      {isImage && editor.isEditable ? (
        <DraftInput
          label="Description, for people who cannot see the image"
          value={alt}
          saveOn="blur"
          maxLength={FILE_ALT_MAX}
          onCommit={(text) => {
            if (!editor.isDestroyed) updateAttributes({ alt: text.trim() });
            return null;
          }}
        />
      ) : null}
    </NodeViewWrapper>
  );
}
