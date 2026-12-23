import type { JSX, ReactNode } from 'react';
import { formatEventTime, type HubDriveFile } from './hubApi';
import { HUB_FILE_KIND_LABEL, type HubFileKind, hubFileKind } from './hubFileKind';

/** Marks drawn on the page shape; folders have a shape of their own. */
const KIND_MARK: Readonly<Record<Exclude<HubFileKind, 'folder'>, ReactNode>> = {
  document: <path d="M14 26h20M14 33h20M14 40h13" />,
  spreadsheet: <path d="M13 25h22v18H13zM13 31h22M13 37h22M21 25v18" />,
  presentation: <path d="M12 25h24v14H12zM24 39v5M19 44h10M17 34l5-4 4 3 5-4" />,
  pdf: (
    <path d="M15 43c5-3 10-12 9-17-.4-2-3-2-3 0 0 5 6 12 12 12 3 0 3-3 0-3-6 0-14 3-18 6-2 1.5-1 3 0 2z" />
  ),
  image: (
    <>
      <path d="M12 25h24v18H12zM12 40l7-7 5 5 4-4 8 7" />
      <circle cx="30" cy="30" r="1.8" />
    </>
  ),
  video: <path d="M12 26h24v16H12zM21.5 30v8l6-4z" />,
  audio: (
    <>
      <path d="M20 41V27l12-2v14" />
      <circle cx="17" cy="41" r="3" />
      <circle cx="29" cy="39" r="3" />
    </>
  ),
  archive: <path d="M24 20v3M24 26v3M24 32v3M20.5 38h7v7h-7z" />,
  code: <path d="M19 27l-6 7 6 7M29 27l6 7-6 7" />,
  form: <path d="M13 27l2 2 3-4M22 27h13M13 38l2 2 3-4M22 38h13" />,
  file: null,
};

function FileGlyph({ kind }: { readonly kind: HubFileKind }): JSX.Element {
  return (
    <svg
      className={`df-hub-file__glyph df-hub-file__glyph--${kind}`}
      viewBox="0 0 48 56"
      width="48"
      height="56"
      aria-hidden="true"
    >
      {kind === 'folder' ? (
        <>
          <path
            className="df-hub-file__sheet"
            d="M2 15a4 4 0 0 1 4-4h11l5 6h20a4 4 0 0 1 4 4v24a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4z"
          />
          <path className="df-hub-file__fold" d="M2 24h44v21a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4z" />
        </>
      ) : (
        <>
          <path
            className="df-hub-file__sheet"
            d="M9 2h21l12 12v36a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4V6a4 4 0 0 1 4-4z"
          />
          <path className="df-hub-file__fold" d="M30 2v8a4 4 0 0 0 4 4h8z" />
          <g className="df-hub-file__mark">{KIND_MARK[kind]}</g>
        </>
      )}
    </svg>
  );
}

const PROVIDER_LABEL: Readonly<Record<HubDriveFile['source'], string>> = {
  'google-drive': 'Google Drive',
  onedrive: 'OneDrive',
  dropbox: 'Dropbox',
};

function FileIcon({
  file,
  masked,
}: {
  readonly file: HubDriveFile;
  readonly masked: boolean;
}): JSX.Element {
  const kind = masked ? 'file' : hubFileKind(file);
  const provider = PROVIDER_LABEL[file.source];
  const body = (
    <>
      <FileGlyph kind={kind} />
      <span className="df-hub-file__name">{masked ? '••••' : file.name}</span>
      <span className="df-hub-file__meta">
        {masked ? null : <span>{HUB_FILE_KIND_LABEL[kind]}</span>}
        <span>{provider}</span>
      </span>
    </>
  );
  // Long names are cut to two lines, so the whole name has to be reachable somewhere.
  const title = masked
    ? undefined
    : [file.name, file.modifiedTime ? `Modified ${formatEventTime(file.modifiedTime, false)}` : '']
        .filter(Boolean)
        .join('\n');
  return file.url ? (
    <a
      className="df-hub-file"
      href={file.url}
      target="_blank"
      rel="noopener noreferrer"
      title={title}
    >
      {body}
    </a>
  ) : (
    <div className="df-hub-file" title={title}>
      {body}
    </div>
  );
}

export interface HubFileGridProps {
  readonly files: readonly HubDriveFile[];
  readonly masked: boolean;
}

/** Recent Drive, OneDrive and Dropbox files laid out like icons on a desktop. */
export function HubFileGrid({ files, masked }: HubFileGridProps): JSX.Element {
  return (
    <ul className="df-hub-files">
      {files.map((file) => (
        <li key={`${file.source}-${file.id}`}>
          <FileIcon file={file} masked={masked} />
        </li>
      ))}
    </ul>
  );
}
