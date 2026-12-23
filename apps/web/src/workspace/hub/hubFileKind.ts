import type { HubDriveFile } from './hubApi';

export type HubFileKind =
  | 'folder'
  | 'document'
  | 'spreadsheet'
  | 'presentation'
  | 'pdf'
  | 'image'
  | 'video'
  | 'audio'
  | 'archive'
  | 'code'
  | 'form'
  | 'file';

export const HUB_FILE_KIND_LABEL: Readonly<Record<HubFileKind, string>> = {
  folder: 'Folder',
  document: 'Document',
  spreadsheet: 'Sheet',
  presentation: 'Slides',
  pdf: 'PDF',
  image: 'Image',
  video: 'Video',
  audio: 'Audio',
  archive: 'Archive',
  code: 'Code',
  form: 'Form',
  file: 'File',
};

const EXACT_MIME = new Map<string, HubFileKind>([
  ['application/vnd.google-apps.folder', 'folder'],
  ['application/vnd.google-apps.document', 'document'],
  ['application/vnd.google-apps.spreadsheet', 'spreadsheet'],
  ['application/vnd.google-apps.presentation', 'presentation'],
  ['application/vnd.google-apps.form', 'form'],
  ['application/vnd.google-apps.drawing', 'image'],
  ['application/vnd.google-apps.script', 'code'],
  ['application/pdf', 'pdf'],
  ['application/msword', 'document'],
  ['application/rtf', 'document'],
  ['application/vnd.oasis.opendocument.text', 'document'],
  ['application/vnd.ms-excel', 'spreadsheet'],
  ['application/vnd.oasis.opendocument.spreadsheet', 'spreadsheet'],
  ['text/csv', 'spreadsheet'],
  ['application/vnd.ms-powerpoint', 'presentation'],
  ['application/vnd.oasis.opendocument.presentation', 'presentation'],
  ['application/zip', 'archive'],
  ['application/x-zip-compressed', 'archive'],
  ['application/gzip', 'archive'],
  ['application/x-7z-compressed', 'archive'],
  ['application/x-tar', 'archive'],
  ['application/json', 'code'],
  ['application/javascript', 'code'],
  ['text/html', 'code'],
  ['text/css', 'code'],
]);

const MIME_PREFIX: ReadonlyArray<readonly [string, HubFileKind]> = [
  ['application/vnd.openxmlformats-officedocument.wordprocessingml', 'document'],
  ['application/vnd.openxmlformats-officedocument.spreadsheetml', 'spreadsheet'],
  ['application/vnd.openxmlformats-officedocument.presentationml', 'presentation'],
  ['image/', 'image'],
  ['video/', 'video'],
  ['audio/', 'audio'],
];

const EXTENSIONS: ReadonlyArray<readonly [HubFileKind, string]> = [
  ['document', 'doc docx odt rtf txt md pages paper gdoc'],
  ['spreadsheet', 'xls xlsx xlsm ods csv tsv numbers gsheet'],
  ['presentation', 'ppt pptx odp key gslides'],
  ['pdf', 'pdf'],
  ['image', 'png jpg jpeg gif webp svg heic bmp tif tiff'],
  ['video', 'mp4 mov avi mkv webm m4v'],
  ['audio', 'mp3 wav m4a flac ogg aac'],
  ['archive', 'zip gz tgz tar 7z rar'],
  ['code', 'js jsx ts tsx py r sql json xml yml yaml html css sh php java go rs ipynb'],
];

const BY_EXTENSION = new Map<string, HubFileKind>(
  EXTENSIONS.flatMap(([kind, list]) => list.split(' ').map((ext) => [ext, kind] as const)),
);

/**
 * The extension is tried before plain text and unknown types because Dropbox reports no type, OneDrive
 * often reports `application/octet-stream`, and scripts and Markdown commonly arrive as `text/plain`.
 */
export function hubFileKind(file: Pick<HubDriveFile, 'name' | 'mimeType'>): HubFileKind {
  const mime = (file.mimeType.split(';')[0] ?? '').trim().toLowerCase();
  const known =
    EXACT_MIME.get(mime) ?? MIME_PREFIX.find(([prefix]) => mime.startsWith(prefix))?.[1];
  if (known) return known;
  const dot = file.name.lastIndexOf('.');
  const extension = dot > 0 ? file.name.slice(dot + 1).toLowerCase() : '';
  return BY_EXTENSION.get(extension) ?? (mime.startsWith('text/') ? 'document' : 'file');
}
