import { type Addition, isAdded } from "./additions";

/**
 * The save file kept beside the boards in a connected folder
 * (`slideshow-save.json`), so what the app remembers survives a dead PC or
 * cleared browser data once the folder is backed up. It holds, per board
 * (keyed by name, as the browser keys them), what the owner set up: added
 * text and pictures, page cuts, page height, and the page last shown; and
 * the hand-made groups that use the folder's boards. Pictures are files of
 * their own in the `slideshow-save` folder, named in the json.
 *
 * Nothing here touches the disk: lib/folderSave.ts does, and calls these to
 * read, merge and write.
 */

export const SAVE_FILE = "slideshow-save.json";
export const SAVE_FOLDER = "slideshow-save";
export const SAVE_VERSION = 1;

/** An addition as saved in the file: a picture names its file instead of carrying its bytes. */
export type StoredAddition =
  | Extract<Addition, { kind: "text" }>
  | (Omit<Extract<Addition, { kind: "image" }>, "dataURL"> & { picture: string });

/**
 * What the owner set up on one board. `changed` (ms since 1970) is when any of
 * it last changed; 0 for what was kept before that was tracked.
 */
export interface BoardSetup {
  changed: number;
  cuts: number[] | null;
  pageHeight: number | null;
  additions: StoredAddition[];
}

/** Where the owner was on a board: merged by whichever was opened last, never a conflict. */
export interface BoardVisit {
  lastPage: number;
  lastOpened: number;
}

/** A hand-made group, or (`removed`) a note that it was deleted, so a merge doesn't bring it back. */
export interface StoredGroup {
  id: string;
  name: string;
  boardIds: string[];
  changed: number;
  removed?: true;
}

export interface SaveData {
  /** When the file was written (ms); 0 for one not yet written. */
  savedAt: number;
  setups: Record<string, BoardSetup>;
  visits: Record<string, BoardVisit>;
  groups: StoredGroup[];
}

export const emptySave = (): SaveData => ({ savedAt: 0, setups: {}, visits: {}, groups: [] });

/** "added:k3x9ab" + image/png -> "k3x9ab.png": ids are unique, and safe as Windows file names once the prefix goes. */
export function pictureName(id: string, mimeType: string) {
  const ext = (/^image\/([a-z0-9+.-]+)$/i.exec(mimeType)?.[1] ?? "bin").replace("+xml", "").replace("jpeg", "jpg");
  return `${id.slice(id.indexOf(":") + 1).replace(/[^a-z0-9_-]/gi, "_")}.${ext}`;
}

export function toStored(a: Addition): StoredAddition {
  if (a.kind === "text") return a;
  const { dataURL: _bytes, ...rest } = a;
  return { ...rest, picture: pictureName(a.id, a.mimeType) };
}

export function fromStored(a: StoredAddition, dataURL: string): Addition {
  if (a.kind === "text") return a;
  const { picture: _file, ...rest } = a;
  return { ...rest, dataURL };
}

/** Whether two setups hold the same thing, whenever each was made. */
export const sameSetup = (a: BoardSetup, b: BoardSetup) =>
  JSON.stringify([a.cuts, a.pageHeight, a.additions]) === JSON.stringify([b.cuts, b.pageHeight, b.additions]);

const sameGroup = (a: StoredGroup, b: StoredGroup) =>
  JSON.stringify([a.name, a.boardIds, a.removed ?? false]) === JSON.stringify([b.name, b.boardIds, b.removed ?? false]);

export interface Merged<T> {
  /** What both sides hold from now on. */
  keep: T | null;
  /** What lost a real conflict: kept as a dated copy, never dropped. */
  older: T | null;
}

/**
 * Merges one record held by the browser and the file. `synced` is when the two
 * last agreed on it (undefined if never): a side still at that point just
 * hasn't changed, so the other side's change wins without a conflict. Only
 * when both changed (or never agreed) and differ is the newer kept and the
 * older handed back, to be kept as a dated copy.
 */
export function mergeOne<T extends { changed: number }>(
  browser: T | null,
  file: T | null,
  synced: number | undefined,
  same: (a: T, b: T) => boolean,
): Merged<T> {
  if (!browser || !file) return { keep: browser ?? file, older: null };
  if (same(browser, file)) return { keep: browser.changed >= file.changed ? browser : file, older: null };
  if (file.changed === synced) return { keep: browser, older: null };
  if (browser.changed === synced) return { keep: file, older: null };
  // Both changed: the newer wins; a tie goes to the browser, which is what's on screen.
  return browser.changed >= file.changed ? { keep: browser, older: file } : { keep: file, older: browser };
}

/** When the browser and a folder's file last agreed, per board setup and per group. */
export interface SyncState {
  setups: Record<string, number>;
  groups: Record<string, number>;
}

export interface FolderMerge {
  /** The file as it should be from now on. */
  save: SaveData;
  /** Everything that lost a conflict, for a dated copy; null when nothing did. */
  older: SaveData | null;
  /** What the browser must take from the file. */
  toBrowser: { setups: string[]; visits: string[]; groups: string[] };
  /** Whether the file needs writing (it differs from `save`). */
  fileChanged: boolean;
  synced: SyncState;
}

/**
 * Merges what the browser holds for a folder's boards and groups with the
 * folder's save file. Anything only one side has is taken as it is (so a
 * cleared browser gets everything back with no question), and nothing is
 * ever lost: see `mergeOne`.
 */
export function mergeFolder(browser: SaveData, file: SaveData, synced: SyncState): FolderMerge {
  const save = emptySave();
  const older = emptySave();
  const toBrowser: FolderMerge["toBrowser"] = { setups: [], visits: [], groups: [] };
  let fileChanged = false;
  const next: SyncState = { setups: {}, groups: {} };

  for (const key of union(Object.keys(browser.setups), Object.keys(file.setups))) {
    const b = browser.setups[key] ?? null;
    const f = file.setups[key] ?? null;
    const { keep, older: lost } = mergeOne(b, f, synced.setups[key], sameSetup);
    if (!keep) continue;
    save.setups[key] = keep;
    next.setups[key] = keep.changed;
    if (lost) older.setups[key] = lost;
    if (keep !== b && keep.changed !== b?.changed) toBrowser.setups.push(key);
    if (keep !== f) fileChanged ||= !f || keep.changed !== f.changed || !sameSetup(keep, f);
  }

  for (const key of union(Object.keys(browser.visits), Object.keys(file.visits))) {
    const b = browser.visits[key];
    const f = file.visits[key];
    const keep = !f || (b && b.lastOpened >= f.lastOpened) ? b : f;
    save.visits[key] = keep!;
    if (keep === f && (!b || b.lastOpened !== f.lastOpened || b.lastPage !== f.lastPage)) toBrowser.visits.push(key);
    if (keep !== f && (!f || f.lastOpened !== keep!.lastOpened || f.lastPage !== keep!.lastPage)) fileChanged = true;
  }

  // The browser's order first (newest groups lead), then any only the file has, in its order.
  const fromFile = new Map(file.groups.map((g) => [g.id, g]));
  const fromBrowser = new Map(browser.groups.map((g) => [g.id, g]));
  for (const id of union(browser.groups.map((g) => g.id), file.groups.map((g) => g.id))) {
    const b = fromBrowser.get(id) ?? null;
    const f = fromFile.get(id) ?? null;
    const { keep, older: lost } = mergeOne(b, f, synced.groups[id], sameGroup);
    if (!keep) continue;
    save.groups.push(keep);
    next.groups[id] = keep.changed;
    if (lost) older.groups.push(lost);
    if (keep !== b && (!b || keep.changed !== b.changed || !sameGroup(keep, b))) toBrowser.groups.push(id);
    if (keep !== f) fileChanged ||= !f || keep.changed !== f.changed || !sameGroup(keep, f);
  }

  const lostAny = Object.keys(older.setups).length > 0 || older.groups.length > 0;
  return { save, older: lostAny ? older : null, toBrowser, fileChanged, synced: next };
}

const union = (a: readonly string[], b: readonly string[]) => [...new Set([...a, ...b])];

/** The file's text. Pretty-printed: small (pictures are files of their own), and readable if ever opened. */
export const serializeSave = (data: SaveData, now = Date.now()) =>
  JSON.stringify({ type: "excalidraw-slideshow-save", version: SAVE_VERSION, ...data, savedAt: now }, null, 2);

/**
 * Reads a save file's text. Anything malformed is skipped piece by piece, so
 * one bad entry never loses the rest; a missing part is just empty, so a file
 * written before a part existed still loads. Null when it isn't a save file.
 */
export function parseSave(text: string): SaveData | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(raw) || raw.type !== "excalidraw-slideshow-save") return null;
  const data = emptySave();
  data.savedAt = num(raw.savedAt) ?? 0;
  for (const [key, s] of Object.entries(isObject(raw.setups) ? raw.setups : {})) {
    if (!isObject(s)) continue;
    const cuts = Array.isArray(s.cuts) && s.cuts.every(Number.isFinite) ? (s.cuts as number[]) : null;
    const pageHeight = num(s.pageHeight) && (s.pageHeight as number) > 0 ? (s.pageHeight as number) : null;
    data.setups[key] = { changed: num(s.changed) ?? 0, cuts, pageHeight, additions: storedAdditions(s.additions) };
  }
  for (const [key, v] of Object.entries(isObject(raw.visits) ? raw.visits : {})) {
    if (isObject(v)) data.visits[key] = { lastPage: Math.max(0, Math.floor(num(v.lastPage) ?? 0)), lastOpened: num(v.lastOpened) ?? 0 };
  }
  for (const g of Array.isArray(raw.groups) ? raw.groups : []) {
    if (!isObject(g) || typeof g.id !== "string" || !Array.isArray(g.boardIds)) continue;
    const group: StoredGroup = {
      id: g.id,
      name: typeof g.name === "string" ? g.name : "",
      boardIds: g.boardIds.filter((id): id is string => typeof id === "string"),
      changed: num(g.changed) ?? 0,
    };
    if (g.removed === true) group.removed = true;
    data.groups.push(group);
  }
  return data;
}

function storedAdditions(list: unknown): StoredAddition[] {
  if (!Array.isArray(list)) return [];
  return list.filter((a): a is StoredAddition => {
    if (!isObject(a) || typeof a.id !== "string" || !isAdded(a.id) || num(a.x) === null || num(a.y) === null) return false;
    if (a.kind === "text") return typeof a.text === "string" && num(a.fontSize) !== null;
    return (
      a.kind === "image" &&
      typeof a.picture === "string" &&
      typeof a.mimeType === "string" &&
      num(a.width) !== null &&
      num(a.height) !== null
    );
  });
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** A file name for a dated copy: "2026-12-18 14-30-05.json", local time, safe on Windows. */
export function olderCopyName(now: Date) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}-${p(now.getMinutes())}-${p(now.getSeconds())}.json`;
}

/** Whether a hand-made group uses any board of the folder connected as `folder`. */
export const groupUsesFolder = (boardIds: readonly string[], folder: string) => boardIds.some((id) => id.startsWith(folder + "/"));
