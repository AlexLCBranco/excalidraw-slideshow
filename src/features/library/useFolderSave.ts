import { useCallback, useEffect, useRef, useState } from "react";

import { canWrite, hasSaveFile, NotASaveFile, syncFolder, type SyncResult } from "../../lib/folderSave";
import { type BoardEntry, hasAccess } from "../../lib/library";
import { loadFolderChoice, onKeptChange, type Source, saveFolderChoice } from "../../lib/storage";

/** How long after a change the folders are saved: changes made together go in one write. */
const SAVE_DELAY_MS = 1500;

/**
 * Where a connected folder's save file stands, for the line under its name.
 * "unasked": the owner hasn't said whether to keep one (the library asks).
 * "off": they said no; everything stays in this browser, as before.
 * "waiting": they said yes, but the browser wants a click before writing this visit.
 */
export type FolderSave =
  | { kind: "unasked" | "off" | "waiting" | "saving" }
  | { kind: "saved"; at: number }
  | { kind: "failed"; reason: string };

/**
 * Saves what the app remembers into each connected folder that keeps a save
 * file (lib/folderSave.ts): whenever the folders are listed (start, connecting
 * one, coming back to the window), and a moment after anything kept changes,
 * board open or not. One save at a time.
 */
export function useFolderSave(
  sources: readonly Source[],
  entries: readonly BoardEntry[],
  onFromFile: (result: SyncResult) => void,
) {
  const [status, setStatus] = useState<Record<string, FolderSave>>({});
  const latest = useRef({ sources, entries, onFromFile });
  useEffect(() => {
    latest.current = { sources, entries, onFromFile };
  });
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const set = (name: string, s: FolderSave) => setStatus((cur) => ({ ...cur, [name]: s }));

  const saveOne = useCallback(async (folder: FileSystemDirectoryHandle) => {
    if (loadFolderChoice(folder.name) === "no") return set(folder.name, { kind: "off" });
    const readable = await hasAccess(folder);
    // A save file already there (from before, or another PC) means the owner said yes back then.
    if (readable && loadFolderChoice(folder.name) === "unasked" && (await hasSaveFile(folder))) {
      saveFolderChoice(folder.name, "yes");
    }
    if (loadFolderChoice(folder.name) === "unasked") return set(folder.name, { kind: "unasked" });
    if (!readable) return set(folder.name, { kind: "waiting" });
    const writable = await canWrite(folder);
    if (writable) setStatus((cur) => (cur[folder.name]?.kind === "saved" ? cur : { ...cur, [folder.name]: { kind: "saving" } }));
    try {
      // Without leave to write, what the file has is still brought back.
      const result = await syncFolder(folder, latest.current.entries, writable);
      set(folder.name, writable ? { kind: "saved", at: result.savedAt } : { kind: "waiting" });
      if (result.browserChanged || result.groupsChanged) latest.current.onFromFile(result);
    } catch (e) {
      const reason = e instanceof NotASaveFile ? e.message : `Couldn't write in ${folder.name}`;
      set(folder.name, { kind: "failed", reason });
    }
  }, []);

  const saveAll = useCallback(() => {
    const folders = latest.current.sources.filter((s) => s.kind === "directory");
    const run = queue.current.then(async () => {
      for (const f of folders) await saveOne(f);
    });
    queue.current = run.catch(() => {});
    return run;
  }, [saveOne]);

  // Whenever the folders have been listed again.
  useEffect(() => {
    if (entries.length) void saveAll();
  }, [entries, saveAll]);

  // A moment after anything kept changes.
  useEffect(() => {
    let timer = 0;
    const off = onKeptChange(() => {
      clearTimeout(timer);
      timer = window.setTimeout(() => void saveAll(), SAVE_DELAY_MS);
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [saveAll]);

  /** From a click: asks the browser to let the app write in the folder, then saves. Saying no there means no. */
  const allow = useCallback(
    async (folder: FileSystemDirectoryHandle) => {
      const ok = await canWrite(folder, true);
      saveFolderChoice(folder.name, ok ? "yes" : "no");
      await saveAll();
    },
    [saveAll],
  );

  const decline = useCallback(
    (folder: FileSystemDirectoryHandle) => {
      saveFolderChoice(folder.name, "no");
      set(folder.name, { kind: "off" });
    },
    [],
  );

  return { status, allow, decline };
}
