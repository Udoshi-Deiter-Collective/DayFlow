/**
 * Works out which Dropbox files changed last.
 *
 * Dropbox has no "recent files" call and lists files in no set order, so the first pass reads the
 * whole listing and later ones ask only for changes since the last position. File names and
 * positions are held in memory for a short time and are never written to disk.
 */

export type DropboxFetch = typeof fetch;

export interface DropboxFile {
  readonly id: string;
  readonly name: string;
  readonly path: string;
  readonly modifiedTime: string;
}

export interface DropboxRecent {
  readonly files: readonly DropboxFile[];
  /** False while a large Dropbox is still being read; the next call carries on. */
  readonly complete: boolean;
}

export class DropboxError extends Error {
  constructor(readonly status: number) {
    super(`Dropbox answered ${status}`);
  }
}

interface Listing {
  readonly cursor: string;
  readonly files: ReadonlyMap<string, DropboxFile>;
  readonly complete: boolean;
  readonly usedAt: number;
}

interface ListFolderPage {
  readonly cursor?: string;
  readonly has_more?: boolean;
  readonly entries?: ReadonlyArray<{
    readonly '.tag'?: string;
    readonly id?: string;
    readonly name?: string;
    readonly path_lower?: string;
    readonly path_display?: string;
    readonly server_modified?: string;
  }>;
}

const LIST_URL = 'https://api.dropboxapi.com/2/files/list_folder';
const PAGE_SIZE = 2000;
/** More than are shown, so deleting a few does not leave gaps. */
const KEEP_FILES = 200;
const SHOW_FILES = 10;
const MAX_ACCOUNTS = 500;
const LISTING_TTL_MS = 30 * 60_000;
const TIME_BUDGET_MS = 6_000;
const REQUEST_TIMEOUT_MS = 8_000;

const newestFirst = (a: DropboxFile, b: DropboxFile): number =>
  b.modifiedTime.localeCompare(a.modifiedTime);

function applyPage(
  files: ReadonlyMap<string, DropboxFile>,
  page: ListFolderPage,
): ReadonlyMap<string, DropboxFile> {
  const next = new Map(files);
  for (const entry of page.entries ?? []) {
    const key = entry.path_lower;
    if (!key) continue;
    if (entry['.tag'] === 'deleted') {
      // Deleting a folder is reported once, for the folder alone.
      for (const path of next.keys()) {
        if (path === key || path.startsWith(`${key}/`)) next.delete(path);
      }
    } else if (entry['.tag'] === 'file' && entry.id && entry.server_modified) {
      next.set(key, {
        id: entry.id,
        name: (entry.name ?? 'Untitled file').slice(0, 180),
        path: entry.path_display ?? key,
        modifiedTime: entry.server_modified,
      });
    }
  }
  if (next.size <= KEEP_FILES) return next;
  return new Map([...next].sort(([, a], [, b]) => newestFirst(a, b)).slice(0, KEEP_FILES));
}

export interface DropboxRecentReader {
  read(accountId: string, accessToken: string): Promise<DropboxRecent>;
  forget(accountId: string): void;
}

export function createDropboxRecentReader(
  fetchFn: DropboxFetch,
  now: () => number = Date.now,
): DropboxRecentReader {
  const listings = new Map<string, Listing>();
  const running = new Map<string, Promise<DropboxRecent>>();
  let sweep: NodeJS.Timeout | null = null;

  async function fetchPage(accessToken: string, cursor: string | null): Promise<ListFolderPage> {
    const res = await fetchFn(cursor === null ? LIST_URL : `${LIST_URL}/continue`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(
        cursor === null ? { path: '', recursive: true, limit: PAGE_SIZE } : { cursor },
      ),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) throw new DropboxError(res.status);
    return (await res.json()) as ListFolderPage;
  }

  function remember(accountId: string, listing: Listing): void {
    listings.delete(accountId);
    listings.set(accountId, listing); // Last in the map is the most recently used.
    dropOldListings();
  }

  /** Repeats while anything is held, so names do not linger once people stop visiting. */
  function dropOldListings(): void {
    for (const [id, entry] of listings) {
      if (listings.size <= MAX_ACCOUNTS && entry.usedAt > now() - LISTING_TTL_MS) break;
      listings.delete(id);
    }
    if (sweep !== null || listings.size === 0) return;
    sweep = setTimeout(() => {
      sweep = null;
      dropOldListings();
    }, LISTING_TTL_MS);
    sweep.unref();
  }

  async function scan(
    accountId: string,
    accessToken: string,
    isCurrent: () => boolean,
  ): Promise<DropboxRecent> {
    const startedAt = now();
    const saved = listings.get(accountId);
    let listing = saved && saved.usedAt > startedAt - LISTING_TTL_MS ? saved : null;
    let hasMore = true;
    while (hasMore) {
      let page: ListFolderPage;
      try {
        page = await fetchPage(accessToken, listing?.cursor ?? null);
      } catch (err) {
        // 409 on a saved position means Dropbox has dropped it, so start again.
        if (listing && err instanceof DropboxError && err.status === 409) {
          if (isCurrent()) listings.delete(accountId);
          listing = null;
          if (now() - startedAt < TIME_BUDGET_MS) continue;
        }
        throw err;
      }
      if (!page.cursor) throw new DropboxError(502);
      hasMore = page.has_more === true;
      listing = {
        cursor: page.cursor,
        files: applyPage(listing?.files ?? new Map(), page),
        complete: !hasMore,
        usedAt: now(),
      };
      if (isCurrent()) remember(accountId, listing);
      if (now() - startedAt >= TIME_BUDGET_MS) break;
    }
    return {
      files: [...(listing?.files.values() ?? [])].sort(newestFirst).slice(0, SHOW_FILES),
      complete: listing?.complete ?? false,
    };
  }

  return {
    read(accountId, accessToken) {
      const active = running.get(accountId);
      if (active) return active;
      const job: Promise<DropboxRecent> = Promise.resolve()
        .then(() => scan(accountId, accessToken, () => running.get(accountId) === job))
        .finally(() => {
          if (running.get(accountId) === job) running.delete(accountId);
        });
      running.set(accountId, job);
      return job;
    },
    // Also stops a scan already under way from putting the names back.
    forget(accountId) {
      running.delete(accountId);
      listings.delete(accountId);
    },
  };
}

/** Opens the file's folder on dropbox.com with the file previewed; needs no shared link. */
export function dropboxFileUrl(path: string): string {
  const cut = path.lastIndexOf('/');
  const folder = path.slice(0, Math.max(0, cut)).split('/').map(encodeURIComponent).join('/');
  return `https://www.dropbox.com/home${folder}?preview=${encodeURIComponent(path.slice(cut + 1))}`;
}
