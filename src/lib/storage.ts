/**
 * Everything the app remembers between visits, all in this browser:
 *  - per board, the page height chosen, page cuts saved by hand, when those or its additions last
 *    changed, the page last shown and when it was last opened; the groups put together by hand; and
 *    per connected folder, whether it keeps a save file and when the two last agreed (localStorage), and
 *  - the connected folders and files, the boards last found in them, cached board thumbnails, and text and pictures added to boards
 *    (IndexedDB, because file handles and images can't go in localStorage).
 * Every call tolerates storage being unavailable and falls back to "nothing saved".
 * A connected folder can also keep a copy of most of this in a save file: see lib/folderSave.ts.
 */

import { type Addition, validAdditions } from "../domain/additions";
import type { StoredGroup, SyncState } from "../domain/saveFile";

const PREFIX = "excalidraw-slideshow:";

/**
 * Told whenever something kept in a folder's save file changes (a board's
 * setup, a group), so lib/folderSave.ts can write it a moment later. Page
 * turns don't tell it: the last page rides along with the next save.
 */
const listeners = new Set<() => void>();
export function onKeptChange(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
const keptChanged = () => listeners.forEach((l) => l());

/**
 * When a board's setup (page height, cuts, additions) last changed, or null if
 * never since this was tracked. Merging with a folder's save file compares these.
 */
export function loadSetupStamp(board: string): number | null {
  try {
    const v = localStorage.getItem(PREFIX + "changed:" + board);
    return v === null ? null : Number(v) || 0;
  } catch {
    return null;
  }
}

export function saveSetupStamp(board: string, at: number) {
  try {
    localStorage.setItem(PREFIX + "changed:" + board, String(at));
  } catch {
    // Not remembered; the next merge treats the setup as from before this was tracked.
  }
}

function setupChanged(board: string) {
  saveSetupStamp(board, Date.now());
  keptChanged();
}

function loadNumber(key: string): number | null {
  try {
    const v = Number(localStorage.getItem(PREFIX + key));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

function saveNumber(key: string, value: number) {
  try {
    localStorage.setItem(PREFIX + key, String(value));
  } catch {
    // Not remembered this time; nothing else depends on it.
  }
}

export const loadPageHeight = (board: string) => loadNumber("pageHeight:" + board);
export function savePageHeight(board: string, height: number) {
  saveNumber("pageHeight:" + board, height);
  setupChanged(board);
}

/** Stores a page height (null: the default) without counting it as a change: it came from a folder's save file. */
export function storePageHeight(board: string, height: number | null) {
  try {
    if (height) localStorage.setItem(PREFIX + "pageHeight:" + board, String(height));
    else localStorage.removeItem(PREFIX + "pageHeight:" + board);
  } catch {
    // Not remembered this time.
  }
}

/** Page cuts moved by hand and saved (scene heights), or null for the automatic ones. */
export function loadCuts(board: string): number[] | null {
  try {
    const cuts: unknown = JSON.parse(localStorage.getItem(PREFIX + "cuts:" + board) ?? "null");
    return Array.isArray(cuts) && cuts.every(Number.isFinite) ? (cuts as number[]) : null;
  } catch {
    return null;
  }
}

/** Saves cuts made by hand; null goes back to the automatic ones. */
export function saveCuts(board: string, cuts: readonly number[] | null) {
  storeCuts(board, cuts);
  setupChanged(board);
}

/** Stores cuts without counting it as a change: they came from a folder's save file. */
export function storeCuts(board: string, cuts: readonly number[] | null) {
  try {
    if (cuts) localStorage.setItem(PREFIX + "cuts:" + board, JSON.stringify(cuts));
    else localStorage.removeItem(PREFIX + "cuts:" + board);
  } catch {
    // Not remembered this time; the cuts last until the board is closed.
  }
}

/** The page last shown (0-based), so reopening a board resumes there. */
export const loadLastPage = (board: string) => loadNumber("lastPage:" + board) ?? 0;
export const saveLastPage = (board: string, index: number) => saveNumber("lastPage:" + board, index);

/** When a board was last opened (ms since 1970), for the "Recently opened" sort. */
export const loadLastOpened = (board: string) => loadNumber("opened:" + board) ?? 0;
export const saveLastOpened = (board: string, at = Date.now()) => saveNumber("opened:" + board, at);

/** Whether the slideshow's control bar stays on screen (the default) or hides until the mouse moves. */
export function loadBarPinned() {
  try {
    return localStorage.getItem(PREFIX + "barPinned") !== "false";
  } catch {
    return true;
  }
}

export function saveBarPinned(pinned: boolean) {
  try {
    localStorage.setItem(PREFIX + "barPinned", String(pinned));
  } catch {
    // Not remembered this time; the bar shows by default.
  }
}

/** What dragging on a slide does: select elements (the default) or move around a zoomed page. */
export type MouseMode = "select" | "hand";

export function loadMouseMode(): MouseMode {
  try {
    return localStorage.getItem(PREFIX + "mouseMode") === "hand" ? "hand" : "select";
  } catch {
    return "select";
  }
}

export function saveMouseMode(mode: MouseMode) {
  try {
    localStorage.setItem(PREFIX + "mouseMode", mode);
  } catch {
    // Not remembered this time; select is the default.
  }
}

/** A group of boards put together by hand in the library, presented back to back. */
export interface SavedGroup {
  id: string;
  name: string;
  /** Library ids, in the order they're presented. */
  boardIds: string[];
  /** When it was last saved (ms); missing on groups made before this was tracked. */
  changed?: number;
}

export function loadGroups(): SavedGroup[] {
  try {
    const groups: unknown = JSON.parse(localStorage.getItem(PREFIX + "groups") ?? "[]");
    return Array.isArray(groups) ? (groups as SavedGroup[]) : [];
  } catch {
    return [];
  }
}

/** Saves the hand-made groups. `fromFile`: they came from a folder's save file, so it isn't a change to write back. */
export function saveGroups(groups: readonly SavedGroup[], fromFile = false) {
  try {
    localStorage.setItem(PREFIX + "groups", JSON.stringify(groups));
  } catch {
    // Not remembered this time; the groups last only until the page closes.
  }
  if (!fromFile) keptChanged();
}

/** Groups deleted by hand, kept as notes so merging with a save file doesn't bring them back. */
export function loadRemovedGroups(): StoredGroup[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(PREFIX + "removedGroups") ?? "[]");
    return Array.isArray(list) ? (list as StoredGroup[]) : [];
  } catch {
    return [];
  }
}

export function saveRemovedGroups(list: readonly StoredGroup[]) {
  try {
    localStorage.setItem(PREFIX + "removedGroups", JSON.stringify(list));
  } catch {
    // Not remembered; a folder's save file may bring the group back.
  }
}

/**
 * Whether the owner wants what the app remembers saved in a connected folder:
 * not asked yet, yes, or no (then it stays in this browser only, as before).
 */
export type FolderChoice = "unasked" | "yes" | "no";

export function loadFolderChoice(folder: string): FolderChoice {
  try {
    const v = localStorage.getItem(PREFIX + "folderSave:" + folder);
    return v === "yes" || v === "no" ? v : "unasked";
  } catch {
    return "no";
  }
}

export function saveFolderChoice(folder: string, choice: FolderChoice) {
  try {
    localStorage.setItem(PREFIX + "folderSave:" + folder, choice);
  } catch {
    // Not remembered; asked again next visit.
  }
}

/** When this browser and a folder's save file last agreed on each setup and group. */
export function loadSyncState(folder: string): SyncState {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(PREFIX + "synced:" + folder) ?? "null");
    if (v && typeof v === "object" && "setups" in v && "groups" in v) return v as SyncState;
  } catch {
    // Treated as never agreed: any difference is then kept, never lost.
  }
  return { setups: {}, groups: {} };
}

export function saveSyncState(folder: string, state: SyncState) {
  try {
    localStorage.setItem(PREFIX + "synced:" + folder, JSON.stringify(state));
  } catch {
    // As above.
  }
}

function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T> | void) {
  return new Promise<T | null>((resolve) => {
    try {
      const open = indexedDB.open("excalidraw-slideshow", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("kv");
      open.onerror = () => resolve(null);
      open.onsuccess = () => {
        const tx = open.result.transaction("kv", mode);
        const req = run(tx.objectStore("kv"));
        tx.oncomplete = () => resolve(req ? (req.result ?? null) : null);
        tx.onerror = () => resolve(null);
      };
    } catch {
      resolve(null);
    }
  });
}

/** A connected folder, or a single board file opened on its own. */
export type Source = FileSystemDirectoryHandle | FileSystemFileHandle;

export async function loadSources(): Promise<Source[]> {
  const sources = await withStore<Source[]>("readonly", (s) => s.get("sources"));
  if (sources) return sources;
  // v0.0.2 and earlier remembered just the last opened file.
  const lastFile = await withStore<FileSystemFileHandle>("readonly", (s) => s.get("lastFile"));
  return lastFile ? [lastFile] : [];
}

export const saveSources = (sources: Source[]) => withStore("readwrite", (s) => void s.put(sources, "sources"));

/** The boards last found in the connected sources, file handles included: listed again before the browser lets the app re-read them. */
export const loadBoardList = async <T>() => (await withStore<T[]>("readonly", (s) => s.get("boards"))) ?? [];
export const saveBoardList = <T>(boards: readonly T[]) => withStore("readwrite", (s) => void s.put(boards, "boards"));

/** A board's first page as an image, tagged with what it was drawn from. */
export interface CachedThumbnail {
  /** Changes whenever the file or its page height does, which makes the image stale. */
  stamp: string;
  image: Blob;
  pageCount: number;
}

export const loadThumbnail = (id: string) => withStore<CachedThumbnail>("readonly", (s) => s.get("thumb:" + id));
export const saveThumbnail = (id: string, thumb: CachedThumbnail) =>
  withStore("readwrite", (s) => void s.put(thumb, "thumb:" + id));

/** Text and pictures added to a board and saved (IndexedDB: pictures are too big for localStorage). */
export const loadAdditions = async (board: string) =>
  validAdditions(await withStore<unknown>("readonly", (s) => s.get("added:" + board)));

/** Saves a board's additions (an empty list forgets them). Resolves to whether they were stored. */
export async function saveAdditions(board: string, additions: readonly Addition[]) {
  const ok = await storeAdditions(board, additions);
  if (ok) setupChanged(board);
  return ok;
}

/** Stores additions without counting it as a change: they came from a folder's save file. */
export const storeAdditions = async (board: string, additions: readonly Addition[]) =>
  (await withStore<IDBValidKey>("readwrite", (s) => s.put(additions, "added:" + board))) !== null;
