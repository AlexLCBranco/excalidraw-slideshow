import type { Addition } from "../domain/additions";
import {
  type BoardSetup,
  emptySave,
  fromStored,
  groupUsesFolder,
  mergeFolder,
  olderCopyName,
  parseSave,
  pictureName,
  SAVE_FILE,
  SAVE_FOLDER,
  type SaveData,
  serializeSave,
  type StoredGroup,
  toStored,
} from "../domain/saveFile";
import { folderGroups } from "./groups";
import type { BoardEntry } from "./library";
import {
  loadAdditions,
  loadCuts,
  loadGroups,
  loadLastOpened,
  loadLastPage,
  loadPageHeight,
  loadRemovedGroups,
  loadSetupStamp,
  loadSyncState,
  saveGroups,
  saveLastOpened,
  saveLastPage,
  saveRemovedGroups,
  saveSetupStamp,
  saveSyncState,
  storeAdditions,
  storeCuts,
  storePageHeight,
} from "./storage";

/**
 * Keeps a copy of what the app remembers about a connected folder's boards
 * in that folder: `slideshow-save.json`, with pictures as files in
 * `slideshow-save/` (see domain/saveFile.ts for the format and the merge).
 * Only those are ever written: board files are never changed, renamed or
 * moved. All of it is async file and storage calls, so it never holds up
 * ←/→: the bytes of a picture are turned into a file by the browser
 * (`fetch(dataURL).blob()`), off the page's own thread.
 */

const WRITE = { mode: "readwrite" } as const;

/** Whether the browser lets the app write in `folder` this visit. With `ask` (from a click), shows its prompt. */
export async function canWrite(folder: FileSystemDirectoryHandle, ask = false) {
  try {
    if ((await folder.queryPermission?.(WRITE)) === "granted") return true;
    return ask && (await folder.requestPermission?.(WRITE)) === "granted";
  } catch {
    return false;
  }
}

/** Whether the folder already has a save file: made here earlier, or on another PC. */
export async function hasSaveFile(folder: FileSystemDirectoryHandle) {
  try {
    await folder.getFileHandle(SAVE_FILE);
    return true;
  } catch {
    return false;
  }
}

export interface SyncResult {
  /** When the folder's save file was last written (0: never). */
  savedAt: number;
  /** Whether anything in this browser was taken from the file. */
  browserChanged: boolean;
  /** Whether the hand-made groups were. */
  groupsChanged: boolean;
}

export class NotASaveFile extends Error {}

/**
 * Brings this browser and the folder's save file into line: each takes what
 * the other has newer, and anything that lost a real conflict is written as
 * a dated copy in `slideshow-save/older/`. Without `write` (the browser
 * hasn't allowed it yet this visit) it only takes from the file what can be
 * taken without a conflict. Throws when the folder can't be read or written,
 * or holds a `slideshow-save.json` that isn't one of ours (left alone).
 */
export async function syncFolder(
  folder: FileSystemDirectoryHandle,
  entries: readonly BoardEntry[],
  write: boolean,
): Promise<SyncResult> {
  const file = await readSave(folder);
  const inFolder = entries.filter((e) => e.id.startsWith(folder.name + "/"));
  const ownGroups = loadGroups().filter((g) => groupUsesFolder(g.boardIds, folder.name));
  const removed = loadRemovedGroups().filter((g) => groupUsesFolder(g.boardIds, folder.name));
  // A board, or a group shown as one board, keeps its setup under its name.
  const keys = new Set([
    ...inFolder.map((e) => e.name),
    ...folderGroups(inFolder).map((g) => g.name),
    ...ownGroups.map((g) => g.name),
    ...Object.keys(file.setups),
    ...Object.keys(file.visits),
  ]);

  const browser = emptySave();
  const stamps = new Map<string, number | null>();
  const pictures = new Map<string, string>();
  for (const key of keys) {
    const stamp = loadSetupStamp(key);
    stamps.set(key, stamp);
    const setup = await browserSetup(key, stamp, file.setups[key], pictures);
    if (setup) browser.setups[key] = setup;
    const lastOpened = loadLastOpened(key);
    if (lastOpened) browser.visits[key] = { lastPage: loadLastPage(key), lastOpened };
  }
  browser.groups = [
    ...ownGroups.map((g) => ({ id: g.id, name: g.name, boardIds: g.boardIds, changed: g.changed ?? 0 })),
    ...removed.filter((r) => !ownGroups.some((g) => g.id === r.id)),
  ];

  const merge = mergeFolder(browser, file, loadSyncState(folder.name));

  let savedAt = file.savedAt;
  if (write) {
    // Pictures first, so the save file never names one that isn't there yet.
    const kept = [merge.save, merge.older].filter((d): d is SaveData => d !== null);
    for (const data of kept) {
      for (const setup of Object.values(data.setups)) {
        for (const a of setup.additions) {
          const bytes = a.kind === "image" ? pictures.get(a.picture) : undefined;
          if (a.kind === "image" && bytes) await writePicture(folder, a.picture, bytes);
        }
      }
    }
    if (merge.older) {
      const older = await (await saveFolder(folder)).getDirectoryHandle("older", { create: true });
      await writeText(older, olderCopyName(new Date()), serializeSave(merge.older));
    }
    if (merge.fileChanged || !savedAt) {
      savedAt = Date.now();
      await writeText(folder, SAVE_FILE, serializeSave(merge.save, savedAt));
    }
  }

  // Unless the losing side was just written as a dated copy, a conflict leaves the browser as it is.
  const lostHere = (older: Record<string, unknown> | StoredGroup[] | undefined, key: string) =>
    !write && older !== undefined && (Array.isArray(older) ? older.some((g) => g.id === key) : key in older);
  let browserChanged = false;
  for (const key of merge.toBrowser.setups) {
    // Changed here meanwhile: the next save brings it in line.
    if (loadSetupStamp(key) !== stamps.get(key) || lostHere(merge.older?.setups, key)) continue;
    await applySetup(folder, key, merge.save.setups[key]);
    browserChanged = true;
  }
  for (const key of merge.toBrowser.visits) {
    const v = merge.save.visits[key];
    saveLastPage(key, v.lastPage);
    saveLastOpened(key, v.lastOpened);
    browserChanged = true;
  }
  const groups = merge.save.groups.filter((g) => merge.toBrowser.groups.includes(g.id) && !lostHere(merge.older?.groups, g.id));
  if (groups.length) applyGroups(groups);
  if (write) saveSyncState(folder.name, merge.synced);
  return { savedAt, browserChanged, groupsChanged: groups.length > 0 };
}

async function readSave(folder: FileSystemDirectoryHandle): Promise<SaveData> {
  let text: string;
  try {
    text = await (await (await folder.getFileHandle(SAVE_FILE)).getFile()).text();
  } catch (e) {
    if (e instanceof DOMException && e.name === "NotFoundError") return emptySave();
    throw e;
  }
  const data = parseSave(text);
  if (!data) throw new NotASaveFile(`${SAVE_FILE} in ${folder.name} isn't a save file from this app`);
  return data;
}

/**
 * What this browser holds for one board. When it last agreed with the file
 * (same stamp) it's the file's, so the pictures aren't read in for nothing.
 * Otherwise read, with each picture's bytes noted in `pictures`.
 */
async function browserSetup(
  key: string,
  stamp: number | null,
  inFile: BoardSetup | undefined,
  pictures: Map<string, string>,
): Promise<BoardSetup | null> {
  if (stamp !== null && inFile && stamp === inFile.changed) return inFile;
  const additions = await loadAdditions(key);
  const cuts = loadCuts(key);
  const pageHeight = loadPageHeight(key);
  // Nothing set up, and never changed: nothing to keep.
  if (stamp === null && !additions.length && !cuts && !pageHeight) return null;
  for (const a of additions) if (a.kind === "image") pictures.set(pictureName(a.id, a.mimeType), a.dataURL);
  return { changed: stamp ?? 0, cuts, pageHeight, additions: additions.map(toStored) };
}

async function applySetup(folder: FileSystemDirectoryHandle, key: string, setup: BoardSetup) {
  const dir = await saveFolder(folder);
  const additions: Addition[] = [];
  for (const a of setup.additions) {
    if (a.kind === "text") additions.push(fromStored(a, ""));
    else {
      const dataURL = await readPicture(dir, a.picture);
      // A picture file that has gone missing leaves its addition out, rather than show a broken one.
      if (dataURL) additions.push(fromStored(a, dataURL));
    }
  }
  storeCuts(key, setup.cuts);
  storePageHeight(key, setup.pageHeight);
  await storeAdditions(key, additions);
  saveSetupStamp(key, setup.changed);
}

function applyGroups(fromFile: readonly StoredGroup[]) {
  let live = loadGroups();
  let removed = loadRemovedGroups();
  for (const g of fromFile) {
    live = live.filter((l) => l.id !== g.id);
    removed = removed.filter((r) => r.id !== g.id);
    if (g.removed) removed.push(g);
    else live.push({ id: g.id, name: g.name, boardIds: g.boardIds, changed: g.changed });
  }
  saveGroups(live, true);
  saveRemovedGroups(removed);
}

const saveFolder = (folder: FileSystemDirectoryHandle) => folder.getDirectoryHandle(SAVE_FOLDER, { create: true });

async function writePicture(folder: FileSystemDirectoryHandle, name: string, dataURL: string) {
  const dir = await saveFolder(folder);
  try {
    await dir.getFileHandle(name);
    return; // Already there: a picture's bytes never change.
  } catch {
    // Not there yet.
  }
  const blob = await (await fetch(dataURL)).blob();
  await writeBlob(dir, name, blob);
}

async function readPicture(dir: FileSystemDirectoryHandle, name: string) {
  try {
    const file = await (await dir.getFileHandle(name)).getFile();
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  } catch {
    return null;
  }
}

const writeText = (dir: FileSystemDirectoryHandle, name: string, text: string) =>
  writeBlob(dir, name, new Blob([text], { type: "application/json" }));

/** Writes a whole file. The browser writes to a temporary copy and swaps it in on close, so a crash never leaves half a file. */
async function writeBlob(dir: FileSystemDirectoryHandle, name: string, blob: Blob) {
  const out = await (await dir.getFileHandle(name, { create: true })).createWritable();
  try {
    await out.write(blob);
    await out.close();
  } catch (e) {
    await out.abort().catch(() => {});
    throw e;
  }
}
