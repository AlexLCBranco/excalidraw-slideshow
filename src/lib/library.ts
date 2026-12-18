import { boardPages, DEFAULT_PAGE_HEIGHT } from "../domain/pages";
import { isBoardFile, readBoardFile } from "./boardFile";
import { renderPage } from "./render";
import { type CachedThumbnail, loadFolderChoice, loadPageHeight, loadThumbnail, type Source, saveThumbnail } from "./storage";

// Parts of the File System Access API (Edge and Chrome) missing from TypeScript's DOM types.
declare global {
  interface Window {
    showOpenFilePicker?: (options?: object) => Promise<FileSystemFileHandle[]>;
    showDirectoryPicker?: (options?: object) => Promise<FileSystemDirectoryHandle>;
  }
  interface FileSystemHandle {
    queryPermission?: (options?: object) => Promise<PermissionState>;
    requestPermission?: (options?: object) => Promise<PermissionState>;
  }
  interface DataTransferItem {
    getAsFileSystemHandle?: () => Promise<FileSystemHandle | null>;
  }
}

/** One board file (or workbook) found in a source. */
export interface BoardEntry {
  /** Stable across visits: the source's name plus the path inside it. Used in the address bar. */
  id: string;
  name: string;
  /** The folder it was found in, as a path from the connected folder, or "" for a file opened on its own. */
  folder: string;
  handle: FileSystemFileHandle;
  size: number;
  lastModified: number;
}

/** Obsidian vaults hold deep trees of notes; boards live near the top. */
const MAX_DEPTH = 4;
const READ = { mode: "read" } as const;
const WRITE = { mode: "readwrite" } as const;
/** Longest side of a board card picture, in px. */
const THUMB_SIZE = 640;

export const canConnectFolders = () => typeof window.showDirectoryPicker === "function";

/**
 * Whether the browser still lets this page read `source`. With `ask`, shows
 * the browser's prompt: for a folder that keeps a save file, the one that
 * also lets the app write there, so one click allows both.
 */
export async function hasAccess(source: Source, ask = false) {
  try {
    const mode = source.kind === "directory" && loadFolderChoice(source.name) === "yes" ? WRITE : READ;
    if ((await source.queryPermission?.(mode)) === "granted") return true;
    const readable = (await source.queryPermission?.(READ)) === "granted";
    if (!ask) return readable;
    return (await source.requestPermission?.(mode)) === "granted" || readable;
  } catch {
    // The browser refuses a second prompt from the same click (the click's
    // "user activation" is used up). Skip this one rather than lose the lot.
    return false;
  }
}

/** Every board in a source, or null when it can't be read (moved, deleted or not allowed right now). */
export async function scanSource(source: Source): Promise<BoardEntry[] | null> {
  const entries: BoardEntry[] = [];
  try {
    if (source.kind === "file") entries.push(await entryFor(source, source.name, ""));
    else await walk(source, source.name, 0, entries);
    return entries;
  } catch {
    return null;
  }
}

async function walk(dir: FileSystemDirectoryHandle, path: string, depth: number, out: BoardEntry[]) {
  for await (const child of dir.values()) {
    if (child.name.startsWith(".")) continue;
    const childPath = `${path}/${child.name}`;
    if (child.kind === "file" && isBoardFile(child.name)) {
      out.push(await entryFor(child as FileSystemFileHandle, childPath, path));
    } else if (child.kind === "directory" && depth < MAX_DEPTH) {
      await walk(child as FileSystemDirectoryHandle, childPath, depth + 1, out);
    }
  }
}

/**
 * The library id of `handle` if one of `sources` already covers it: it is
 * that file, or it sits inside that folder. Null otherwise.
 */
export async function idWithin(sources: readonly Source[], handle: FileSystemHandle): Promise<string | null> {
  for (const s of sources) {
    if (await s.isSameEntry(handle)) return s.name;
    if (s.kind === "directory") {
      const path = await s.resolve(handle);
      if (path) return [s.name, ...path].join("/");
    }
  }
  return null;
}

async function entryFor(handle: FileSystemFileHandle, id: string, folder: string): Promise<BoardEntry> {
  const file = await handle.getFile();
  return { id, name: handle.name, folder, handle, size: file.size, lastModified: file.lastModified };
}

// Thumbnails are made one board at a time: each means parsing up to ~35 MB.
let queue: Promise<unknown> = Promise.resolve();

/**
 * A board's first page as an image, plus its page count. Served from the
 * cache while the file is unchanged (or can't be read right now); otherwise
 * the board is read and drawn.
 */
export function boardThumbnail(entry: BoardEntry): Promise<CachedThumbnail | null> {
  const pageHeight = loadPageHeight(entry.name) ?? DEFAULT_PAGE_HEIGHT;
  const stamp = `${entry.lastModified}:${entry.size}:${pageHeight}`;
  const job = queue.then(async () => {
    const cached = await loadThumbnail(entry.id);
    if (cached?.stamp === stamp) return cached;
    let file: File;
    try {
      file = await entry.handle.getFile();
    } catch (e) {
      // Not readable until the browser is asked again: last visit's picture will do.
      if (cached) return cached;
      throw e;
    }
    const board = await readBoardFile(file);
    if (typeof board === "string") return null;
    const pages = boardPages(board, pageHeight);
    const image = await renderPage(board, pages[0], THUMB_SIZE);
    if (!image) return null;
    const thumb = { stamp, image, pageCount: pages.length };
    void saveThumbnail(entry.id, thumb);
    return thumb;
  });
  queue = job.catch(() => null);
  return job.catch(() => null);
}
